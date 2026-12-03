import { create } from 'zustand'
import type { AgentEvent, Changeset, ChatMessage } from '@shared/subtitle'
import { player } from '@renderer/stores/player'
import { targetIds, useEditor } from '@renderer/stores/subtitleEditor'

/**
 * 字幕助手（方案 §8）：对话记录和暂存区的镜像。真相源在主进程（agentStore / agent）。
 * 同一时间只对应一个工作区（④ 字幕页正在编辑的那个）。
 */
interface AgentState {
  workspaceId: string | null
  changeset: Changeset | null
  messages: ChatMessage[]
  running: boolean
  /** 加载失败的原因（例如还没有字幕） */
  error: string | null
  /** 一条临时提示（出错、冲突等），几秒后消失 */
  notice: string | null

  open(id: string): Promise<void>
  close(): void
  notify(msg: string | null): void
}

export const useAgent = create<AgentState>((set, get) => ({
  workspaceId: null,
  changeset: null,
  messages: [],
  running: false,
  error: null,
  notice: null,

  open: async (id) => {
    set({ workspaceId: id, changeset: null, messages: [], running: false, error: null })
    try {
      const snap = await window.api.agent.open(id)
      if (get().workspaceId !== id) return
      set({ changeset: snap.changeset, messages: snap.chat.messages, running: snap.running })
    } catch (err) {
      if (get().workspaceId === id) set({ error: errMsg(err) })
    }
  },

  close: () => set({ workspaceId: null, changeset: null, messages: [], running: false }),
  notify: (msg) => set({ notice: msg })
}))

function errMsg(err: unknown): string {
  const m = err instanceof Error ? err.message : String(err)
  // ipcRenderer.invoke 的报错带一段前缀
  return m.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

/** 调主进程，出错时显示提示 */
export async function guarded<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn()
  } catch (err) {
    useAgent.getState().notify(errMsg(err))
    return undefined
  }
}

/** 发一条消息：带上选中的行和播放位置（方案 §8.2） */
export async function sendToAgent(text: string): Promise<void> {
  const { workspaceId } = useAgent.getState()
  if (!workspaceId || !text.trim()) return
  // 助手读的是磁盘上的字幕：先把还没保存的编辑存下来
  await useEditor.getState().flush()
  await guarded(() =>
    window.api.agent.send(workspaceId, text, { selectedIds: targetIds(), playhead: player.now() })
  )
}

/** 接受 / 拒绝修改；ids 为空 = 全部 */
export async function decideChanges(
  decision: 'accept' | 'reject',
  ids?: string[],
  force = false
): Promise<void> {
  const { workspaceId, notify } = useAgent.getState()
  if (!workspaceId) return
  // 主进程按磁盘上的字幕判断冲突：先保存
  await useEditor.getState().flush()
  const r = await guarded(() => window.api.agent.decide(workspaceId, decision, ids, force))
  if (!r) return
  if (r.cues && useEditor.getState().wsId === workspaceId) {
    useEditor.getState().adopt(r.cues, r.version?.label ?? '助手修改', r.version)
  }
  if (r.conflicts > 0) notify(`${r.conflicts} 处修改和你的手动编辑冲突，没有接受，请逐条处理`)
}

export async function clearChat(): Promise<void> {
  const { workspaceId } = useAgent.getState()
  if (!workspaceId) return
  const chat = await guarded(() => window.api.agent.clear(workspaceId))
  if (chat) useAgent.setState({ messages: chat.messages })
}

function applyAgentEvent(e: AgentEvent): void {
  const s = useAgent.getState()
  if (e.workspaceId !== s.workspaceId) return
  const patch = (id: string, fn: (m: ChatMessage) => ChatMessage): ChatMessage[] =>
    s.messages.map((m) => (m.id === id ? fn(m) : m))

  switch (e.type) {
    case 'start':
      useAgent.setState({
        messages: s.messages.some((m) => m.id === e.message.id)
          ? s.messages
          : [...s.messages, e.message],
        running: true
      })
      break
    case 'text':
      useAgent.setState({
        messages: patch(e.messageId, (m) => ({ ...m, text: m.text + e.delta }))
      })
      break
    case 'tool':
      useAgent.setState({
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
      useAgent.setState({ changeset: e.changeset })
      break
    case 'done':
      useAgent.setState({ messages: patch(e.message.id, () => e.message), running: false })
      break
  }
}

/** 应用启动时调用一次 */
export function initAgentSync(): () => void {
  return window.api.agent.onEvent(applyAgentEvent)
}
