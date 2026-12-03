import { isCueChange, isOpen, type Changeset, type Cue, type CueChange } from '@shared/subtitle'

/** 表格里的一个块：普通行，或者一处待确认的修改 */
export type TableBlock =
  | { type: 'cue'; cue: Cue; row: number }
  | {
      type: 'change'
      change: CueChange
      /** current 里现在的样子（冲突时可能和 change.before 不一样） */
      current: Cue[]
      /** 暂存视图里的行号（after 第一行） */
      row: number
    }

/**
 * 把 current + 暂存区摊成表格要显示的块序列。
 * 修改块显示在 before 第一行原来的位置；行号按暂存视图（接受后的样子）编。
 * 返回 order：暂存视图里所有可选中行的 id，键盘上下移动、Shift 多选用。
 */
export function buildBlocks(
  cues: Cue[],
  changeset: Changeset | null
): { blocks: TableBlock[]; order: string[]; startOf: Map<string, number> } {
  const open = (changeset?.changes ?? []).filter(isCueChange).filter(isOpen)
  const byFirst = new Map<string, CueChange>()
  for (const ch of open) byFirst.set(ch.before[0].id, ch)

  const blocks: TableBlock[] = []
  const order: string[] = []
  const startOf = new Map<string, number>()
  let row = 1
  for (let i = 0; i < cues.length;) {
    const ch = byFirst.get(cues[i].id)
    if (ch) {
      const ids = new Set(ch.before.map((b) => b.id))
      let j = i
      while (j < cues.length && ids.has(cues[j].id)) j++
      const current = cues.slice(i, Math.max(j, i + 1))
      // 冲突时显示「你的版本」，接受前的可选行仍按 current 计
      const shown = ch.status === 'conflict' ? current : ch.after
      blocks.push({ type: 'change', change: ch, current, row })
      for (const c of shown) {
        order.push(c.id)
        startOf.set(c.id, c.start)
      }
      row += shown.length
      i = Math.max(j, i + 1)
    } else {
      blocks.push({ type: 'cue', cue: cues[i], row })
      order.push(cues[i].id)
      startOf.set(cues[i].id, cues[i].start)
      row++
      i++
    }
  }
  return { blocks, order, startOf }
}
