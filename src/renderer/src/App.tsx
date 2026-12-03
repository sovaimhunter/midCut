import { useEffect } from 'react'
import { LayoutGrid, Settings } from 'lucide-react'
import { cn } from '@renderer/lib/utils'
import { useNav } from '@renderer/stores/nav'
import { useSettings } from '@renderer/stores/settings'
import { initAgentSync } from '@renderer/stores/agent'
import { initTaskSync } from '@renderer/stores/tasks'
import { initWorkspaceSync } from '@renderer/stores/workspaces'
import { SettingsPage } from '@renderer/pages/SettingsPage'
import { WorkspacePage } from '@renderer/pages/WorkspacePage'
import { WorkspacesPage } from '@renderer/pages/WorkspacesPage'

const NAV = [
  { page: 'workspaces', label: '工作区', icon: LayoutGrid },
  { page: 'settings', label: '设置', icon: Settings }
] as const

function App(): React.JSX.Element {
  const route = useNav((s) => s.route)
  const go = useNav((s) => s.go)

  useEffect(() => initTaskSync(), [])
  useEffect(() => initWorkspaceSync(), [])
  useEffect(() => initAgentSync(), [])
  useEffect(() => {
    void useSettings.getState().load()
  }, [])

  // 工作区详情页属于「工作区」这一项
  const current = route.page === 'workspace' ? 'workspaces' : route.page
  // 进入工作区后侧栏收成图标栏，把空间留给编辑区
  const collapsed = route.page === 'workspace'

  return (
    <div className="flex h-full">
      <aside
        className={cn(
          'drag flex shrink-0 flex-col overflow-hidden border-r bg-sidebar pt-12 transition-[width] duration-200',
          collapsed ? 'w-[76px]' : 'w-52'
        )}
      >
        <div
          className={cn(
            'px-5 pb-4 text-lg font-semibold whitespace-nowrap',
            collapsed && 'invisible'
          )}
        >
          BiliCut
        </div>
        <nav className="no-drag flex flex-col gap-1 px-3">
          {NAV.map(({ page, label, icon: Icon }) => (
            <button
              key={page}
              onClick={() => go({ page })}
              title={collapsed ? label : undefined}
              className={cn(
                'flex items-center gap-2 rounded-md py-2 text-sm whitespace-nowrap transition-colors',
                collapsed ? 'justify-center px-0' : 'px-3',
                current === page
                  ? 'bg-accent font-medium'
                  : 'text-muted-foreground hover:bg-accent/60'
              )}
            >
              <Icon className="size-4 shrink-0" />
              {!collapsed && label}
            </button>
          ))}
        </nav>
      </aside>
      <main className="min-w-0 flex-1 overflow-y-auto">
        {route.page === 'workspaces' && <WorkspacesPage />}
        {route.page === 'workspace' && <WorkspacePage key={route.id} id={route.id} />}
        {route.page === 'settings' && <SettingsPage />}
      </main>
    </div>
  )
}

export default App
