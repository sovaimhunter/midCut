import { REFERENCE_HEIGHT, type SubtitleStylePreset } from './styles'
import type { Cue, Word } from './subtitle'

export interface SubtitleLine {
  start: number
  end: number
  text: string
  /** 单个字形也过宽时的横向缩放比例 */
  scaleX: number
}

const graphemes = new Intl.Segmenter('zh', { granularity: 'grapheme' })
const words = new Intl.Segmenter('zh', { granularity: 'word' })
const closing = /^[，。！？；：、）》」』】〕〉,.!?;:%)\]]/u
const opening = /[（《「『【〔〈([]$/u

export const SUBTITLE_SIDE_MARGIN = 0.05

function splitText(text: string, width: number, measure: (text: string) => number): string[] {
  if (measure(text) <= width) return [text]

  const parts = [...graphemes.segment(text)]
  const wordEnds = new Set(
    [...words.segment(text)].map(({ index, segment }) => index + segment.length)
  )
  const lines: string[] = []
  let start = 0
  const slice = (from: number, to: number): string =>
    text.slice(parts[from].index, parts[to]?.index).trim()

  while (start < parts.length) {
    // 至少放入一个完整字形，极窄画面下由渲染器横向缩放。
    let fit = start + 1
    while (fit < parts.length && measure(slice(start, fit + 1)) <= width) fit++
    let end = fit
    if (fit < parts.length) {
      const minimum = start + Math.ceil((fit - start) * 0.55)
      let bestScore = -Infinity
      for (let i = fit; i >= minimum; i--) {
        const left = slice(start, i)
        const right = parts[i].segment
        if (closing.test(right) || opening.test(left)) continue

        const boundary = parts[i].index
        const natural = /[。！？；，、,.!?;:]$/u.test(left) ? 3 : wordEnds.has(boundary) ? 1 : 0
        // 最后一行太短时，尽量把前后两行分得接近一些。
        const remaining = parts.length - i
        const shortTail = remaining < Math.ceil((i - start) / 3)
        const score = natural - (fit - i) / (fit - start) - (shortTail ? 4 : 0)
        if (score > bestScore) {
          bestScore = score
          end = i
        }
      }
    }
    lines.push(slice(start, end))
    start = end
    while (start < parts.length && /^\s+$/u.test(parts[start].segment)) start++
  }
  return lines
}

function cueLines(
  cue: Cue,
  width: number,
  measure: (text: string) => number,
  pauses: readonly number[]
): SubtitleLine[] {
  const texts = cue.zh
    .split(/\r\n|[\r\n\u2028\u2029]/u)
    .map((text) => text.replace(/\s+/gu, ' ').trim())
    .filter(Boolean)
    .flatMap((text) => splitText(text, width, measure))

  const weights = texts.map((text) => [...graphemes.segment(text.replace(/\s/gu, ''))].length)
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  const duration = cue.end - cue.start
  const minSpan = Math.min(0.35, duration / texts.length / 2)
  let consumed = 0
  let start = cue.start
  return texts.map((text, index) => {
    consumed += weights[index]
    const remaining = texts.length - index - 1
    let end = cue.end
    if (remaining) {
      const earliest = start + minSpan
      const latest = cue.end - remaining * minSpan
      end = Math.max(earliest, Math.min(latest, cue.start + (duration * consumed) / total))
      let distance = Math.min(0.35, duration / texts.length / 4)
      const target = end
      for (const pause of pauses) {
        const delta = Math.abs(pause - target)
        if (pause >= earliest && pause <= latest && delta < distance) {
          distance = delta
          end = pause
        }
      }
    }
    const line = { start, end, text, scaleX: Math.min(1, width / Math.max(width, measure(text))) }
    start = end
    return line
  })
}

/**
 * 生成显示用时间轴。原字幕保留在编辑器中。重叠时沿用预览规则，
 * 优先显示起始时间较晚的原字幕，结束后恢复仍有效的上一条。
 */
export function layoutSubtitleLines(
  cues: readonly Cue[],
  sourceWords: readonly Word[],
  width: number,
  height: number,
  preset: SubtitleStylePreset,
  measure: (text: string) => number
): SubtitleLine[] {
  const decoration = (preset.outline * 2 + preset.shadow) * (height / REFERENCE_HEIGHT)
  const available = Math.max(1, width * (1 - SUBTITLE_SIDE_MARGIN * 2) - decoration)
  const sorted = cues
    .filter((cue) => cue.end > cue.start && cue.zh.trim())
    .sort((a, b) => a.start - b.start)
  const pauses = sourceWords.flatMap((word, i) =>
    i > 0 && word.start - sourceWords[i - 1].end >= 0.12 ? [word] : []
  )
  const edges = sorted.flatMap((cue, priority) => {
    const from = cue.from
    const to = cue.to
    const cuePauses =
      from !== undefined && to !== undefined
        ? pauses.filter((word) => word.i > from && word.i <= to).map((word) => word.start)
        : []
    return cueLines(cue, available, measure, cuePauses).flatMap((line) => [
      { time: line.start, priority, line },
      { time: line.end, priority, line: null }
    ])
  })
  edges.sort((a, b) => a.time - b.time)
  const active = new Map<number, SubtitleLine>()
  const result: SubtitleLine[] = []
  let previous: SubtitleLine | undefined
  let i = 0
  while (i < edges.length) {
    const time = edges[i].time
    while (i < edges.length && edges[i].time === time) {
      const { priority, line } = edges[i++]
      if (line) active.set(priority, line)
      else active.delete(priority)
    }
    const line = active.get(Math.max(...active.keys()))
    const end = edges[i]?.time ?? time
    if (!line || end <= time) continue
    const last = result[result.length - 1]
    if (line === previous && last?.end === time) last.end = end
    else result.push({ ...line, start: time, end })
    previous = line
  }
  return result
}
