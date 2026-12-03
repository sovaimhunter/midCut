import { useState } from 'react'
import { Check, ExternalLink, Loader2, Minus, Pause, Play, RotateCcw } from 'lucide-react'
import type { Project } from '@shared/types'
import { Button } from '@renderer/components/ui/button'
import { Progress } from '@renderer/components/ui/progress'
import { Cover } from '@renderer/components/Cover'
import { ErrorNotice } from '@renderer/components/ErrorNotice'
import {
  formatBytes,
  formatDuration,
  formatUploadDate,
  resolutionLabel
} from '@renderer/lib/format'
import { previewUrl } from '@renderer/lib/media'
import { cn } from '@renderer/lib/utils'
import { errorNeedsSettings, useNav } from '@renderer/stores/nav'

type ItemState = 'done' | 'pending' | 'missing'

function Item({
  state,
  label,
  note
}: {
  state: ItemState
  label: string
  note?: string
}): React.JSX.Element {
  return (
    <li className="flex items-center gap-2.5 text-sm">
      {state === 'done' ? (
        <Check className="size-4 text-success" />
      ) : state === 'missing' ? (
        <Minus className="size-4 text-amber-500" />
      ) : (
        <span className="size-4 rounded-full border-2 border-muted" />
      )}
      <span className={cn(state === 'pending' && 'text-muted-foreground')}>{label}</span>
      {note && <span className="text-muted-foreground">· {note}</span>}
    </li>
  )
}

function subsItem(p: Project): { state: ItemState; note?: string } {
  const subs = p.source.subs
  if (subs === undefined) return { state: 'pending' }
  if (subs === null)
    return { state: 'missing', note: '这个视频没有英文字幕，后续需要语音识别（暂不支持）' }
  return { state: 'done', note: subs.kind === 'manual' ? '人工字幕' : '自动字幕' }
}

export function SourceStep({ project: p }: { project: Project }): React.JSX.Element {
  const go = useNav((s) => s.go)
  const [busy, setBusy] = useState(false)
  const s = p.steps.source
  const active = s.status === 'running' || s.status === 'queued'
  const preview = previewUrl(p)
  const subs = subsItem(p)

  const act = async (fn: () => Promise<void>): Promise<void> => {
    setBusy(true)
    try {
      await fn()
    } finally {
      setBusy(false)
    }
  }
  const start = (): Promise<void> => act(() => window.api.workspaces.startSource(p.id))
  const pause = (): Promise<void> => act(() => window.api.workspaces.pauseSource(p.id))

  const meta = [
    p.source.channel,
    p.duration > 0 ? formatDuration(p.duration) : undefined,
    resolutionLabel(p),
    p.source.filesize ? `约 ${formatBytes(p.source.filesize)}` : undefined,
    formatUploadDate(p.source.uploadDate)
  ].filter(Boolean)

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6 p-6">
      <div className="flex gap-5">
        <Cover project={p} className="w-64" />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <h2 className="text-lg leading-snug font-semibold select-text">{p.title}</h2>
          <p className="text-sm text-muted-foreground">{meta.join(' · ')}</p>
          <a
            href={p.url}
            target="_blank"
            rel="noreferrer"
            className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            <ExternalLink className="size-3.5" />在 YouTube 打开
          </a>
        </div>
      </div>

      <div className="flex flex-col gap-4 rounded-xl border p-5">
        <div className="flex items-center justify-between gap-4">
          <h3 className="font-medium">素材</h3>
          <div className="flex gap-2">
            {active && (
              <Button size="sm" variant="outline" onClick={pause} disabled={busy}>
                <Pause />
                暂停
              </Button>
            )}
            {(s.status === 'paused' || s.status === 'idle') && (
              <Button size="sm" onClick={start} disabled={busy}>
                <Play />
                {s.status === 'paused' ? '继续下载' : '开始下载'}
              </Button>
            )}
            {s.status === 'error' && (
              <Button size="sm" onClick={start} disabled={busy}>
                <RotateCcw />
                重试
              </Button>
            )}
          </div>
        </div>

        <ul className="flex flex-col gap-2">
          <Item state={p.source.hasCover ? 'done' : 'pending'} label="封面" />
          <Item state={subs.state} label="英文字幕" note={subs.note} />
          <Item state={p.source.hasVideo ? 'done' : 'pending'} label="原片（最高画质）" />
          <Item state={p.source.hasPreview ? 'done' : 'pending'} label="预览视频（720p）" />
        </ul>

        {(active || s.status === 'paused') && (
          <div className="flex flex-col gap-1.5">
            <Progress value={s.progress} />
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              {active && <Loader2 className="size-3 animate-spin" />}
              {s.message ?? (s.status === 'paused' ? '已暂停' : '')}
              {s.progress !== undefined && ` · ${Math.round(s.progress * 100)}%`}
            </span>
          </div>
        )}

        {s.status === 'error' && s.error && (
          <ErrorNotice
            error={s.error}
            actions={
              errorNeedsSettings(s.error.code) && (
                <Button size="sm" variant="outline" onClick={() => go({ page: 'settings' })}>
                  去设置
                </Button>
              )
            }
          />
        )}

        {s.status === 'done' && (
          <p className="text-sm text-success">素材已就绪，可以进入下一步。</p>
        )}
      </div>

      {preview && (
        <div className="flex flex-col gap-2">
          <h3 className="font-medium">预览</h3>
          <video
            src={preview}
            controls
            className="aspect-video w-full rounded-xl bg-black"
            preload="metadata"
          />
        </div>
      )}
    </div>
  )
}
