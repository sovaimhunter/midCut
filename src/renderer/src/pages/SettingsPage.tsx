import { useEffect, useState } from 'react'
import {
  CheckCircle2,
  CircleAlert,
  FolderOpen,
  Loader2,
  Play,
  RefreshCw,
  XCircle
} from 'lucide-react'
import type { FfmpegCapabilities, ToolsReport } from '@shared/types'
import { Button } from '@renderer/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@renderer/components/ui/card'
import { useTasks } from '@renderer/stores/tasks'
import { GlossaryCard } from '@renderer/components/settings/GlossaryCard'
import { LlmCard } from '@renderer/components/settings/LlmCard'
import { TranslateSettingsCard } from '@renderer/components/settings/TranslateSettingsCard'

const CAPABILITY_LABELS: Record<keyof FfmpegCapabilities, string> = {
  libass: '字幕烧录（libass）',
  delogo: '去 Logo（delogo）',
  hevcVideotoolbox: 'H.265 硬件编码',
  h264Videotoolbox: 'H.264 硬件编码'
}

function StatusIcon({ ok }: { ok: boolean }): React.JSX.Element {
  return ok ? (
    <CheckCircle2 className="size-4 text-success" />
  ) : (
    <XCircle className="size-4 text-destructive" />
  )
}

function ToolsCard(): React.JSX.Element {
  const [report, setReport] = useState<ToolsReport | null>(null)
  const [loading, setLoading] = useState(true)

  // 首次加载：setState 放在 Promise 回调里，而不是直接在 effect 里调用
  useEffect(() => {
    void window.api.system.checkTools().then((r) => {
      setReport(r)
      setLoading(false)
    })
  }, [])

  const refresh = async (): Promise<void> => {
    setLoading(true)
    try {
      setReport(await window.api.system.checkTools())
    } finally {
      setLoading(false)
    }
  }

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between">
        <div className="flex flex-col gap-1">
          <CardTitle>组件</CardTitle>
          <CardDescription>下载、剪辑和投稿用到的外部程序</CardDescription>
        </div>
        <Button variant="outline" size="sm" onClick={refresh} disabled={loading}>
          {loading ? <Loader2 className="animate-spin" /> : <RefreshCw />}
          重新检查
        </Button>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {report === null ? (
          <p className="text-sm text-muted-foreground">检查中…</p>
        ) : (
          <>
            <ul className="divide-y rounded-lg border">
              {report.tools.map((t) => (
                <li key={t.name} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                  <StatusIcon ok={t.found && !t.error} />
                  <span className="w-20 font-medium">{t.name}</span>
                  <span className="text-muted-foreground">{t.error ?? t.version}</span>
                </li>
              ))}
            </ul>
            {report.ffmpeg && (
              <ul className="grid grid-cols-2 gap-2 text-sm">
                {(Object.keys(CAPABILITY_LABELS) as (keyof FfmpegCapabilities)[]).map((k) => (
                  <li key={k} className="flex items-center gap-2">
                    <StatusIcon ok={report.ffmpeg![k]} />
                    {CAPABILITY_LABELS[k]}
                  </li>
                ))}
              </ul>
            )}
            <p className="truncate text-xs text-muted-foreground" title={report.binDir}>
              位置：{report.binDir}
            </p>
          </>
        )}
      </CardContent>
    </Card>
  )
}

function SelfTestCard(): React.JSX.Element {
  const [taskId, setTaskId] = useState<string | null>(null)
  const task = useTasks((s) => (taskId ? s.tasks[taskId] : undefined))
  const busy = task?.status === 'queued' || task?.status === 'running'

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between">
        <div className="flex flex-col gap-1">
          <CardTitle>编码自检</CardTitle>
          <CardDescription>
            生成 5 秒 1080p 测试视频，烧录中文字幕并用硬件编码，确认导出功能可用
          </CardDescription>
        </div>
        <Button
          size="sm"
          disabled={busy}
          onClick={async () => setTaskId(await window.api.system.runEncodeSelfTest())}
        >
          {busy ? <Loader2 className="animate-spin" /> : <Play />}
          开始
        </Button>
      </CardHeader>
      {task && (
        <CardContent className="flex flex-col gap-2 text-sm">
          <div className="h-2 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full bg-primary transition-[width]"
              style={{ width: `${Math.round((task.progress ?? 0) * 100)}%` }}
            />
          </div>
          {task.status === 'done' && task.output && (
            <div className="flex items-center gap-2">
              <CheckCircle2 className="size-4 text-success" />
              <span>完成</span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => window.api.system.showInFolder(task.output!)}
              >
                <FolderOpen />
                在访达中显示
              </Button>
            </div>
          )}
          {task.status === 'error' && (
            <div className="flex items-start gap-2 text-destructive">
              <CircleAlert className="mt-0.5 size-4 shrink-0" />
              <span className="break-all">{task.error}</span>
            </div>
          )}
          {busy && <span className="text-muted-foreground">{task.message}</span>}
        </CardContent>
      )}
    </Card>
  )
}

export function SettingsPage(): React.JSX.Element {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6 p-8">
      <h1 className="text-xl font-semibold">设置</h1>
      <LlmCard />
      <TranslateSettingsCard />
      <GlossaryCard />
      <ToolsCard />
      <SelfTestCard />
    </div>
  )
}
