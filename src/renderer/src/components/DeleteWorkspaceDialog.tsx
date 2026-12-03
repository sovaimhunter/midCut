import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import type { Project } from '@shared/types'
import { Button } from '@renderer/components/ui/button'
import { Dialog } from '@renderer/components/ui/dialog'

/** 删除工作区（移到废纸篓）的确认框 */
export function DeleteWorkspaceDialog({
  project,
  open,
  onClose
}: {
  project: Project
  open: boolean
  onClose(): void
}): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  return (
    <Dialog open={open} onClose={() => !busy && onClose()} title="删除工作区">
      <p className="text-sm">「{project.title}」的整个工作区（包括下载的视频）会被移到废纸篓。</p>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose} disabled={busy}>
          取消
        </Button>
        <Button
          variant="destructive"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            try {
              await window.api.workspaces.remove(project.id)
              onClose()
            } finally {
              setBusy(false)
            }
          }}
        >
          {busy && <Loader2 className="animate-spin" />}
          移到废纸篓
        </Button>
      </div>
    </Dialog>
  )
}
