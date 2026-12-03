/**
 * 字幕编辑的各种操作，工具栏按钮和快捷键共用。
 * 都是「读当前状态 → 用 @shared/subtitle 的纯函数算出新数组 → commit」。
 */
import {
  cueIndexAt,
  insertAt,
  mergeCues,
  nudge,
  removeCues,
  setText,
  setTimes,
  splitCue
} from '@shared/subtitle'
import { player, usePlayer } from '@renderer/stores/player'
import { targetIds, useEditor } from '@renderer/stores/subtitleEditor'

const ed = (): ReturnType<typeof useEditor.getState> => useEditor.getState()

export const NUDGE_STEP = 0.1

/** 键盘 ↑↓ 切换行；extend = Shift 多选 */
export function moveActive(delta: number, extend = false): void {
  const { cues, active, selected } = ed()
  if (cues.length === 0) return
  let idx = active ? cues.findIndex((c) => c.id === active) : -1
  if (idx < 0) {
    const t = usePlayer.getState().time
    idx = Math.max(0, cueIndexAt(cues, t))
  } else {
    idx = Math.max(0, Math.min(cues.length - 1, idx + delta))
  }
  const id = cues[idx].id
  if (extend) {
    const next = new Set(selected)
    if (active) next.add(active)
    next.add(id)
    ed().select([...next], id)
  } else {
    ed().select([id], id)
  }
  if (!usePlayer.getState().playing) player.seek(cues[idx].start)
}

/** 点击某一行：普通点击单选并跳转；Shift 连选；Cmd 加选 */
export function clickRow(id: string, mods: { shift: boolean; meta: boolean }): void {
  const { cues, active, selected } = ed()
  if (mods.shift && active) {
    const a = cues.findIndex((c) => c.id === active)
    const b = cues.findIndex((c) => c.id === id)
    const [lo, hi] = a < b ? [a, b] : [b, a]
    ed().select(
      cues.slice(lo, hi + 1).map((c) => c.id),
      active
    )
    return
  }
  if (mods.meta) {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    ed().select([...next], id)
    return
  }
  ed().select([id], id)
  const cue = cues.find((c) => c.id === id)
  if (cue) player.seek(cue.start)
}

export function editText(id: string, field: 'en' | 'zh', value: string): void {
  const cues = ed().cues
  const next = setText(cues, id, field, value.replace(/\s*\n\s*/g, ' ').trim())
  if (next.some((c, i) => c !== cues[i]))
    ed().commit(next, field === 'zh' ? '修改中文' : '修改英文')
}

export function editTime(id: string, edge: 'start' | 'end', value: number): void {
  const cues = ed().cues
  const next = setTimes(cues, [{ id, [edge]: value }])
  if (next.some((c, i) => c !== cues[i])) ed().commit(next, '修改时间')
}

export function setTimeRange(id: string, start: number, end: number, label = '修改时间'): void {
  const cues = ed().cues
  const next = setTimes(cues, [{ id, start, end }])
  if (next.some((c, i) => c !== cues[i])) ed().commit(next, label)
}

/** 当前操作对象；没选中任何行时用正在播放的那条 */
function targets(): string[] {
  const ids = targetIds()
  if (ids.length) return ids
  const { cues } = ed()
  const i = cueIndexAt(cues, usePlayer.getState().time)
  return i >= 0 ? [cues[i].id] : []
}

export function nudgeSelected(edge: 'start' | 'end' | 'both', delta: number): void {
  const ids = targets()
  if (!ids.length) return
  ed().commit(nudge(ed().cues, ids, edge, delta), '微调时间')
}

/** 用当前播放位置作为开始 / 结束 */
export function setEdgeToPlayhead(edge: 'start' | 'end'): void {
  const ids = targetIds()
  if (ids.length !== 1) return
  editTime(ids[0], edge, player.now())
}

export function insertAtPlayhead(): string | null {
  const t = player.now()
  const { cues, commit } = ed()
  const r = insertAt(cues, t, 2, usePlayer.getState().duration || Infinity)
  commit(r.cues, '新增字幕', [r.id])
  ed().setEditing({ id: r.id, field: 'zh' })
  return r.id
}

export function deleteSelected(): void {
  const ids = targetIds()
  if (!ids.length) return
  const { cues } = ed()
  const firstIdx = cues.findIndex((c) => c.id === ids[0])
  const next = removeCues(cues, ids)
  const after = next[Math.min(firstIdx, next.length - 1)]
  ed().commit(next, ids.length > 1 ? `删除 ${ids.length} 条` : '删除字幕', after ? [after.id] : [])
}

export function mergeSelected(): string | null {
  const ids = targetIds()
  if (ids.length < 2) return '先选中相邻的两行或多行（Shift + 点击）'
  const r = mergeCues(ed().cues, ids)
  if (!r) return '只能合并相邻的行'
  ed().commit(r.cues, '合并', [r.id])
  return null
}

/**
 * 拆分：zhAt 给了就按光标位置拆中文；时间优先用播放头（落在这条里面时），否则按字数比例。
 */
export function splitAt(id: string, zhAt?: number): string | null {
  const { cues, words } = ed()
  const cue = cues.find((c) => c.id === id)
  if (!cue) return null
  const t = player.now()
  // 播放头离两端太近（比如刚点了这一行、跳到了开头）就不算，改按字数比例
  const at = t > cue.start + 0.3 && t < cue.end - 0.3 ? t : undefined
  const r = splitCue(cues, id, { zhAt, at }, words)
  if (!r) return '这条太短，不能拆分'
  ed().commit(r.cues, '拆分', [r.ids[1]])
  return null
}

export function splitSelected(): string | null {
  const ids = targets()
  if (ids.length !== 1) return '先选中要拆分的一行'
  return splitAt(ids[0])
}

/** 跳到下一条（dir=1）/ 上一条（dir=-1）有提示的字幕 */
export function jumpToIssue(issueIds: Set<string>, dir: 1 | -1): void {
  const { cues, active } = ed()
  if (!issueIds.size) return
  const start = active ? cues.findIndex((c) => c.id === active) : -1
  for (let k = 1; k <= cues.length; k++) {
    const i = (((start + dir * k) % cues.length) + cues.length) % cues.length
    if (issueIds.has(cues[i].id)) {
      ed().select([cues[i].id], cues[i].id)
      player.seek(cues[i].start)
      return
    }
  }
}

export function selectAll(): void {
  const { cues } = ed()
  ed().select(
    cues.map((c) => c.id),
    ed().active
  )
}
