import { createHash } from 'crypto'
import { existsSync } from 'fs'
import { readFile, rm } from 'fs/promises'
import { join } from 'path'
import { generateText, type LanguageModel, type ModelMessage } from 'ai'
import { z } from 'zod'
import type {
  Cue,
  CuesFile,
  GlossaryEntry,
  TranslateOverview,
  Word,
  WordsFile
} from '@shared/subtitle'
import type { TranslateSettings } from '@shared/types'
import { writeJsonAtomic } from '../fsutil'
import { getGlossary } from '../glossary'
import { describeLlmError, getModel } from '../llm/client'
import { getSettings } from '../settings'
import type { TaskContext } from '../tasks'
import {
  SegmentsSchema,
  buildCues,
  extractJson,
  planBatches,
  splitBatch,
  validateSegments,
  type Batch,
  type Segment
} from './batch'
import { buildSystemPrompt, buildUserPrompt } from './prompt'
import { vttToWords } from './vtt'

/**
 * 翻译任务（方案 §7.3）。
 * 读 source/subs.en.vtt → subtitles/words.json → 分批交给 LLM → subtitles/current.json。
 * 每完成一批就写进 subtitles/translate.state.json，中断后从已完成的批次接着跑。
 */

/** 每批大约多少个英文单词 */
const BATCH_WORDS = 300
/** 每批校验不通过时最多重试几次（不含第一次） */
const MAX_FIX_ATTEMPTS = 2
/** 批次小于这个词数就不再对半拆了 */
const MIN_SPLIT_WORDS = 20

export interface WorkspacePaths {
  vtt: string
  words: string
  cues: string
  state: string
  project: string
}

export const paths = (dir: string): WorkspacePaths => ({
  vtt: join(dir, 'source', 'subs.en.vtt'),
  words: join(dir, 'subtitles', 'words.json'),
  cues: join(dir, 'subtitles', 'current.json'),
  state: join(dir, 'subtitles', 'translate.state.json'),
  project: join(dir, 'project.json')
})

const StateSchema = z.object({
  version: z.literal(1),
  wordsHash: z.string(),
  batches: z.array(z.object({ start: z.number(), end: z.number() })),
  /** key 是 `${start}-${end}` */
  done: z.record(z.string(), SegmentsSchema.shape.segments)
})
type State = z.infer<typeof StateSchema>

const batchKey = (b: Batch): string => `${b.start}-${b.end}`

async function readJsonFile(path: string): Promise<unknown> {
  if (!existsSync(path)) return undefined
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return undefined
  }
}

const hashWords = (words: Word[]): string =>
  createHash('sha1').update(JSON.stringify(words)).digest('hex').slice(0, 16)

/** 读 words.json；没有的话从 VTT 生成一份 */
export async function loadOrBuildWords(dir: string): Promise<WordsFile | null> {
  const p = paths(dir)
  const existing = (await readJsonFile(p.words)) as WordsFile | undefined
  if (existing?.version === 1 && Array.isArray(existing.words)) return existing
  if (!existsSync(p.vtt)) return null
  const wf = vttToWords(await readFile(p.vtt, 'utf8'))
  await writeJsonAtomic(p.words, wf)
  return wf
}

async function loadState(dir: string): Promise<State | null> {
  const parsed = StateSchema.safeParse(await readJsonFile(paths(dir).state))
  return parsed.success ? parsed.data : null
}

export async function loadCues(dir: string): Promise<Cue[] | null> {
  const f = (await readJsonFile(paths(dir).cues)) as CuesFile | undefined
  return f?.version === 1 && Array.isArray(f.cues) ? f.cues : null
}

/** 全局词表 + 工作区词表（project.json 的 glossaryOverride），工作区的优先 */
async function loadMergedGlossary(dir: string): Promise<GlossaryEntry[]> {
  const global = await getGlossary()
  const project = (await readJsonFile(paths(dir).project)) as
    { glossaryOverride?: Record<string, string> } | undefined
  const override = project?.glossaryOverride ?? {}
  const map = new Map(global.map((e) => [e.en.toLowerCase(), e]))
  for (const [en, zh] of Object.entries(override)) map.set(en.toLowerCase(), { en, zh })
  return [...map.values()]
}

export async function getOverview(dir: string): Promise<TranslateOverview> {
  const p = paths(dir)
  const hasVtt = existsSync(p.vtt)
  const wf = await loadOrBuildWords(dir)
  const state = await loadState(dir)
  const cues = await loadCues(dir)
  const stateValid = state && wf && state.wordsHash === hashWords(wf.words)
  return {
    hasVtt,
    kind: wf?.kind,
    wordCount: wf?.words.length,
    batchesDone: stateValid
      ? state.batches.filter((b) => state.done[batchKey(b)]).length
      : undefined,
    batchesTotal: stateValid ? state.batches.length : undefined,
    hasCues: !!cues,
    cueCount: cues?.length
  }
}

/** 清掉翻译进度，下次从头翻（「重新翻译」）；words.json 也重新从 VTT 生成 */
export async function resetTranslation(dir: string): Promise<void> {
  const p = paths(dir)
  await rm(p.state, { force: true })
  if (existsSync(p.vtt)) await rm(p.words, { force: true })
}

// ---------- 单批翻译 ----------

interface BatchJob {
  model: LanguageModel
  words: Word[]
  system: string
  glossary: GlossaryEntry[]
  signal: AbortSignal
  /** 用于在界面上显示「第几批正在重试」之类的信息 */
  log(msg: string): void
}

async function translateRange(job: BatchJob, b: Batch): Promise<Segment[]> {
  const messages: ModelMessage[] = [
    { role: 'user', content: buildUserPrompt(job.words, b, job.glossary) }
  ]
  let lastError = ''
  for (let attempt = 0; attempt <= MAX_FIX_ATTEMPTS; attempt++) {
    job.signal.throwIfAborted()
    let text: string
    try {
      const res = await generateText({
        model: job.model,
        instructions: job.system,
        messages,
        maxRetries: 3, // 网络错误、429 这类由 SDK 指数退避重试
        abortSignal: job.signal
      })
      text = res.text
    } catch (err) {
      if (job.signal.aborted) throw err
      throw new Error(describeLlmError(err), { cause: err })
    }

    let problem: string | null
    let segments: Segment[] = []
    try {
      const parsed = SegmentsSchema.safeParse(extractJson(text))
      if (!parsed.success) problem = `JSON 结构不对：${parsed.error.issues[0]?.message ?? ''}`
      else {
        segments = parsed.data.segments
        problem = validateSegments(segments, b)
      }
    } catch (err) {
      problem = `无法解析 JSON：${(err as Error).message}`
    }
    if (!problem) return segments

    lastError = problem
    job.log(`编号 ${b.start}–${b.end} 校验不通过（${problem}），重试中`)
    messages.push(
      { role: 'assistant', content: text },
      {
        role: 'user',
        content: `你的输出有问题：${problem}。\n请重新输出完整的 JSON，segments 必须从 ${b.start} 开始、到 ${b.end} 结束，首尾相接，不能遗漏或重叠。`
      }
    )
  }

  // 多次修正仍不通过：对半拆开分别翻译（批次越小越不容易出错）
  const halves = b.end - b.start + 1 >= MIN_SPLIT_WORDS ? splitBatch(job.words, b) : null
  if (!halves) {
    throw new Error(`编号 ${b.start}–${b.end} 翻译结果校验多次不通过：${lastError}`)
  }
  job.log(`编号 ${b.start}–${b.end} 拆成两半重新翻译`)
  const left = await translateRange(job, halves[0])
  const right = await translateRange(job, halves[1])
  return [...left, ...right]
}

// ---------- 整个任务 ----------

export async function runTranslate(dir: string, ctx: TaskContext): Promise<void> {
  const p = paths(dir)
  ctx.report({ message: '正在处理英文字幕…' })
  const wf = await loadOrBuildWords(dir)
  if (!wf) throw new Error('没有找到英文字幕（source/subs.en.vtt），请先完成「素材」步骤')
  if (wf.words.length === 0) throw new Error('英文字幕是空的')

  const [settings, glossary, model] = await Promise.all([
    getSettings(),
    loadMergedGlossary(dir),
    getModel()
  ])
  const ts: TranslateSettings = settings.translate

  // 进度：词序列没变就沿用，否则从头开始
  const wordsHash = hashWords(wf.words)
  let state = await loadState(dir)
  if (!state || state.wordsHash !== wordsHash) {
    state = { version: 1, wordsHash, batches: planBatches(wf.words, BATCH_WORDS), done: {} }
    await writeJsonAtomic(p.state, state)
  }
  const st = state

  const total = st.batches.length
  const pending = st.batches.filter((b) => !st.done[batchKey(b)])
  let doneCount = total - pending.length
  const report = (extra?: string): void =>
    ctx.report({
      progress: doneCount / total,
      message: `正在翻译 ${doneCount}/${total} 批${extra ? ` · ${extra}` : ''}`
    })
  report()

  // 某一批出错时停掉其他批次（已完成的都存下来了，下次接着跑）
  const inner = new AbortController()
  const onOuterAbort = (): void => inner.abort(ctx.signal.reason)
  ctx.signal.addEventListener('abort', onOuterAbort, { once: true })

  const job: BatchJob = {
    model,
    words: wf.words,
    system: buildSystemPrompt(ts, wf.kind),
    glossary,
    signal: inner.signal,
    log: (msg) => report(msg)
  }

  // state 写盘串行化，避免并发写同一个文件
  let saving: Promise<void> = Promise.resolve()
  const save = (): Promise<void> => (saving = saving.then(() => writeJsonAtomic(p.state, st)))

  let firstError: unknown = null
  const queue = [...pending]
  const worker = async (): Promise<void> => {
    while (queue.length > 0 && !inner.signal.aborted) {
      const b = queue.shift()!
      try {
        st.done[batchKey(b)] = await translateRange(job, b)
        doneCount++
        await save()
        report()
      } catch (err) {
        if (!firstError && !ctx.signal.aborted) firstError = err
        inner.abort()
      }
    }
  }

  try {
    await Promise.all(Array.from({ length: Math.min(ts.concurrency, pending.length) }, worker))
    await saving
  } finally {
    ctx.signal.removeEventListener('abort', onOuterAbort)
  }
  ctx.signal.throwIfAborted()
  if (firstError) throw firstError

  // 全部完成：拼成字幕
  const segments = st.batches.flatMap((b) => st.done[batchKey(b)])
  const cues = buildCues(wf.words, segments)
  const out: CuesFile = { version: 1, cues }
  await writeJsonAtomic(p.cues, out)
  ctx.report({ progress: 1, message: `翻译完成，共 ${cues.length} 条字幕`, output: p.cues })
}
