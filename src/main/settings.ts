import { app, safeStorage } from 'electron'
import { readFile } from 'fs/promises'
import { join } from 'path'
import { z } from 'zod'
import {
  COOKIE_BROWSERS,
  DEFAULT_TRANSLATE_SETTINGS,
  EXPORT_CODECS,
  EXPORT_QUALITIES,
  type Settings,
  type SettingsPatch
} from '@shared/types'
import { writeJsonAtomic } from './fsutil'

/**
 * 应用设置：~/Library/Application Support/BiliCut/settings.json（全应用只有这一份）。
 * LLM 的 API Key 用 safeStorage（macOS 钥匙串）加密后再落盘，渲染进程永远拿不到明文。
 */
const StoredSchema = z.object({
  workspaceRoot: z.string().min(1).optional(),
  cookiesFromBrowser: z.enum([...COOKIE_BROWSERS, '']).default(''),
  proxy: z.string().default(''),
  exportCodec: z.enum(EXPORT_CODECS).default('hevc'),
  exportQuality: z.enum(EXPORT_QUALITIES).default('standard'),
  llm: z
    .object({
      baseURL: z.string().default(''),
      model: z.string().default(''),
      /** safeStorage 加密后的 base64 */
      apiKeyEnc: z.string().optional()
    })
    .default({ baseURL: '', model: '' }),
  translate: z
    .object({
      customPrompt: z.string().default(DEFAULT_TRANSLATE_SETTINGS.customPrompt),
      maxChars: z.number().int().min(5).max(60).default(DEFAULT_TRANSLATE_SETTINGS.maxChars),
      maxDuration: z.number().min(1).max(20).default(DEFAULT_TRANSLATE_SETTINGS.maxDuration),
      concurrency: z.number().int().min(1).max(8).default(DEFAULT_TRANSLATE_SETTINGS.concurrency)
    })
    .default(DEFAULT_TRANSLATE_SETTINGS)
})
type Stored = z.infer<typeof StoredSchema>

function settingsPath(): string {
  return join(app.getPath('userData'), 'settings.json')
}

const defaultRoot = (): string => join(app.getPath('videos'), 'BiliCut')

let cache: Stored | null = null

async function loadStored(): Promise<Stored> {
  if (cache) return cache
  let raw: unknown = {}
  try {
    raw = JSON.parse(await readFile(settingsPath(), 'utf8'))
  } catch {
    // 文件不存在或损坏：用默认值
  }
  const parsed = StoredSchema.safeParse(raw)
  cache = parsed.success ? parsed.data : StoredSchema.parse({})
  return cache
}

function toPublic(s: Stored): Settings {
  return {
    workspaceRoot: s.workspaceRoot ?? defaultRoot(),
    cookiesFromBrowser: s.cookiesFromBrowser,
    proxy: s.proxy,
    exportCodec: s.exportCodec,
    exportQuality: s.exportQuality,
    llm: { baseURL: s.llm.baseURL, model: s.llm.model, hasApiKey: !!s.llm.apiKeyEnc },
    translate: { ...s.translate }
  }
}

export async function getSettings(): Promise<Settings> {
  return toPublic(await loadStored())
}

/** 修改设置；llm.apiKey 不传表示不改，传空字符串表示清除 */
export async function setSettings(patch: SettingsPatch): Promise<Settings> {
  const cur = await loadStored()
  const { llm, translate, ...rest } = patch
  const next: Stored = {
    ...cur,
    ...stripUndefined(rest),
    llm: { ...cur.llm },
    translate: { ...cur.translate, ...stripUndefined(translate ?? {}) }
  }
  next.proxy = next.proxy.trim()
  if (llm) {
    const { apiKey, ...fields } = llm
    Object.assign(next.llm, stripUndefined(fields))
    next.llm.baseURL = next.llm.baseURL.trim()
    next.llm.model = next.llm.model.trim()
    if (apiKey !== undefined) {
      const key = apiKey.trim()
      if (!key) delete next.llm.apiKeyEnc
      else if (safeStorage.isEncryptionAvailable()) {
        next.llm.apiKeyEnc = safeStorage.encryptString(key).toString('base64')
      } else {
        throw new Error('系统钥匙串不可用，无法安全保存 API Key')
      }
    }
  }
  const validated = StoredSchema.parse(next)
  await writeJsonAtomic(settingsPath(), validated)
  cache = validated
  return toPublic(validated)
}

/** 主进程内部使用：带明文 Key 的 LLM 配置 */
export async function getLlmConfig(): Promise<{ baseURL: string; model: string; apiKey: string }> {
  const s = await loadStored()
  let apiKey = ''
  if (s.llm.apiKeyEnc) {
    try {
      apiKey = safeStorage.decryptString(Buffer.from(s.llm.apiKeyEnc, 'base64'))
    } catch {
      // 钥匙串里的密钥变了（例如换了电脑）：当作没填
    }
  }
  return { baseURL: s.llm.baseURL, model: s.llm.model, apiKey }
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>
}
