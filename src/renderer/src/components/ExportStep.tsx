import { useCallback, useEffect, useState } from 'react'
import {
  Check,
  CircleAlert,
  FolderOpen,
  Loader2,
  Minus,
  Play,
  RotateCcw,
  Settings2,
  Square,
  TriangleAlert
} from 'lucide-react'
import type { ExportInspect, Project } from '@shared/types'
import { getPreset } from '@shared/styles'
import { Button } from '@renderer/components/ui/button'
import { Progress } from '@renderer/components/ui/progress'
import { ErrorNotice } from '@renderer/components/ErrorNotice'
import { formatBytes, formatDuration, timeAgo } from '@renderer/lib/format'
import { finalVideoUrl } from '@renderer/lib/media'
import { cn } from '@renderer/lib/utils'
import { useNav } from '@renderer/stores/nav'

const CODEC_LABEL = { hevc: 'H.265 硬件编码', h264: 'H.264 硬件编码' } as const
const QUALITY_LABEL = { standard: '标准码率', high: '高码率' } as const
const ENCODER_LABEL: Record<string, string> = {
  hevc_videotoolbox: 'H.265（硬件）',
  h264_videotoolbox: 'H.264（硬件）',
  libx264: 'H.264（软件）'
}

type RowState = 'ok' | 'warn' | 'none'

function Row({
  state,
  label,
  children
}: {
  state: RowState
  label: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <li className="flex items-start gap-2.5 text-sm">
      {state === 'ok' ? (
        <Check className="mt-0.5 size-4 shrink-0 text-success" />
      ) : state === 'warn' ? (
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-500" />
      ) : (
        <Minus className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      )}
      <span className="w-12 shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 flex-1">{children}</span>
    </li>
  )
}

export function ExportStep({ project: p }: { project: Project }): React.JSX.Element {
  const go = useNav((s) => s.go)
  const [info, setInfo] = useState<ExportInspect | null>(null)
  const [busy, setBusy] = useState(false)
  const s = p.steps.export
  const active = s.status === 'running' || s.status === 'queued'

  const refresh = useCallback(() => {
    window.api.exports.inspect(p.id).then(setInfo, (err) => console.error(err))
  }, [p.id])

  // 工作区有变化（剪辑、字幕、导出状态）时重新检查；切回窗口时也查一次（字幕文件可能在别处改过）
  useEffect(refresh, [refresh, p.updatedAt, p.export?.finishedAt])
  useEffect(() => {
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh])

  const act = async (fn: () => Promise<void>): Promise<void> => {
    setBusy(true)
    try {
      await fn()
    } finally {
      setBusy(false)
      refresh()
    }
  }

  const done = info?.hasOutput && p.export
  const canStart = !!info?.hasVideo && !active
  const video = done ? finalVideoUrl(p) : undefined

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6 p-6">
      <div className="flex flex-col gap-4 rounded-xl border p-5">
        <div className="flex items-center justify-between gap-4">
          <div className="flex flex-col gap-0.5">
            <h3 className="font-medium">导出成片</h3>
            <p className="text-xs text-muted-foreground">
              删掉剪辑区间、烧录中文字幕，一次编码生成 MP4
            </p>
          </div>
          <div className="flex gap-2">
            {active ? (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => act(() => window.api.exports.cancel(p.id))}
              >
                <Square />
                取消
              </Button>
            ) : (
              <Button
                size="sm"
                variant={info?.upToDate ? 'outline' : 'default'}
                disabled={busy || !canStart}
                onClick={() => act(() => window.api.exports.start(p.id))}
              >
                {s.status === 'error' || done ? <RotateCcw /> : <Play />}
                {s.status === 'error' ? '重试' : done ? '重新导出' : '开始导出'}
              </Button>
            )}
          </div>
        </div>

        {info ? (
          <ul className="flex flex-col gap-2">
            <Row state={info.hasVideo ? 'ok' : 'warn'} label="原片">
              {info.hasVideo ? (
                <>
                  {p.source.width && p.source.height
                    ? `${p.source.width}×${p.source.height}`
                    : '已下载'}
                  {info.duration > 0 && ` · ${formatDuration(info.duration)}`}
                </>
              ) : (
                '还没下载完成，先完成「素材」这一步'
              )}
            </Row>
            <Row state={info.cutCount > 0 ? 'ok' : 'none'} label="剪辑">
              {info.cutCount > 0
                ? `删掉 ${info.cutCount} 段，成片 ${formatDuration(info.outputDuration)}（原片 ${formatDuration(info.duration)}）`
                : `不剪，成片 ${formatDuration(info.outputDuration)}`}
            </Row>
            <Row
              state={
                info.subtitleError || !info.hasSubtitles || info.cueCount === 0 ? 'warn' : 'ok'
              }
              label="字幕"
            >
              {info.subtitleError ? (
                <span className="text-destructive">字幕文件读取失败：{info.subtitleError}</span>
              ) : !info.hasSubtitles ? (
                '还没有字幕，成片将不带字幕'
              ) : info.cueCount === 0 ? (
                '字幕都是空的或都在删除区间里，成片将不带字幕'
              ) : (
                <>
                  {info.cueCount} 条 · {getPreset(p.style.preset).name}
                  {info.sourceCueCount > info.cueCount && (
                    <span className="text-muted-foreground">
                      （另有 {info.sourceCueCount - info.cueCount} 条为空或在删除区间里，不会出现）
                    </span>
                  )}
                </>
              )}
            </Row>
            <Row state="ok" label="编码">
              {CODEC_LABEL[info.codec]} · {QUALITY_LABEL[info.quality]}
              <button
                className="ml-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                onClick={() => go({ page: 'settings' })}
              >
                <Settings2 className="size-3" />
                修改
              </button>
            </Row>
          </ul>
        ) : (
          <Loader2 className="size-4 animate-spin text-muted-foreground" />
        )}

        {active && (
          <div className="flex flex-col gap-1.5">
            <Progress value={s.progress} indeterminate={s.status === 'queued'} />
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 className="size-3 animate-spin" />
              {s.message ?? (s.status === 'queued' ? '排队中' : '正在导出')}
            </span>
          </div>
        )}

        {!active && done && !info?.upToDate && (
          <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
            <CircleAlert className="size-4 shrink-0 text-amber-500" />
            剪辑、字幕或导出设置在上次导出后有改动，成片需要重新导出
          </div>
        )}

        {s.status === 'error' && s.error && <ErrorNotice error={s.error} />}
      </div>

      {done && p.export && (
        <div className="flex flex-col gap-3 rounded-xl border p-5">
          <div className="flex items-center justify-between gap-4">
            <div className="flex flex-col gap-0.5">
              <h3 className={cn('font-medium', !info?.upToDate && 'text-muted-foreground')}>
                成片{!info?.upToDate && '（已过期）'}
              </h3>
              <p className="text-xs text-muted-foreground">
                {[
                  formatDuration(p.export.duration),
                  `${p.export.width}×${p.export.height}`,
                  formatBytes(p.export.size),
                  ENCODER_LABEL[p.export.encoder] ?? p.export.encoder,
                  `${p.export.cueCount} 条字幕`,
                  `耗时 ${formatDuration(p.export.elapsed)}`,
                  timeAgo(p.export.finishedAt)
                ].join(' · ')}
              </p>
            </div>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => info && window.api.system.showInFolder(info.outputPath)}
            >
              <FolderOpen />
              在访达中显示
            </Button>
          </div>
          {video && (
            <video
              key={video}
              src={video}
              controls
              preload="metadata"
              className="aspect-video w-full rounded-lg bg-black"
            />
          )}
        </div>
      )}
    </div>
  )
}
