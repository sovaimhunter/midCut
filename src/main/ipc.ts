import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { existsSync } from 'fs'
import { IPC, type Cut, type Settings, type WorkspaceEvent } from '@shared/types'
import { completeCut, fetchSponsorBlock, getPeaks, setCuts } from './cut'
import { getSettings, setSettings } from './settings'
import { createWorkspace, pauseSource, startSource } from './source'
import { checkTools, encodeSelfTest } from './system'
import { taskQueue } from './tasks'
import { clearCookieCache } from './ytdlp'
import { workspaces } from './workspaces'

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(channel, payload)
  }
}

export function registerIpc(): void {
  // ---------- 系统 ----------
  ipcMain.handle(IPC.checkTools, () => checkTools())

  ipcMain.handle(IPC.runEncodeSelfTest, () =>
    taskQueue.enqueue({ kind: 'selftest', title: '编码自检', runner: encodeSelfTest })
  )

  ipcMain.handle(IPC.showInFolder, (_e, path: string) => {
    shell.showItemInFolder(path)
  })

  // ---------- 设置 ----------
  ipcMain.handle(IPC.getSettings, () => getSettings())
  ipcMain.handle(IPC.setSettings, async (_e, patch: Partial<Settings>) => {
    const before = await getSettings()
    const after = await setSettings(patch)
    if (after.cookiesFromBrowser !== before.cookiesFromBrowser) await clearCookieCache()
    return after
  })
  ipcMain.handle(IPC.chooseWorkspaceRoot, async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const current = await getSettings()
    const opts: Electron.OpenDialogOptions = {
      title: '选择工作区根目录',
      defaultPath: current.workspaceRoot,
      properties: ['openDirectory', 'createDirectory']
    }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (r.canceled || !r.filePaths[0]) return null
    return setSettings({ workspaceRoot: r.filePaths[0] })
  })

  // ---------- 工作区 ----------
  ipcMain.handle(IPC.listWorkspaces, () => workspaces.list())
  ipcMain.handle(IPC.getWorkspace, (_e, id: string) => workspaces.get(id))
  ipcMain.handle(IPC.createWorkspace, (_e, url: string) => createWorkspace(url))
  ipcMain.handle(IPC.startSource, (_e, id: string) => startSource(id))
  ipcMain.handle(IPC.pauseSource, (_e, id: string) => pauseSource(id))
  ipcMain.handle(IPC.openWorkspaceFolder, async (_e, id: string) => {
    const dir = await workspaces.dir(id)
    if (existsSync(dir)) await shell.openPath(dir)
  })
  ipcMain.handle(IPC.removeWorkspace, async (_e, id: string) => {
    // 先停掉这个工作区的任务，等子进程退出后再移到废纸篓
    await pauseSource(id).catch(() => {})
    const dir = await workspaces.dir(id)
    if (existsSync(dir)) await shell.trashItem(dir)
    workspaces.forget(id)
  })

  workspaces.on('update', (e: WorkspaceEvent) => broadcast(IPC.workspaceUpdate, e))

  // ---------- 剪辑 ----------
  ipcMain.handle(IPC.getPeaks, (_e, id: string) => getPeaks(id))
  ipcMain.handle(IPC.setCuts, (_e, id: string, cuts: Cut[]) => setCuts(id, cuts))
  ipcMain.handle(IPC.fetchSponsorBlock, (_e, id: string) => fetchSponsorBlock(id))
  ipcMain.handle(IPC.completeCut, (_e, id: string) => completeCut(id))

  // ---------- 任务 ----------
  ipcMain.handle(IPC.listTasks, () => taskQueue.list())
  ipcMain.handle(IPC.cancelTask, (_e, id: string) => taskQueue.cancel(id))

  // 任务变化广播给所有窗口
  taskQueue.on('update', (task) => broadcast(IPC.taskUpdate, task))
}
