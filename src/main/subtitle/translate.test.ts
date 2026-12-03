import { mkdtemp, mkdir, readFile, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { MockLanguageModelV4 } from 'ai/test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_TRANSLATE_SETTINGS, type CuesFile, type WordsFile } from '@shared/subtitle'
import type { TaskContext } from '../tasks'

/**
 * 翻译任务的集成测试：真实的文件读写、分批、校验、重试、拆半、断点续跑，
 * 只把 LLM 换成按规则回复的假模型，设置也换成内存里的。
 */

let model: MockLanguageModelV4
vi.mock('../llm/client', () => ({
  getModel: async () => model,
  describeLlmError: (e: unknown) => String(e)
}))
vi.mock('../settings', async () => {
  const { writeFile: wf, mkdir: mk } = await import('fs/promises')
  const { dirname } = await import('path')
  return {
    getSettings: async () => ({
      llm: { baseURL: '', model: '', hasApiKey: true },
      translate: DEFAULT_TRANSLATE_SETTINGS
    }),
    getGlossary: async () => [{ en: 'baron', zh: '大龙' }],
    writeJsonAtomic: async (p: string, d: unknown) => {
      await mk(dirname(p), { recursive: true })
      await wf(p, JSON.stringify(d))
    }
  }
})

const { runTranslate, getOverview } = await import('./translate')

// ---------- 生成一个 20 分钟的 YouTube 自动字幕 VTT ----------

function ts(sec: number): string {
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = (sec % 60).toFixed(3).padStart(6, '0')
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${s}`
}

/** 每行 8 个词，每个词 0.35 秒，每 4 行停顿 1.5 秒；按 YouTube 的滚动格式输出 */
function makeAutoVtt(durationSec: number): { vtt: string; wordCount: number } {
  const out = ['WEBVTT', 'Kind: captions', 'Language: en', '']
  let t = 0
  let prev = ''
  let n = 0
  let line = 0
  while (t < durationSec) {
    const words = Array.from({ length: 8 }, (_, k) => `w${n + k}`)
    const starts = words.map((_, k) => t + k * 0.35)
    const end = t + 8 * 0.35
    const timed =
      words[0] +
      words
        .slice(1)
        .map((w, k) => `<${ts(starts[k + 1])}><c> ${w}</c>`)
        .join('')
    out.push(`${ts(t)} --> ${ts(end)} align:start position:0%`, prev || ' ', timed, '')
    const plain = words.join(' ')
    out.push(`${ts(end)} --> ${ts(end + 0.01)} align:start position:0%`, plain, ' ', '')
    prev = plain
    n += 8
    line++
    t = end + 0.01 + (line % 4 === 0 ? 1.5 : 0)
  }
  return { vtt: out.join('\n'), wordCount: n }
}

// ---------- 假模型 ----------

const rangeOf = (prompt: string): [number, number] => {
  const m = prompt.match(/【要翻译的部分：编号 (\d+)–(\d+)】/)!
  return [Number(m[1]), Number(m[2])]
}

interface FakeOptions {
  /** 返回 true 时这次故意输出一个有漏词的结果 */
  corrupt?: (from: number, to: number, attempt: number) => boolean
  /** 调用前的钩子（用来模拟中途取消） */
  before?: (from: number, to: number) => void
}

function fakeModel(opts: FakeOptions = {}): MockLanguageModelV4 {
  return new MockLanguageModelV4({
    doGenerate: async (call) => {
      const userMsgs = call.prompt.filter((m) => m.role === 'user')
      const first = userMsgs[0].content
      const text = Array.isArray(first)
        ? first.map((p) => (p.type === 'text' ? p.text : '')).join('')
        : String(first)
      const [from, to] = rangeOf(text)
      opts.before?.(from, to)
      const attempt = userMsgs.length - 1
      const segments: { from: number; to: number; zh: string }[] = []
      for (let k = from; k <= to; k += 6) {
        segments.push({ from: k, to: Math.min(to, k + 5), zh: `第${k}句。` })
      }
      if (opts.corrupt?.(from, to, attempt) && segments.length > 2) {
        segments.splice(1, 1) // 漏掉第二句
      }
      return {
        content: [{ type: 'text', text: '```json\n' + JSON.stringify({ segments }) + '\n```' }],
        finishReason: { unified: 'stop', raw: 'stop' },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 }
        },
        warnings: []
      }
    }
  })
}

function makeCtx(signal = new AbortController().signal): TaskContext & { messages: string[] } {
  const messages: string[] = []
  return {
    signal,
    messages,
    report: ({ message }) => {
      if (message) messages.push(message)
    }
  }
}

// ---------- 测试 ----------

let dir: string
let wordCount: number

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'bilicut-translate-'))
  await mkdir(join(dir, 'source'))
  const v = makeAutoVtt(20 * 60)
  wordCount = v.wordCount
  await writeFile(join(dir, 'source', 'subs.en.vtt'), v.vtt)
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const readJson = async <T>(p: string): Promise<T> => JSON.parse(await readFile(p, 'utf8'))

function expectFullCoverage(cf: CuesFile, words: WordsFile): void {
  const cues = cf.cues
  expect(cues[0].from).toBe(0)
  expect(cues[cues.length - 1].to).toBe(words.words.length - 1)
  for (let k = 1; k < cues.length; k++) {
    expect(cues[k].from).toBe(cues[k - 1].to! + 1)
    expect(cues[k].start).toBeGreaterThanOrEqual(cues[k - 1].end)
  }
  for (const c of cues) {
    expect(c.start).toBe(words.words[c.from!].start)
    expect(c.end).toBeGreaterThan(c.start)
    expect(c.zh).not.toMatch(/。$/)
  }
}

describe('runTranslate', () => {
  it('20 分钟视频完整翻译：不漏词，时间来自词时间戳', async () => {
    model = fakeModel()
    await runTranslate(dir, makeCtx())
    const words = await readJson<WordsFile>(join(dir, 'subtitles', 'words.json'))
    const cues = await readJson<CuesFile>(join(dir, 'subtitles', 'current.json'))
    expect(words.kind).toBe('auto')
    expect(words.words.length).toBe(wordCount)
    expect(wordCount).toBeGreaterThan(3000)
    expectFullCoverage(cues, words)
    expect(cues.cues[0]).toMatchObject({ en: 'w0 w1 w2 w3 w4 w5', zh: '第0句', start: 0 })

    // 词表里的 baron 不在这段文字里，词条少于 40 条时全部带上
    const firstPrompt = model.doGenerateCalls[0].prompt
    expect(JSON.stringify(firstPrompt)).toContain('baron → 大龙')

    const ov = await getOverview(dir)
    expect(ov).toMatchObject({ hasVtt: true, hasCues: true, kind: 'auto' })
    expect(ov.batchesDone).toBe(ov.batchesTotal)
  })

  it('校验不通过时带着错误重试', async () => {
    model = fakeModel({ corrupt: (from, _to, attempt) => from === 0 && attempt === 0 })
    const ctx = makeCtx()
    await runTranslate(dir, ctx)
    expect(ctx.messages.some((m) => m.includes('校验不通过'))).toBe(true)
    // 重试请求里带着上一次的回复和错误说明
    const retry = model.doGenerateCalls.find((c) => c.prompt.length > 3)!
    expect(JSON.stringify(retry.prompt)).toContain('漏掉了词')
    expectFullCoverage(
      await readJson(join(dir, 'subtitles', 'current.json')),
      await readJson(join(dir, 'subtitles', 'words.json'))
    )
  })

  it('一批反复出错就拆成两半翻译', async () => {
    // 第一批（从 0 开始、超过 100 个词）一直出错，拆小以后就正常
    model = fakeModel({ corrupt: (from, to) => from === 0 && to - from > 100 })
    const ctx = makeCtx()
    await runTranslate(dir, ctx)
    expect(ctx.messages.some((m) => m.includes('拆成两半'))).toBe(true)
    expectFullCoverage(
      await readJson(join(dir, 'subtitles', 'current.json')),
      await readJson(join(dir, 'subtitles', 'words.json'))
    )
  })

  it('中途取消后再跑，只翻没完成的批次', async () => {
    const ac = new AbortController()
    let calls = 0
    model = fakeModel({
      before: () => {
        if (++calls === 6) ac.abort()
      }
    })
    await expect(runTranslate(dir, makeCtx(ac.signal))).rejects.toThrow()
    const ov = await getOverview(dir)
    expect(ov.hasCues).toBe(false)
    expect(ov.batchesDone).toBeGreaterThan(0)
    expect(ov.batchesDone).toBeLessThan(ov.batchesTotal!)

    const seen: number[] = []
    model = fakeModel({ before: (from) => seen.push(from) })
    await runTranslate(dir, makeCtx())
    expect(seen.length).toBe(ov.batchesTotal! - ov.batchesDone!)
    expectFullCoverage(
      await readJson(join(dir, 'subtitles', 'current.json')),
      await readJson(join(dir, 'subtitles', 'words.json'))
    )
  })

  it('没有 VTT 时给出明确的提示', async () => {
    await rm(join(dir, 'source', 'subs.en.vtt'))
    model = fakeModel()
    await expect(runTranslate(dir, makeCtx())).rejects.toThrow(/没有找到英文字幕/)
  })
})
