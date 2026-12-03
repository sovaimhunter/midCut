import { useEffect, useState } from 'react'
import { Loader2, Plus, Trash2 } from 'lucide-react'
import type { BiliAccount } from '@shared/types'
import { AccountAvatar } from '@renderer/components/AccountAvatar'
import { LoginDialog } from '@renderer/components/LoginDialog'
import { Button } from '@renderer/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@renderer/components/ui/card'
import { Dialog } from '@renderer/components/ui/dialog'
import { useAccounts } from '@renderer/stores/accounts'

const STATUS_TEXT: Record<BiliAccount['status'], string> = {
  ok: '登录有效',
  expired: '登录已过期，请重新扫码',
  unknown: '未检查'
}

/** 设置页：B 站账号的添加和删除（方案 §11） */
export function AccountsCard(): React.JSX.Element {
  const accounts = useAccounts((s) => s.accounts)
  const loaded = useAccounts((s) => s.loaded)
  const refresh = useAccounts((s) => s.refresh)
  const remove = useAccounts((s) => s.remove)
  const [loggingIn, setLoggingIn] = useState(false)
  const [removing, setRemoving] = useState<BiliAccount | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void refresh(false).then(() => refresh(true))
  }, [refresh])

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between">
        <div className="flex flex-col gap-1">
          <CardTitle>B 站账号</CardTitle>
          <CardDescription>投稿用的账号，可以添加多个，投稿时点头像切换</CardDescription>
        </div>
        <Button size="sm" onClick={() => setLoggingIn(true)}>
          <Plus />
          扫码添加
        </Button>
      </CardHeader>
      <CardContent>
        {!loaded ? (
          <p className="text-sm text-muted-foreground">读取中…</p>
        ) : accounts.length === 0 ? (
          <p className="text-sm text-muted-foreground">还没有账号</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {accounts.map((a) => (
              <li key={a.mid} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                <AccountAvatar account={a} className="size-8" />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium">{a.name}</span>
                  <span
                    className={
                      a.status === 'expired'
                        ? 'text-xs text-destructive'
                        : 'text-xs text-muted-foreground'
                    }
                  >
                    UID {a.mid} · {STATUS_TEXT[a.status]}
                  </span>
                </div>
                {a.status === 'expired' && (
                  <Button size="sm" variant="outline" onClick={() => setLoggingIn(true)}>
                    重新扫码
                  </Button>
                )}
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={`删除 ${a.name}`}
                  onClick={() => setRemoving(a)}
                >
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>

      <LoginDialog open={loggingIn} onClose={() => setLoggingIn(false)} />

      <Dialog open={removing !== null} onClose={() => !busy && setRemoving(null)} title="删除账号">
        <p className="text-sm">
          删除「{removing?.name}」在本机保存的登录信息。之后要用这个账号投稿需要重新扫码。
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setRemoving(null)} disabled={busy}>
            取消
          </Button>
          <Button
            variant="destructive"
            disabled={busy}
            onClick={async () => {
              if (!removing) return
              setBusy(true)
              try {
                await remove(removing.mid)
                setRemoving(null)
              } finally {
                setBusy(false)
              }
            }}
          >
            {busy && <Loader2 className="animate-spin" />}
            删除
          </Button>
        </div>
      </Dialog>
    </Card>
  )
}
