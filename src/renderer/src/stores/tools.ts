import { create } from 'zustand'
import type { ToolsReport } from '@shared/types'

interface ToolsState {
  report: ToolsReport | null
  loading: boolean
  error: boolean
  refresh(): Promise<void>
}

export const useTools = create<ToolsState>((set, get) => ({
  report: null,
  loading: false,
  error: false,
  refresh: async () => {
    if (get().loading) return

    set({ loading: true, error: false })
    try {
      set({ report: await window.api.system.checkTools() })
    } catch {
      set({ error: true })
    } finally {
      set({ loading: false })
    }
  }
}))
