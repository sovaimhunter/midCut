import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Check, Scissors, Merge, Sparkles, X, Pencil } from 'lucide-react'
import { diffChars, formatTime, type Cue, type CueChange } from '@shared/subtitle'
import { cn } from '@renderer/lib/utils'
import { buildBlocks, type TableBlock } from '@renderer/lib/changeRows'
import { decideChanges, guarded, useSubtitle } from '@renderer/stores/subtitle'
import { Button } from '@renderer/components/ui/button'

const KIND_LABEL: Record<CueChange['kind'], { label: string; icon: typeof Pencil }> = {
  edit: { label: '修改', icon: Pencil },
  retranslate: { label: '重新翻译', icon: Sparkles },
  split: { label: '拆分', icon: Scissors },
  merge: { label: '合并', icon: Merge },
  mixed: { label: '多处修改', icon: Pencil }
}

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

function decide(decision: 'accept' | 'reject', ids: string[], force = false): void {
  void decideChanges(decision, ids, force)
}

interface RowProps {
  cue: Cue
  row: number
  selected: boolean
  active: boolean
  onClick: (e: React.MouseEvent, cue: Cue) => void
  /** 只读（修改块里的行） */
  readOnly?: boolean
  zh?: React.ReactNode
  tone?: 'old' | 'new'
}

const CueRow = memo(function CueRow({
  cue,
  row,
  selected,
  active,
  onClick,
  readOnly,
  zh,
  tone
}: RowProps): React.JSX.Element {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(cue.zh)
  const workspaceId = useSubtitle((s) => s.workspaceId)

  const save = (): void => {
    setEditing(false)
    if (draft !== cue.zh && workspaceId) {
      void guarded(() => window.api.subtitles.editCue(workspaceId, cue.id, { zh: draft }))
    }
  }

  return (
    <div
      data-cue={cue.id}
      onClick={(e) => onClick(e, cue)}
      className={cn(
        'grid cursor-default grid-cols-[3rem_5.5rem_1fr_1fr] gap-2 border-b px-2 py-1.5 text-sm',
        selected && 'bg-blue-500/10',
        active && 'shadow-[inset_3px_0_0_var(--color-primary)]',
        tone === 'old' && 'bg-red-500/5 text-muted-foreground',
        tone === 'new' && 'bg-emerald-500/5'
      )}
    >
      <span className="text-muted-foreground tabular-nums">{tone === 'old' ? '' : row}</span>
      <span className="font-mono text-xs leading-5 text-muted-foreground tabular-nums">
        {formatTime(cue.start)}
        {cue.edited?.time && <span title="时间已手动调整"> ·</span>}
      </span>
      <span className="leading-5 text-muted-foreground">{cue.en}</span>
      {editing ? (
        <input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter') save()
            if (e.key === 'Escape') {
              setDraft(cue.zh)
              setEditing(false)
            }
          }}
          className="rounded border bg-background px-1 leading-5 outline-none focus:ring-2 focus:ring-ring/50"
        />
      ) : (
        <span
          className={cn('leading-5', tone === 'old' && 'line-through decoration-red-400/70')}
          onDoubleClick={() => {
            if (readOnly) return
            setDraft(cue.zh)
            setEditing(true)
          }}
        >
          {zh ?? cue.zh}
        </span>
      )}
    </div>
  )
})

function ChangeBlock({
  block,
  selected,
  activeId,
  onRowClick
}: {
  block: Extract<TableBlock, { type: 'change' }>
  selected: Set<string>
  activeId: string | null
  onRowClick: (e: React.MouseEvent, cue: Cue) => void
}): React.JSX.Element {
  const { change, current, row } = block
  const conflict = change.status === 'conflict'
  const meta = KIND_LABEL[change.kind]
  const Icon = meta.icon
  const oneToOne = change.before.length === 1 && change.after.length === 1
  const old = conflict ? current : change.before

  return (
    <div
      data-change={change.id}
      className={cn('border-y-2', conflict ? 'border-amber-500/60' : 'border-emerald-500/40')}
    >
      <div
        className={cn(
          'flex items-center gap-2 px-2 py-1 text-xs',
          conflict ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300' : 'bg-emerald-500/10'
        )}
      >
        {conflict ? <AlertTriangle className="size-3.5" /> : <Icon className="size-3.5" />}
        <span className="font-medium">
          {conflict ? '冲突：你在助手处理时改过这里' : meta.label}
        </span>
        {change.reason && <span className="truncate text-muted-foreground">· {change.reason}</span>}
        <div className="ml-auto flex gap-1">
          {conflict ? (
            <>
              <Button
                size="sm"
                variant="outline"
                className="h-6 px-2 text-xs"
                onClick={() => decide('reject', [change.id])}
              >
                保留我的
              </Button>
              <Button
                size="sm"
                className="h-6 px-2 text-xs"
                onClick={() => decide('accept', [change.id], true)}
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
                onClick={() => decide('reject', [change.id])}
              >
                <X className="size-3.5" />
                拒绝
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-xs"
                onClick={() => decide('accept', [change.id])}
              >
                <Check className="size-3.5" />
                接受
              </Button>
            </>
          )}
        </div>
      </div>
      {oneToOne && !conflict ? (
        <CueRow
          cue={change.after[0]}
          row={row}
          selected={selected.has(change.after[0].id)}
          active={activeId === change.after[0].id}
          onClick={onRowClick}
          readOnly
          tone="new"
          zh={<DiffText before={change.before[0].zh} after={change.after[0].zh} />}
        />
      ) : (
        <>
          {old.map((c) => (
            <CueRow
              key={`old-${c.id}`}
              cue={c}
              row={0}
              selected={conflict && selected.has(c.id)}
              active={false}
              onClick={onRowClick}
              readOnly={!conflict}
              tone="old"
            />
          ))}
          {change.after.map((c, k) => (
            <CueRow
              key={`new-${c.id}-${k}`}
              cue={c}
              row={row + k}
              selected={!conflict && selected.has(c.id)}
              active={!conflict && activeId === c.id}
              onClick={onRowClick}
              readOnly
              tone="new"
            />
          ))}
        </>
      )}
    </div>
  )
}

export function CueTable({ filter }: { filter: string }): React.JSX.Element {
  const cues = useSubtitle((s) => s.cues)
  const changeset = useSubtitle((s) => s.changeset)
  const selectedList = useSubtitle((s) => s.selected)
  const playhead = useSubtitle((s) => s.playhead)
  const select = useSubtitle((s) => s.select)
  const setPlayhead = useSubtitle((s) => s.setPlayhead)
  const scroller = useRef<HTMLDivElement>(null)

  const { blocks, order, startOf } = useMemo(() => buildBlocks(cues, changeset), [cues, changeset])
  const selected = useMemo(() => new Set(selectedList), [selectedList])

  // 播放位置所在的行
  const activeId = useMemo(() => {
    if (playhead === null) return null
    let best: string | null = null
    for (const id of order) {
      const t = startOf.get(id)!
      if (t <= playhead + 1e-6) best = id
      else break
    }
    return best
  }, [playhead, order, startOf])

  const onRowClick = (e: React.MouseEvent, cue: Cue): void => {
    const mode = e.shiftKey ? 'range' : e.metaKey ? 'toggle' : 'single'
    select(cue.id, mode, order)
    if (mode === 'single') setPlayhead(cue.start)
  }

  // 新的一批修改到达时，滚到第一处
  const firstChange = changeset?.changes.find((c) => c.type === 'cues')?.id
  useEffect(() => {
    if (!firstChange) return
    scroller.current
      ?.querySelector(`[data-change="${firstChange}"]`)
      ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [firstChange])

  // 键盘：↑ ↓ 切换行
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement
      if (target.closest('input, textarea, [contenteditable="true"]')) return
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
      e.preventDefault()
      const { selected: sel } = useSubtitle.getState()
      const cur = sel.length ? order.indexOf(sel[sel.length - 1]) : -1
      const next = Math.max(0, Math.min(order.length - 1, cur + (e.key === 'ArrowDown' ? 1 : -1)))
      const id = order[next]
      if (!id) return
      select(id, e.shiftKey ? 'range' : 'single', order)
      if (!e.shiftKey) setPlayhead(startOf.get(id) ?? null)
      scroller.current?.querySelector(`[data-cue="${id}"]`)?.scrollIntoView({ block: 'nearest' })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [order, startOf, select, setPlayhead])

  const q = filter.trim().toLowerCase()
  const visible = q
    ? blocks.filter((b) =>
        b.type === 'cue'
          ? b.cue.zh.toLowerCase().includes(q) || b.cue.en.toLowerCase().includes(q)
          : [...b.change.before, ...b.change.after].some(
              (c) => c.zh.toLowerCase().includes(q) || c.en.toLowerCase().includes(q)
            )
      )
    : blocks

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="grid grid-cols-[3rem_5.5rem_1fr_1fr] gap-2 border-b bg-muted/50 px-2 py-1.5 text-xs font-medium text-muted-foreground">
        <span>#</span>
        <span>时间</span>
        <span>英文</span>
        <span>中文（双击编辑）</span>
      </div>
      {/* TODO(合并 M4)：换成 M4 的虚拟滚动表格，修改块的渲染（ChangeBlock）沿用这里 */}
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto select-none">
        {visible.map((b) =>
          b.type === 'cue' ? (
            <CueRow
              key={b.cue.id}
              cue={b.cue}
              row={b.row}
              selected={selected.has(b.cue.id)}
              active={activeId === b.cue.id}
              onClick={onRowClick}
            />
          ) : (
            <ChangeBlock
              key={b.change.id}
              block={b}
              selected={selected}
              activeId={activeId}
              onRowClick={onRowClick}
            />
          )
        )}
        {visible.length === 0 && (
          <p className="p-6 text-center text-sm text-muted-foreground">没有匹配的行</p>
        )}
      </div>
    </div>
  )
}
