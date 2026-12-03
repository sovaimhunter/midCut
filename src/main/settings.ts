import { app, safeStorage } from 'electron'
import { existsSync } from 'fs'
import { mkdir, readFile, rename, writeFile } from 'fs/promises'
import { dirname, join } from 'path'
import { z } from 'zod'
import {
  DEFAULT_TRANSLATE_SETTINGS,
  type AppSettings,
  type AppSettingsPatch,
  type GlossaryEntry
} from '@shared/subtitle'

/**
 * 应用级设置：~/Library/Application Support/BiliCut/settings.json
 * API Key 用 safeStorage（macOS 钥匙串）加密后再落盘，渲染进程永远拿不到明文。
 */

const StoredSchema = z.object({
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

const GlossarySchema = z.array(
  z.object({ en: z.string(), zh: z.string(), note: z.string().optional() })
)

const settingsPath = (): string => join(app.getPath('userData'), 'settings.json')
const glossaryPath = (): string => join(app.getPath('userData'), 'glossary.json')

/** 先写临时文件再改名，避免写一半崩溃留下坏文件 */
export async function writeJsonAtomic(path: string, data: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const tmp = `${path}.tmp`
  await writeFile(tmp, JSON.stringify(data, null, 2), 'utf8')
  await rename(tmp, path)
}

async function readJson(path: string): Promise<unknown> {
  if (!existsSync(path)) return undefined
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return undefined
  }
}

async function loadStored(): Promise<Stored> {
  const parsed = StoredSchema.safeParse((await readJson(settingsPath())) ?? {})
  return parsed.success ? parsed.data : StoredSchema.parse({})
}

function toPublic(s: Stored): AppSettings {
  return {
    llm: { baseURL: s.llm.baseURL, model: s.llm.model, hasApiKey: !!s.llm.apiKeyEnc },
    translate: s.translate
  }
}

export async function getSettings(): Promise<AppSettings> {
  return toPublic(await loadStored())
}

export async function updateSettings(patch: AppSettingsPatch): Promise<AppSettings> {
  const s = await loadStored()
  if (patch.llm) {
    const { apiKey, ...rest } = patch.llm
    Object.assign(s.llm, rest)
    s.llm.baseURL = s.llm.baseURL.trim()
    s.llm.model = s.llm.model.trim()
    if (apiKey !== undefined) {
      const key = apiKey.trim()
      if (!key) delete s.llm.apiKeyEnc
      else if (safeStorage.isEncryptionAvailable()) {
        s.llm.apiKeyEnc = safeStorage.encryptString(key).toString('base64')
      } else {
        throw new Error('系统钥匙串不可用，无法安全保存 API Key')
      }
    }
  }
  if (patch.translate) Object.assign(s.translate, patch.translate)
  const validated = StoredSchema.parse(s)
  await writeJsonAtomic(settingsPath(), validated)
  return toPublic(validated)
}

/** 主进程内部使用：带明文 Key 的 LLM 配置 */
export async function getLlmConfig(): Promise<{ baseURL: string; model: string; apiKey: string }> {
  const s = await loadStored()
  const apiKey = s.llm.apiKeyEnc
    ? safeStorage.decryptString(Buffer.from(s.llm.apiKeyEnc, 'base64'))
    : ''
  return { baseURL: s.llm.baseURL, model: s.llm.model, apiKey }
}

// ---------- 全局词表 ----------

export async function getGlossary(): Promise<GlossaryEntry[]> {
  const parsed = GlossarySchema.safeParse((await readJson(glossaryPath())) ?? [])
  return parsed.success ? parsed.data : []
}

export async function setGlossary(entries: GlossaryEntry[]): Promise<GlossaryEntry[]> {
  const cleaned = GlossarySchema.parse(entries)
    .map((e) => ({
      en: e.en.trim(),
      zh: e.zh.trim(),
      ...(e.note?.trim() ? { note: e.note.trim() } : {})
    }))
    .filter((e) => e.en && e.zh)
  await writeJsonAtomic(glossaryPath(), cleaned)
  return cleaned
}
