import { create } from 'zustand'
import type {
  AgentEvent,
  Changeset,
  ChatMessage,
  Cue,
  HistoryIndex,
  SubtitleUpdate
} from '@shared/subtitle'

/**
 * 当前打开的字幕工作区（方案 §5.1：一个工作区一份 store）。
 * 数据的真相源在主进程，这里只是镜像 + 界面状态（选中、播放位置、对话流）。
 */
interface SubtitleState {
  workspaceId: string | null
  title: string
  cues: Cue[]
  history: HistoryIndex | null
  changeset: Changeset | null
  messages: ChatMessage[]
  agentRunning: boolean
  loading: boolean
  error: string | null

  /** 选中的行（暂存视图里的 id） */
  selected: string[]
  /** 选区锚点，Shift 多选用 */
  anchor: string | null
  /** 播放位置（秒）；M4 接入视频后由 <video> 驱动 */
  playhead: number | null

  open(id: string): Promise<void>
  close(): void
  select(id: string, mode?: 'single' | 'toggle' | 'range', order?: string[]): void
  setSelected(ids: string[]): void
  setPlayhead(t: number | null): void
  /** 页面顶部的一条提示（出错、冲突等），几秒后消失 */
  notice: string | null
  notify(msg: string | null): void
}

export const useSubtitle = create<SubtitleState>((set, get) => ({
  workspaceId: null,
  title: '',
  cues: [],
  history: null,
  changeset: null,
  messages: [],
  agentRunning: false,
  loading: false,
  error: null,
  selected: [],
  anchor: null,
  playhead: null,

  open: async (id) => {
    set({ workspaceId: id, loading: true, error: null, selected: [], anchor: null, playhead: null })
    try {
      const snap = await window.api.subtitles.open(id)
      if (get().workspaceId !== id) return
      set({
        title: snap.title,
        cues: snap.cues,
        history: snap.history,
        changeset: snap.changeset,
        messages: snap.chat.messages,
        agentRunning: snap.agentRunning,
        loading: false
      })
    } catch (err) {
      set({ loading: false, error: err instanceof Error ? err.message : String(err) })
    }
  },

  close: () =>
    set({
      workspaceId: null,
      cues: [],
      history: null,
      changeset: null,
      messages: [],
      selected: []
    }),

  select: (id, mode = 'single', order = []) => {
    const { selected, anchor } = get()
    if (mode === 'toggle') {
      set({
        selected: selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id],
        anchor: id
      })
    } else if (mode === 'range' && anchor && order.length) {
      const a = order.indexOf(anchor)
      const b = order.indexOf(id)
      if (a < 0 || b < 0) return set({ selected: [id], anchor: id })
      set({ selected: order.slice(Math.min(a, b), Math.max(a, b) + 1) })
    } else {
      set({ selected: [id], anchor: id })
    }
  },

  setSelected: (ids) => set({ selected: ids, anchor: ids[ids.length - 1] ?? null }),
  setPlayhead: (t) => set({ playhead: t }),
  notice: null,
  notify: (msg) => set({ notice: msg })
}))

function errMsg(err: unknown): string {
  const m = err instanceof Error ? err.message : String(err)
  // ipcRenderer.invoke 的报错带一段前缀
  return m.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

/** 接受 / 拒绝修改；ids 为空 = 全部 */
export async function decideChanges(
  decision: 'accept' | 'reject',
  ids?: string[],
  force = false
): Promise<void> {
  const { workspaceId, notify } = useSubtitle.getState()
  if (!workspaceId) return
  try {
    const { conflicts } = await window.api.subtitles.decide(workspaceId, decision, ids, force)
    if (conflicts > 0) notify(`${conflicts} 处修改和你的手动编辑冲突，没有接受，请逐条处理`)
  } catch (err) {
    notify(errMsg(err))
  }
}

/** 调主进程，出错时显示提示 */
export async function guarded<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn()
  } catch (err) {
    useSubtitle.getState().notify(errMsg(err))
    return undefined
  }
}

function applyUpdate(u: SubtitleUpdate): void {
  const s = useSubtitle.getState()
  if (u.workspaceId !== s.workspaceId) return
  useSubtitle.setState({
    ...(u.cues ? { cues: u.cues } : {}),
    ...(u.history ? { history: u.history } : {}),
    ...(u.changeset !== undefined ? { changeset: u.changeset } : {})
  })
}

function applyAgentEvent(e: AgentEvent): void {
  const s = useSubtitle.getState()
  if (e.workspaceId !== s.workspaceId) return
  const patch = (id: string, fn: (m: ChatMessage) => ChatMessage): ChatMessage[] =>
    s.messages.map((m) => (m.id === id ? fn(m) : m))

  switch (e.type) {
    case 'start':
      useSubtitle.setState({
        messages: s.messages.some((m) => m.id === e.message.id)
          ? s.messages
          : [...s.messages, e.message],
        agentRunning: true
      })
      break
    case 'text':
      useSubtitle.setState({
        messages: patch(e.messageId, (m) => ({ ...m, text: m.text + e.delta }))
      })
      break
    case 'tool':
      useSubtitle.setState({
        messages: patch(e.messageId, (m) => {
          const tools = m.tools ?? []
          const exists = tools.some((t) => t.id === e.tool.id)
          return {
            ...m,
            tools: exists ? tools.map((t) => (t.id === e.tool.id ? e.tool : t)) : [...tools, e.tool]
          }
        })
      })
      break
    case 'changeset':
      useSubtitle.setState({ changeset: e.changeset })
      break
    case 'done':
      useSubtitle.setState({ messages: patch(e.message.id, () => e.message), agentRunning: false })
      break
  }
}

/** 应用启动时调用一次 */
export function initSubtitleSync(): () => void {
  const off1 = window.api.subtitles.onUpdate(applyUpdate)
  const off2 = window.api.agent.onEvent(applyAgentEvent)
  return () => {
    off1()
    off2()
  }
}
