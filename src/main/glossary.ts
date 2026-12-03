import { app } from 'electron'
import { join } from 'path'
import type { GlossaryEntry, GlossaryScope } from '@shared/subtitle'
import { readJson, writeJsonAtomic } from './fsutil'
import { SUB_FILES, workspaceDir } from './workspacePaths'

/**
 * 词表（方案 §7.3 第 6 条、§11）。
 * - 全局词表：userData/glossary.json，GlossaryEntry[]
 * - 工作区词表：project.json 的 glossaryOverride（Record<en, zh>）
 *
 * TODO(合并 M1/M3)：工作区词表的读写改成走 M1 的 workspaceStore.update()，
 * 否则 WorkspaceStore 的内存缓存可能把这里写的字段覆盖掉。
 */

function globalPath(): string {
  return join(app.getPath('userData'), 'glossary.json')
}

export async function getGlobalGlossary(): Promise<GlossaryEntry[]> {
  const list = await readJson<GlossaryEntry[]>(globalPath(), [])
  return Array.isArray(list) ? list.filter((e) => e && e.en && e.zh) : []
}

export async function setGlobalGlossary(list: GlossaryEntry[]): Promise<GlossaryEntry[]> {
  const clean = dedupe(
    list.map((e) => ({ en: e.en.trim(), zh: e.zh.trim() })).filter((e) => e.en && e.zh)
  )
  await writeJsonAtomic(globalPath(), clean)
  return clean
}

export async function getProjectGlossary(workspaceId: string): Promise<GlossaryEntry[]> {
  const project = await readJson<{ glossaryOverride?: Record<string, string> }>(
    join(workspaceDir(workspaceId), SUB_FILES.project),
    {}
  )
  return Object.entries(project.glossaryOverride ?? {}).map(([en, zh]) => ({ en, zh }))
}

async function setProjectEntry(workspaceId: string, entry: GlossaryEntry): Promise<void> {
  const path = join(workspaceDir(workspaceId), SUB_FILES.project)
  // 只改 glossaryOverride，其他字段原样保留
  const project = await readJson<Record<string, unknown>>(path, {})
  const map = { ...((project.glossaryOverride as Record<string, string>) ?? {}) }
  map[entry.en] = entry.zh
  await writeJsonAtomic(path, { ...project, glossaryOverride: map })
}

/** 找出已有词条的译法（大小写不敏感） */
export async function lookupGlossary(
  workspaceId: string,
  en: string,
  scope: GlossaryScope
): Promise<string | undefined> {
  const list =
    scope === 'global' ? await getGlobalGlossary() : await getProjectGlossary(workspaceId)
  return list.find((e) => e.en.toLowerCase() === en.toLowerCase())?.zh
}

export async function addGlossaryEntry(
  workspaceId: string,
  entry: GlossaryEntry,
  scope: GlossaryScope
): Promise<void> {
  if (scope === 'project') {
    await setProjectEntry(workspaceId, entry)
    return
  }
  const list = await getGlobalGlossary()
  const rest = list.filter((e) => e.en.toLowerCase() !== entry.en.toLowerCase())
  await setGlobalGlossary([...rest, entry])
}

/** 合并全局和工作区词表，工作区优先 */
export async function effectiveGlossary(workspaceId: string): Promise<GlossaryEntry[]> {
  const [g, p] = await Promise.all([getGlobalGlossary(), getProjectGlossary(workspaceId)])
  return dedupe([...g, ...p])
}

/** 同一个英文词只保留最后一条 */
function dedupe(list: GlossaryEntry[]): GlossaryEntry[] {
  const map = new Map<string, GlossaryEntry>()
  for (const e of list) {
    const key = e.en.toLowerCase()
    map.delete(key)
    map.set(key, e)
  }
  return [...map.values()]
}
