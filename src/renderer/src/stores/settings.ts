import { create } from 'zustand'
import type { Settings, SettingsPatch } from '@shared/types'

interface SettingsState {
  settings: Settings | null
  load(): Promise<void>
  update(patch: SettingsPatch): Promise<Settings>
  /** 主进程已经改好的设置（例如选择工作区目录后返回的），直接放进缓存 */
  replace(settings: Settings): void
}

/** 应用设置；主进程是唯一真相源，这里只是缓存（App 启动时加载一次） */
export const useSettings = create<SettingsState>((set) => ({
  settings: null,
  load: async () => set({ settings: await window.api.settings.get() }),
  update: async (patch) => {
    const settings = await window.api.settings.set(patch)
    set({ settings })
    return settings
  },
  replace: (settings) => set({ settings })
}))
