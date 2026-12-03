import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { versionLabel } from '@shared/subtitle'
import { Button } from '@renderer/components/ui/button'
import { Dialog } from '@renderer/components/ui/dialog'
import { timeAgo } from '@renderer/lib/format'
import { useEditor } from '@renderer/stores/subtitleEditor'

const SOURCE_LABEL = { init: '初始', manual: '手动', agent: '助手', restore: '恢复' } as const

/** 版本历史（§8.4）：每个快照一行，可以回到任意一个版本。回退本身也会存成新版本，所以随时能再回来 */
export function HistoryDialog({
  open,
  onClose
}: {
  open: boolean
  onClose(): void
}): React.JSX.Element {
  const history = useEditor((s) => s.history)
  const restore = useEditor((s) => s.restore)
  const [busy, setBusy] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  return (
    <Dialog open={open} onClose={onClose} title="版本历史" className="max-w-xl">
      <p className="mb-3 text-sm text-muted-foreground">
        停止编辑 3 秒后会自动存一个版本。回到旧版本后，当前内容也会先存成一个版本。
      </p>
      {history.length === 0 ? (
        <p className="text-sm text-muted-foreground">还没有版本。</p>
      ) : (
        <ul className="max-h-[55vh] divide-y overflow-y-auto rounded-md border">
          {[...history].reverse().map((h, i) => (
            <li key={h.version} className="flex items-center gap-3 px-3 py-2 text-sm">
              <span className="w-10 font-mono text-xs text-muted-foreground">
                {versionLabel(h.version)}
              </span>
              <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                {SOURCE_LABEL[h.source]}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate" title={h.label}>
                  {h.label}
                </p>
                <p className="text-xs text-muted-foreground">
                  {timeAgo(h.createdAt)} · {new Date(h.createdAt).toLocaleString('zh-CN')} ·{' '}
                  {h.cueCount} 行
                </p>
              </div>
              {i === 0 ? (
                <span className="text-xs text-muted-foreground">最新</span>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy !== null}
                  onClick={async () => {
                    setBusy(h.version)
                    setError(null)
                    try {
                      await restore(h.version)
                      onClose()
                    } catch (e) {
                      setError(e instanceof Error ? e.message : String(e))
                    } finally {
                      setBusy(null)
                    }
                  }}
                >
                  {busy === h.version && <Loader2 className="animate-spin" />}
                  回到这个版本
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
    </Dialog>
  )
}
