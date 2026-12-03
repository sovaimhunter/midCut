import { UserRound } from 'lucide-react'
import type { BiliAccount } from '@shared/types'
import { cn } from '@renderer/lib/utils'

export function AccountAvatar({
  account,
  className
}: {
  account: BiliAccount
  className?: string
}): React.JSX.Element {
  return (
    <span
      className={cn(
        'relative flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted',
        className
      )}
    >
      {account.avatar ? (
        <img src={account.avatar} alt="" className="size-full object-cover" draggable={false} />
      ) : (
        <UserRound className="size-1/2 text-muted-foreground" />
      )}
    </span>
  )
}
