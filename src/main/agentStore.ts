import { EventEmitter } from 'events'
import { randomUUID } from 'crypto'
import {
  applyCueChanges,
  cueEquals,
  isCueChange,
  isOpen,
  type AgentSnapshot,
  type Change,
  type Changeset,
  type ChatLog,
  type Cue,
  type Word
} from '@shared/subtitle'
import type { AgentDecideResult } from '@shared/types'
import { readJson, writeJsonAtomic } from './fsutil'
import { addGlossaryEntry } from './glossary'
import { readCues, readWords, saveSnapshot, saveSubtitles, subtitleEvents } from './subtitles'
import { workspaces } from './workspaces'

/** 工作区内字幕助手的文件 */
const AGENT_FILES = {
  chat: 'agent/chat.json',
  /** 暂存区：没处理完的助手修改，重启后还在 */
  changeset: 'agent/changeset.json'
} as const

interface Session {
  id: string
  /** current.json 的最新内容（每次编辑保存后同步） */
  cues: Cue[]
  words: Word[]
  changeset: Changeset | null
  chat: ChatLog
  /** 助手运行期间被用户手动改过的行 */
  touchedDuringRun: Set<string> | null
  /** 写盘链，保证顺序 */
  writes: Promise<void>
}

export type DecideResult = AgentDecideResult

/**
 * 字幕助手的暂存区和对话记录（方案 §8.3、§8.4）。
 *
 * 字幕本身由 ④ 字幕页的编辑器负责（current.json + 版本历史，见 subtitles.ts），
 * 这里只镜像 current.json 用来：给助手读字幕、判断暂存的修改和手动编辑是否冲突。
 * 接受修改时由这里写 current.json 并存一个 'agent' 版本，渲染进程再把结果放进编辑器。
 *
 * 事件：'changeset' ({ workspaceId, changeset })
 */
class AgentStore extends EventEmitter {
  private sessions = new Map<string, Promise<Session>>()

  constructor() {
    super()
    subtitleEvents.on('saved', (id: string, cues: Cue[]) => void this.onSaved(id, cues))
    subtitleEvents.on('replaced', (id: string) => void this.onReplaced(id))
  }

  open(id: string): Promise<Session> {
    let s = this.sessions.get(id)
    if (!s) {
      s = this.load(id)
      this.sessions.set(id, s)
      s.catch(() => this.sessions.delete(id))
    }
    return s
  }

  /** 工作区被删除时调用 */
  forget(id: string): void {
    this.sessions.delete(id)
  }

  private async load(id: string): Promise<Session> {
    const file = (rel: string): Promise<string> => workspaces.file(id, rel)
    const [cues, words, changeset, chat] = await Promise.all([
      readCues(id),
      readWords(id),
      file(AGENT_FILES.changeset).then((p) => readJson<Changeset | null>(p, null)),
      file(AGENT_FILES.chat).then((p) => readJson<ChatLog>(p, { messages: [] }))
    ])
    if (!cues) throw new Error('这个工作区还没有字幕，请先完成翻译')
    const s: Session = {
      id,
      cues,
      words,
      changeset,
      chat,
      touchedDuringRun: null,
      writes: Promise.resolve()
    }
    this.refreshConflicts(s)
    return s
  }

  async snapshot(id: string, running: boolean): Promise<AgentSnapshot> {
    const s = await this.open(id)
    return { changeset: s.changeset, chat: s.chat, running }
  }

  // ---------- 写盘 ----------

  private write(s: Session, rel: string, data: unknown): void {
    s.writes = s.writes
      .then(async () => writeJsonAtomic(await workspaces.file(s.id, rel), data))
      .catch((err) => console.error('[agent] 写入失败', rel, err))
  }

  private emitChangeset(s: Session): void {
    this.emit('changeset', { workspaceId: s.id, changeset: s.changeset })
  }

  // ---------- 和编辑器同步 ----------

  private async onSaved(id: string, cues: Cue[]): Promise<void> {
    const pending = this.sessions.get(id)
    if (!pending) return
    const s = await pending.catch(() => null)
    if (!s) return
    if (s.touchedDuringRun) {
      const before = new Map(s.cues.map((c) => [c.id, c]))
      const after = new Set(cues.map((c) => c.id))
      for (const c of cues) {
        const old = before.get(c.id)
        if (!old || !cueEquals(old, c)) s.touchedDuringRun.add(c.id)
      }
      for (const c of s.cues) if (!after.has(c.id)) s.touchedDuringRun.add(c.id)
    }
    s.cues = cues
    if (this.refreshConflicts(s)) this.emitChangeset(s)
  }

  /** 整份字幕被替换：重新读取，暂存区作废 */
  private async onReplaced(id: string): Promise<void> {
    const pending = this.sessions.get(id)
    this.sessions.delete(id)
    const s = pending ? await pending.catch(() => null) : null
    if (s?.changeset) {
      s.changeset = null
      this.write(s, AGENT_FILES.changeset, null)
      await s.writes
      this.emitChangeset(s)
    }
  }

  /**
   * pending 的 cue 修改如果在 current 里已经对不上（被手动改过、撤销过），标成冲突；
   * 冲突的修改如果又对得上了（比如用户撤销了手动修改），恢复成 pending。
   * 返回暂存区是否有变化。
   */
  private refreshConflicts(s: Session): boolean {
    if (!s.changeset) return false
    let dirty = false
    const changes = s.changeset.changes.map((c) => {
      if (!isCueChange(c) || !isOpen(c)) return c
      const { conflicts } = applyCueChanges(s.cues, [c])
      const touched = c.before.some((b) => s.touchedDuringRun?.has(b.id))
      const status: Change['status'] = conflicts.length || touched ? 'conflict' : 'pending'
      if (status === c.status) return c
      dirty = true
      return { ...c, status }
    })
    if (dirty) {
      s.changeset = { ...s.changeset, changes }
      this.write(s, AGENT_FILES.changeset, s.changeset)
    }
    return dirty
  }

  // ---------- 暂存区 ----------

  async setChangeset(id: string, changeset: Changeset | null): Promise<void> {
    const s = await this.open(id)
    s.changeset = changeset && changeset.changes.some(isOpen) ? changeset : null
    this.refreshConflicts(s)
    this.write(s, AGENT_FILES.changeset, s.changeset)
    this.emitChangeset(s)
  }

  /** 助手开始一轮：记录这期间用户手动改了哪些行 */
  async beginRun(id: string): Promise<void> {
    const s = await this.open(id)
    s.touchedDuringRun = new Set()
  }

  async endRun(id: string): Promise<void> {
    const s = await this.open(id)
    this.refreshConflicts(s)
    s.touchedDuringRun = null
    if (s.changeset) this.write(s, AGENT_FILES.changeset, s.changeset)
    this.emitChangeset(s)
  }

  /**
   * 接受或拒绝修改。
   * - ids 为空 = 全部
   * - 接受 cue 修改时，如果 current 已经对不上，标成冲突，不应用
   * - force：冲突时用户选了「用助手的」
   * 所有被接受的 cue 修改合成一个版本（方案 §8.4 第 3 条）。
   * 调用前渲染进程要先把编辑器里没保存的内容存下来。
   */
  async decide(
    id: string,
    decision: 'accept' | 'reject',
    ids?: string[],
    force = false
  ): Promise<DecideResult> {
    const s = await this.open(id)
    const cs = s.changeset
    if (!cs) return { conflicts: 0 }
    const targets = cs.changes.filter(
      (c) => isOpen(c) && (!ids || ids.length === 0 || ids.includes(c.id))
    )
    if (targets.length === 0) return { conflicts: 0 }

    const result: DecideResult = { conflicts: 0 }
    const statusOf = new Map<string, Change['status']>()
    if (decision === 'reject') {
      targets.forEach((c) => statusOf.set(c.id, 'rejected'))
    } else {
      // 不加 force 时，冲突的那些跳过（需要用户逐条决定）
      const cueTargets = targets.filter(isCueChange).filter((c) => force || c.status === 'pending')
      const { cues, applied, conflicts } = applyCueChanges(s.cues, cueTargets, force)
      applied.forEach((cid) => statusOf.set(cid, 'accepted'))
      conflicts.forEach((cid) => statusOf.set(cid, 'conflict'))

      for (const c of targets) {
        if (c.type !== 'glossary') continue
        await addGlossaryEntry(id, c.entry, c.scope)
        statusOf.set(c.id, 'accepted')
      }
      if (applied.length > 0) {
        // 先改镜像，saveSubtitles 触发的 'saved' 就不会把这些行当成手动编辑
        s.cues = cues
        await saveSubtitles(id, cues)
        result.cues = cues
        result.version = await saveSnapshot(
          id,
          cues,
          `助手：${clip(cs.prompt)}（${applied.length} 处）`,
          'agent'
        )
      }
    }

    const changes = cs.changes
      .map((c) => (statusOf.has(c.id) ? ({ ...c, status: statusOf.get(c.id)! } as Change) : c))
      .filter(isOpen)
    s.changeset = changes.length ? { ...cs, changes } : null
    this.refreshConflicts(s)
    this.write(s, AGENT_FILES.changeset, s.changeset)
    this.emitChangeset(s)
    result.conflicts = [...statusOf.values()].filter((v) => v === 'conflict').length
    return result
  }

  // ---------- 对话 ----------

  async get(id: string): Promise<Session> {
    return this.open(id)
  }

  async saveChat(id: string, chat: ChatLog): Promise<void> {
    const s = await this.open(id)
    s.chat = chat
    this.write(s, AGENT_FILES.chat, chat)
  }

  newId(): string {
    return randomUUID().slice(0, 8)
  }
}

function clip(text: string, n = 24): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > n ? t.slice(0, n) + '…' : t
}

export const agentStore = new AgentStore()
export type { Session as AgentSession }
