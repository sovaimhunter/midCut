import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  BookPlus,
  Check,
  CircleDashed,
  Loader2,
  Merge,
  Pencil,
  Scissors,
  Send,
  Sparkles,
  Square,
  Trash2,
  Wrench,
  X
} from 'lucide-react'
import {
  diffChars,
  formatTime,
  isOpen,
  type ChatMessage,
  type Cue,
  type CueChange,
  type GlossaryChange
} from '@shared/subtitle'
import { cn } from '@renderer/lib/utils'
import { clearChat, decideChanges, sendToAgent, useAgent } from '@renderer/stores/agent'
import { player, usePlayer } from '@renderer/stores/player'
import { useEditor } from '@renderer/stores/subtitleEditor'
import { Button } from '@renderer/components/ui/button'

const EXAMPLES = [
  '把所有 Faker 改成李哥，加进词表',
  '选中的这段翻得太生硬了，重新翻',
  '超过 20 个字的都拆成两条',
  '这里那句 baron 的翻译错了'
]

const KIND_LABEL: Record<CueChange['kind'], { label: string; icon: typeof Pencil }> = {
  edit: { label: '修改', icon: Pencil },
  retranslate: { label: '重新翻译', icon: Sparkles },
  split: { label: '拆分', icon: Scissors },
  merge: { label: '合并', icon: Merge },
  mixed: { label: '多处修改', icon: Pencil }
}

// ---------- 对话 ----------

function ToolLine({ t }: { t: NonNullable<ChatMessage['tools']>[number] }): React.JSX.Element {
  return (
    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
      {t.status === 'running' ? (
        <Loader2 className="size-3 animate-spin" />
      ) : t.status === 'error' ? (
        <AlertCircle className="size-3 text-destructive" />
      ) : (
        <Wrench className="size-3" />
      )}
      <span className="truncate">{t.summary}</span>
    </div>
  )
}

function Message({ m, running }: { m: ChatMessage; running: boolean }): React.JSX.Element {
  if (m.role === 'user') {
    return (
      <div className="ml-6 self-end rounded-lg bg-primary px-3 py-2 text-sm whitespace-pre-wrap text-primary-foreground">
        {m.text}
      </div>
    )
  }
  const thinking = running && !m.text && !(m.tools ?? []).some((t) => t.status === 'running')
  return (
    <div className="mr-4 flex flex-col gap-1.5 text-sm">
      {(m.tools ?? []).length > 0 && (
        <div className="flex flex-col gap-1 rounded-md border bg-muted/40 px-2 py-1.5">
          {m.tools!.map((t) => (
            <ToolLine key={t.id} t={t} />
          ))}
        </div>
      )}
      {m.text && <div className="whitespace-pre-wrap select-text">{m.text}</div>}
      {thinking && (
        <div className="flex items-center gap-1.5 text-muted-foreground">
          <CircleDashed className="size-3.5 animate-spin" />
          思考中…
        </div>
      )}
      {m.error && (
        <div className="flex items-start gap-1.5 rounded-md bg-destructive/10 px-2 py-1.5 text-destructive">
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
          {m.error}
        </div>
      )}
      {m.aborted && <div className="text-xs text-muted-foreground">已停止</div>}
    </div>
  )
}

// ---------- 待确认的修改 ----------

/** 中文前后对比：删掉的划线，新加的高亮 */
function DiffText({ before, after }: { before: string; after: string }): React.JSX.Element {
  const parts = useMemo(() => diffChars(before, after), [before, after])
  return (
    <span>
      {parts.map((p, k) =>
        p.kind === 'same' ? (
          <span key={k}>{p.text}</span>
        ) : p.kind === 'del' ? (
          <del key={k} className="bg-red-500/15 text-red-600 dark:text-red-400">
            {p.text}
          </del>
        ) : (
          <ins
            key={k}
            className="bg-emerald-500/20 text-emerald-700 no-underline dark:text-emerald-300"
          >
            {p.text}
          </ins>
        )
      )}
    </span>
  )
}

function CueLine({ cue, tone }: { cue: Cue; tone: 'old' | 'new' }): React.JSX.Element {
  return (
    <div
      className={cn(
        'flex gap-2 px-2 py-1',
        tone === 'old' ? 'bg-red-500/5 text-muted-foreground line-through' : 'bg-emerald-500/5'
      )}
    >
      <span className="shrink-0 font-mono text-[11px] leading-5 tabular-nums">
        {formatTime(cue.start)}
      </span>
      <span className="min-w-0">{cue.zh || '（空）'}</span>
    </div>
  )
}

/** 一处字幕修改：点标题跳到表格里对应的行 */
function ChangeCard({
  change,
  disabled
}: {
  change: CueChange
  disabled: boolean
}): React.JSX.Element {
  const cues = useEditor((s) => s.cues)
  const conflict = change.status === 'conflict'
  const meta = KIND_LABEL[change.kind]
  const Icon = meta.icon
  const oneToOne = change.before.length === 1 && change.after.length === 1
  // 冲突时显示表格里现在的样子（用户手动改过的）
  const current = conflict
    ? change.before.map((b) => cues.find((c) => c.id === b.id)).filter((c): c is Cue => !!c)
    : change.before

  const locate = (): void => {
    const first = change.before[0]
    if (!first) return
    const exists = cues.some((c) => c.id === first.id)
    if (exists) useEditor.getState().select([first.id], first.id)
    player.seek(first.start)
  }

  return (
    <div
      className={cn(
        'overflow-hidden rounded-md border text-xs',
        conflict ? 'border-amber-500/60' : 'border-emerald-500/40'
      )}
    >
      <button
        onClick={locate}
        className={cn(
          'flex w-full items-center gap-1.5 px-2 py-1 text-left',
          conflict ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300' : 'bg-emerald-500/10'
        )}
        title="在表格里定位"
      >
        {conflict ? <AlertTriangle className="size-3.5" /> : <Icon className="size-3.5" />}
        <span className="font-medium">
          {conflict ? '冲突：你在助手处理时改过这里' : meta.label}
        </span>
        <span className="ml-auto font-mono text-[11px] text-muted-foreground tabular-nums">
          {formatTime(change.before[0]?.start ?? 0)}
        </span>
      </button>
      {change.reason && (
        <div className="px-2 pt-1 text-muted-foreground" title={change.reason}>
          {change.reason}
        </div>
      )}
      <div className="py-1 text-[13px] leading-snug">
        {oneToOne && !conflict ? (
          <div className="px-2 py-1">
            <DiffText before={change.before[0].zh} after={change.after[0].zh} />
          </div>
        ) : (
          <>
            {current.map((c) => (
              <CueLine key={`old-${c.id}`} cue={c} tone="old" />
            ))}
            {change.after.map((c, k) => (
              <CueLine key={`new-${c.id}-${k}`} cue={c} tone="new" />
            ))}
          </>
        )}
      </div>
      <div className="flex justify-end gap-1 border-t px-1.5 py-1">
        {conflict ? (
          <>
            <Button
              size="sm"
              variant="outline"
              className="h-6 px-2 text-xs"
              disabled={disabled}
              onClick={() => decideChanges('reject', [change.id])}
            >
              保留我的
            </Button>
            <Button
              size="sm"
              className="h-6 px-2 text-xs"
              disabled={disabled}
              onClick={() => decideChanges('accept', [change.id], true)}
            >
              用助手的
            </Button>
          </>
        ) : (
          <>
            <Button
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-xs"
              disabled={disabled}
              onClick={() => decideChanges('reject', [change.id])}
            >
              <X className="size-3.5" />
              拒绝
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-xs"
              disabled={disabled}
              onClick={() => decideChanges('accept', [change.id])}
            >
              <Check className="size-3.5" />
              接受
            </Button>
          </>
        )}
      </div>
    </div>
  )
}

function GlossaryProposal({
  c,
  disabled
}: {
  c: GlossaryChange
  disabled: boolean
}): React.JSX.Element {
  return (
    <div className="flex items-center gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/5 px-2 py-1.5 text-xs">
      <BookPlus className="size-3.5 shrink-0" />
      <span className="min-w-0 flex-1">
        {c.scope === 'global' ? '全局词表' : '本视频词表'}：<b>{c.entry.en}</b> →{' '}
        <b>{c.entry.zh}</b>
        {c.previous && <span className="text-muted-foreground">（原来是 {c.previous}）</span>}
      </span>
      <button
        className="rounded p-0.5 hover:bg-accent disabled:opacity-40"
        title="拒绝"
        disabled={disabled}
        onClick={() => decideChanges('reject', [c.id])}
      >
        <X className="size-3.5" />
      </button>
      <button
        className="rounded p-0.5 hover:bg-accent disabled:opacity-40"
        title="接受"
        disabled={disabled}
        onClick={() => decideChanges('accept', [c.id])}
      >
        <Check className="size-3.5" />
      </button>
    </div>
  )
}

// ---------- 面板 ----------

/** ④ 字幕页右侧的字幕助手：对话 + 待确认的修改 */
export function AgentPanel(): React.JSX.Element {
  const workspaceId = useAgent((s) => s.workspaceId)
  const messages = useAgent((s) => s.messages)
  const running = useAgent((s) => s.running)
  const changeset = useAgent((s) => s.changeset)
  const error = useAgent((s) => s.error)
  const notice = useAgent((s) => s.notice)
  const selectedCount = useEditor((s) => s.selected.size)
  const playhead = usePlayer((p) => p.time)
  const [draft, setDraft] = useState('')
  const bottom = useRef<HTMLDivElement>(null)

  const open = changeset?.changes.filter(isOpen) ?? []
  const cueChanges = open.filter((c): c is CueChange => c.type === 'cues')
  const conflicts = open.filter((c) => c.status === 'conflict').length
  const glossary = open.filter((c): c is GlossaryChange => c.type === 'glossary')

  const last = messages[messages.length - 1]
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' })
  }, [messages.length, last?.text, last?.tools?.length])

  // 提示几秒后自动消失
  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => useAgent.getState().notify(null), 5000)
    return () => clearTimeout(t)
  }, [notice])

  const send = async (text = draft): Promise<void> => {
    if (!text.trim() || running) return
    setDraft('')
    await sendToAgent(text)
  }

  return (
    <aside className="flex w-80 shrink-0 flex-col border-l">
      <header className="flex items-center justify-between border-b px-3 py-1.5">
        <span className="text-sm font-medium">字幕助手</span>
        <Button
          variant="ghost"
          size="icon"
          className="size-7"
          title="清空对话"
          disabled={running || messages.length === 0}
          onClick={() => void clearChat()}
        >
          <Trash2 className="size-3.5" />
        </Button>
      </header>

      {notice && (
        <div className="border-b bg-amber-500/10 px-3 py-1.5 text-xs text-amber-700 dark:text-amber-300">
          {notice}
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
        {error && <p className="text-sm text-destructive">{error}</p>}
        {messages.length === 0 && !error && (
          <div className="flex flex-col gap-2 text-sm text-muted-foreground">
            <p>用一句话告诉我要怎么改字幕。修改会先列在这里，你确认后才生效，也可以撤销。</p>
            {EXAMPLES.map((e) => (
              <button
                key={e}
                onClick={() => setDraft(e)}
                className="rounded-md border px-2 py-1.5 text-left text-xs hover:bg-accent"
              >
                {e}
              </button>
            ))}
          </div>
        )}
        {messages.map((m) => (
          <Message key={m.id} m={m} running={running && m.id === last?.id} />
        ))}
        <div ref={bottom} />
      </div>

      {open.length > 0 && (
        <div className="flex max-h-[55%] min-h-0 flex-col border-t">
          <div className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
            <span className="flex-1">
              {cueChanges.length} 处字幕修改待确认
              {conflicts > 0 && <span className="text-amber-600">，{conflicts} 处冲突</span>}
            </span>
            <Button
              size="sm"
              variant="outline"
              className="h-6 px-2 text-xs"
              disabled={running}
              onClick={() => decideChanges('reject')}
            >
              全部拒绝
            </Button>
            <Button
              size="sm"
              className="h-6 px-2 text-xs"
              disabled={running}
              onClick={() => decideChanges('accept')}
            >
              全部接受
            </Button>
          </div>
          <div className="flex min-h-0 flex-col gap-2 overflow-y-auto px-3 pb-3">
            {glossary.map((c) => (
              <GlossaryProposal key={c.id} c={c} disabled={running} />
            ))}
            {cueChanges.map((c) => (
              <ChangeCard key={c.id} change={c} disabled={running} />
            ))}
          </div>
        </div>
      )}

      <div className="border-t p-3">
        <div className="mb-1.5 flex flex-wrap gap-1 text-[11px] text-muted-foreground">
          <span
            className={cn(
              'rounded border px-1.5',
              selectedCount && 'border-sky-500/50 text-foreground'
            )}
          >
            {selectedCount ? `已选 ${selectedCount} 行` : '未选中行'}
          </span>
          <span className="rounded border px-1.5">播放位置 {formatTime(playhead)}</span>
        </div>
        <div className="flex items-end gap-2">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              // 不让表格的快捷键（空格播放、Delete 删除等）抢走输入
              e.stopPropagation()
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void send()
              }
            }}
            rows={2}
            disabled={!workspaceId || !!error}
            placeholder="输入要求，Enter 发送"
            className="min-h-9 flex-1 resize-none rounded-md border bg-background px-2 py-1.5 text-sm outline-none select-text focus:ring-2 focus:ring-ring/50"
          />
          {running ? (
            <Button
              size="icon"
              variant="outline"
              title="停止"
              onClick={() => workspaceId && window.api.agent.stop(workspaceId)}
            >
              <Square className="size-3.5" />
            </Button>
          ) : (
            <Button size="icon" title="发送" disabled={!draft.trim()} onClick={() => void send()}>
              <Send />
            </Button>
          )}
        </div>
      </div>
    </aside>
  )
}
