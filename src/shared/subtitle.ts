/**
 * 字幕数据结构（方案 §7.3、§8.4）与纯函数。
 * 主进程、渲染进程共用；这里不能引用 Node 或 DOM 的 API。
 *
 * 字幕时间一直以「原片时间轴」为准，剪辑区间只在导出时换算（§7.4）。
 */
import { z } from 'zod'

// ---------- 数据结构 ----------

/** words.json 里的一个词（M3 生成，只读） */
export const WordSchema = z.object({
  i: z.number(),
  text: z.string(),
  start: z.number(),
  end: z.number()
})
export type Word = z.infer<typeof WordSchema>

export const CueSchema = z.object({
  id: z.string(),
  /** 对应的词编号；手动新增的字幕没有这两个字段 */
  from: z.number().optional(),
  to: z.number().optional(),
  /** 秒，原片时间轴。实际存下来的值，不会从词时间戳重新计算 */
  start: z.number(),
  end: z.number(),
  en: z.string(),
  zh: z.string(),
  /** 被手动改过的字段。time 被改过后，智能体不能再改它的时间（除非用户明确要求） */
  edited: z
    .object({
      time: z.boolean().optional(),
      en: z.boolean().optional(),
      zh: z.boolean().optional()
    })
    .optional()
})
export type Cue = z.infer<typeof CueSchema>

/**
 * 解析 subtitles/current.json。写入用 { version: 1, cues }（和 M3 一致）；
 * 读取时兼容 { cues } 和直接存成数组的写法。
 */
export function parseCuesFile(raw: unknown): Cue[] {
  const list = Array.isArray(raw) ? raw : (raw as { cues?: unknown })?.cues
  return z.array(CueSchema).parse(list)
}

/** 解析 subtitles/words.json：兼容 { words } 和数组 */
export function parseWordsFile(raw: unknown): Word[] {
  const list = Array.isArray(raw) ? raw : (raw as { words?: unknown })?.words
  return z.array(WordSchema).parse(list)
}

// ---------- 版本历史（§8.4；索引格式和 M5 一致） ----------

export const VersionSourceSchema = z.enum(['init', 'manual', 'agent', 'restore'])
export type VersionSource = z.infer<typeof VersionSourceSchema>

export const VersionInfoSchema = z.object({
  /** 从 1 开始递增，对应 history/v001.json（内容是 Cue[]） */
  version: z.number(),
  /** 基于哪个版本改出来的 */
  parent: z.number().nullable(),
  /** 给用户看的一句话，例如「修改中文 ×3」「回到 v003」 */
  label: z.string(),
  source: VersionSourceSchema,
  createdAt: z.string(),
  cueCount: z.number()
})
export type VersionInfo = z.infer<typeof VersionInfoSchema>

/** subtitles/history/index.json */
export const HistoryIndexSchema = z.object({
  versions: z.array(VersionInfoSchema),
  /** current.json 对应的版本 */
  head: z.number(),
  redo: z.array(z.number()).default(() => [])
})
export type HistoryIndex = z.infer<typeof HistoryIndexSchema>

export const versionLabel = (v: number): string => `v${String(v).padStart(3, '0')}`

export interface SubtitleBundle {
  /** null = 还没有字幕（还没翻译） */
  cues: Cue[] | null
  /** null = 没有 words.json */
  words: Word[] | null
  history: VersionInfo[]
  /** 有 source/subs.en.vtt，可以先用英文字幕生成（不翻译） */
  hasVtt: boolean
}

/** ASS Alignment：2 = 底部居中，8 = 顶部居中 */
export const ALIGN_BOTTOM = 2
export const ALIGN_TOP = 8

// ---------- 时间 ----------

/** 秒 → 01:02.3 或 1:01:02.3 */
export function formatTime(sec: number, digits = 1): string {
  const neg = sec < 0
  const s = Math.abs(sec)
  const scale = 10 ** digits
  const total = Math.round(s * scale) / scale
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const rest = (total % 60).toFixed(digits).padStart(digits ? 3 + digits : 2, '0')
  const body =
    h > 0 ? `${h}:${String(m).padStart(2, '0')}:${rest}` : `${String(m).padStart(2, '0')}:${rest}`
  return neg ? `-${body}` : body
}

/** 「1:02.5」「62.5」「1:01:02.5」→ 秒；格式不对返回 null */
export function parseTime(input: string): number | null {
  const t = input.trim().replace('：', ':').replace('，', '.')
  if (!/^\d+(:\d+){0,2}(\.\d+)?$/.test(t)) return null
  const parts = t.split(':').map(Number)
  let sec = 0
  for (const p of parts) sec = sec * 60 + p
  return Number.isFinite(sec) ? sec : null
}

export const round3 = (n: number): number => Math.round(n * 1000) / 1000

// ---------- 校验（§4.4：只提示，不阻止保存） ----------

export interface ValidationOptions {
  /** 单条中文字数上限 */
  maxChars: number
  /** 单条最短时长（秒） */
  minDuration: number
  /** 单条最长时长（秒） */
  maxDuration: number
}

export const DEFAULT_VALIDATION: ValidationOptions = {
  maxChars: 20,
  minDuration: 0.7,
  maxDuration: 6
}

export type IssueKind = 'order' | 'overlap' | 'chars' | 'short' | 'long' | 'empty'

export interface CueIssue {
  kind: IssueKind
  message: string
}

/** 中文字数：不算空白 */
export function zhLength(s: string): number {
  return [...s.replace(/\s+/g, '')].length
}

/** 按 id 返回每一条的提示；没有问题的不在结果里 */
export function validateCues(cues: Cue[], opts: ValidationOptions): Map<string, CueIssue[]> {
  const out = new Map<string, CueIssue[]>()
  const add = (id: string, issue: CueIssue): void => {
    const list = out.get(id)
    if (list) list.push(issue)
    else out.set(id, [issue])
  }
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i]
    const dur = c.end - c.start
    if (dur <= 0) add(c.id, { kind: 'order', message: '结束时间早于开始时间' })
    else if (dur < opts.minDuration)
      add(c.id, { kind: 'short', message: `时长太短（${dur.toFixed(1)} 秒）` })
    else if (dur > opts.maxDuration)
      add(c.id, { kind: 'long', message: `时长太长（${dur.toFixed(1)} 秒）` })
    const next = cues[i + 1]
    if (next && next.start < c.end - 0.001)
      add(c.id, {
        kind: 'overlap',
        message: `和下一条时间重叠 ${(c.end - next.start).toFixed(1)} 秒`
      })
    const n = zhLength(c.zh)
    if (n === 0) add(c.id, { kind: 'empty', message: '中文为空' })
    else if (n > opts.maxChars)
      add(c.id, { kind: 'chars', message: `${n} 个字，超过上限 ${opts.maxChars}` })
  }
  return out
}

// ---------- 查询 ----------

/** 按开始时间排序（稳定） */
export function sortCues(cues: Cue[]): Cue[] {
  return cues
    .map((c, i) => [c, i] as const)
    .sort((a, b) => a[0].start - b[0].start || a[1] - b[1])
    .map(([c]) => c)
}

/** 第一个 start > t 的下标（cues 已按 start 排序） */
export function upperBound(cues: Cue[], t: number): number {
  let lo = 0
  let hi = cues.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (cues[mid].start <= t) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** 时间点 t 正在显示的字幕下标；没有返回 -1。重叠时取开始得最晚的那条 */
export function cueIndexAt(cues: Cue[], t: number): number {
  const ub = upperBound(cues, t)
  // 往前看几条就够了：只有重叠的字幕才可能「开始得早、结束得晚」
  for (let i = ub - 1; i >= 0 && i >= ub - 8; i--) {
    if (t < cues[i].end) return i
  }
  return -1
}

/** 时间点 t 附近的字幕：正在显示的，或者 t 之前最近的一条 */
export function cueIndexNear(cues: Cue[], t: number): number {
  const i = cueIndexAt(cues, t)
  if (i >= 0) return i
  return Math.max(0, upperBound(cues, t) - 1)
}

// ---------- 编辑操作（纯函数，返回新数组；没改动的 cue 对象原样复用） ----------

let idCounter = 0
export function newCueId(): string {
  idCounter = (idCounter + 1) % 1e6
  return `c${Date.now().toString(36)}${idCounter.toString(36)}${Math.random().toString(36).slice(2, 5)}`
}

function mark(c: Cue, field: 'time' | 'en' | 'zh'): Cue['edited'] {
  return { ...c.edited, [field]: true }
}

export function setText(cues: Cue[], id: string, field: 'en' | 'zh', value: string): Cue[] {
  return cues.map((c) =>
    c.id === id && c[field] !== value ? { ...c, [field]: value, edited: mark(c, field) } : c
  )
}

/** 改时间后重新排序 */
export function setTimes(
  cues: Cue[],
  changes: { id: string; start?: number; end?: number }[]
): Cue[] {
  const byId = new Map(changes.map((ch) => [ch.id, ch]))
  const next = cues.map((c) => {
    const ch = byId.get(c.id)
    if (!ch) return c
    const start = round3(Math.max(0, ch.start ?? c.start))
    const end = round3(Math.max(0, ch.end ?? c.end))
    if (start === c.start && end === c.end) return c
    return { ...c, start, end, edited: mark(c, 'time') }
  })
  return sortCues(next)
}

/** 所有选中的行一起平移 / 调整开始或结束 */
export function nudge(
  cues: Cue[],
  ids: Iterable<string>,
  edge: 'start' | 'end' | 'both',
  delta: number
): Cue[] {
  const set = new Set(ids)
  return setTimes(
    cues,
    cues
      .filter((c) => set.has(c.id))
      .map((c) => ({
        id: c.id,
        start: edge === 'end' ? undefined : c.start + delta,
        end: edge === 'start' ? undefined : c.end + delta
      }))
  )
}

/** 在 t 处插入一条空白字幕；返回新数组和新 id */
export function insertAt(
  cues: Cue[],
  t: number,
  duration: number,
  limit = Infinity
): { cues: Cue[]; id: string } {
  const sorted = sortCues(cues)
  const nextIdx = upperBound(sorted, t)
  const next = sorted[nextIdx]
  // 不和下一条重叠；太挤就至少留 1 秒
  let end = Math.min(t + duration, limit)
  if (next && next.start > t + 1) end = Math.min(end, next.start)
  const id = newCueId()
  const cue: Cue = { id, start: round3(t), end: round3(Math.max(end, t + 0.5)), en: '', zh: '' }
  return { cues: sortCues([...sorted, cue]), id }
}

export function removeCues(cues: Cue[], ids: Iterable<string>): Cue[] {
  const set = new Set(ids)
  return cues.filter((c) => !set.has(c.id))
}

/** 拼接字幕文字：英文用空格；中文如果前一段已经以标点结尾就直接接，否则用空格隔开 */
function joinZh(parts: string[]): string {
  return parts
    .map((s) => s.trim())
    .filter(Boolean)
    .reduce(
      (acc, s) => (!acc ? s : /[，。！？、；：,.!?;:…]$/.test(acc) ? acc + s : `${acc} ${s}`),
      ''
    )
}

/** 合并相邻的几条（ids 至少两条）；返回新数组和合并后的 id */
export function mergeCues(cues: Cue[], ids: Iterable<string>): { cues: Cue[]; id: string } | null {
  const set = new Set(ids)
  const idx = cues.map((c, i) => (set.has(c.id) ? i : -1)).filter((i) => i >= 0)
  if (idx.length < 2) return null
  // 只合并连续的一段
  for (let k = 1; k < idx.length; k++) if (idx[k] !== idx[k - 1] + 1) return null
  const group = idx.map((i) => cues[i])
  const first = group[0]
  const froms = group.map((c) => c.from)
  const tos = group.map((c) => c.to)
  const allWords = froms.every((f) => f !== undefined) && tos.every((t) => t !== undefined)
  const merged: Cue = {
    id: first.id,
    start: Math.min(...group.map((c) => c.start)),
    end: Math.max(...group.map((c) => c.end)),
    en: group
      .map((c) => c.en.trim())
      .filter(Boolean)
      .join(' '),
    zh: joinZh(group.map((c) => c.zh)),
    ...(allWords
      ? { from: Math.min(...(froms as number[])), to: Math.max(...(tos as number[])) }
      : {})
  }
  const edited = group.reduce<NonNullable<Cue['edited']>>(
    (acc, c) => ({
      time: acc.time || c.edited?.time,
      en: acc.en || c.edited?.en,
      zh: acc.zh || c.edited?.zh
    }),
    {}
  )
  if (edited.time || edited.en || edited.zh) merged.edited = stripFalse(edited)
  const next = [...cues]
  next.splice(idx[0], idx.length, merged)
  return { cues: next, id: merged.id }
}

function stripFalse(e: NonNullable<Cue['edited']>): Cue['edited'] {
  const out: NonNullable<Cue['edited']> = {}
  if (e.time) out.time = true
  if (e.en) out.en = true
  if (e.zh) out.zh = true
  return out
}

/**
 * 拆分一条字幕（§4.4）。
 * - zhAt：中文从第几个字符断开；不给就按时间比例找最近的标点或字符边界
 * - at：在哪个时间点断开；不给就按中文字数比例
 * 英文：有逐词时间戳就按断点时间找最近的词边界，否则按比例断在空格处。
 */
export function splitCue(
  cues: Cue[],
  id: string,
  opts: { zhAt?: number; at?: number },
  words?: Word[] | null
): { cues: Cue[]; ids: [string, string] } | null {
  const i = cues.findIndex((c) => c.id === id)
  if (i < 0) return null
  const c = cues[i]
  const dur = c.end - c.start
  if (dur <= 0.2) return null
  const zhChars = [...c.zh]

  let at = opts.at
  let zhAt = opts.zhAt
  if (zhAt === undefined) {
    const ratio = at !== undefined ? (at - c.start) / dur : 0.5
    zhAt = nearestBreak(c.zh, Math.round(zhChars.length * ratio))
  }
  zhAt = Math.max(0, Math.min(zhChars.length, zhAt))
  if (at === undefined || at <= c.start + 0.1 || at >= c.end - 0.1) {
    const ratio = zhChars.length > 0 ? zhAt / zhChars.length : 0.5
    at = c.start + dur * Math.min(0.9, Math.max(0.1, ratio))
  }
  at = round3(at)

  const zhA = zhChars.slice(0, zhAt).join('').trim()
  const zhB = zhChars.slice(zhAt).join('').trim()

  let enA: string
  let enB: string
  let wordsA: { from: number; to: number } | undefined
  let wordsB: { from: number; to: number } | undefined
  if (c.from !== undefined && c.to !== undefined && words && c.to > c.from) {
    // 断在 at 之后第一个开始的词前面
    let k = c.from + 1
    while (k <= c.to && (words[k]?.start ?? Infinity) < at) k++
    k = Math.min(Math.max(k, c.from + 1), c.to)
    wordsA = { from: c.from, to: k - 1 }
    wordsB = { from: k, to: c.to }
    enA = joinWords(words, c.from, k - 1)
    enB = joinWords(words, k, c.to)
    // 英文被手动改过的话，以手动的为准，按比例切
    if (c.edited?.en) [enA, enB] = splitByRatio(c.en, (at - c.start) / dur)
  } else {
    ;[enA, enB] = splitByRatio(c.en, (at - c.start) / dur)
  }

  const a: Cue = { ...c, end: at, en: enA, zh: zhA, ...wordsA }
  const b: Cue = { ...c, id: newCueId(), start: at, en: enB, zh: zhB, ...wordsB }
  if (!wordsA) {
    delete a.from
    delete a.to
    delete b.from
    delete b.to
  }
  const next = [...cues]
  next.splice(i, 1, a, b)
  return { cues: next, ids: [a.id, b.id] }
}

function joinWords(words: Word[], from: number, to: number): string {
  return words
    .slice(from, to + 1)
    .map((w) => w.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 在 pos 附近（±4 个字）找一个标点后面的位置；找不到就用 pos */
function nearestBreak(s: string, pos: number): number {
  const chars = [...s]
  for (let d = 0; d <= 4; d++) {
    for (const p of [pos + d, pos - d]) {
      if (p > 0 && p < chars.length && /[，。！？、；：,.!?;:… ]/.test(chars[p - 1])) return p
    }
  }
  return pos
}

function splitByRatio(s: string, ratio: number): [string, string] {
  const words = s.trim().split(/\s+/).filter(Boolean)
  if (words.length < 2) return [s.trim(), '']
  const k = Math.min(words.length - 1, Math.max(1, Math.round(words.length * ratio)))
  return [words.slice(0, k).join(' '), words.slice(k).join(' ')]
}

// ---------- 查找替换 ----------

export interface FindOptions {
  query: string
  regex: boolean
  caseSensitive: boolean
}

/** 构造正则；表达式不合法时返回错误信息 */
export function buildMatcher(opts: FindOptions): RegExp | string | null {
  if (!opts.query) return null
  try {
    const src = opts.regex ? opts.query : opts.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(src, opts.caseSensitive ? 'gu' : 'giu')
  } catch (e) {
    return e instanceof Error ? e.message : '正则表达式不合法'
  }
}

/** 英文或中文命中的行 */
export function findCues(cues: Cue[], re: RegExp | null): Set<string> {
  const out = new Set<string>()
  if (!re) return out
  const r = new RegExp(re)
  for (const c of cues) {
    r.lastIndex = 0
    const zh = r.test(c.zh)
    r.lastIndex = 0
    if (zh || r.test(c.en)) out.add(c.id)
  }
  return out
}

export interface ReplaceHit {
  id: string
  before: string
  after: string
}

/** 预览中文列的替换结果，只返回有变化的行 */
export function previewReplace(cues: Cue[], re: RegExp, replacement: string): ReplaceHit[] {
  const hits: ReplaceHit[] = []
  for (const c of cues) {
    re.lastIndex = 0
    if (!re.test(c.zh)) continue
    re.lastIndex = 0
    const after = c.zh.replace(re, replacement)
    if (after !== c.zh) hits.push({ id: c.id, before: c.zh, after })
  }
  return hits
}

export function applyReplace(cues: Cue[], hits: ReplaceHit[]): Cue[] {
  const byId = new Map(hits.map((h) => [h.id, h.after]))
  return cues.map((c) => {
    const after = byId.get(c.id)
    return after === undefined || after === c.zh ? c : { ...c, zh: after, edited: mark(c, 'zh') }
  })
}

// ---------- 翻译（M3） ----------

/** subtitles/words.json：去重后的逐词序列 */
export interface WordsFile {
  version: 1
  /** auto：自动字幕，有逐词时间戳；manual：人工字幕，按 cue 粒度（一整个 cue 当成一个「词」） */
  kind: 'auto' | 'manual'
  words: Word[]
}

/** subtitles/current.json */
export interface CuesFile {
  version: 1
  cues: Cue[]
}

export interface GlossaryEntry {
  en: string
  zh: string
  note?: string
}

export interface LlmTestResult {
  ok: boolean
  /** 模型能不能调用工具（字幕助手需要） */
  toolCalling: boolean
  latencyMs?: number
  message: string
}

/** 某个工作区翻译步骤的概况，给界面显示用 */
export interface TranslateOverview {
  /** 有没有找到 source/subs.en.vtt */
  hasVtt: boolean
  kind?: WordsFile['kind']
  wordCount?: number
  /** 已完成 / 总批次（有中间进度时） */
  batchesDone?: number
  batchesTotal?: number
  /** current.json 是否存在 */
  hasCues: boolean
  cueCount?: number
}

/** 翻译结果页的校验提示（不阻止保存，只标黄） */
export type CueWarning = 'tooLong' | 'tooLongDuration' | 'tooShort' | 'overlap' | 'emptyZh'

export function cueWarnings(
  cue: Cue,
  next: Cue | undefined,
  s: { maxChars: number; maxDuration: number }
): CueWarning[] {
  const w: CueWarning[] = []
  if (!cue.zh.trim()) w.push('emptyZh')
  if ([...cue.zh].length > s.maxChars) w.push('tooLong')
  const dur = cue.end - cue.start
  if (dur > s.maxDuration + 0.5) w.push('tooLongDuration')
  if (dur < 0.3) w.push('tooShort')
  if (next && next.start < cue.end - 0.001) w.push('overlap')
  return w
}
