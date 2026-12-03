import type { ComponentProps } from 'react'
import { cn } from '@renderer/lib/utils'

export function Input({ className, ...props }: ComponentProps<'input'>): React.JSX.Element {
  return (
    <input
      className={cn(
        'h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 text-sm outline-none transition-[color,box-shadow] select-text placeholder:text-muted-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50',
        className
      )}
      {...props}
    />
  )
}
