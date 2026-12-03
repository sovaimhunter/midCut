import { useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft,
  FlaskConical,
  History,
  Loader2,
  Redo2,
  Search,
  Subtitles,
  Undo2
} from 'lucide-react'
import { formatTime, stagedView } from '@shared/subtitle'
import { cn } from '@renderer/lib/utils'
import { guarded, useSubtitle } from '@renderer/stores/subtitle'
import { Button } from '@renderer/components/ui/button'
import { CueTable } from '@renderer/components/subtitle/CueTable'
import { AgentPanel } from '@renderer/components/subtitle/AgentPanel'

/**
 * ④ 字幕页（方案 §4.4）。M5 范围：表格 + 字幕助手 + 暂存区对比 + 撤销 / 版本历史。
 * TODO(合并 M1/M4)：进入方式改成工作区步骤栏；左侧换成 M4 的视频预览和样式面板。
 */
export function SubtitlePage(): React.JSX.Element {
  const workspaceId = useSubtitle((s) => s.workspaceId)
  return workspaceId ? <Editor /> : <Picker />
}

function Picker(): React.JSX.Element {
  const open = useSubtitle((s) => s.open)
  const [list, setList] = useState<{ id: string; title: string }[] | null>(null)
  const [creating, setCreating] = useState(false)

  useEffect(() => {
    void window.api.subtitles.listWorkspaces().then(setList)
  }, [])

  const createDemo = async (): Promise<void> => {
    setCreating(true)
    try {
      await open(await window.api.subtitles.createDemo())
    } finally {
      setCreating(false)
    }
  }

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4 px-8 pt-8">
      <h1 className="text-xl font-semibold">字幕</h1>
      <p className="text-sm text-muted-foreground">
        选择一个已经翻译好的工作区（有 subtitles/current.json）。
      </p>
      <ul className="divide-y rounded-lg border">
        {list === null && <li className="px-4 py-3 text-sm text-muted-foreground">读取中…</li>}
        {list?.length === 0 && (
          <li className="px-4 py-3 text-sm text-muted-foreground">还没有带字幕的工作区</li>
        )}
        {list?.map((w) => (
          <li key={w.id}>
            <button
              onClick={() => open(w.id)}
              className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm hover:bg-accent"
            >
              <Subtitles className="size-4 text-muted-foreground" />
              <span className="flex-1 truncate">{w.title}</span>
              <span className="text-xs text-muted-foreground">{w.id}</span>
            </button>
          </li>
        ))}
      </ul>
      <div>
        <Button variant="outline" onClick={createDemo} disabled={creating}>
          {creating ? <Loader2 className="animate-spin" /> : <FlaskConical />}
          生成示例工作区
        </Button>
        <p className="mt-2 text-xs text-muted-foreground">
          用一段模拟的赛事解说字幕体验字幕助手（翻译和下载在其他里程碑实现）。
        </p>
      </div>
    </div>
  )
}

function Editor(): React.JSX.Element {
  const s = useSubtitle()
  const [filter, setFilter] = useState('')
  const [showHistory, setShowHistory] = useState(false)

  // 提示几秒后自动消失
  useEffect(() => {
    if (!s.notice) return
    const t = setTimeout(() => useSubtitle.getState().notify(null), 5000)
    return () => clearTimeout(t)
  }, [s.notice])

  const staged = useMemo(() => stagedView(s.cues, s.changeset).cues, [s.cues, s.changeset])
  const nowCue = useMemo(() => {
    if (s.playhead === null) return null
    return staged.find((c) => c.start <= s.playhead! + 1e-6 && c.end > s.playhead!) ?? null
  }, [staged, s.playhead])

  const head = s.history?.versions.find((v) => v.version === s.history?.head)
  const canUndo = Boolean(head?.parent)
  const canRedo = (s.history?.redo.length ?? 0) > 0
  const id = s.workspaceId!

  // Cmd+Z / Cmd+Shift+Z
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!e.metaKey || e.key.toLowerCase() !== 'z') return
      if ((e.target as HTMLElement).closest('input, textarea')) return
      e.preventDefault()
      void guarded(() =>
        e.shiftKey ? window.api.subtitles.redo(id) : window.api.subtitles.undo(id)
      )
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [id])

  if (s.loading) {
    return (
      <div className="flex h-full items-center justify-center text-muted-foreground">
        <Loader2 className="animate-spin" />
      </div>
    )
  }
  if (s.error) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-sm">
        <p className="text-destructive">{s.error}</p>
        <Button variant="outline" onClick={s.close}>
          返回
        </Button>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0">
      {/* 左：预览 + 版本 */}
      <section className="flex w-72 shrink-0 flex-col gap-3 border-r p-3 pt-12">
        <button
          onClick={s.close}
          className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" />
          换一个工作区
        </button>
        <h2 className="line-clamp-2 text-sm font-medium" title={s.title}>
          {s.title}
        </h2>
        {/* TODO(合并 M4)：换成真实的视频预览，playhead 由 <video> 驱动 */}
        <div className="relative flex aspect-video items-end justify-center rounded-md bg-black p-2">
          <span className="absolute top-1.5 left-2 font-mono text-[10px] text-white/50">
            {s.playhead !== null ? formatTime(s.playhead) : '点一行定位'}
          </span>
          {nowCue && (
            <span className="rounded bg-black/40 px-1 text-center text-sm text-white [text-shadow:0_0_3px_#000]">
              {nowCue.zh}
            </span>
          )}
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={!canUndo}
            onClick={() => guarded(() => window.api.subtitles.undo(id))}
          >
            <Undo2 />
            撤销
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!canRedo}
            onClick={() => guarded(() => window.api.subtitles.redo(id))}
          >
            <Redo2 />
            重做
          </Button>
          <Button
            variant={showHistory ? 'secondary' : 'outline'}
            size="sm"
            onClick={() => setShowHistory(!showHistory)}
          >
            <History />
            版本
          </Button>
        </div>
        {showHistory && s.history && (
          <ol className="min-h-0 flex-1 overflow-y-auto rounded-md border text-xs">
            {[...s.history.versions].reverse().map((v) => {
              const isHead = v.version === s.history!.head
              const undone = s.history!.redo.includes(v.version)
              return (
                <li
                  key={v.version}
                  className={cn(
                    'flex items-center gap-2 border-b px-2 py-1.5',
                    isHead && 'bg-accent'
                  )}
                >
                  <span className="font-mono text-muted-foreground">
                    v{String(v.version).padStart(3, '0')}
                  </span>
                  <span
                    className={cn(
                      'min-w-0 flex-1 truncate',
                      undone && 'text-muted-foreground line-through'
                    )}
                    title={v.label}
                  >
                    {v.label}
                  </span>
                  <span className="text-muted-foreground">
                    {new Date(v.createdAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit'
                    })}
                  </span>
                  {!isHead && (
                    <button
                      className="rounded px-1 text-muted-foreground hover:bg-background hover:text-foreground"
                      onClick={() => guarded(() => window.api.subtitles.restore(id, v.version))}
                    >
                      回到
                    </button>
                  )}
                </li>
              )
            })}
          </ol>
        )}
      </section>

      {/* 中：表格 */}
      <section className="flex min-w-0 flex-1 flex-col pt-10">
        <div className="flex items-center gap-2 border-b px-3 py-2">
          <Search className="size-4 text-muted-foreground" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="搜索"
            className="min-w-0 flex-1 bg-transparent text-sm outline-none"
          />
          <span className="text-xs text-muted-foreground">
            {s.selected.length > 1 ? `已选 ${s.selected.length} 行 · ` : ''}共 {staged.length} 行
          </span>
        </div>
        {s.notice && (
          <div className="border-b bg-amber-500/10 px-3 py-1.5 text-xs text-amber-700 dark:text-amber-300">
            {s.notice}
          </div>
        )}
        <CueTable filter={filter} />
      </section>

      {/* 右：字幕助手 */}
      <div className="flex pt-10">
        <AgentPanel />
      </div>
    </div>
  )
}
