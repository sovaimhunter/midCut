/**
 * 字幕编辑器状态（方案 §4.4、§8.4）。同一时间只编辑一个工作区。
 *
 * - 每次编辑都是一次 commit：进撤销栈，然后自动保存到 current.json（短延迟合并）。
 * - 版本快照：连续的多次编辑合并成一个，停止编辑 3 秒后存一次。
 * - 撤销 / 重做按单次操作来；版本历史可以回到任意一个快照。
 */
import { create } from 'zustand'
import {
  versionLabel,
  type Cue,
  type VersionInfo,
  type VersionSource,
  type Word
} from '@shared/subtitle'

const SAVE_DELAY = 300
const SNAPSHOT_DELAY = 3000
const UNDO_LIMIT = 300

export type EditField = 'en' | 'zh' | 'start' | 'end'

export interface EditorState {
  wsId: string | null
  status: 'loading' | 'ready' | 'empty' | 'error'
  error?: string
  cues: Cue[]
  words: Word[] | null
  history: VersionInfo[]
  hasVtt: boolean

  /** 选中的行（多选） */
  selected: Set<string>
  /** 键盘焦点所在的行；Shift 多选以它为起点 */
  active: string | null
  editing: { id: string; field: EditField } | null

  undoStack: { cues: Cue[]; label: string }[]
  redoStack: { cues: Cue[]; label: string }[]
  saveState: 'saved' | 'pending' | 'saving' | 'error'

  load(wsId: string): Promise<void>
  /** 提交一次编辑；label 用于版本历史的说明（例如「修改中文」） */
  commit(next: Cue[], label: string, select?: string[]): void
  /**
   * 放进一份主进程已经保存好的字幕（例如接受了字幕助手的修改）：
   * 可以撤销，但不再触发保存和快照。
   */
  adopt(next: Cue[], label: string, version?: VersionInfo): void
  undo(): void
  redo(): void
  restore(version: number): Promise<void>
  select(ids: string[], active?: string | null): void
  setEditing(e: EditorState['editing']): void
  /** 立刻把没保存的内容写盘（切换工作区、离开页面前调用） */
  flush(): Promise<void>
}

let saveTimer: ReturnType<typeof setTimeout> | undefined
let snapTimer: ReturnType<typeof setTimeout> | undefined
/** 距离上次快照之间做过的操作，用来生成快照说明 */
let pendingOps = new Map<string, number>()

export const useEditor = create<EditorState>((set, get) => {
  const scheduleSave = (): void => {
    set({ saveState: 'pending' })
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => void doSave(), SAVE_DELAY)
  }

  const doSave = async (): Promise<void> => {
    clearTimeout(saveTimer)
    saveTimer = undefined
    const { wsId, cues } = get()
    if (!wsId) return
    set({ saveState: 'saving' })
    try {
      await window.api.subtitles.save(wsId, cues)
      // 保存期间又有新的编辑：保持 pending，等下一次保存
      if (get().cues === cues && get().wsId === wsId && !saveTimer) set({ saveState: 'saved' })
    } catch (err) {
      console.error('[subtitles] 保存失败', err)
      set({ saveState: 'error' })
    }
  }

  const scheduleSnapshot = (label: string): void => {
    pendingOps.set(label, (pendingOps.get(label) ?? 0) + 1)
    clearTimeout(snapTimer)
    snapTimer = setTimeout(() => void doSnapshot(), SNAPSHOT_DELAY)
  }

  const doSnapshot = async (source: VersionSource = 'manual', label?: string): Promise<void> => {
    clearTimeout(snapTimer)
    snapTimer = undefined
    const { wsId, cues } = get()
    if (!wsId || (pendingOps.size === 0 && !label)) return
    const text =
      label ??
      [...pendingOps]
        .map(([op, n]) => (n > 1 ? `${op} ×${n}` : op))
        .slice(0, 4)
        .join('、') + (pendingOps.size > 4 ? ' 等' : '')
    pendingOps = new Map()
    try {
      const meta = await window.api.subtitles.snapshot(wsId, cues, text, source)
      if (get().wsId === wsId) set((s) => ({ history: [...s.history, meta] }))
    } catch (err) {
      console.error('[subtitles] 快照失败', err)
    }
  }

  const reset = (): Partial<EditorState> => ({
    cues: [],
    words: null,
    history: [],
    hasVtt: false,
    selected: new Set(),
    active: null,
    editing: null,
    undoStack: [],
    redoStack: [],
    saveState: 'saved',
    error: undefined
  })

  return {
    wsId: null,
    status: 'loading',
    ...(reset() as Omit<EditorState, 'wsId' | 'status'>),

    async load(wsId) {
      await get().flush()
      set({ wsId, status: 'loading', ...reset() })
      try {
        const b = await window.api.subtitles.load(wsId)
        if (get().wsId !== wsId) return
        set({
          status: b.cues ? 'ready' : 'empty',
          cues: b.cues ?? [],
          words: b.words,
          history: b.history,
          hasVtt: b.hasVtt
        })
      } catch (err) {
        set({ status: 'error', error: err instanceof Error ? err.message : String(err) })
      }
    },

    commit(next, label, select) {
      const prev = get().cues
      if (next === prev) return
      set((s) => ({
        cues: next,
        undoStack: [...s.undoStack.slice(-UNDO_LIMIT + 1), { cues: prev, label }],
        redoStack: [],
        ...(select ? { selected: new Set(select), active: select[0] ?? s.active } : {})
      }))
      scheduleSave()
      scheduleSnapshot(label)
    },

    adopt(next, label, version) {
      const prev = get().cues
      set((s) => ({
        cues: next,
        status: 'ready',
        undoStack: [...s.undoStack.slice(-UNDO_LIMIT + 1), { cues: prev, label }],
        redoStack: [],
        editing: null,
        history: version ? [...s.history, version] : s.history
      }))
    },

    undo() {
      const { undoStack, cues } = get()
      const last = undoStack.at(-1)
      if (!last) return
      set((s) => ({
        cues: last.cues,
        undoStack: s.undoStack.slice(0, -1),
        redoStack: [...s.redoStack, { cues, label: last.label }],
        editing: null
      }))
      scheduleSave()
      scheduleSnapshot(`撤销${last.label}`)
    },

    redo() {
      const { redoStack, cues } = get()
      const last = redoStack.at(-1)
      if (!last) return
      set((s) => ({
        cues: last.cues,
        redoStack: s.redoStack.slice(0, -1),
        undoStack: [...s.undoStack, { cues, label: last.label }],
        editing: null
      }))
      scheduleSave()
      scheduleSnapshot(last.label)
    },

    async restore(version) {
      const { wsId } = get()
      if (!wsId) return
      // 先把还没存的编辑存成一个版本，恢复之后还能回来
      await doSnapshot()
      const cues = await window.api.subtitles.readSnapshot(wsId, version)
      const label = `回到 ${versionLabel(version)}`
      get().commit(cues, label)
      pendingOps = new Map()
      await doSave()
      await doSnapshot('restore', label)
    },

    select(ids, active) {
      set((s) => ({
        selected: new Set(ids),
        active: active === undefined ? (ids.at(-1) ?? s.active) : active
      }))
    },

    setEditing(editing) {
      set({ editing })
    },

    async flush() {
      if (saveTimer) await doSave()
      if (snapTimer) await doSnapshot()
    }
  }
})

/** 当前操作对象：选中的行；没有选中就是 active 行 */
export function targetIds(): string[] {
  const { selected, active, cues } = useEditor.getState()
  if (selected.size > 0) return cues.filter((c) => selected.has(c.id)).map((c) => c.id)
  return active ? [active] : []
}
