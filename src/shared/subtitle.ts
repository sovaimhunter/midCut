/**
 * 字幕相关的共享类型和纯函数（方案 §7.3、§8）。
 * 只放类型和不依赖 Node / DOM 的纯逻辑，主进程和渲染进程都能用。
 */

// ---------- 基础数据 ----------

/** words.json 里的一个词（方案 §7.2） */
export interface Word {
  i: number
  text: string
  start: number
  end: number
}

/** 一条字幕（方案 §7.3） */
export interface Cue {
  id: string
  /** 对应的词编号；手动新增的字幕没有这两个字段 */
  from?: number
  to?: number
  /** 秒，原片时间轴 */
  start: number
  end: number
  en: string
  zh: string
  /** 被手动改过的字段 */
  edited?: { time?: boolean; en?: boolean; zh?: boolean }
}

export interface GlossaryEntry {
  en: string
  zh: string
}

export type GlossaryScope = 'global' | 'project'

// ---------- 版本历史（方案 §8.4） ----------

export type VersionSource = 'init' | 'agent' | 'manual' | 'restore'

export interface VersionInfo {
  /** 从 1 开始递增，对应 history/v001.json */
  version: number
  /** 基于哪个版本改出来的 */
  parent: number | null
  label: string
  source: VersionSource
  createdAt: string
  cueCount: number
}

export interface HistoryIndex {
  versions: VersionInfo[]
  /** current.json 对应的版本 */
  head: number
  /** 撤销过的版本，重做时从末尾取 */
  redo: number[]
}

// ---------- 暂存区（changeset） ----------

export type ChangeStatus = 'pending' | 'accepted' | 'rejected' | 'conflict'

/**
 * 字幕修改提议：把 current 里连续的一段 `before` 换成 `after`。
 * - edit / retranslate：1 条换 1 条
 * - split：1 条换 2 条
 * - merge：N 条换 1 条
 * 同一段被多次提议时会合并成一条 change（before 始终是 current 里的原样）。
 */
export interface CueChange {
  id: string
  type: 'cues'
  kind: 'edit' | 'split' | 'merge' | 'retranslate' | 'mixed'
  status: ChangeStatus
  before: Cue[]
  after: Cue[]
  /** 智能体给的理由 / 指令 */
  reason?: string
}

export interface GlossaryChange {
  id: string
  type: 'glossary'
  status: ChangeStatus
  entry: GlossaryEntry
  scope: GlossaryScope
  /** 已有同名词条时，原来的译法 */
  previous?: string
}

export type Change = CueChange | GlossaryChange

export interface Changeset {
  /** 这批修改来自哪一轮对话 */
  turnId: string
  /** 用户的原话，用作版本标签 */
  prompt: string
  baseVersion: number
  changes: Change[]
}

// ---------- 智能体对话 ----------

export interface ToolCallSummary {
  id: string
  name: string
  /** 给用户看的一句话 */
  summary: string
  status: 'running' | 'done' | 'error'
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  createdAt: string
  tools?: ToolCallSummary[]
  /** 这一轮产生的修改数量 */
  changeCount?: number
  error?: string
  /** 被用户中途停止 */
  aborted?: boolean
}

export interface ChatLog {
  messages: ChatMessage[]
  /** 较早对话的摘要，上下文太长时生成 */
  summary?: string
  /** summary 覆盖到第几条消息（不含） */
  summarizedUntil?: number
}

/** 每次发消息时带给智能体的界面上下文（方案 §8.2） */
export interface AgentContext {
  selectedIds: string[]
  /** 视频当前播放时间（秒，原片时间轴） */
  playhead: number | null
}

export type AgentEvent =
  | { workspaceId: string; type: 'start'; message: ChatMessage }
  | { workspaceId: string; type: 'text'; messageId: string; delta: string }
  | { workspaceId: string; type: 'tool'; messageId: string; tool: ToolCallSummary }
  | { workspaceId: string; type: 'changeset'; changeset: Changeset | null }
  | { workspaceId: string; type: 'done'; message: ChatMessage }

/** 渲染进程打开字幕页需要的全部数据 */
export interface SubtitleSnapshot {
  workspaceId: string
  title: string
  cues: Cue[]
  history: HistoryIndex
  changeset: Changeset | null
  chat: ChatLog
  agentRunning: boolean
  hasWords: boolean
}

export interface SubtitleUpdate {
  workspaceId: string
  cues?: Cue[]
  history?: HistoryIndex
  changeset?: Changeset | null
}

export interface LlmConfigView {
  baseURL: string
  model: string
  hasKey: boolean
  /** 自定义翻译 Prompt */
  translatePrompt: string
  maxChars: number
}

export interface LlmConfigPatch {
  baseURL?: string
  model?: string
  /** 空字符串 = 删除 Key；undefined = 不改 */
  apiKey?: string
  translatePrompt?: string
  maxChars?: number
}

export interface LlmTestResult {
  ok: boolean
  /** 能否调用工具（字幕助手需要） */
  tools: boolean
  message: string
}

// ---------- 纯函数 ----------

export function formatTime(sec: number): string {
  if (!Number.isFinite(sec)) return '--:--'
  const s = Math.max(0, sec)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const rest = (s % 60).toFixed(1).padStart(4, '0')
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${rest}`
    : `${String(m).padStart(2, '0')}:${rest}`
}

export function cueEquals(a: Cue, b: Cue): boolean {
  return (
    a.id === b.id &&
    a.zh === b.zh &&
    a.en === b.en &&
    a.start === b.start &&
    a.end === b.end &&
    a.from === b.from &&
    a.to === b.to
  )
}

export function isCueChange(c: Change): c is CueChange {
  return c.type === 'cues'
}

/** 还没处理完（需要用户决定）的修改 */
export function isOpen(c: Change): boolean {
  return c.status === 'pending' || c.status === 'conflict'
}

/**
 * 把一组 cue 修改应用到 cues 上，返回新数组。
 * 每个 change 必须在 cues 里找到完整、连续、内容未变的 before 段，否则记为冲突。
 * `force` 为 true 时只要求 id 存在并连续，不比较内容（用户在冲突里选了「用助手的」）。
 */
export function applyCueChanges(
  cues: Cue[],
  changes: CueChange[],
  force = false
): { cues: Cue[]; applied: string[]; conflicts: string[] } {
  let next = cues.slice()
  const applied: string[] = []
  const conflicts: string[] = []
  for (const ch of changes) {
    const start = next.findIndex((c) => c.id === ch.before[0]?.id)
    const ok =
      start >= 0 &&
      ch.before.every((b, k) => {
        const cur = next[start + k]
        return cur && cur.id === b.id && (force || cueEquals(cur, b))
      })
    if (!ok) {
      conflicts.push(ch.id)
      continue
    }
    next = [...next.slice(0, start), ...ch.after, ...next.slice(start + ch.before.length)]
    applied.push(ch.id)
  }
  return { cues: next, applied, conflicts }
}

/**
 * 「暂存视图」：current + 所有未处理的 cue 修改。
 * 智能体读字幕时看到的是这个视图，这样连续几次提议能叠加。
 * 同时返回每条暂存 cue 来自哪个 change（没改过的为空）。
 */
export function stagedView(
  cues: Cue[],
  changeset: Changeset | null
): { cues: Cue[]; owner: Map<string, string> } {
  const owner = new Map<string, string>()
  if (!changeset) return { cues, owner }
  const open = changeset.changes.filter(isCueChange).filter((c) => c.status === 'pending')
  const { cues: next, applied } = applyCueChanges(cues, open, true)
  for (const ch of open) {
    if (!applied.includes(ch.id)) continue
    for (const c of ch.after) owner.set(c.id, ch.id)
  }
  return { cues: next, owner }
}

/**
 * 在暂存视图上提出一个新修改：把暂存视图里的 targetIds（连续）换成 after。
 * 如果目标里有之前修改产生的行，就把那些旧修改吸收进来，合并成一个 change，
 * 保证每个 change 的 before 都是 current 里的原样。
 * 返回新的 changes 列表；失败时抛错（错误信息会回给智能体）。
 */
export function proposeCueChange(params: {
  current: Cue[]
  changes: Change[]
  targetIds: string[]
  after: Cue[]
  kind: CueChange['kind']
  reason?: string
  newId: string
}): Change[] {
  const { current, changes, targetIds, after, kind, reason, newId } = params
  const changeset: Changeset = { turnId: '', prompt: '', baseVersion: 0, changes }
  const { cues: staged, owner } = stagedView(current, changeset)

  const idx = targetIds.map((id) => staged.findIndex((c) => c.id === id))
  if (idx.some((i) => i < 0)) {
    throw new Error(`找不到字幕：${targetIds.filter((_, k) => idx[k] < 0).join(', ')}`)
  }
  const sorted = [...idx].sort((a, b) => a - b)
  if (sorted.some((v, k) => k > 0 && v !== sorted[k - 1] + 1)) {
    throw new Error('这些字幕不相邻')
  }
  let lo = sorted[0]
  let hi = sorted[sorted.length - 1]

  // 吸收：范围里任何一行属于旧 change，就把那个 change 的整段都纳入
  const absorbed = new Set<string>()
  let grew = true
  while (grew) {
    grew = false
    for (let k = lo; k <= hi; k++) {
      const o = owner.get(staged[k].id)
      if (o && !absorbed.has(o)) {
        absorbed.add(o)
        const ch = changes.find((c) => c.id === o) as CueChange
        const ids = new Set(ch.after.map((c) => c.id))
        staged.forEach((c, j) => {
          if (ids.has(c.id)) {
            if (j < lo) {
              lo = j
              grew = true
            }
            if (j > hi) {
              hi = j
              grew = true
            }
          }
        })
      }
    }
  }

  // 把暂存范围映射回 current 里的原始行
  const before: Cue[] = []
  const seen = new Set<string>()
  for (let k = lo; k <= hi; k++) {
    const o = owner.get(staged[k].id)
    if (o) {
      if (seen.has(o)) continue
      seen.add(o)
      before.push(...(changes.find((c) => c.id === o) as CueChange).before)
    } else {
      before.push(staged[k])
    }
  }
  // 新 after = 暂存范围里，目标之外的行保持暂存值，目标行换成 after
  const tLo = sorted[0]
  const tHi = sorted[sorted.length - 1]
  const newAfter = [...staged.slice(lo, tLo), ...after, ...staged.slice(tHi + 1, hi + 1)]

  const prevKinds = changes.filter((c) => absorbed.has(c.id)).map((c) => (c as CueChange).kind)
  const mergedKind = prevKinds.every((k) => k === kind) ? kind : 'mixed'

  const rest = changes.filter((c) => !absorbed.has(c.id))
  // 改回原样就等于没改
  const noop =
    before.length === newAfter.length && before.every((b, k) => cueEquals(b, newAfter[k]))
  if (noop) return rest

  const prevReasons = changes
    .filter((c) => absorbed.has(c.id))
    .map((c) => (c as CueChange).reason)
    .filter(Boolean)
  const merged: CueChange = {
    id: newId,
    type: 'cues',
    kind: mergedKind,
    status: 'pending',
    before,
    after: newAfter,
    reason: reason ?? prevReasons[prevReasons.length - 1]
  }
  // 按在字幕里的位置排序，方便表格显示
  const pos = (c: Change): number =>
    isCueChange(c) ? current.findIndex((x) => x.id === c.before[0].id) : Number.MAX_SAFE_INTEGER
  return [...rest, merged].sort((a, b) => pos(a) - pos(b))
}

// ---------- 文字对比（表格里显示前后差异） ----------

export type DiffPart = { kind: 'same' | 'add' | 'del'; text: string }

/** 按字符做 LCS 对比；字幕很短，O(n·m) 足够 */
export function diffChars(a: string, b: string): DiffPart[] {
  const A = Array.from(a)
  const B = Array.from(b)
  const n = A.length
  const m = B.length
  if (n * m > 40000) {
    return [
      { kind: 'del', text: a },
      { kind: 'add', text: b }
    ]
  }
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  const parts: DiffPart[] = []
  const push = (kind: DiffPart['kind'], ch: string): void => {
    const last = parts[parts.length - 1]
    if (last && last.kind === kind) last.text += ch
    else parts.push({ kind, text: ch })
  }
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (A[i] === B[j]) {
      push('same', A[i])
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      push('del', A[i++])
    } else {
      push('add', B[j++])
    }
  }
  while (i < n) push('del', A[i++])
  while (j < m) push('add', B[j++])
  return parts
}
