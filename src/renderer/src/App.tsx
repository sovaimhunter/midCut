import { useEffect, useState } from 'react'
import { LayoutGrid, Settings, Subtitles } from 'lucide-react'
import { cn } from '@renderer/lib/utils'
import { initTaskSync } from '@renderer/stores/tasks'
import { initSubtitleSync } from '@renderer/stores/subtitle'
import { SubtitlePage } from '@renderer/pages/SubtitlePage'
import { SettingsPage } from '@renderer/pages/SettingsPage'
import { WorkspacesPage } from '@renderer/pages/WorkspacesPage'

type Page = 'workspaces' | 'subtitle' | 'settings'

const NAV: { id: Page; label: string; icon: typeof LayoutGrid }[] = [
  { id: 'workspaces', label: '工作区', icon: LayoutGrid },
  // TODO(合并 M1)：字幕页改成工作区里的第 ④ 步，这个入口去掉
  { id: 'subtitle', label: '字幕', icon: Subtitles },
  { id: 'settings', label: '设置', icon: Settings }
]

function App(): React.JSX.Element {
  const [page, setPage] = useState<Page>('workspaces')

  useEffect(() => initTaskSync(), [])
  useEffect(() => initSubtitleSync(), [])

  return (
    <div className="flex h-full">
      <aside className="drag flex w-52 shrink-0 flex-col border-r bg-sidebar pt-12">
        <div className="px-5 pb-4 text-lg font-semibold">BiliCut</div>
        <nav className="no-drag flex flex-col gap-1 px-3">
          {NAV.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setPage(id)}
              className={cn(
                'flex items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors',
                page === id ? 'bg-accent font-medium' : 'text-muted-foreground hover:bg-accent/60'
              )}
            >
              <Icon className="size-4" />
              {label}
            </button>
          ))}
        </nav>
      </aside>
      {page === 'subtitle' ? (
        <main className="min-w-0 flex-1">
          <SubtitlePage />
        </main>
      ) : (
        <main className="flex-1 overflow-y-auto">
          {page === 'workspaces' ? <WorkspacesPage /> : <SettingsPage />}
        </main>
      )}
    </div>
  )
}

export default App
