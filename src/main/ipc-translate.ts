import { BrowserWindow, dialog, ipcMain } from 'electron'
import { readFile, writeFile } from 'fs/promises'
import { basename, isAbsolute } from 'path'
import { IPC } from '@shared/types'
import type { AppSettingsPatch, GlossaryEntry } from '@shared/subtitle'
import { glossaryFromCsv, glossaryToCsv } from './csv'
import { testLlm } from './llm/client'
import { getGlossary, getSettings, setGlossary, updateSettings } from './settings'
import { getOverview, loadCues, resetTranslation, runTranslate } from './subtitle/translate'
import { taskQueue } from './tasks'

/** 渲染进程传来的工作区路径必须是绝对路径 */
function checkDir(dir: unknown): string {
  if (typeof dir !== 'string' || !isAbsolute(dir)) throw new Error('工作区路径无效')
  return dir
}

const focused = (): BrowserWindow | undefined =>
  BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]

/** M3：设置、词表、翻译相关的 IPC */
export function registerTranslateIpc(): void {
  ipcMain.handle(IPC.getSettings, () => getSettings())
  ipcMain.handle(IPC.updateSettings, (_e, patch: AppSettingsPatch) => updateSettings(patch))
  ipcMain.handle(IPC.testLlm, () => testLlm())

  ipcMain.handle(IPC.getGlossary, () => getGlossary())
  ipcMain.handle(IPC.setGlossary, (_e, entries: GlossaryEntry[]) => setGlossary(entries))

  ipcMain.handle(IPC.importGlossaryCsv, async () => {
    const win = focused()
    const opts = {
      title: '导入词表',
      filters: [{ name: 'CSV', extensions: ['csv', 'txt'] }],
      properties: ['openFile' as const]
    }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (r.canceled || !r.filePaths[0]) return null
    return glossaryFromCsv(await readFile(r.filePaths[0], 'utf8'))
  })

  ipcMain.handle(IPC.exportGlossaryCsv, async (_e, entries: GlossaryEntry[]) => {
    const win = focused()
    const opts = {
      title: '导出词表',
      defaultPath: 'BiliCut-词表.csv',
      filters: [{ name: 'CSV', extensions: ['csv'] }]
    }
    const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (r.canceled || !r.filePath) return null
    await writeFile(r.filePath, glossaryToCsv(entries), 'utf8')
    return r.filePath
  })

  ipcMain.handle(IPC.translateOverview, (_e, dir: unknown) => getOverview(checkDir(dir)))
  ipcMain.handle(IPC.translateGetCues, (_e, dir: unknown) => loadCues(checkDir(dir)))
  ipcMain.handle(IPC.translateReset, (_e, dir: unknown) => resetTranslation(checkDir(dir)))

  ipcMain.handle(IPC.translateStart, (_e, dir: unknown) => {
    const workspaceDir = checkDir(dir)
    // 同一个工作区已经有翻译任务在排队或在跑，就不重复建
    const existing = taskQueue
      .list()
      .find(
        (t) =>
          t.kind === 'translate' &&
          t.workspaceId === workspaceDir &&
          (t.status === 'queued' || t.status === 'running')
      )
    if (existing) return existing.id
    return taskQueue.enqueue({
      kind: 'translate',
      title: `翻译 · ${basename(workspaceDir)}`,
      workspaceId: workspaceDir,
      runner: (ctx) => runTranslate(workspaceDir, ctx)
    })
  })

  ipcMain.handle(IPC.pickWorkspaceDir, async () => {
    const win = focused()
    const opts = {
      title: '选择工作区文件夹（里面要有 source/subs.en.vtt）',
      properties: ['openDirectory' as const]
    }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return r.canceled ? null : (r.filePaths[0] ?? null)
  })
}
