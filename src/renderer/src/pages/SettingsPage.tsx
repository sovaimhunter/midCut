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
import {
  COOKIE_BROWSERS,
  type CookieBrowser,
  type ExportCodec,
  type ExportQuality,
  type FfmpegCapabilities,
  type Settings,
  type ToolsReport
} from '@shared/types'
import { AccountsCard } from '@renderer/components/AccountsCard'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@renderer/components/ui/card'
import { useTasks } from '@renderer/stores/tasks'
import { reloadWorkspaces } from '@renderer/stores/workspaces'

const BROWSER_LABELS: Record<CookieBrowser, string> = {
  chrome: 'Chrome',
  safari: 'Safari',
  firefox: 'Firefox',
  edge: 'Edge',
  brave: 'Brave'
}

function useSettings(): [Settings | null, (s: Settings) => void] {
  const [settings, setSettings] = useState<Settings | null>(null)
  useEffect(() => {
    void window.api.settings.get().then(setSettings)
  }, [])
  return [settings, setSettings]
}

function WorkspaceRootCard(): React.JSX.Element {
  const [settings, setSettings] = useSettings()
  return (
    <Card>
      <CardHeader>
        <CardTitle>工作区目录</CardTitle>
        <CardDescription>每个视频的素材、字幕和成片都放在这里的一个子文件夹里</CardDescription>
      </CardHeader>
      <CardContent className="flex items-center gap-2">
        <span
          className="min-w-0 flex-1 truncate rounded-md bg-muted px-3 py-2 text-sm select-text"
          title={settings?.workspaceRoot}
        >
          {settings?.workspaceRoot ?? '…'}
        </span>
        <Button
          variant="outline"
          size="sm"
          onClick={async () => {
            const next = await window.api.settings.chooseWorkspaceRoot()
            if (next) {
              setSettings(next)
              await reloadWorkspaces()
            }
          }}
        >
          更改
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={!settings}
          onClick={() => settings && window.api.system.showInFolder(settings.workspaceRoot)}
        >
          <FolderOpen />
        </Button>
      </CardContent>
    </Card>
  )
}

function DownloadCard(): React.JSX.Element {
  const [settings, setSettings] = useSettings()
  const [proxy, setProxy] = useState<string | null>(null)
  const save = async (patch: Partial<Settings>): Promise<void> => {
    setSettings(await window.api.settings.set(patch))
  }
  const proxyValue = proxy ?? settings?.proxy ?? ''

  return (
    <Card>
      <CardHeader>
        <CardTitle>下载</CardTitle>
        <CardDescription>
          YouTube 要求「验证你不是机器人」时，需要借用浏览器里的登录状态
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        <label className="flex flex-col gap-1.5">
          <span className="font-medium">使用浏览器登录状态</span>
          <select
            className="h-9 w-56 rounded-md border bg-transparent px-2"
            value={settings?.cookiesFromBrowser ?? ''}
            disabled={!settings}
            onChange={(e) =>
              void save({ cookiesFromBrowser: e.target.value as CookieBrowser | '' })
            }
          >
            <option value="">不使用</option>
            {COOKIE_BROWSERS.map((b) => (
              <option key={b} value={b}>
                {BROWSER_LABELS[b]}
              </option>
            ))}
          </select>
          <span className="text-xs text-muted-foreground">
            先在所选浏览器里登录 YouTube。Chrome
            第一次使用时会弹出钥匙串授权，请点「始终允许」；Safari 需要在「系统设置 → 隐私与安全性 →
            完全磁盘访问权限」里允许 BiliCut。
          </span>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="font-medium">代理</span>
          <div className="flex gap-2">
            <Input
              className="w-72"
              placeholder="留空则跟随系统代理，例如 http://127.0.0.1:7890"
              value={proxyValue}
              disabled={!settings}
              onChange={(e) => setProxy(e.target.value)}
            />
            <Button
              variant="outline"
              size="sm"
              className="h-9"
              disabled={!settings || proxy === null || proxy.trim() === settings.proxy}
              onClick={async () => {
                await save({ proxy: proxyValue })
                setProxy(null)
              }}
            >
              保存
            </Button>
          </div>
        </label>
      </CardContent>
    </Card>
  )
}

/** 字幕：单条字数上限（翻译断句和校对提示共用；M3 合并后挪到「翻译」设置里） */
function SubtitleCard(): React.JSX.Element {
  const [settings, setSettings] = useSettings()
  return (
    <Card>
      <CardHeader>
        <CardTitle>字幕</CardTitle>
        <CardDescription>校对时超过上限的字幕会标黄提示，不影响保存</CardDescription>
      </CardHeader>
      <CardContent className="text-sm">
        <label className="flex items-center gap-2">
          <span className="font-medium">单条中文字数上限</span>
          <Input
            type="number"
            min={5}
            max={60}
            className="w-20"
            value={settings?.maxChars ?? 20}
            disabled={!settings}
            onChange={async (e) => {
              const n = Math.round(Number(e.target.value))
              if (n >= 5 && n <= 60) setSettings(await window.api.settings.set({ maxChars: n }))
            }}
          />
          <span className="text-muted-foreground">字</span>
        </label>
      </CardContent>
    </Card>
  )
}

function ExportCard(): React.JSX.Element {
  const [settings, setSettings] = useSettings()
  const save = async (patch: Partial<Settings>): Promise<void> => {
    setSettings(await window.api.settings.set(patch))
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>导出</CardTitle>
        <CardDescription>B 站上传后还会再转码一次，一般用默认设置就好</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        <label className="flex flex-col gap-1.5">
          <span className="font-medium">编码器</span>
          <select
            className="h-9 w-56 rounded-md border bg-transparent px-2"
            value={settings?.exportCodec ?? 'hevc'}
            disabled={!settings}
            onChange={(e) => void save({ exportCodec: e.target.value as ExportCodec })}
          >
            <option value="hevc">H.265 硬件编码（推荐）</option>
            <option value="h264">H.264 硬件编码</option>
          </select>
          <span className="text-xs text-muted-foreground">
            H.265 文件更小；如果成片在别的设备上放不出来，换成 H.264
          </span>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="font-medium">码率</span>
          <select
            className="h-9 w-56 rounded-md border bg-transparent px-2"
            value={settings?.exportQuality ?? 'standard'}
            disabled={!settings}
            onChange={(e) => void save({ exportQuality: e.target.value as ExportQuality })}
          >
            <option value="standard">标准（按分辨率和原片估算）</option>
            <option value="high">高（再提高 50%）</option>
          </select>
        </label>
      </CardContent>
    </Card>
  )
}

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
      <WorkspaceRootCard />
      <DownloadCard />
      <SubtitleCard />
      <ExportCard />
      <AccountsCard />
      <ToolsCard />
      <SelfTestCard />
    </div>
  )
}
