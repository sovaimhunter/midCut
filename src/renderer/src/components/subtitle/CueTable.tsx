import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Play, TriangleAlert } from 'lucide-react'
import {
  cueIndexAt,
  formatTime,
  parseTime,
  zhLength,
  type Cue,
  type CueIssue
} from '@shared/subtitle'
import { clickRow, editText, editTime, splitAt } from '@renderer/lib/subtitleActions'
import { cn } from '@renderer/lib/utils'
import { usePlayer } from '@renderer/stores/player'
import { useEditor, type EditField } from '@renderer/stores/subtitleEditor'

const ROW_H = 52
const GRID = 'grid grid-cols-[44px_76px_76px_minmax(0,1fr)_minmax(0,1.15fr)_28px]'

/** 双击后的文字编辑框：Enter 保存，Esc 取消，Cmd+Enter 在光标处拆分（只限中文） */
function TextEditor({
  cue,
  field,
  onDone
}: {
  cue: Cue
  field: 'en' | 'zh'
  onDone(): void
}): React.JSX.Element {
  const ref = useRef<HTMLTextAreaElement>(null)
  const [value, setValue] = useState(cue[field])
  const done = useRef(false)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }, [])
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = '0px'
    el.style.height = `${el.scrollHeight}px`
  }, [value])

  const finish = (save: boolean): void => {
    if (done.current) return
    done.current = true
    if (save) editText(cue.id, field, value)
    onDone()
  }

  return (
    <textarea
      ref={ref}
      value={value}
      rows={1}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') {
          e.preventDefault()
          finish(false)
        } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && field === 'zh') {
          e.preventDefault()
          // 先保存当前文字，再按光标位置拆分
          const caret = [...value.slice(0, e.currentTarget.selectionStart)].length
          done.current = true
          editText(cue.id, field, value)
          onDone()
          splitAt(cue.id, caret)
        } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
          e.preventDefault()
          finish(true)
        }
      }}
      className="w-full resize-none rounded border border-ring bg-background px-1.5 py-1 text-sm leading-snug outline-none select-text"
    />
  )
}

function TimeEditor({
  cue,
  edge,
  onDone
}: {
  cue: Cue
  edge: 'start' | 'end'
  onDone(): void
}): React.JSX.Element {
  const [value, setValue] = useState(formatTime(cue[edge], 2))
  const [bad, setBad] = useState(false)
  const done = useRef(false)
  const finish = (save: boolean): void => {
    if (done.current) return
    if (save) {
      const t = parseTime(value)
      if (t === null) {
        setBad(true)
        return
      }
      editTime(cue.id, edge, t)
    }
    done.current = true
    onDone()
  }
  return (
    <input
      autoFocus
      value={value}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => {
        setValue(e.target.value)
        setBad(false)
      }}
      onBlur={() => {
        if (!done.current) {
          done.current = true
          const t = parseTime(value)
          if (t !== null) editTime(cue.id, edge, t)
          onDone()
        }
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') finish(false)
        else if (e.key === 'Enter') finish(true)
      }}
      className={cn(
        'w-full rounded border bg-background px-1 py-0.5 font-mono text-xs outline-none select-text',
        bad ? 'border-destructive' : 'border-ring'
      )}
      title="格式：分:秒.小数，例如 1:02.5"
    />
  )
}

interface RowProps {
  cue: Cue
  index: number
  selected: boolean
  playing: boolean
  hit: boolean
  issues?: CueIssue[]
  /** 字幕助手对这一行有待确认的修改 */
  pending: boolean
  editing: EditField | null
  maxChars: number
}

const Row = memo(function Row({
  cue,
  index,
  selected,
  playing,
  hit,
  issues,
  pending,
  editing,
  maxChars
}: RowProps): React.JSX.Element {
  const setEditing = useEditor((s) => s.setEditing)
  const stop = (): void => setEditing(null)
  const edit = (field: EditField) => (e: React.MouseEvent) => {
    e.stopPropagation()
    setEditing({ id: cue.id, field })
  }
  const timeIssue = issues?.some((i) => ['order', 'overlap', 'short', 'long'].includes(i.kind))
  const zhIssue = issues?.some((i) => i.kind === 'chars' || i.kind === 'empty')
  const n = zhLength(cue.zh)

  return (
    <div
      onMouseDown={(e) => {
        if (editing) return
        if (e.shiftKey) e.preventDefault() // 不要选中文字
        clickRow(cue.id, { shift: e.shiftKey, meta: e.metaKey || e.ctrlKey })
      }}
      className={cn(
        GRID,
        'items-start border-b px-1 text-sm',
        selected ? 'bg-sky-500/15' : playing ? 'bg-accent' : hit ? 'bg-yellow-400/10' : '',
        issues && !selected && 'bg-amber-400/10',
        pending && 'shadow-[inset_3px_0_0_var(--color-emerald-500)]'
      )}
      title={pending ? '字幕助手对这一行有待确认的修改（见右侧）' : undefined}
      style={{ minHeight: ROW_H }}
    >
      <div className="flex items-center gap-0.5 py-2 pl-1 text-xs text-muted-foreground tabular-nums">
        {playing ? <Play className="size-3 fill-current text-foreground" /> : null}
        {index + 1}
      </div>
      {(['start', 'end'] as const).map((edge) => (
        <div key={edge} className="py-1.5 pr-1" onDoubleClick={edit(edge)}>
          {editing === edge ? (
            <TimeEditor cue={cue} edge={edge} onDone={stop} />
          ) : (
            <span
              className={cn(
                'inline-block rounded px-1 py-0.5 font-mono text-xs tabular-nums',
                timeIssue && 'bg-amber-400/30',
                cue.edited?.time && 'underline decoration-dotted underline-offset-2'
              )}
            >
              {formatTime(cue[edge], 2)}
            </span>
          )}
        </div>
      ))}
      <div className="min-w-0 py-1.5 pr-2" onDoubleClick={edit('en')}>
        {editing === 'en' ? (
          <TextEditor cue={cue} field="en" onDone={stop} />
        ) : (
          <p className="line-clamp-2 px-1.5 py-0.5 text-[13px] leading-snug text-muted-foreground">
            {cue.en}
          </p>
        )}
      </div>
      <div className="min-w-0 py-1.5 pr-1" onDoubleClick={edit('zh')}>
        {editing === 'zh' ? (
          <TextEditor cue={cue} field="zh" onDone={stop} />
        ) : (
          <p
            className={cn(
              'line-clamp-2 rounded px-1.5 py-0.5 leading-snug',
              zhIssue && 'bg-amber-400/30',
              !cue.zh && 'text-muted-foreground italic'
            )}
          >
            {cue.zh || '（空）'}
            {n > maxChars && <span className="ml-1 text-xs text-amber-600 tabular-nums">{n}</span>}
          </p>
        )}
      </div>
      <div className="flex justify-center py-2.5">
        {issues && (
          <span title={issues.map((i) => i.message).join('\n')}>
            <TriangleAlert className="size-4 text-amber-500" />
          </span>
        )}
      </div>
    </div>
  )
})

export function CueTable({
  issues,
  hits,
  pending,
  maxChars
}: {
  issues: Map<string, CueIssue[]>
  /** 查找命中的行 */
  hits: Set<string>
  /** 字幕助手有待确认修改的行 */
  pending: Set<string>
  maxChars: number
}): React.JSX.Element {
  const cues = useEditor((s) => s.cues)
  const selected = useEditor((s) => s.selected)
  const active = useEditor((s) => s.active)
  const editing = useEditor((s) => s.editing)
  const playingIdx = usePlayer((p) => cueIndexAt(cues, p.time))
  const isPlaying = usePlayer((p) => p.playing)
  const scrollRef = useRef<HTMLDivElement>(null)

  const virtualizer = useVirtualizer({
    count: cues.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_H,
    overscan: 12,
    getItemKey: (i) => cues[i].id
  })

  // 键盘切换行时，让当前行保持可见
  useEffect(() => {
    if (!active) return
    const i = cues.findIndex((c) => c.id === active)
    if (i >= 0) virtualizer.scrollToIndex(i, { align: 'auto' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])

  // 播放时跟着滚动
  useEffect(() => {
    if (isPlaying && playingIdx >= 0 && !editing)
      virtualizer.scrollToIndex(playingIdx, { align: 'auto' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playingIdx, isPlaying])

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        className={cn(
          GRID,
          'shrink-0 border-b bg-muted/50 px-1 py-1.5 text-xs font-medium text-muted-foreground'
        )}
      >
        <div className="pl-1">#</div>
        <div>开始</div>
        <div>结束</div>
        <div className="px-1.5">英文</div>
        <div className="px-1.5">中文</div>
        <div />
      </div>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto" tabIndex={-1}>
        <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
          {virtualizer.getVirtualItems().map((v) => {
            const cue = cues[v.index]
            return (
              <div
                key={v.key}
                data-index={v.index}
                ref={virtualizer.measureElement}
                className="absolute inset-x-0"
                style={{ transform: `translateY(${v.start}px)` }}
              >
                <Row
                  cue={cue}
                  index={v.index}
                  selected={selected.has(cue.id)}
                  playing={v.index === playingIdx}
                  hit={hits.has(cue.id)}
                  issues={issues.get(cue.id)}
                  pending={pending.has(cue.id)}
                  editing={editing?.id === cue.id ? editing.field : null}
                  maxChars={maxChars}
                />
              </div>
            )
          })}
        </div>
        {cues.length === 0 && (
          <div className="p-8 text-center text-sm text-muted-foreground">
            还没有字幕。把视频播放到要加字幕的位置，点「新增」或按 ⌘I。
          </div>
        )}
      </div>
    </div>
  )
}
