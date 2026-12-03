import { useState } from 'react'
import { ImageOff } from 'lucide-react'
import type { Project } from '@shared/types'
import { coverUrl } from '@renderer/lib/media'
import { cn } from '@renderer/lib/utils'

/** 16:9 封面；还没下载好时显示占位 */
export function Cover({
  project,
  className
}: {
  project: Project
  className?: string
}): React.JSX.Element {
  const src = coverUrl(project)
  const [failed, setFailed] = useState<string | null>(null)
  return (
    <div
      className={cn(
        'relative aspect-video shrink-0 overflow-hidden rounded-md bg-muted',
        className
      )}
    >
      {src && failed !== src ? (
        <img
          src={src}
          alt=""
          className="size-full object-cover"
          draggable={false}
          onError={() => setFailed(src)}
        />
      ) : (
        <div className="flex size-full items-center justify-center text-muted-foreground">
          <ImageOff className="size-5" />
        </div>
      )}
    </div>
  )
}
