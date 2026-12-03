import { useState } from 'react'
import { ArrowLeft, Check, FolderOpen, Loader2, Trash2, TriangleAlert } from 'lucide-react'
import type { Project, StepId, StepState } from '@shared/types'
import { Button } from '@renderer/components/ui/button'
import { Dialog } from '@renderer/components/ui/dialog'
import { CutStep } from '@renderer/components/CutStep'
import { ExportStep } from '@renderer/components/ExportStep'
import { SourceStep } from '@renderer/components/SourceStep'
import { SubtitleStep } from '@renderer/components/SubtitleStep'
import { TranslatePanel } from '@renderer/components/translate/TranslatePanel'
import { UploadStep } from '@renderer/components/UploadStep'
import { cn } from '@renderer/lib/utils'
import { useNav } from '@renderer/stores/nav'
import { useWorkspaces } from '@renderer/stores/workspaces'

/** available：这一步现在能不能点进去；返回字符串 = 不能，字符串是原因 */
const STEPS: { id: StepId; label: string; available(p: Project): true | string }[] = [
  { id: 'source', label: '素材', available: () => true },
  {
    id: 'cut',
    label: '剪辑',
    available: (p) => p.source.hasPreview || '素材下载完成后才能剪辑'
  },
  {
    id: 'translate',
    label: '翻译',
    available: (p) =>
      p.source.subs
        ? true
        : p.source.subs === null
          ? '这个视频没有英文字幕'
          : '英文字幕下载完成后才能翻译'
  },
  { id: 'subtitle', label: '字幕', available: () => true },
  { id: 'export', label: '导出', available: () => true },
  { id: 'upload', label: '投稿', available: () => true }
]

function StepBadge({ state, index }: { state: StepState; index: number }): React.JSX.Element {
  const base = 'flex size-5 items-center justify-center rounded-full text-[11px] font-medium'
  switch (state.status) {
    case 'done':
      return (
        <span className={cn(base, 'bg-success text-white')}>
          <Check className="size-3" strokeWidth={3} />
        </span>
      )
    case 'running':
    case 'queued':
      return <Loader2 className="size-5 animate-spin text-muted-foreground" />
    case 'error':
    case 'stale':
      return <TriangleAlert className="size-5 text-amber-500" />
    default:
      return <span className={cn(base, 'border text-muted-foreground')}>{index + 1}</span>
  }
}

function DeleteDialog({
  project,
  open,
  onClose
}: {
  project: Project
  open: boolean
  onClose(): void
}): React.JSX.Element {
  const go = useNav((s) => s.go)
  const [busy, setBusy] = useState(false)
  return (
    <Dialog open={open} onClose={() => !busy && onClose()} title="删除工作区">
      <p className="text-sm">「{project.title}」的整个工作区（包括下载的视频）会被移到废纸篓。</p>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose} disabled={busy}>
          取消
        </Button>
        <Button
          variant="destructive"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            try {
              await window.api.workspaces.remove(project.id)
              go({ page: 'workspaces' })
            } finally {
              setBusy(false)
            }
          }}
        >
          {busy && <Loader2 className="animate-spin" />}
          移到废纸篓
        </Button>
      </div>
    </Dialog>
  )
}

export function WorkspacePage({ id }: { id: string }): React.JSX.Element {
  const go = useNav((s) => s.go)
  const project = useWorkspaces((s) => s.projects[id])
  const loaded = useWorkspaces((s) => s.loaded)
  const [step, setStep] = useState<StepId>('source')
  const [deleting, setDeleting] = useState(false)

  if (!project) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
        {loaded ? <p>工作区不存在</p> : <Loader2 className="animate-spin" />}
        <Button variant="outline" onClick={() => go({ page: 'workspaces' })}>
          返回列表
        </Button>
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col">
      <header className="drag flex items-center gap-2 border-b px-4 pt-8 pb-3">
        <Button
          variant="ghost"
          size="icon"
          className="no-drag"
          onClick={() => go({ page: 'workspaces' })}
          aria-label="返回"
        >
          <ArrowLeft />
        </Button>
        <h1 className="min-w-0 flex-1 truncate font-semibold" title={project.title}>
          {project.title}
        </h1>
        <div className="no-drag flex gap-1">
          <Button variant="ghost" size="sm" onClick={() => window.api.workspaces.openFolder(id)}>
            <FolderOpen />
            打开文件夹
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setDeleting(true)}>
            <Trash2 />
            删除
          </Button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <nav className="flex w-36 shrink-0 flex-col gap-1 border-r p-3">
          {STEPS.map((s, i) => {
            const available = s.available(project)
            return (
              <button
                key={s.id}
                disabled={available !== true}
                onClick={() => setStep(s.id)}
                title={available === true ? undefined : available}
                className={cn(
                  'flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition-colors disabled:opacity-40',
                  step === s.id ? 'bg-accent font-medium' : 'hover:bg-accent/60'
                )}
              >
                <StepBadge state={project.steps[s.id]} index={i} />
                {s.label}
              </button>
            )
          })}
        </nav>
        <section
          className={cn(
            'min-w-0 flex-1',
            step === 'subtitle' || step === 'translate' ? 'overflow-hidden' : 'overflow-y-auto'
          )}
        >
          {step === 'source' && <SourceStep project={project} />}
          {step === 'cut' && <CutStep project={project} />}
          {step === 'translate' && <TranslatePanel key={project.id} workspaceId={project.id} />}
          {step === 'subtitle' && <SubtitleStep project={project} />}
          {step === 'export' && <ExportStep project={project} />}
          {step === 'upload' && <UploadStep project={project} />}
        </section>
      </div>
      <DeleteDialog project={project} open={deleting} onClose={() => setDeleting(false)} />
    </div>
  )
}
