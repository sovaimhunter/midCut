import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { existsSync } from 'fs'
import { IPC, type Settings, type UploadDraft, type WorkspaceEvent } from '@shared/types'
import { listAccounts, pollLogin, removeAccount, startLogin } from './accounts'
import { getSettings, setSettings } from './settings'
import { createWorkspace, pauseSource, startSource } from './source'
import { checkTools, encodeSelfTest } from './system'
import { taskQueue } from './tasks'
import {
  cancelUpload,
  captureCover,
  chooseCover,
  getCategories,
  prepareUpload,
  saveDraft,
  startUpload
} from './upload'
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
    await cancelUpload(id).catch(() => {})
    const dir = await workspaces.dir(id)
    if (existsSync(dir)) await shell.trashItem(dir)
    workspaces.forget(id)
  })

  workspaces.on('update', (e: WorkspaceEvent) => broadcast(IPC.workspaceUpdate, e))

  // ---------- B 站账号 ----------
  ipcMain.handle(IPC.listAccounts, (_e, verify?: boolean) => listAccounts(verify))
  ipcMain.handle(IPC.startLogin, () => startLogin())
  ipcMain.handle(IPC.pollLogin, (_e, authCode: string) => pollLogin(authCode))
  ipcMain.handle(IPC.removeAccount, (_e, mid: number) => removeAccount(mid))

  // ---------- 投稿 ----------
  ipcMain.handle(IPC.prepareUpload, (_e, id: string) => prepareUpload(id))
  ipcMain.handle(IPC.saveUploadDraft, (_e, id: string, draft: UploadDraft) => saveDraft(id, draft))
  ipcMain.handle(IPC.uploadCategories, (_e, mid?: number) => getCategories(mid))
  ipcMain.handle(IPC.chooseCover, (e, id: string) =>
    chooseCover(id, BrowserWindow.fromWebContents(e.sender))
  )
  ipcMain.handle(IPC.captureCover, (_e, id: string, seconds: number) => captureCover(id, seconds))
  ipcMain.handle(IPC.startUpload, (_e, id: string) => startUpload(id))
  ipcMain.handle(IPC.cancelUpload, (_e, id: string) => cancelUpload(id))

  // ---------- 任务 ----------
  ipcMain.handle(IPC.listTasks, () => taskQueue.list())
  ipcMain.handle(IPC.cancelTask, (_e, id: string) => taskQueue.cancel(id))

  // 任务变化广播给所有窗口
  taskQueue.on('update', (task) => broadcast(IPC.taskUpdate, task))
}
