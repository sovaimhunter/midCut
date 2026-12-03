/**
 * 字幕读写与版本历史（方案 §6.1、§8.4）。
 *
 * subtitles/
 * ├─ words.json         逐词序列（M3 生成，只读）
 * ├─ current.json       当前字幕 { version: 1, cues }
 * └─ history/
 *    ├─ index.json      { versions, head, redo }（格式和 M5 一致）
 *    └─ v001.json …     快照，内容是 Cue[]
 *
 * 手动编辑的撤销 / 重做在渲染进程按单次操作做；连续的编辑由渲染进程合并成
 * 「停止编辑 3 秒后存一次」的快照，这里只负责落盘。
 */
import { existsSync } from 'fs'
import { readFile } from 'fs/promises'
import { WS_FILES, type Project } from '@shared/types'
import {
  HistoryIndexSchema,
  newCueId,
  parseCuesFile,
  parseWordsFile,
  round3,
  sortCues,
  versionLabel,
  type Cue,
  type HistoryIndex,
  type SubtitleBundle,
  type VersionInfo,
  type VersionSource
} from '@shared/subtitle'
import { writeJsonAtomic } from './fsutil'
import { workspaces } from './workspaces'

const HISTORY_INDEX = 'subtitles/history/index.json'
const versionPath = (v: number): string => `subtitles/history/${versionLabel(v)}.json`

/** 每个工作区一条写入链，保证 current.json 和历史按调用顺序落盘 */
const chains = new Map<string, Promise<unknown>>()
function serial<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const prev = chains.get(id) ?? Promise.resolve()
  const next = prev.then(fn, fn)
  chains.set(
    id,
    next.catch(() => {})
  )
  return next
}

async function readJson<T>(id: string, rel: string, parse: (raw: unknown) => T): Promise<T | null> {
  const path = await workspaces.file(id, rel)
  if (!existsSync(path)) return null
  try {
    return parse(JSON.parse(await readFile(path, 'utf8')))
  } catch (err) {
    console.error('[subtitles] 读取失败', rel, err)
    return null
  }
}

async function readHistory(id: string): Promise<HistoryIndex> {
  return (
    (await readJson(id, HISTORY_INDEX, (r) => HistoryIndexSchema.parse(r))) ?? {
      versions: [],
      head: 0,
      redo: []
    }
  )
}

export async function loadSubtitles(id: string): Promise<SubtitleBundle> {
  const [cues, words, history, vtt] = await Promise.all([
    readJson(id, WS_FILES.cues, parseCuesFile),
    readJson(id, WS_FILES.words, parseWordsFile),
    readHistory(id),
    workspaces.file(id, WS_FILES.subs)
  ])
  const sorted = cues ? sortCues(cues) : null
  // 有字幕但还没有任何快照（例如 M3 刚翻译完）：存一份初始版本，之后才能「回到最初」
  if (sorted && history.versions.length === 0) {
    const v = await saveSnapshot(id, sorted, '初始翻译', 'init')
    return { cues: sorted, words, history: [v], hasVtt: existsSync(vtt) }
  }
  return { cues: sorted, words, history: history.versions, hasVtt: existsSync(vtt) }
}

/** 写 current.json；成片因此过期 */
export function saveSubtitles(id: string, cues: Cue[]): Promise<void> {
  return serial(id, async () => {
    await writeJsonAtomic(await workspaces.file(id, WS_FILES.cues), { version: 1, cues })
    await workspaces.update(id, markSubtitleChanged)
  })
}

export function markSubtitleChanged(p: Project): void {
  // 校对不是后台任务，不用 running（那会显示转圈）；用 message 区分「还没开始」和「校对中」
  if (p.steps.subtitle.status !== 'done') p.steps.subtitle = { status: 'idle', message: '校对中' }
  if (p.steps.export.status === 'done')
    p.steps.export = { status: 'stale', message: '字幕改过了，需要重新导出' }
}

export function saveSnapshot(
  id: string,
  cues: Cue[],
  label: string,
  source: VersionSource
): Promise<VersionInfo> {
  return serial(id, async () => {
    const history = await readHistory(id)
    const version = Math.max(0, ...history.versions.map((v) => v.version)) + 1
    const info: VersionInfo = {
      version,
      parent: history.head || null,
      label,
      source,
      createdAt: new Date().toISOString(),
      cueCount: cues.length
    }
    await writeJsonAtomic(await workspaces.file(id, versionPath(version)), cues)
    const next: HistoryIndex = { versions: [...history.versions, info], head: version, redo: [] }
    await writeJsonAtomic(await workspaces.file(id, HISTORY_INDEX), next)
    return info
  })
}

export async function readSnapshot(id: string, version: number): Promise<Cue[]> {
  if (!Number.isInteger(version) || version < 1) throw new Error('版本号不对')
  const cues = await readJson(id, versionPath(version), parseCuesFile)
  if (!cues) throw new Error(`找不到版本 ${versionLabel(version)}`)
  return cues
}

/** ④ 字幕 这一步的状态：校对完成 / 重新打开 */
export async function setSubtitleReviewed(id: string, reviewed: boolean): Promise<Project> {
  return workspaces.update(id, (p) => {
    p.steps.subtitle = reviewed ? { status: 'done' } : { status: 'idle', message: '校对中' }
  })
}

export async function setSubtitleStyle(id: string, style: Project['style']): Promise<Project> {
  return workspaces.update(id, (p) => {
    p.style = style
    if (p.steps.export.status === 'done')
      p.steps.export = { status: 'stale', message: '字幕样式改过了，需要重新导出' }
  })
}

// ---------- 临时：没有翻译时，直接用英文字幕生成字幕行 ----------

/**
 * M3（翻译）完成之前的过渡方案：把 YouTube 的 VTT 按 cue 粒度转成字幕行，中文留空。
 * 只做最基本的滚动去重；逐词序列与断句由 M3 的 SubtitlePipeline 负责。
 */
export async function importFromVtt(id: string): Promise<void> {
  const path = await workspaces.file(id, WS_FILES.subs)
  const cues = parseVttCues(await readFile(path, 'utf8'))
  await saveSubtitles(id, cues)
  await saveSnapshot(id, cues, '从英文字幕生成', 'init')
}

/** 创建一份空字幕，完全手动打轴 */
export async function createEmpty(id: string): Promise<void> {
  await saveSubtitles(id, [])
  await saveSnapshot(id, [], '空白字幕', 'init')
}

function parseVttTime(s: string): number {
  return s
    .trim()
    .split(':')
    .map(Number)
    .reduce((acc, p) => acc * 60 + p, 0)
}

const INLINE_TS = /<\d{2}:\d{2}[:.]/

export function parseVttCues(vtt: string): Cue[] {
  const blocks = vtt.replace(/\r/g, '').split(/\n{2,}/)
  const raw: { start: number; end: number; lines: string[]; timed: boolean }[] = []
  for (const block of blocks) {
    const lines = block.split('\n')
    const ti = lines.findIndex((l) => l.includes('-->'))
    if (ti < 0) continue
    const m = lines[ti].match(/([\d:.]+)\s+-->\s+([\d:.]+)/)
    if (!m) continue
    const text = lines.slice(ti + 1)
    raw.push({
      start: parseVttTime(m[1]),
      end: parseVttTime(m[2]),
      lines: text,
      timed: text.some((l) => INLINE_TS.test(l))
    })
  }
  const auto = raw.some((r) => r.timed)
  const clean = (s: string): string =>
    s
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()

  const out: Cue[] = []
  for (const r of raw) {
    let text: string
    if (auto) {
      // 自动字幕：只有带逐词时间戳的 cue 才有新内容，新内容就是带时间戳的那一行
      if (!r.timed) continue
      text = clean(r.lines.filter((l) => INLINE_TS.test(l)).join(' '))
    } else {
      text = clean(r.lines.join(' '))
    }
    if (!text) continue
    const prev = out.at(-1)
    if (prev && prev.en === text) {
      prev.end = Math.max(prev.end, round3(r.end))
      continue
    }
    out.push({ id: newCueId(), start: round3(r.start), end: round3(r.end), en: text, zh: '' })
  }
  // 自动字幕的 cue 结束时间会和下一条重叠：截到下一条开始
  for (let i = 0; i < out.length - 1; i++) {
    if (out[i].end > out[i + 1].start) out[i].end = out[i + 1].start
  }
  return out
}
