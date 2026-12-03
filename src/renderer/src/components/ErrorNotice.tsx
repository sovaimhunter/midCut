import { useState, type ReactNode } from 'react'
import { CircleAlert } from 'lucide-react'
import type { AppError } from '@shared/types'
import { cn } from '@renderer/lib/utils'

/** 显示归类后的错误：提示 + 建议操作 + 可展开的原始日志 */
export function ErrorNotice({
  error,
  actions,
  className
}: {
  error: AppError
  actions?: ReactNode
  className?: string
}): React.JSX.Element {
  const [showRaw, setShowRaw] = useState(false)
  return (
    <div
      className={cn(
        'rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm',
        className
      )}
    >
      <div className="flex items-start gap-2">
        <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="font-medium text-destructive">{error.message}</span>
          {error.hint && <span className="text-muted-foreground">{error.hint}</span>}
          {(actions || error.raw) && (
            <div className="mt-1 flex flex-wrap items-center gap-2">
              {actions}
              {error.raw && (
                <button
                  className="text-xs text-muted-foreground underline-offset-2 hover:underline"
                  onClick={() => setShowRaw((v) => !v)}
                >
                  {showRaw ? '收起详情' : '查看详情'}
                </button>
              )}
            </div>
          )}
          {showRaw && error.raw && (
            <pre className="mt-1 max-h-48 overflow-auto rounded-md bg-muted p-2 text-xs whitespace-pre-wrap break-all select-text">
              {error.raw}
            </pre>
          )}
        </div>
      </div>
    </div>
  )
}
