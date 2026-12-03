import { create } from 'zustand'
import type { Project, WorkspaceEvent } from '@shared/types'

interface WorkspacesState {
  loaded: boolean
  projects: Record<string, Project>
  setAll(list: Project[]): void
  apply(e: WorkspaceEvent): void
}

export const useWorkspaces = create<WorkspacesState>((set) => ({
  loaded: false,
  projects: {},
  setAll: (list) => set({ loaded: true, projects: Object.fromEntries(list.map((p) => [p.id, p])) }),
  apply: ({ id, project }) =>
    set((s) => {
      const projects = { ...s.projects }
      if (project) projects[id] = project
      else delete projects[id]
      return { projects }
    })
}))

/** 重新从主进程拉取列表（例如改了工作区根目录之后） */
export async function reloadWorkspaces(): Promise<void> {
  useWorkspaces.getState().setAll(await window.api.workspaces.list())
}

/** 应用启动时调用一次：拉取工作区列表，并订阅之后的变化 */
export function initWorkspaceSync(): () => void {
  void reloadWorkspaces()
  return window.api.workspaces.onUpdate(useWorkspaces.getState().apply)
}
