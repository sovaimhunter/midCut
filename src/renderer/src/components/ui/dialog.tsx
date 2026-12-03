import { useEffect, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { cn } from '@renderer/lib/utils'

/** 简单的模态框：点遮罩或按 Esc 关闭 */
export function Dialog({
  open,
  onClose,
  title,
  children,
  className
}: {
  open: boolean
  onClose(): void
  title: string
  children: ReactNode
  className?: string
}): React.JSX.Element | null {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null
  return (
    <div
      className="no-drag fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        className={cn('w-full max-w-lg rounded-xl border bg-card shadow-lg', className)}
      >
        <div className="flex items-center justify-between px-5 pt-4 pb-2">
          <h2 className="font-semibold">{title}</h2>
          <button
            onClick={onClose}
            className="rounded-md p-1 text-muted-foreground hover:bg-accent"
            aria-label="关闭"
          >
            <X className="size-4" />
          </button>
        </div>
        <div className="px-5 pb-5">{children}</div>
      </div>
    </div>
  )
}
