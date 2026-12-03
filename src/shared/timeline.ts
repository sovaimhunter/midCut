/**
 * 剪辑后的时间换算（方案 §7.4）。纯函数，主进程和渲染进程都能用。
 *
 * - 新时间 = 原时间 − 这个时间点之前所有删除区间的总长
 * - 完全落在删除区间里的字幕：丢掉
 * - 跨过删除区间边界的字幕：截到边界上
 */

export interface Range {
  start: number
  end: number
}

/** 短于这个长度的删除区间 / 保留片段 / 字幕都忽略（秒） */
export const MIN_SPAN = 0.05

/** 规整删除区间：限制在 [0, duration] 内，排序，合并重叠或相邻的，去掉太短的 */
export function normalizeCuts(cuts: readonly Range[], duration: number): Range[] {
  const sorted = cuts
    .map((c) => ({
      start: clamp(Math.min(c.start, c.end), 0, duration),
      end: clamp(Math.max(c.start, c.end), 0, duration)
    }))
    .filter((c) => c.end - c.start >= MIN_SPAN)
    .sort((a, b) => a.start - b.start)

  const out: Range[] = []
  for (const c of sorted) {
    const last = out[out.length - 1]
    if (last && c.start <= last.end + 1e-6) last.end = Math.max(last.end, c.end)
    else out.push({ ...c })
  }
  return out
}

/** 删除区间以外、要保留的片段（按时间顺序）。太短的碎片丢掉 */
export function keptSegments(cuts: readonly Range[], duration: number): Range[] {
  const norm = normalizeCuts(cuts, duration)
  const out: Range[] = []
  let t = 0
  for (const c of norm) {
    if (c.start - t >= MIN_SPAN) out.push({ start: t, end: c.start })
    t = c.end
  }
  if (duration - t >= MIN_SPAN) out.push({ start: t, end: duration })
  return out
}

/** 成片时长 */
export function outputDuration(cuts: readonly Range[], duration: number): number {
  return keptSegments(cuts, duration).reduce((sum, s) => sum + s.end - s.start, 0)
}

/**
 * 原片时间 → 成片时间。segments 是 keptSegments() 的结果。
 * 落在删除区间里的时间点映射到下一个保留片段的开头（也就是删除点）。
 */
export function mapTime(t: number, segments: readonly Range[]): number {
  let acc = 0
  for (const s of segments) {
    if (t < s.start) return acc
    if (t <= s.end) return acc + (t - s.start)
    acc += s.end - s.start
  }
  return acc
}

/**
 * 把字幕换算到成片时间轴。保留其他字段，只改 start / end。
 * 换算后太短（完全落在删除区间里）的字幕会被丢掉。
 */
export function remapCues<T extends Range>(
  cues: readonly T[],
  cuts: readonly Range[],
  duration: number,
  minSpan = MIN_SPAN
): T[] {
  const segments = keptSegments(cuts, duration)
  const out: T[] = []
  for (const cue of cues) {
    const start = mapTime(Math.max(0, cue.start), segments)
    const end = mapTime(Math.min(duration, cue.end), segments)
    if (end <= start || end - start < minSpan) continue
    out.push({ ...cue, start, end })
  }
  return out.sort((a, b) => a.start - b.start)
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}
