import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, Loader2, RefreshCw, Smartphone } from 'lucide-react'
import type { AppError, BiliAccount, QrLoginStart } from '@shared/types'
import { Button } from '@renderer/components/ui/button'
import { Dialog } from '@renderer/components/ui/dialog'
import { ErrorNotice } from '@renderer/components/ErrorNotice'
import { useAccounts } from '@renderer/stores/accounts'

const POLL_MS = 1500

type Phase =
  | { kind: 'loading' }
  | { kind: 'qr'; qr: QrLoginStart; scanned: boolean }
  | { kind: 'expired' }
  | { kind: 'done'; account: BiliAccount }
  | { kind: 'error'; error: AppError }

/** B 站扫码登录：显示二维码，轮询结果，成功后把账号加进列表 */
export function LoginDialog({
  open,
  onClose,
  onDone
}: {
  open: boolean
  onClose(): void
  onDone?(account: BiliAccount): void
}): React.JSX.Element {
  return (
    <Dialog open={open} onClose={onClose} title="添加 B 站账号" className="max-w-sm">
      {/* 只在打开时挂载：每次打开都是全新的状态，关闭时停止轮询 */}
      {open && <LoginBody onClose={onClose} onDone={onDone} />}
    </Dialog>
  )
}

function LoginBody({
  onClose,
  onDone
}: {
  onClose(): void
  onDone?(account: BiliAccount): void
}): React.JSX.Element {
  const add = useAccounts((s) => s.add)
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' })
  /** 每次「刷新二维码」加 1，触发重新获取 */
  const [attempt, setAttempt] = useState(0)
  // 回调放进 ref：父组件每次渲染都传新函数，不能让它重启轮询
  const onDoneRef = useRef(onDone)
  useEffect(() => {
    onDoneRef.current = onDone
  })

  const retry = (): void => {
    setPhase({ kind: 'loading' })
    setAttempt((n) => n + 1)
  }

  // 获取二维码
  useEffect(() => {
    let alive = true
    window.api.accounts.startLogin().then(
      (qr) => alive && setPhase({ kind: 'qr', qr, scanned: false }),
      (err) =>
        alive &&
        setPhase({
          kind: 'error',
          error: {
            code: 'network',
            message: '获取二维码失败',
            hint: '检查网络后重试',
            raw: err instanceof Error ? err.message : String(err)
          }
        })
    )
    return () => {
      alive = false
    }
  }, [attempt])

  const authCode = phase.kind === 'qr' ? phase.qr.authCode : null

  // 轮询扫码结果
  useEffect(() => {
    if (!authCode) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const tick = async (): Promise<void> => {
      const r = await window.api.accounts.pollLogin(authCode)
      if (stopped) return
      switch (r.status) {
        case 'waiting':
        case 'scanned':
          setPhase((p) => (p.kind === 'qr' ? { ...p, scanned: r.status === 'scanned' } : p))
          timer = setTimeout(tick, POLL_MS)
          return
        case 'expired':
          setPhase({ kind: 'expired' })
          return
        case 'done':
          add(r.account)
          onDoneRef.current?.(r.account)
          setPhase({ kind: 'done', account: r.account })
          return
        case 'error':
          setPhase({ kind: 'error', error: r.error })
      }
    }
    timer = setTimeout(tick, POLL_MS)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [authCode, add])

  return (
    <div className="flex flex-col items-center gap-4 pt-2 text-center">
      {phase.kind === 'loading' && (
        <div className="flex size-60 items-center justify-center">
          <Loader2 className="animate-spin text-muted-foreground" />
        </div>
      )}

      {phase.kind === 'qr' && (
        <>
          <div className="relative">
            <img
              src={phase.qr.qrImage}
              alt="登录二维码"
              className="size-60 rounded-lg border bg-white p-2"
              draggable={false}
            />
            {phase.scanned && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-lg bg-background/90 text-sm">
                <Smartphone className="size-6" />
                已扫码，请在手机上确认登录
              </div>
            )}
          </div>
          <p className="text-sm text-muted-foreground">打开手机 B 站，点首页左上角的扫一扫</p>
        </>
      )}

      {phase.kind === 'expired' && (
        <div className="flex size-60 flex-col items-center justify-center gap-3 rounded-lg border">
          <p className="text-sm text-muted-foreground">二维码已过期</p>
          <Button size="sm" onClick={retry}>
            <RefreshCw />
            刷新二维码
          </Button>
        </div>
      )}

      {phase.kind === 'done' && (
        <div className="flex flex-col items-center gap-3 py-6">
          <CheckCircle2 className="size-10 text-success" />
          <p>
            已登录 <span className="font-medium">{phase.account.name}</span>
          </p>
          <Button onClick={onClose}>完成</Button>
        </div>
      )}

      {phase.kind === 'error' && (
        <div className="flex w-full flex-col gap-3">
          <ErrorNotice error={phase.error} className="text-left" />
          <Button variant="outline" onClick={retry}>
            <RefreshCw />
            重试
          </Button>
        </div>
      )}
    </div>
  )
}
