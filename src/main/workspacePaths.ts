import { app } from 'electron'
import { join, resolve, sep } from 'path'

/**
 * 工作区路径解析。
 * TODO(合并 M1)：改成 M1 的 workspaceStore.dir(id)，根目录以设置为准。
 * 这里先用方案 §6.1 的默认根目录 ~/Movies/BiliCut，工作区 id = 目录名。
 */
export function workspaceRoot(): string {
  return join(app.getPath('videos'), 'BiliCut')
}

export function workspaceDir(id: string): string {
  const root = resolve(workspaceRoot())
  const dir = resolve(root, id)
  if (!dir.startsWith(root + sep)) throw new Error('非法的工作区 id')
  return dir
}

/** 工作区内的固定文件（方案 §6.1） */
export const SUB_FILES = {
  project: 'project.json',
  words: 'subtitles/words.json',
  current: 'subtitles/current.json',
  historyDir: 'subtitles/history',
  historyIndex: 'subtitles/history/index.json',
  chat: 'agent/chat.json',
  /** 暂存区：没处理完的智能体修改，重启后还在 */
  changeset: 'agent/changeset.json'
} as const

export function versionFile(version: number): string {
  return `${SUB_FILES.historyDir}/v${String(version).padStart(3, '0')}.json`
}
