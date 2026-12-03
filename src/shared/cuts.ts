/**
 * 删除区间的纯函数（方案 §4.3、§7.4）。主进程和渲染进程共用，不能引用 Node / DOM。
 */
import type { Cut } from './project'

/** 短于这个长度（秒）的区间视为无效，直接丢掉 */
export const MIN_CUT = 0.1

/**
 * 整理删除区间：截到 [0, duration]、去掉太短的、按开始时间排序、重叠或相接的合并成一个。
 * 合并时保留先出现那一段的 id；只要有一段是手动的，合并结果就算手动的。
 */
export function normalizeCuts(cuts: Cut[], duration: number): Cut[] {
  const max = duration > 0 ? duration : Infinity
  const clamped = cuts
    .map((c) => {
      const a = clamp(Math.min(c.start, c.end), 0, max)
      const b = clamp(Math.max(c.start, c.end), 0, max)
      return { ...c, start: round3(a), end: round3(b) }
    })
    .filter((c) => c.end - c.start >= MIN_CUT)
    .sort((x, y) => x.start - y.start)

  const out: Cut[] = []
  for (const c of clamped) {
    const last = out[out.length - 1]
    if (last && c.start <= last.end) {
      last.end = Math.max(last.end, c.end)
      if (c.origin === 'manual') last.origin = 'manual'
      if (last.category !== c.category) last.category = undefined
    } else {
      out.push({ ...c })
    }
  }
  return out
}

/** 删掉的总时长（cuts 必须已整理过） */
export function totalCut(cuts: Cut[]): number {
  return cuts.reduce((sum, c) => sum + (c.end - c.start), 0)
}

/** 成片时长 */
export function finalDuration(duration: number, cuts: Cut[]): number {
  return Math.max(0, duration - totalCut(cuts))
}

/** 时间点 t 落在哪个删除区间里（左闭右开）；不在任何区间里返回 undefined */
export function cutAt(cuts: Cut[], t: number): Cut | undefined {
  return cuts.find((c) => t >= c.start && t < c.end)
}

/**
 * 原片时间 → 成片时间（方案 §7.4）：减去这个时间点之前所有删除区间的总长。
 * 落在删除区间里的点映射到区间起点（也就是成片里的剪辑点）。
 */
export function toFinalTime(cuts: Cut[], t: number): number {
  let removed = 0
  for (const c of cuts) {
    if (t <= c.start) break
    removed += Math.min(t, c.end) - c.start
  }
  return t - removed
}

/**
 * 把一段 [start, end] 换算到成片时间轴：
 * 完全落在删除区间里的返回 null；跨过删除区间边界的截到边界上。
 */
export function mapSpan(cuts: Cut[], start: number, end: number): [number, number] | null {
  const a = toFinalTime(cuts, start)
  const b = toFinalTime(cuts, end)
  return b - a > 0 ? [a, b] : null
}

/** 保留下来的片段（cut 的补集），导出时拼接用 */
export function keptSegments(cuts: Cut[], duration: number): [number, number][] {
  const out: [number, number][] = []
  let pos = 0
  for (const c of cuts) {
    if (c.start > pos) out.push([pos, c.start])
    pos = Math.max(pos, c.end)
  }
  if (duration > pos) out.push([pos, duration])
  return out
}

export function newCutId(): string {
  return globalThis.crypto.randomUUID().slice(0, 8)
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), hi)
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000
}

const CATEGORY_LABEL: Record<string, string> = {
  sponsor: '赞助广告',
  selfpromo: '自我推广',
  interaction: '求关注提醒'
}

/** 区间来源的说明文字，例如「SponsorBlock · 赞助广告」 */
export function cutLabel(c: Cut): string {
  if (c.origin === 'manual') return '手动'
  const cat = c.category ? (CATEGORY_LABEL[c.category] ?? c.category) : undefined
  return cat ? `SponsorBlock · ${cat}` : 'SponsorBlock'
}
