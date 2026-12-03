import { cn } from '@renderer/lib/utils'

export function Progress({
  value,
  className,
  indeterminate
}: {
  /** 0–1 */
  value?: number
  className?: string
  indeterminate?: boolean
}): React.JSX.Element {
  return (
    <div className={cn('h-1.5 overflow-hidden rounded-full bg-muted', className)}>
      <div
        className={cn(
          'h-full rounded-full bg-primary transition-[width] duration-300',
          indeterminate && 'animate-pulse'
        )}
        style={{ width: `${Math.round((indeterminate ? 1 : (value ?? 0)) * 100)}%` }}
      />
    </div>
  )
}
