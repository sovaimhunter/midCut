import { app } from 'electron'
import { readFile } from 'fs/promises'
import { join } from 'path'
import { z } from 'zod'
import type { GlossaryEntry, GlossaryScope } from '@shared/subtitle'
import { writeJsonAtomic } from './fsutil'
import { workspaces } from './workspaces'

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

export async function getProjectGlossary(workspaceId: string): Promise<GlossaryEntry[]> {
  const project = await workspaces.get(workspaceId)
  return Object.entries(project?.glossaryOverride ?? {}).map(([en, zh]) => ({ en, zh }))
}

/** 找出已有词条的译法（大小写不敏感） */
export async function lookupGlossary(
  workspaceId: string,
  en: string,
  scope: GlossaryScope
): Promise<string | undefined> {
  const list = scope === 'global' ? await getGlossary() : await getProjectGlossary(workspaceId)
  return list.find((e) => e.en.toLowerCase() === en.toLowerCase())?.zh
}

/** 字幕助手的词表修改被接受时调用 */
export async function addGlossaryEntry(
  workspaceId: string,
  entry: GlossaryEntry,
  scope: GlossaryScope
): Promise<void> {
  if (scope === 'project') {
    await workspaces.update(workspaceId, (p) => {
      // 同一个词（不区分大小写）只留一条
      const map = Object.fromEntries(
        Object.entries(p.glossaryOverride ?? {}).filter(
          ([en]) => en.toLowerCase() !== entry.en.toLowerCase()
        )
      )
      map[entry.en] = entry.zh
      p.glossaryOverride = map
    })
    return
  }
  const list = await getGlossary()
  const rest = list.filter((e) => e.en.toLowerCase() !== entry.en.toLowerCase())
  await setGlossary([...rest, { en: entry.en, zh: entry.zh }])
}

/** 全局 + 工作区词表，工作区优先 */
export async function effectiveGlossary(workspaceId: string): Promise<GlossaryEntry[]> {
  const [g, p] = await Promise.all([getGlossary(), getProjectGlossary(workspaceId)])
  return dedupe([...g, ...p])
}

/** 同一个英文（不区分大小写）只保留最后一条 */
export function dedupe(list: GlossaryEntry[]): GlossaryEntry[] {
  const map = new Map<string, GlossaryEntry>()
  for (const e of list) {
    const key = e.en.toLowerCase()
    map.delete(key)
    map.set(key, e)
  }
  return [...map.values()]
}
