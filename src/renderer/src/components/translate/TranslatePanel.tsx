import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, CircleAlert, Languages, Loader2, RotateCcw, Square } from 'lucide-react'
import {
  DEFAULT_TRANSLATE_SETTINGS,
  cueWarnings,
  type Cue,
  type CueWarning,
  type TranslateOverview
} from '@shared/subtitle'
import type { TaskInfo } from '@shared/types'
import { Button } from '@renderer/components/ui/button'
import { formatTime } from '@renderer/lib/time'
import { cn } from '@renderer/lib/utils'
import { useSettings } from '@renderer/stores/settings'
import { useTasks } from '@renderer/stores/tasks'

const WARNING_LABELS: Record<CueWarning, string> = {
  tooLong: '字数超限',
  tooLongDuration: '时长太长',
  tooShort: '时长太短',
  overlap: '和下一条重叠',
  emptyZh: '没有译文'
}

/** 这个工作区最新的一个翻译任务 */
function useLatestTranslateTask(dir: string): TaskInfo | undefined {
  return useTasks((s) => {
    let latest: TaskInfo | undefined
    for (const t of Object.values(s.tasks)) {
      if (t.kind !== 'translate' || t.workspaceId !== dir) continue
      if (!latest || t.createdAt > latest.createdAt) latest = t
    }
    return latest
  })
}

/**
 * ③ 翻译步骤的内容区（方案 §3）。
 * 只依赖工作区目录：M1 的工作区页面合并进来后直接 <TranslatePanel workspaceDir=... /> 即可。
 */
export function TranslatePanel({ workspaceDir }: { workspaceDir: string }): React.JSX.Element {
  const [overview, setOverview] = useState<TranslateOverview | null>(null)
  const [cues, setCues] = useState<Cue[] | null>(null)
  const [onlyWarnings, setOnlyWarnings] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)
  const settings = useSettings((s) => s.settings)
  const task = useLatestTranslateTask(workspaceDir)
  const busy = task?.status === 'queued' || task?.status === 'running'

  // 切换工作区、任务状态变化（开始 / 结束）时重新读取
  const taskStatus = task?.status
  useEffect(() => {
    let alive = true
    void Promise.all([
      window.api.translate.overview(workspaceDir),
      window.api.translate.getCues(workspaceDir)
    ]).then(([ov, cs]) => {
      if (!alive) return
      setOverview(ov)
      setCues(cs)
    })
    return () => {
      alive = false
    }
  }, [workspaceDir, taskStatus])

  const start = async (): Promise<void> => {
    setConfirmReset(false)
    await window.api.translate.start(workspaceDir)
  }

  const restart = async (): Promise<void> => {
    setConfirmReset(false)
    await window.api.translate.reset(workspaceDir)
    await window.api.translate.start(workspaceDir)
  }

  const translateSettings = settings?.translate
  const rows = useMemo(() => {
    const limits = translateSettings ?? DEFAULT_TRANSLATE_SETTINGS
    return (cues ?? []).map((c, k, all) => ({
      cue: c,
      n: k + 1,
      warnings: cueWarnings(c, all[k + 1], limits)
    }))
  }, [cues, translateSettings])
  const warnCount = rows.filter((r) => r.warnings.length > 0).length
  const shown = onlyWarnings ? rows.filter((r) => r.warnings.length > 0) : rows

  if (!overview) {
    return <div className="p-8 text-sm text-muted-foreground">加载中…</div>
  }

  const partial =
    overview.batchesDone !== undefined &&
    overview.batchesTotal !== undefined &&
    overview.batchesDone < overview.batchesTotal &&
    overview.batchesDone > 0

  return (
    <div className="flex h-full flex-col">
      {/* 顶部：概况和操作 */}
      <div className="flex flex-col gap-3 border-b px-6 py-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex flex-col gap-1 text-sm">
            {overview.hasVtt ? (
              <span>
                英文字幕：{overview.kind === 'manual' ? '人工字幕' : '自动字幕'} ·{' '}
                {overview.kind === 'manual' ? '短语' : '词'} {overview.wordCount ?? 0} 个
                {overview.hasCues && ` · 已翻译 ${overview.cueCount} 条`}
              </span>
            ) : (
              <span className="text-destructive">
                没有找到英文字幕（source/subs.en.vtt），请先完成「素材」步骤
              </span>
            )}
            {partial && !busy && (
              <span className="text-muted-foreground">
                上次翻译到 {overview.batchesDone}/{overview.batchesTotal} 批，可以接着翻
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {busy ? (
              <Button variant="outline" size="sm" onClick={() => window.api.tasks.cancel(task!.id)}>
                <Square />
                暂停
              </Button>
            ) : confirmReset ? (
              <>
                <span className="text-sm text-muted-foreground">
                  会覆盖现有字幕（包括手动改过的），确定吗？
                </span>
                <Button variant="destructive" size="sm" onClick={restart}>
                  确定重新翻译
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirmReset(false)}>
                  取消
                </Button>
              </>
            ) : (
              <>
                {(overview.hasCues || partial) && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!overview.hasVtt}
                    onClick={() => (overview.hasCues ? setConfirmReset(true) : void restart())}
                  >
                    <RotateCcw />
                    重新翻译
                  </Button>
                )}
                {!overview.hasCues && (
                  <Button size="sm" disabled={!overview.hasVtt} onClick={start}>
                    <Languages />
                    {partial ? '继续翻译' : '开始翻译'}
                  </Button>
                )}
              </>
            )}
          </div>
        </div>

        {busy && (
          <div className="flex flex-col gap-1.5">
            <div className="h-2 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-primary transition-[width]"
                style={{ width: `${Math.round((task?.progress ?? 0) * 100)}%` }}
              />
            </div>
            <span className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-3 animate-spin" />
              {task?.status === 'queued' ? '排队中（另一个工作区正在翻译）' : task?.message}
            </span>
          </div>
        )}
        {task?.status === 'error' && (
          <div className="flex items-start gap-2 text-sm text-destructive">
            <CircleAlert className="mt-0.5 size-4 shrink-0" />
            <span className="break-all">
              {task.error}
              {partial && '。已完成的批次都保存了，点「继续翻译」接着跑'}
            </span>
          </div>
        )}
        {task?.status === 'done' && overview.hasCues && (
          <div className="flex items-center gap-2 text-sm text-success">
            <CheckCircle2 className="size-4" />
            {task.message}
          </div>
        )}
      </div>

      {/* 结果预览（逐行校对在 ④ 字幕步骤做） */}
      {cues && (
        <>
          <div className="flex items-center gap-3 px-6 py-2 text-xs text-muted-foreground">
            <span>共 {rows.length} 条</span>
            {warnCount > 0 && (
              <label className="flex cursor-pointer items-center gap-1.5 text-amber-600 dark:text-amber-400">
                <input
                  type="checkbox"
                  checked={onlyWarnings}
                  onChange={(e) => setOnlyWarnings(e.target.checked)}
                />
                只看需要注意的 {warnCount} 条
              </label>
            )}
          </div>
          <div className="flex-1 overflow-y-auto px-6 pb-6">
            <table className="w-full table-fixed text-sm">
              <thead className="sticky top-0 bg-background text-left text-xs text-muted-foreground">
                <tr className="border-b">
                  <th className="w-12 py-2 font-medium">#</th>
                  <th className="w-36 py-2 font-medium">时间</th>
                  <th className="py-2 pr-4 font-medium">英文</th>
                  <th className="py-2 font-medium">中文</th>
                </tr>
              </thead>
              <tbody>
                {shown.map(({ cue, n, warnings }) => (
                  <tr
                    key={cue.id}
                    className={cn(
                      'border-b align-top',
                      warnings.length > 0 && 'bg-amber-50 dark:bg-amber-500/10'
                    )}
                    title={warnings.map((w) => WARNING_LABELS[w]).join('、') || undefined}
                  >
                    <td className="py-1.5 text-muted-foreground tabular-nums">{n}</td>
                    <td className="py-1.5 text-muted-foreground tabular-nums">
                      {formatTime(cue.start)}–{formatTime(cue.end)}
                    </td>
                    <td className="py-1.5 pr-4 text-muted-foreground select-text">{cue.en}</td>
                    <td className="py-1.5 select-text">
                      {cue.zh}
                      {warnings.length > 0 && (
                        <span className="ml-2 text-xs text-amber-600 dark:text-amber-400">
                          {warnings.map((w) => WARNING_LABELS[w]).join('、')}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}
