import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  CircleCheck,
  Combine,
  FileText,
  History,
  Keyboard,
  Loader2,
  Plus,
  Redo2,
  Search,
  Split,
  Trash2,
  TriangleAlert,
  Undo2
} from 'lucide-react'
import { STYLE_PRESETS } from '@shared/styles'
import {
  ALIGN_BOTTOM,
  ALIGN_TOP,
  DEFAULT_VALIDATION,
  isCueChange,
  isOpen,
  validateCues
} from '@shared/subtitle'
import type { Project } from '@shared/types'
import { Button } from '@renderer/components/ui/button'
import { Dialog } from '@renderer/components/ui/dialog'
import { AgentPanel } from '@renderer/components/subtitle/AgentPanel'
import { CueTable } from '@renderer/components/subtitle/CueTable'
import { CueTrack } from '@renderer/components/subtitle/CueTrack'
import { FindReplace } from '@renderer/components/subtitle/FindReplace'
import { HistoryDialog } from '@renderer/components/subtitle/HistoryDialog'
import { VideoPane } from '@renderer/components/subtitle/VideoPane'
import {
  NUDGE_STEP,
  deleteSelected,
  insertAtPlayhead,
  jumpToIssue,
  mergeSelected,
  moveActive,
  nudgeSelected,
  selectAll,
  setEdgeToPlayhead,
  splitSelected
} from '@renderer/lib/subtitleActions'
import { cn } from '@renderer/lib/utils'
import { useAgent } from '@renderer/stores/agent'
import { player } from '@renderer/stores/player'
import { useEditor } from '@renderer/stores/subtitleEditor'
import { useSettings } from '@renderer/stores/settings'

const SHORTCUTS: [string, string][] = [
  ['↑ / ↓', '切换行（按住 Shift 多选）'],
  ['空格', '播放 / 暂停'],
  ['← / →', '后退 / 前进 1 秒（Shift：5 秒）'],
  ['Enter', '编辑中文（双击单元格也可以编辑任意列）'],
  ['编辑时 Enter / Esc', '保存 / 取消'],
  ['编辑中文时 ⌘ Enter', '在光标处拆成两条'],
  ['[ / ]', `开始时间 −/+ ${NUDGE_STEP} 秒`],
  ['Shift [ / ]', `结束时间 −/+ ${NUDGE_STEP} 秒`],
  ['⌥ [ / ⌥ ]', '用当前播放位置作为开始 / 结束'],
  ['⌘ Enter', '在播放头处拆分选中的行'],
  ['⌘ J', '合并选中的相邻行'],
  ['⌘ I', '在播放位置插入一条空白字幕'],
  ['Delete', '删除选中的行'],
  ['⌘ Z / ⌘ ⇧ Z', '撤销 / 重做'],
  ['⌘ F', '查找替换'],
  ['⌘ A', '全选'],
  ['F8 / ⇧ F8', '下一个 / 上一个提示']
]

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
}

function SaveState(): React.JSX.Element {
  const state = useEditor((s) => s.saveState)
  return (
    <span
      className={cn(
        'flex items-center gap-1 text-xs whitespace-nowrap',
        state === 'error' ? 'text-destructive' : 'text-muted-foreground'
      )}
    >
      {state === 'saved' && <Check className="size-3.5" />}
      {(state === 'saving' || state === 'pending') && <Loader2 className="size-3.5 animate-spin" />}
      {state === 'saved' ? '已保存' : state === 'error' ? '保存失败' : '保存中'}
    </span>
  )
}

/** 还没有字幕时 */
function EmptyState({ project }: { project: Project }): React.JSX.Element {
  const hasVtt = useEditor((s) => s.hasVtt)
  const load = useEditor((s) => s.load)
  const [busy, setBusy] = useState(false)
  const run = async (fn: () => Promise<void>): Promise<void> => {
    setBusy(true)
    try {
      await fn()
      await load(project.id)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="mx-auto flex max-w-lg flex-col items-center gap-4 p-10 text-center">
      <FileText className="size-10 text-muted-foreground" />
      <div>
        <p className="font-medium">还没有字幕</p>
        <p className="mt-1 text-sm text-muted-foreground">
          完成 ③ 翻译 之后，就可以在这里逐行校对。
        </p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        {hasVtt && (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => run(() => window.api.subtitles.importFromVtt(project.id))}
          >
            {busy && <Loader2 className="animate-spin" />}
            先用英文字幕生成（中文留空）
          </Button>
        )}
        <Button
          variant="ghost"
          disabled={busy}
          onClick={() => run(() => window.api.subtitles.createEmpty(project.id))}
        >
          从空白开始手动打轴
        </Button>
      </div>
    </div>
  )
}

export function SubtitleStep({ project }: { project: Project }): React.JSX.Element {
  const status = useEditor((s) => s.status)
  const loadError = useEditor((s) => s.error)
  const cues = useEditor((s) => s.cues)
  const canUndo = useEditor((s) => s.undoStack.length > 0)
  const canRedo = useEditor((s) => s.redoStack.length > 0)
  const selectedCount = useEditor((s) => s.selected.size)
  // 字数上限和翻译断句共用「设置 → 翻译」里的值
  const maxChars = useSettings((s) => s.settings?.translate.maxChars ?? DEFAULT_VALIDATION.maxChars)
  const [finding, setFinding] = useState(false)
  const [hits, setHits] = useState<Set<string>>(new Set())
  const [historyOpen, setHistoryOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [showAgent, setShowAgent] = useState(true)
  const changeset = useAgent((s) => s.changeset)
  const reviewed = project.steps.subtitle.status === 'done'

  useEffect(() => {
    void useEditor.getState().load(project.id)
    return () => {
      void useEditor.getState().flush()
      player.pause()
    }
  }, [project.id])

  // 有字幕以后才能用字幕助手
  const ready = status === 'ready'
  useEffect(() => {
    if (!ready) return
    void useAgent.getState().open(project.id)
    return () => useAgent.getState().close()
  }, [ready, project.id])

  /** 字幕助手有待确认修改的行（表格里标出来） */
  const pending = useMemo(() => {
    const ids = new Set<string>()
    for (const c of changeset?.changes ?? []) {
      if (isCueChange(c) && isOpen(c)) c.before.forEach((b) => ids.add(b.id))
    }
    return ids
  }, [changeset])

  // 提示几秒后自动消失
  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(null), 3000)
    return () => clearTimeout(t)
  }, [notice])

  const issues = useMemo(
    () => validateCues(cues, { ...DEFAULT_VALIDATION, maxChars }),
    [cues, maxChars]
  )
  const issueIds = useMemo(() => new Set(issues.keys()), [issues])
  const onHits = useCallback((h: Set<string>) => setHits(h), [])

  const report = (msg: string | null): void => {
    if (msg) setNotice(msg)
  }

  // ---------- 快捷键 ----------
  useEffect(() => {
    if (status !== 'ready') return
    const onKey = (e: KeyboardEvent): void => {
      if (isTyping(e.target) || e.defaultPrevented) return
      if (document.querySelector('[role="dialog"]')) return
      const meta = e.metaKey || e.ctrlKey
      const handled = (): void => e.preventDefault()

      if (meta && e.key.toLowerCase() === 'z') {
        handled()
        if (e.shiftKey) useEditor.getState().redo()
        else useEditor.getState().undo()
        return
      }
      if (meta && e.key.toLowerCase() === 'f') return (handled(), setFinding(true))
      if (meta && e.key.toLowerCase() === 'a') return (handled(), selectAll())
      if (meta && e.key.toLowerCase() === 'j') return (handled(), report(mergeSelected()))
      if (meta && e.key.toLowerCase() === 'i') return (handled(), void insertAtPlayhead())
      if (meta && e.key === 'Enter') return (handled(), report(splitSelected()))
      if (meta) return

      switch (e.code) {
        case 'BracketLeft':
        case 'BracketRight': {
          handled()
          const sign = e.code === 'BracketLeft' ? -1 : 1
          if (e.altKey) setEdgeToPlayhead(sign < 0 ? 'start' : 'end')
          else nudgeSelected(e.shiftKey ? 'end' : 'start', sign * NUDGE_STEP)
          return
        }
      }
      switch (e.key) {
        case 'ArrowUp':
        case 'ArrowDown':
          handled()
          moveActive(e.key === 'ArrowUp' ? -1 : 1, e.shiftKey)
          return
        case 'ArrowLeft':
        case 'ArrowRight':
          handled()
          player.seek(player.now() + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 5 : 1))
          return
        case ' ':
          handled()
          player.toggle()
          return
        case 'Enter': {
          const { active, setEditing } = useEditor.getState()
          if (active) {
            handled()
            setEditing({ id: active, field: 'zh' })
          }
          return
        }
        case 'Backspace':
        case 'Delete':
          handled()
          deleteSelected()
          return
        case 'Escape':
          useEditor.getState().select([], null)
          return
        case 'F8':
          handled()
          jumpToIssue(issueIds, e.shiftKey ? -1 : 1)
          return
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [status, issueIds])

  const setStyle = (style: Project['style']): void => {
    void window.api.subtitles.setStyle(project.id, style)
  }

  if (!project.source.hasPreview) {
    return (
      <div className="p-10 text-center text-sm text-muted-foreground">
        素材还没下载完，预览视频生成以后才能校对字幕。
      </div>
    )
  }
  if (status === 'loading') {
    return (
      <div className="flex justify-center p-10">
        <Loader2 className="animate-spin text-muted-foreground" />
      </div>
    )
  }
  if (status === 'error') {
    return (
      <div className="p-10 text-center text-sm text-destructive">读取字幕失败：{loadError}</div>
    )
  }
  if (status === 'empty') return <EmptyState project={project} />

  const top = project.style.alignment === ALIGN_TOP

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* 工具栏 */}
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b px-3 py-1.5">
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          disabled={!canUndo}
          onClick={() => useEditor.getState().undo()}
          title="撤销（⌘Z）"
        >
          <Undo2 />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          disabled={!canRedo}
          onClick={() => useEditor.getState().redo()}
          title="重做（⌘⇧Z）"
        >
          <Redo2 />
        </Button>
        <div className="mx-1 h-5 w-px bg-border" />
        <Button
          variant="ghost"
          size="sm"
          onClick={() => insertAtPlayhead()}
          title="在播放位置插入（⌘I）"
        >
          <Plus />
          新增
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => report(splitSelected())}
          title="在播放头处拆分（⌘Enter）"
        >
          <Split />
          拆分
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={selectedCount < 2}
          onClick={() => report(mergeSelected())}
          title="合并选中的相邻行（⌘J）"
        >
          <Combine />
          合并
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={selectedCount === 0}
          onClick={deleteSelected}
          title="删除选中的行（Delete）"
        >
          <Trash2 />
          删除
        </Button>
        <div className="mx-1 h-5 w-px bg-border" />
        <Button
          variant={finding ? 'secondary' : 'ghost'}
          size="sm"
          onClick={() => setFinding((f) => !f)}
          title="查找替换（⌘F）"
        >
          <Search />
          查找替换
        </Button>
        {issues.size > 0 ? (
          <div className="flex items-center rounded-md bg-amber-400/15 text-amber-700 dark:text-amber-400">
            <span className="flex items-center gap-1 pl-2 text-xs" title="不影响保存，只是提醒">
              <TriangleAlert className="size-3.5" />
              {issues.size} 条提示
            </span>
            <button
              className="p-1.5"
              onClick={() => jumpToIssue(issueIds, -1)}
              title="上一个（⇧F8）"
            >
              <ChevronUp className="size-3.5" />
            </button>
            <button
              className="p-1.5 pl-0"
              onClick={() => jumpToIssue(issueIds, 1)}
              title="下一个（F8）"
            >
              <ChevronDown className="size-3.5" />
            </button>
          </div>
        ) : (
          <span className="flex items-center gap-1 px-2 text-xs text-muted-foreground">
            <CircleCheck className="size-3.5 text-success" />
            没有问题
          </span>
        )}
        {notice && <span className="ml-1 text-xs text-amber-600">{notice}</span>}
        <div className="ml-auto flex items-center gap-1">
          <SaveState />
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            onClick={() => setHelpOpen(true)}
            title="快捷键"
          >
            <Keyboard />
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setHistoryOpen(true)}>
            <History />
            版本历史
          </Button>
          <Button
            variant={showAgent ? 'secondary' : 'ghost'}
            size="sm"
            onClick={() => setShowAgent((v) => !v)}
            title="用自然语言让助手改字幕"
          >
            <Bot />
            字幕助手
            {pending.size > 0 && (
              <span className="rounded-full bg-emerald-500 px-1.5 text-[10px] leading-4 text-white">
                {changeset?.changes.filter(isOpen).length}
              </span>
            )}
          </Button>
          <Button
            size="sm"
            variant={reviewed ? 'outline' : 'default'}
            onClick={async () => {
              await useEditor.getState().flush()
              await window.api.subtitles.setReviewed(project.id, !reviewed)
            }}
            title={reviewed ? '重新打开校对' : '标记这个视频的字幕已经校对完'}
          >
            {reviewed ? <CircleCheck className="text-success" /> : <Check />}
            {reviewed ? '已校对' : '完成校对'}
          </Button>
        </div>
      </div>

      {/* 视频 + 表格 */}
      <div className="flex min-h-0 flex-1">
        <div className="flex w-[44%] max-w-[640px] min-w-[320px] shrink-0 flex-col gap-3 overflow-y-auto border-r p-3">
          <VideoPane project={project} onStyleChange={setStyle} />
          <div className="flex flex-col gap-2 text-sm">
            <div className="flex items-center gap-2">
              <span className="w-10 shrink-0 text-muted-foreground">样式</span>
              <div className="flex flex-wrap gap-1">
                {STYLE_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => setStyle({ ...project.style, preset: p.id })}
                    className={cn(
                      'rounded-md border px-2 py-1 text-xs',
                      project.style.preset === p.id
                        ? 'border-foreground bg-accent font-medium'
                        : 'hover:bg-accent'
                    )}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-10 shrink-0 text-muted-foreground">位置</span>
              <div className="flex gap-1">
                {[
                  { label: '底部', alignment: ALIGN_BOTTOM },
                  { label: '顶部', alignment: ALIGN_TOP }
                ].map((o) => (
                  <button
                    key={o.label}
                    onClick={() => setStyle({ ...project.style, alignment: o.alignment })}
                    className={cn(
                      'rounded-md border px-2 py-1 text-xs',
                      (o.alignment === ALIGN_TOP) === top
                        ? 'border-foreground bg-accent font-medium'
                        : 'hover:bg-accent'
                    )}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
              <span className="text-xs text-muted-foreground">
                边距 {project.style.marginV} · 在画面上直接拖动字幕调整
              </span>
            </div>
          </div>
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          {finding && <FindReplace onClose={() => setFinding(false)} onHits={onHits} />}
          <CueTable issues={issues} hits={hits} pending={pending} maxChars={maxChars} />
          <div className="shrink-0 border-t px-3 py-1 text-xs text-muted-foreground">
            共 {cues.length} 行{selectedCount > 1 && ` · 已选 ${selectedCount} 行`}
            {' · '}双击单元格编辑，↑↓ 切换，空格播放
          </div>
        </div>
        {showAgent && <AgentPanel />}
      </div>

      {/* 字幕块轨道 */}
      <div className="shrink-0 border-t px-3 pt-1.5 pb-3">
        <CueTrack cuts={project.cuts} duration={project.duration} />
      </div>

      <HistoryDialog open={historyOpen} onClose={() => setHistoryOpen(false)} />
      <Dialog open={helpOpen} onClose={() => setHelpOpen(false)} title="快捷键">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          {SHORTCUTS.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="font-mono text-xs leading-5 whitespace-nowrap text-muted-foreground">
                {k}
              </dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </Dialog>
    </div>
  )
}
