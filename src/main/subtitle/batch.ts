import { randomUUID } from 'crypto'
import { z } from 'zod'
import type { Cue, Word } from '@shared/subtitle'

/**
 * 翻译的纯逻辑部分（方案 §7.3）：分批、校验 LLM 输出、由词编号推出字幕。
 * 原则：LLM 只处理文字，不碰时间。
 */

export interface Batch {
  /** 这一批要翻译的词编号范围（闭区间） */
  start: number
  end: number
}

export interface Segment {
  from: number
  to: number
  zh: string
}

export const SegmentsSchema = z.object({
  segments: z.array(
    z.object({
      from: z.number().int(),
      to: z.number().int(),
      zh: z.string()
    })
  )
})

/** 一个「词」实际包含几个英文单词（人工字幕的词组会包含好几个） */
const weight = (w: Word): number => Math.max(1, w.text.split(' ').length)

const ENDS_SENTENCE = /[.!?…]["')\]]?$/

/**
 * 按大约 target 个英文单词分批。
 * 分界点选在 [0.8, 1.2] × target 的窗口里「最像句子结尾」的地方：
 * 有句末标点的优先，其次是后面停顿最长的词。避免把一句话切在两批中间。
 */
export function planBatches(words: Word[], target = 300): Batch[] {
  const batches: Batch[] = []
  const n = words.length
  let s = 0
  while (s < n) {
    // 剩下的不多了就一批做完
    let remaining = 0
    for (let k = s; k < n; k++) remaining += weight(words[k])
    if (remaining <= target * 1.3) {
      batches.push({ start: s, end: n - 1 })
      break
    }

    let acc = 0
    let best = -1
    let bestScore = -Infinity
    for (let k = s; k < n - 1; k++) {
      acc += weight(words[k])
      if (acc < target * 0.8) continue
      if (acc > target * 1.2) break
      const pause = words[k + 1].start - words[k].start
      const score = (ENDS_SENTENCE.test(words[k].text) ? 2 : 0) + Math.min(pause, 3)
      if (score > bestScore) {
        bestScore = score
        best = k
      }
    }
    if (best < 0) {
      // 单个词组就超过窗口（极少见）：至少前进一个
      best = s
      for (let k = s, a = 0; k < n - 1; k++) {
        a += weight(words[k])
        best = k
        if (a >= target) break
      }
    }
    batches.push({ start: s, end: best })
    s = best + 1
  }
  return batches
}

/** 把一批切成两半，分界点取中间附近停顿最长的地方（批次反复校验失败时用） */
export function splitBatch(words: Word[], b: Batch): [Batch, Batch] | null {
  const len = b.end - b.start + 1
  if (len < 2) return null
  const lo = b.start + Math.floor(len * 0.3)
  const hi = b.start + Math.ceil(len * 0.7) - 1
  let best = b.start + Math.floor(len / 2) - 1
  let bestPause = -1
  for (let k = Math.max(b.start, lo); k <= Math.min(b.end - 1, hi); k++) {
    const pause = words[k + 1].start - words[k].start + (ENDS_SENTENCE.test(words[k].text) ? 3 : 0)
    if (pause > bestPause) {
      bestPause = pause
      best = k
    }
  }
  return [
    { start: b.start, end: best },
    { start: best + 1, end: b.end }
  ]
}

/**
 * 校验一批的 segments：首尾相接、完整覆盖、不重叠、不遗漏。
 * 通过返回 null，否则返回给 LLM 看的错误说明（用于重试）。
 */
export function validateSegments(segments: Segment[], b: Batch): string | null {
  if (segments.length === 0) return 'segments 为空'
  if (segments[0].from !== b.start) {
    return `第一条的 from 应该是 ${b.start}，实际是 ${segments[0].from}`
  }
  for (let k = 0; k < segments.length; k++) {
    const seg = segments[k]
    if (seg.to < seg.from) return `第 ${k + 1} 条的 to (${seg.to}) 小于 from (${seg.from})`
    if (seg.from < b.start || seg.to > b.end) {
      return `第 ${k + 1} 条 (${seg.from}–${seg.to}) 超出了要翻译的范围 ${b.start}–${b.end}`
    }
    if (!seg.zh.trim()) return `第 ${k + 1} 条 (${seg.from}–${seg.to}) 的 zh 是空的`
    if (k > 0) {
      const prev = segments[k - 1]
      if (seg.from !== prev.to + 1) {
        return seg.from <= prev.to
          ? `第 ${k} 条 (${prev.from}–${prev.to}) 和第 ${k + 1} 条 (${seg.from}–${seg.to}) 重叠了`
          : `漏掉了词 ${prev.to + 1}–${seg.from - 1}（在第 ${k} 条和第 ${k + 1} 条之间）`
      }
    }
  }
  const last = segments[segments.length - 1]
  if (last.to !== b.end) return `最后一条的 to 应该是 ${b.end}，实际是 ${last.to}`
  return null
}

/** 从 LLM 的回复里取出 JSON（兼容 ```json 代码块和前后多余的文字） */
export function extractJson(text: string): unknown {
  let t = text.trim()
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/)
  if (fence) t = fence[1].trim()
  const a = t.indexOf('{')
  const b = t.lastIndexOf('}')
  if (a < 0 || b < a) throw new Error('回复里没有 JSON 对象')
  return JSON.parse(t.slice(a, b + 1))
}

/** 字幕的整理规则：去掉句末句号，首尾空白 */
export function tidyZh(zh: string): string {
  return zh
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[。．]+$/u, '')
}

/** 字幕的最短显示时长：太短的往后延，但不压到下一条 */
const MIN_CUE = 0.6

/** 由 segments 推出字幕：时间取词时间戳，英文由词拼出来 */
export function buildCues(words: Word[], segments: Segment[]): Cue[] {
  const cues: Cue[] = segments.map((seg) => ({
    id: randomUUID().slice(0, 8),
    from: seg.from,
    to: seg.to,
    start: words[seg.from].start,
    end: words[seg.to].end,
    en: words
      .slice(seg.from, seg.to + 1)
      .map((w) => w.text)
      .join(' '),
    zh: tidyZh(seg.zh)
  }))
  for (let k = 0; k < cues.length; k++) {
    const c = cues[k]
    const next = cues[k + 1]
    if (c.end - c.start < MIN_CUE) {
      c.end =
        Math.round((next ? Math.min(c.start + MIN_CUE, next.start) : c.start + MIN_CUE) * 1000) /
        1000
      if (c.end < c.start) c.end = c.start
    }
  }
  return cues
}
