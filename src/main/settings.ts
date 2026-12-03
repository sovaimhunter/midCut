import { app } from 'electron'
import { readFile } from 'fs/promises'
import { join } from 'path'
import { z } from 'zod'
import { COOKIE_BROWSERS, type Settings } from '@shared/types'
import { writeJsonAtomic } from './fsutil'

const SettingsSchema = z.object({
  workspaceRoot: z.string().min(1).optional(),
  cookiesFromBrowser: z.enum([...COOKIE_BROWSERS, '']).default(''),
  proxy: z.string().default(''),
  maxChars: z.number().int().min(5).max(60).default(20)
})

function settingsPath(): string {
  return join(app.getPath('userData'), 'settings.json')
}

function defaults(): Settings {
  return {
    workspaceRoot: join(app.getPath('videos'), 'BiliCut'),
    cookiesFromBrowser: '',
    proxy: '',
    maxChars: 20
  }
}

let cache: Settings | null = null

export async function getSettings(): Promise<Settings> {
  if (cache) return cache
  try {
    const parsed = SettingsSchema.parse(JSON.parse(await readFile(settingsPath(), 'utf8')))
    cache = { ...defaults(), ...stripUndefined(parsed) }
  } catch {
    // 文件不存在或损坏：用默认值
    cache = defaults()
  }
  return cache
}

export async function setSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = { ...(await getSettings()), ...stripUndefined(patch) }
  SettingsSchema.parse(next)
  next.proxy = next.proxy.trim()
  await writeJsonAtomic(settingsPath(), next)
  cache = next
  return next
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>
}
