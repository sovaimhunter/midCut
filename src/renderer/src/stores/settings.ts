import { create } from 'zustand'
import type { AppSettings, AppSettingsPatch } from '@shared/subtitle'

interface SettingsState {
  settings: AppSettings | null
  load(): Promise<void>
  update(patch: AppSettingsPatch): Promise<AppSettings>
}

/** 应用设置；主进程是唯一真相源，这里只是缓存 */
export const useSettings = create<SettingsState>((set) => ({
  settings: null,
  load: async () => set({ settings: await window.api.settings.get() }),
  update: async (patch) => {
    const settings = await window.api.settings.update(patch)
    set({ settings })
    return settings
  }
}))
