import { useState } from 'react'
import { FolderOpen } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import { TranslatePanel } from '@renderer/components/translate/TranslatePanel'

/**
 * 临时入口：M1 的工作区页面还没合并，先手动选一个工作区文件夹来跑翻译。
 * 合并后删掉这个页面，改成在工作区的「③ 翻译」步骤里渲染 <TranslatePanel />。
 */
export function TranslateDebugPage(): React.JSX.Element {
  const [dir, setDir] = useState<string | null>(null)

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center justify-between gap-4 border-b px-6 pt-8 pb-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-xl font-semibold">翻译</h1>
          <p className="truncate text-xs text-muted-foreground" title={dir ?? undefined}>
            {dir ?? '选择一个工作区文件夹，里面要有 source/subs.en.vtt'}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={async () => {
            const picked = await window.api.translate.pickWorkspaceDir()
            if (picked) setDir(picked)
          }}
        >
          <FolderOpen />
          选择文件夹
        </Button>
      </header>
      <div className="min-h-0 flex-1">{dir && <TranslatePanel key={dir} workspaceDir={dir} />}</div>
    </div>
  )
}
