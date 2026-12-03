import type { Word, WordsFile } from '@shared/subtitle'

/**
 * VTT → 逐词序列（方案 §7.2），纯函数，不碰文件。
 *
 * YouTube 自动字幕的两个特点：
 * 1. 滚动重复：每个 cue 都带着上一行的文字，中间还夹着 10ms 的「静止」cue，内容全是旧的。
 * 2. 逐词时间戳：新增的那一行形如 `word<00:01:02.340><c> next</c><00:01:02.700><c> one</c>`，
 *    第一个词没有内联时间戳，它的开始时间就是 cue 的开始时间。
 *
 * 处理方式：带内联时间戳的行一定是新内容；不带时间戳的行，如果和最近输出过的行一样就是重复，
 * 否则也当成新内容（比如只有一个词的行就没有内联时间戳）。
 *
 * 人工字幕没有内联时间戳，每个 cue 当成一个「词组」。
 */

interface RawCue {
  start: number
  end: number
  lines: string[]
}

const TIMING_RE =
  /^\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})\s+-->\s+((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})/
const INLINE_TS_RE = /<((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})>/g

/** `01:02:03.456` / `02:03.456` → 秒 */
export function parseTimestamp(ts: string): number {
  const parts = ts.replace(',', '.').split(':')
  let sec = 0
  for (const p of parts) sec = sec * 60 + Number(p)
  return Math.round(sec * 1000) / 1000
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  lrm: '',
  rlm: ''
}

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1))
      return Number.isFinite(code) ? String.fromCodePoint(code) : m
    }
    return ENTITIES[e.toLowerCase()] ?? m
  })
}

/** 去掉所有标签（<c>、<i>、<00:00:01.000> 等），解码实体，合并空白 */
export function plainText(line: string): string {
  return decodeEntities(line.replace(/<[^>]*>/g, ''))
    .replace(/\s+/g, ' ')
    .trim()
}

/** 不是说话内容的标记：[Music]、[Applause]、(laughs)、>> 换人符号 */
function cleanToken(token: string): string {
  return token.replace(/^>>+/, '').trim()
}

function isNoiseText(text: string): boolean {
  return /^[[(（][^\])）]*[\])）]$/.test(text.trim())
}

export function parseCues(vtt: string): RawCue[] {
  const lines = vtt.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)
  const cues: RawCue[] = []
  let cur: RawCue | null = null
  for (const line of lines) {
    const m = line.match(TIMING_RE)
    if (m) {
      cur = { start: parseTimestamp(m[1]), end: parseTimestamp(m[2]), lines: [] }
      cues.push(cur)
      continue
    }
    if (!cur) continue // 头部（WEBVTT / Kind / Language / STYLE / NOTE）
    // 真正的空行结束 cue；YouTube 的 cue 里经常有只含一个空格的行，跳过即可
    if (line === '') {
      cur = null
      continue
    }
    if (line.trim() === '') continue
    cur.lines.push(line)
  }
  return cues.filter((c) => c.lines.some((l) => plainText(l)))
}

function hasInlineTimestamps(line: string): boolean {
  INLINE_TS_RE.lastIndex = 0
  return INLINE_TS_RE.test(line)
}

interface Timed {
  text: string
  start: number
  /** 所在 cue 的结束时间，用来给词的结束时间设上限 */
  cueEnd: number
}

/** 带内联时间戳的一行 → 带开始时间的词 */
function wordsFromTimedLine(line: string, cue: RawCue): Timed[] {
  // 切成 [文本, 时间戳, 文本, 时间戳, 文本 …]
  const pieces = line.split(INLINE_TS_RE)
  const out: Timed[] = []
  const segs: { start: number; text: string }[] = []
  for (let k = 0; k < pieces.length; k += 2) {
    const start = k === 0 ? cue.start : parseTimestamp(pieces[k - 1])
    segs.push({ start, text: plainText(pieces[k]) })
  }
  segs.forEach((seg, idx) => {
    const tokens = seg.text.split(' ').map(cleanToken).filter(Boolean)
    if (tokens.length === 0) return
    // 一个时间戳后面偶尔跟着多个词：在到下一个时间戳之间均分
    const segEnd = idx + 1 < segs.length ? segs[idx + 1].start : cue.end
    const step = Math.max(0, segEnd - seg.start) / tokens.length
    tokens.forEach((t, j) => out.push({ text: t, start: seg.start + step * j, cueEnd: cue.end }))
  })
  return out
}

/** 不带时间戳的一行 → 在 cue 时长内均分 */
function wordsFromPlainLine(text: string, cue: RawCue): Timed[] {
  const tokens = text.split(' ').map(cleanToken).filter(Boolean)
  const step = Math.max(0, cue.end - cue.start) / Math.max(1, tokens.length)
  return tokens.map((t, j) => ({ text: t, start: cue.start + step * j, cueEnd: cue.end }))
}

const round = (n: number): number => Math.round(n * 1000) / 1000
/** 词的最短时长，防止 end <= start */
const MIN_WORD = 0.05

function finalize(timed: Timed[]): Word[] {
  const words: Word[] = []
  for (const t of timed) {
    if (isNoiseText(t.text)) continue
    words.push({ i: 0, text: t.text, start: t.start, end: t.cueEnd })
  }
  // 保证开始时间单调不减（重叠的 cue 偶尔会让时间倒退）
  for (let k = 1; k < words.length; k++) {
    if (words[k].start < words[k - 1].start) words[k].start = words[k - 1].start
  }
  for (let k = 0; k < words.length; k++) {
    const w = words[k]
    const next = words[k + 1]
    // end 取下一个词的 start，但不超过所在 cue 的结束（停顿时不会一直拖着）
    let end = next ? Math.min(next.start, w.end) : w.end
    if (end < w.start + MIN_WORD)
      end = next ? Math.max(next.start, w.start + MIN_WORD) : w.start + MIN_WORD
    w.i = k
    w.start = round(w.start)
    w.end = round(end)
  }
  return words
}

function parseAuto(cues: RawCue[]): Word[] {
  const timed: Timed[] = []
  // 最近输出过的两行（纯文本），用来识别滚动重复
  const recent: string[] = []
  const remember = (text: string): void => {
    recent.push(text)
    if (recent.length > 2) recent.shift()
  }

  for (const cue of cues) {
    for (const line of cue.lines) {
      const text = plainText(line)
      if (!text) continue
      if (hasInlineTimestamps(line)) {
        timed.push(...wordsFromTimedLine(line, cue))
        remember(text)
      } else if (!recent.includes(text)) {
        timed.push(...wordsFromPlainLine(text, cue))
        remember(text)
      }
    }
  }
  return finalize(timed)
}

function parseManual(cues: RawCue[]): Word[] {
  const timed: Timed[] = []
  let last = ''
  for (const cue of cues) {
    const text = cue.lines
      .map(plainText)
      .filter(Boolean)
      .join(' ')
      .replace(/^>>+\s*/, '')
      .replace(/\s>>+\s*/g, ' ')
      .trim()
    if (!text || text === last) continue
    last = text
    timed.push({ text, start: cue.start, cueEnd: cue.end })
  }
  // 人工字幕的 end 就用 cue 自己的结束时间，不往后延
  return finalize(timed)
}

export function vttToWords(vtt: string): WordsFile {
  const cues = parseCues(vtt)
  const auto = cues.some((c) => c.lines.some(hasInlineTimestamps))
  return {
    version: 1,
    kind: auto ? 'auto' : 'manual',
    words: auto ? parseAuto(cues) : parseManual(cues)
  }
}
