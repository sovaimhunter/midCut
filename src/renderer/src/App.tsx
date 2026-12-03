import { useEffect, useState } from 'react'
import { Languages, LayoutGrid, Settings } from 'lucide-react'
import { cn } from '@renderer/lib/utils'
import { useSettings } from '@renderer/stores/settings'
import { initTaskSync } from '@renderer/stores/tasks'
import { SettingsPage } from '@renderer/pages/SettingsPage'
import { TranslateDebugPage } from '@renderer/pages/TranslateDebugPage'
import { WorkspacesPage } from '@renderer/pages/WorkspacesPage'

type Page = 'workspaces' | 'translate' | 'settings'

const NAV: { id: Page; label: string; icon: typeof LayoutGrid }[] = [
  { id: 'workspaces', label: '工作区', icon: LayoutGrid },
  // 临时入口，M1 合并后移进工作区步骤
  { id: 'translate', label: '翻译', icon: Languages },
  { id: 'settings', label: '设置', icon: Settings }
]

function App(): React.JSX.Element {
  const [page, setPage] = useState<Page>('workspaces')

  useEffect(() => initTaskSync(), [])
  useEffect(() => {
    void useSettings.getState().load()
  }, [])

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
      <main className="flex-1 overflow-y-auto">
        {page === 'workspaces' && <WorkspacesPage />}
        {page === 'translate' && <TranslateDebugPage />}
        {page === 'settings' && <SettingsPage />}
      </main>
    </div>
  )
}

export default App
