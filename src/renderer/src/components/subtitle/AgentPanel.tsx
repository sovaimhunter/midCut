import { useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  BookPlus,
  Check,
  CircleDashed,
  Loader2,
  Send,
  Square,
  Trash2,
  Wrench,
  X
} from 'lucide-react'
import { formatTime, isOpen, type ChatMessage, type GlossaryChange } from '@shared/subtitle'
import { cn } from '@renderer/lib/utils'
import { decideChanges, guarded, useSubtitle } from '@renderer/stores/subtitle'
import { Button } from '@renderer/components/ui/button'

const EXAMPLES = [
  '把所有 Faker 改成李哥，加进词表',
  '选中的这段翻得太生硬了，重新翻',
  '超过 20 个字的都拆成两条',
  '这里那句 baron 的翻译错了'
]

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
      {m.text && <div className="whitespace-pre-wrap">{m.text}</div>}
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

function GlossaryProposal({ c }: { c: GlossaryChange }): React.JSX.Element {
  return (
    <div className="flex items-center gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/5 px-2 py-1.5 text-xs">
      <BookPlus className="size-3.5 shrink-0" />
      <span className="min-w-0 flex-1">
        {c.scope === 'global' ? '全局词表' : '本视频词表'}：<b>{c.entry.en}</b> →{' '}
        <b>{c.entry.zh}</b>
        {c.previous && <span className="text-muted-foreground">（原来是 {c.previous}）</span>}
      </span>
      <button
        className="rounded p-0.5 hover:bg-accent"
        title="拒绝"
        onClick={() => decideChanges('reject', [c.id])}
      >
        <X className="size-3.5" />
      </button>
      <button
        className="rounded p-0.5 hover:bg-accent"
        title="接受"
        onClick={() => decideChanges('accept', [c.id])}
      >
        <Check className="size-3.5" />
      </button>
    </div>
  )
}

export function AgentPanel(): React.JSX.Element {
  const workspaceId = useSubtitle((s) => s.workspaceId)
  const messages = useSubtitle((s) => s.messages)
  const running = useSubtitle((s) => s.agentRunning)
  const changeset = useSubtitle((s) => s.changeset)
  const selected = useSubtitle((s) => s.selected)
  const playhead = useSubtitle((s) => s.playhead)
  const [draft, setDraft] = useState('')
  const bottom = useRef<HTMLDivElement>(null)

  const open = changeset?.changes.filter(isOpen) ?? []
  const cueChanges = open.filter((c) => c.type === 'cues')
  const conflicts = open.filter((c) => c.status === 'conflict').length
  const glossary = open.filter((c): c is GlossaryChange => c.type === 'glossary')

  const last = messages[messages.length - 1]
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' })
  }, [messages.length, last?.text, last?.tools?.length])

  const send = async (text = draft): Promise<void> => {
    if (!workspaceId || !text.trim() || running) return
    setDraft('')
    const { selected: sel, playhead: ph } = useSubtitle.getState()
    await guarded(() =>
      window.api.agent.send(workspaceId, text, { selectedIds: sel, playhead: ph })
    )
  }

  return (
    <aside className="flex w-80 shrink-0 flex-col border-l">
      <header className="flex items-center justify-between border-b px-3 py-2">
        <span className="text-sm font-medium">字幕助手</span>
        <Button
          variant="ghost"
          size="icon"
          className="size-7"
          title="清空对话"
          disabled={running || messages.length === 0}
          onClick={() =>
            workspaceId &&
            guarded(() => window.api.agent.clear(workspaceId)).then(
              (chat) => chat && useSubtitle.setState({ messages: chat.messages })
            )
          }
        >
          <Trash2 className="size-3.5" />
        </Button>
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
        {messages.length === 0 && (
          <div className="flex flex-col gap-2 text-sm text-muted-foreground">
            <p>用一句话告诉我要怎么改字幕。修改会先标在表格里，你确认后才生效。</p>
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
        <div className="flex flex-col gap-2 border-t p-3">
          {glossary.map((c) => (
            <GlossaryProposal key={c.id} c={c} />
          ))}
          <div className="text-xs text-muted-foreground">
            {cueChanges.length} 处字幕修改待确认
            {conflicts > 0 && (
              <span className="text-amber-600">，{conflicts} 处冲突需逐条处理</span>
            )}
          </div>
          <div className="flex gap-2">
            <Button
              size="sm"
              className="flex-1"
              disabled={running}
              onClick={() => decideChanges('accept')}
            >
              <Check />
              全部接受
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="flex-1"
              disabled={running}
              onClick={() => decideChanges('reject')}
            >
              <X />
              全部拒绝
            </Button>
          </div>
        </div>
      )}

      <div className="border-t p-3">
        <div className="mb-1.5 flex flex-wrap gap-1 text-[11px] text-muted-foreground">
          <span
            className={cn(
              'rounded border px-1.5',
              selected.length && 'border-blue-500/50 text-foreground'
            )}
          >
            {selected.length ? `已选 ${selected.length} 行` : '未选中行'}
          </span>
          {playhead !== null && (
            <span className="rounded border px-1.5">播放位置 {formatTime(playhead)}</span>
          )}
        </div>
        <div className="flex items-end gap-2">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void send()
              }
            }}
            rows={2}
            placeholder="输入要求，Enter 发送"
            className="min-h-9 flex-1 resize-none rounded-md border bg-background px-2 py-1.5 text-sm outline-none focus:ring-2 focus:ring-ring/50"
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
