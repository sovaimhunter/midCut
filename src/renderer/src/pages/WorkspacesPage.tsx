import { Clapperboard, Plus } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'

/** 工作区列表（M1 实现），现在先放空状态 */
export function WorkspacesPage(): React.JSX.Element {
  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center justify-between px-8 pt-8 pb-4">
        <h1 className="text-xl font-semibold">工作区</h1>
        <Button disabled title="M1 实现">
          <Plus />
          新建
        </Button>
      </header>
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-muted-foreground">
        <Clapperboard className="size-10" />
        <p>还没有工作区</p>
        <p className="text-sm">粘贴一个 YouTube 链接，开始做第一个视频</p>
      </div>
    </div>
  )
}
