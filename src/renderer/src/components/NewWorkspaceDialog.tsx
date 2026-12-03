import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import type { AppError } from '@shared/types'
import { Button } from '@renderer/components/ui/button'
import { Dialog } from '@renderer/components/ui/dialog'
import { Input } from '@renderer/components/ui/input'
import { ErrorNotice } from '@renderer/components/ErrorNotice'
import { errorNeedsSettings, useNav } from '@renderer/stores/nav'

export function NewWorkspaceDialog({
  open,
  onClose
}: {
  open: boolean
  onClose(): void
}): React.JSX.Element {
  const go = useNav((s) => s.go)
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<AppError | null>(null)
  const [existingId, setExistingId] = useState<string | undefined>()

  const close = (): void => {
    if (busy) return
    setUrl('')
    setError(null)
    setExistingId(undefined)
    onClose()
  }

  const submit = async (): Promise<void> => {
    if (!url.trim() || busy) return
    setBusy(true)
    setError(null)
    setExistingId(undefined)
    try {
      const r = await window.api.workspaces.create(url.trim())
      if (r.ok) {
        setUrl('')
        onClose()
        go({ page: 'workspace', id: r.project.id })
      } else {
        setError(r.error)
        setExistingId(r.existingId)
      }
    } catch (err) {
      setError({ code: 'unknown', message: '创建失败', raw: String(err) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onClose={close} title="新建工作区">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <p className="text-sm text-muted-foreground">
          粘贴 YouTube 视频链接，会自动下载封面、英文字幕和最高画质视频。
        </p>
        <Input
          autoFocus
          placeholder="https://www.youtube.com/watch?v=…"
          value={url}
          disabled={busy}
          onChange={(e) => setUrl(e.target.value)}
        />
        {busy && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            正在读取视频信息，大约需要 10 秒…
          </p>
        )}
        {error && (
          <ErrorNotice
            error={error}
            actions={
              <>
                {existingId && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      close()
                      go({ page: 'workspace', id: existingId })
                    }}
                  >
                    打开已有的工作区
                  </Button>
                )}
                {errorNeedsSettings(error.code) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      close()
                      go({ page: 'settings' })
                    }}
                  >
                    去设置
                  </Button>
                )}
              </>
            }
          />
        )}
        <div className="mt-1 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={close} disabled={busy}>
            取消
          </Button>
          <Button type="submit" disabled={busy || !url.trim()}>
            {busy && <Loader2 className="animate-spin" />}
            创建
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
