import { EventEmitter } from 'events'
import { randomUUID } from 'crypto'
import { join } from 'path'
import {
  applyCueChanges,
  cueEquals,
  isCueChange,
  isOpen,
  type Change,
  type Changeset,
  type ChatLog,
  type Cue,
  type HistoryIndex,
  type SubtitleUpdate,
  type VersionSource,
  type Word
} from '@shared/subtitle'
import { readJson, writeJsonAtomic } from './fsutil'
import { addGlossaryEntry } from './glossary'
import { SUB_FILES, versionFile, workspaceDir } from './workspacePaths'

/** 连续手动编辑合并成一个版本的时间窗口（方案 §8.4 第 5 条） */
const MANUAL_COALESCE_MS = 3000

interface Session {
  id: string
  dir: string
  title: string
  cues: Cue[]
  words: Word[]
  history: HistoryIndex
  changeset: Changeset | null
  chat: ChatLog
  lastManualAt: number
  /** 智能体运行期间被用户手动改过的行 */
  touchedDuringRun: Set<string> | null
  /** 写盘链，保证顺序 */
  writes: Promise<void>
}

/**
 * 字幕存储：current.json、版本快照、暂存区、对话记录。
 * 内存里的 Session 是运行时的真相源，每次修改后按顺序写盘并广播 'update'。
 *
 * TODO(合并 M4)：M4 的手动编辑（拆分、合并、改时间等）也应走这里的 commitManual，
 * 共用撤销 / 重做 / 版本历史。
 */
class SubtitleStore extends EventEmitter {
  private sessions = new Map<string, Promise<Session>>()

  open(id: string): Promise<Session> {
    let s = this.sessions.get(id)
    if (!s) {
      s = this.load(id)
      this.sessions.set(id, s)
      s.catch(() => this.sessions.delete(id))
    }
    return s
  }

  private async load(id: string): Promise<Session> {
    const dir = workspaceDir(id)
    const p = (rel: string): string => join(dir, rel)
    const [cues, words, history, changeset, chat, project] = await Promise.all([
      readJson<Cue[] | null>(p(SUB_FILES.current), null),
      readJson<Word[]>(p(SUB_FILES.words), []),
      readJson<HistoryIndex | null>(p(SUB_FILES.historyIndex), null),
      readJson<Changeset | null>(p(SUB_FILES.changeset), null),
      readJson<ChatLog>(p(SUB_FILES.chat), { messages: [] }),
      readJson<{ title?: string }>(p(SUB_FILES.project), {})
    ])
    if (!cues) throw new Error('这个工作区还没有字幕，请先完成翻译')

    const s: Session = {
      id,
      dir,
      title: project.title ?? id,
      cues,
      words,
      history: history ?? { versions: [], head: 0, redo: [] },
      changeset,
      chat,
      lastManualAt: 0,
      touchedDuringRun: null,
      writes: Promise.resolve()
    }
    // 第一次打开：把翻译结果存成 v001
    if (s.history.versions.length === 0) {
      this.addVersion(s, cues, '初始翻译', 'init')
    }
    this.refreshConflicts(s)
    return s
  }

  // ---------- 写盘 ----------

  private write(s: Session, rel: string, data: unknown): void {
    const path = join(s.dir, rel)
    s.writes = s.writes
      .then(() => writeJsonAtomic(path, data))
      .catch((err) => console.error('[subtitles] 写入失败', path, err))
  }

  private emitUpdate(s: Session, u: Omit<SubtitleUpdate, 'workspaceId'>): void {
    this.emit('update', { workspaceId: s.id, ...u } satisfies SubtitleUpdate)
  }

  // ---------- 版本 ----------

  private addVersion(s: Session, cues: Cue[], label: string, source: VersionSource): number {
    const version = Math.max(0, ...s.history.versions.map((v) => v.version)) + 1
    s.history = {
      versions: [
        ...s.history.versions,
        {
          version,
          parent: s.history.head || null,
          label,
          source,
          createdAt: new Date().toISOString(),
          cueCount: cues.length
        }
      ],
      head: version,
      redo: []
    }
    s.cues = cues
    this.write(s, versionFile(version), cues)
    this.write(s, SUB_FILES.current, cues)
    this.write(s, SUB_FILES.historyIndex, s.history)
    return version
  }

  private async readVersion(s: Session, version: number): Promise<Cue[]> {
    await s.writes
    const cues = await readJson<Cue[] | null>(join(s.dir, versionFile(version)), null)
    if (!cues) throw new Error(`版本 v${version} 的快照丢失了`)
    return cues
  }

  private setCurrent(s: Session, cues: Cue[]): void {
    s.cues = cues
    this.write(s, SUB_FILES.current, cues)
    this.write(s, SUB_FILES.historyIndex, s.history)
    this.refreshConflicts(s)
    this.emitUpdate(s, { cues, history: s.history, changeset: s.changeset })
  }

  async commit(id: string, cues: Cue[], label: string, source: VersionSource): Promise<void> {
    const s = await this.open(id)
    this.addVersion(s, cues, label, source)
    this.refreshConflicts(s)
    this.emitUpdate(s, { cues, history: s.history, changeset: s.changeset })
  }

  async undo(id: string): Promise<void> {
    const s = await this.open(id)
    const head = s.history.versions.find((v) => v.version === s.history.head)
    if (!head?.parent) return
    const cues = await this.readVersion(s, head.parent)
    s.history = { ...s.history, head: head.parent, redo: [...s.history.redo, head.version] }
    s.lastManualAt = 0
    this.setCurrent(s, cues)
  }

  async redo(id: string): Promise<void> {
    const s = await this.open(id)
    const next = s.history.redo[s.history.redo.length - 1]
    if (!next) return
    const cues = await this.readVersion(s, next)
    s.history = { ...s.history, head: next, redo: s.history.redo.slice(0, -1) }
    s.lastManualAt = 0
    this.setCurrent(s, cues)
  }

  /** 回到任意版本：不改历史，而是以那个版本的内容新建一个版本 */
  async restore(id: string, version: number): Promise<void> {
    const s = await this.open(id)
    const cues = await this.readVersion(s, version)
    s.lastManualAt = 0
    await this.commit(id, cues, `回到 v${String(version).padStart(3, '0')}`, 'restore')
  }

  /**
   * 手动编辑：直接生效，不进暂存区。
   * 3 秒内连续的手动编辑合并成同一个版本（覆盖那个版本的快照）。
   */
  async commitManual(id: string, cues: Cue[], touchedIds: string[]): Promise<void> {
    const s = await this.open(id)
    const now = Date.now()
    const head = s.history.versions.find((v) => v.version === s.history.head)
    if (
      head?.source === 'manual' &&
      now - s.lastManualAt < MANUAL_COALESCE_MS &&
      s.history.redo.length === 0
    ) {
      head.cueCount = cues.length
      head.createdAt = new Date(now).toISOString()
      s.cues = cues
      this.write(s, versionFile(head.version), cues)
      this.write(s, SUB_FILES.current, cues)
      this.write(s, SUB_FILES.historyIndex, s.history)
    } else {
      this.addVersion(s, cues, '手动编辑', 'manual')
    }
    s.lastManualAt = now
    if (s.touchedDuringRun) touchedIds.forEach((t) => s.touchedDuringRun!.add(t))
    this.refreshConflicts(s)
    this.emitUpdate(s, { cues, history: s.history, changeset: s.changeset })
  }

  async editCue(id: string, cueId: string, patch: { zh?: string; en?: string }): Promise<void> {
    const s = await this.open(id)
    const cues = s.cues.map((c) => {
      if (c.id !== cueId) return c
      const next: Cue = { ...c, edited: { ...c.edited } }
      if (patch.zh !== undefined && patch.zh !== c.zh) {
        next.zh = patch.zh
        next.edited!.zh = true
      }
      if (patch.en !== undefined && patch.en !== c.en) {
        next.en = patch.en
        next.edited!.en = true
      }
      return next
    })
    const changed = cues.some((c, k) => !cueEquals(c, s.cues[k]))
    if (!changed) return
    await this.commitManual(id, cues, [cueId])
  }

  // ---------- 暂存区 ----------

  /**
   * pending 的 cue 修改如果在 current 里已经对不上（被手动改过、撤销过），标成冲突；
   * 冲突的修改如果又对得上了（比如用户撤销了手动修改），恢复成 pending。
   */
  private refreshConflicts(s: Session): void {
    if (!s.changeset) return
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
      this.write(s, SUB_FILES.changeset, s.changeset)
    }
  }

  async setChangeset(id: string, changeset: Changeset | null): Promise<void> {
    const s = await this.open(id)
    s.changeset = changeset && changeset.changes.some(isOpen) ? changeset : null
    this.refreshConflicts(s)
    this.write(s, SUB_FILES.changeset, s.changeset)
    this.emitUpdate(s, { changeset: s.changeset })
  }

  /** 智能体开始一轮：记录这期间用户手动改了哪些行 */
  async beginRun(id: string): Promise<void> {
    const s = await this.open(id)
    s.touchedDuringRun = new Set()
  }

  async endRun(id: string): Promise<void> {
    const s = await this.open(id)
    this.refreshConflicts(s)
    s.touchedDuringRun = null
    if (s.changeset) this.write(s, SUB_FILES.changeset, s.changeset)
    this.emitUpdate(s, { changeset: s.changeset })
  }

  /**
   * 接受或拒绝修改。
   * - ids 为空 = 全部
   * - 接受 cue 修改时，如果 current 已经对不上，标成冲突，不应用
   * - force：冲突时用户选了「用助手的」
   * 所有被接受的 cue 修改合成一个版本（方案 §8.4 第 3 条）。
   */
  async decide(
    id: string,
    decision: 'accept' | 'reject',
    ids?: string[],
    force = false
  ): Promise<{ conflicts: number }> {
    const s = await this.open(id)
    const cs = s.changeset
    if (!cs) return { conflicts: 0 }
    const targets = cs.changes.filter(
      (c) => isOpen(c) && (!ids || ids.length === 0 || ids.includes(c.id))
    )
    if (targets.length === 0) return { conflicts: 0 }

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
        const n = applied.length
        this.addVersion(s, cues, `助手：${clip(cs.prompt)}（${n} 处）`, 'agent')
      }
    }

    const changes = cs.changes
      .map((c) => (statusOf.has(c.id) ? ({ ...c, status: statusOf.get(c.id)! } as Change) : c))
      .filter(isOpen)
    s.changeset = changes.length ? { ...cs, changes } : null
    this.refreshConflicts(s)
    this.write(s, SUB_FILES.changeset, s.changeset)
    this.emitUpdate(s, { cues: s.cues, history: s.history, changeset: s.changeset })
    return { conflicts: [...statusOf.values()].filter((v) => v === 'conflict').length }
  }

  // ---------- 读 ----------

  async get(id: string): Promise<Session> {
    return this.open(id)
  }

  async saveChat(id: string, chat: ChatLog): Promise<void> {
    const s = await this.open(id)
    s.chat = chat
    this.write(s, SUB_FILES.chat, chat)
  }

  newId(): string {
    return randomUUID().slice(0, 8)
  }
}

function clip(text: string, n = 24): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > n ? t.slice(0, n) + '…' : t
}

export const subtitleStore = new SubtitleStore()
export type { Session as SubtitleSession }
