import { useMemo, useState } from 'react'
import { Clapperboard, Loader2, Plus } from 'lucide-react'
import type { Project } from '@shared/types'
import { Button } from '@renderer/components/ui/button'
import { Progress } from '@renderer/components/ui/progress'
import { Cover } from '@renderer/components/Cover'
import { NewWorkspaceDialog } from '@renderer/components/NewWorkspaceDialog'
import { formatDuration, projectStatus, timeAgo, type Tone } from '@renderer/lib/format'
import { cn } from '@renderer/lib/utils'
import { useNav } from '@renderer/stores/nav'
import { useWorkspaces } from '@renderer/stores/workspaces'

const TONE_CLASS: Record<Tone, string> = {
  muted: 'text-muted-foreground',
  busy: 'text-foreground',
  ok: 'text-success',
  warn: 'text-amber-600 dark:text-amber-400',
  error: 'text-destructive'
}

function WorkspaceRow({ project }: { project: Project }): React.JSX.Element {
  const go = useNav((s) => s.go)
  const status = projectStatus(project)
  const active =
    project.steps.source.status === 'running' || project.steps.source.status === 'queued'
  return (
    <button
      onClick={() => go({ page: 'workspace', id: project.id })}
      className="flex w-full items-center gap-4 rounded-lg p-3 text-left transition-colors hover:bg-accent/60"
    >
      <Cover project={project} className="w-36" />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="truncate font-medium" title={project.title}>
          {project.title}
        </span>
        <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
          {project.duration > 0 && <span>{formatDuration(project.duration)}</span>}
          <span>·</span>
          <span className={cn('flex items-center gap-1', TONE_CLASS[status.tone])}>
            {active && <Loader2 className="size-3 animate-spin" />}
            {status.text}
          </span>
          <span>·</span>
          <span>{timeAgo(project.updatedAt)}</span>
        </span>
        {active && <Progress value={status.progress} className="max-w-xs" />}
      </div>
    </button>
  )
}

export function WorkspacesPage(): React.JSX.Element {
  const [creating, setCreating] = useState(false)
  const loaded = useWorkspaces((s) => s.loaded)
  const projectMap = useWorkspaces((s) => s.projects)
  const projects = useMemo(
    () => Object.values(projectMap).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [projectMap]
  )

  return (
    <div className="flex h-full flex-col">
      <header className="drag flex items-center justify-between px-8 pt-8 pb-4">
        <h1 className="text-xl font-semibold">工作区</h1>
        <Button className="no-drag" onClick={() => setCreating(true)}>
          <Plus />
          新建
        </Button>
      </header>
      {loaded && projects.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-muted-foreground">
          <Clapperboard className="size-10" />
          <p>还没有工作区</p>
          <p className="text-sm">粘贴一个 YouTube 链接，开始做第一个视频</p>
          <Button variant="outline" className="mt-2" onClick={() => setCreating(true)}>
            <Plus />
            新建工作区
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-1 px-5 pb-8">
          {projects.map((p) => (
            <WorkspaceRow key={p.id} project={p} />
          ))}
        </div>
      )}
      <NewWorkspaceDialog open={creating} onClose={() => setCreating(false)} />
    </div>
  )
}
