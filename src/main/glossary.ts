import { app } from 'electron'
import { readFile } from 'fs/promises'
import { join } from 'path'
import { z } from 'zod'
import type { GlossaryEntry } from '@shared/subtitle'
import { writeJsonAtomic } from './fsutil'

/**
 * 词表（方案 §7.3 第 6 条、§11）。
 * - 全局词表：userData/glossary.json，GlossaryEntry[]
 * - 工作区词表：project.json 的 glossaryOverride（Record<en, zh>），优先于全局
 */

const GlossarySchema = z.array(
  z.object({ en: z.string(), zh: z.string(), note: z.string().optional() })
)

const globalPath = (): string => join(app.getPath('userData'), 'glossary.json')

export async function getGlossary(): Promise<GlossaryEntry[]> {
  try {
    const parsed = GlossarySchema.safeParse(JSON.parse(await readFile(globalPath(), 'utf8')))
    return parsed.success ? parsed.data.filter((e) => e.en && e.zh) : []
  } catch {
    return []
  }
}

export async function setGlossary(entries: GlossaryEntry[]): Promise<GlossaryEntry[]> {
  const cleaned = dedupe(
    GlossarySchema.parse(entries)
      .map((e) => ({
        en: e.en.trim(),
        zh: e.zh.trim(),
        ...(e.note?.trim() ? { note: e.note.trim() } : {})
      }))
      .filter((e) => e.en && e.zh)
  )
  await writeJsonAtomic(globalPath(), cleaned)
  return cleaned
}

/** 全局词表 + 工作区词表，工作区的优先 */
export function mergeGlossary(
  global: GlossaryEntry[],
  override: Record<string, string> | undefined
): GlossaryEntry[] {
  const map = new Map(global.map((e) => [e.en.toLowerCase(), e]))
  for (const [en, zh] of Object.entries(override ?? {})) map.set(en.toLowerCase(), { en, zh })
  return [...map.values()]
}

/** 同一个英文（不区分大小写）只保留最后一条 */
export function dedupe(list: GlossaryEntry[]): GlossaryEntry[] {
  const map = new Map<string, GlossaryEntry>()
  for (const e of list) map.set(e.en.toLowerCase(), e)
  return [...map.values()]
}
