import type { ComponentProps } from 'react'
import { cn } from '@renderer/lib/utils'

export function Textarea({ className, ...props }: ComponentProps<'textarea'>): React.JSX.Element {
  return (
    <textarea
      className={cn(
        'min-h-20 w-full rounded-md border bg-background px-3 py-2 text-sm outline-none transition-[box-shadow] select-text placeholder:text-muted-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50',
        className
      )}
      {...props}
    />
  )
}
