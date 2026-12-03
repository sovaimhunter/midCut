import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { existsSync } from 'fs'
import { z } from 'zod'
import {
  CueSchema,
  VersionSourceSchema,
  type AgentContext,
  type AgentEvent,
  type Changeset
} from '@shared/subtitle'
import { ProjectSchema } from '@shared/project'
import { completeCut, fetchSponsorBlock, getPeaks, setCuts } from './cut'
import { cancelExport, inspectExport, startExport } from './export'
import {
  IPC,
  type Cut,
  type SettingsPatch,
  type UploadDraft,
  type WorkspaceEvent
} from '@shared/types'
import { listAccounts, pollLogin, removeAccount, startLogin } from './accounts'
import { getSettings, setSettings } from './settings'
import { createWorkspace, pauseSource, startSource } from './source'
import {
  createEmpty,
  importFromVtt,
  loadSubtitles,
  readSnapshot,
  saveSnapshot,
  saveSubtitles,
  setSubtitleReviewed,
  setSubtitleStyle
} from './subtitles'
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
import { cancelTranslate, registerTranslateIpc } from './ipc-translate'
import { subtitleAgent } from './agent'
import { agentStore } from './agentStore'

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
  ipcMain.handle(IPC.setSettings, async (_e, patch: SettingsPatch) => {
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
    subtitleAgent.stop(id)
    await cancelTranslate(id).catch(() => {})
    await cancelExport(id).catch(() => {})
    await cancelUpload(id).catch(() => {})
    const dir = await workspaces.dir(id)
    if (existsSync(dir)) await shell.trashItem(dir)
    workspaces.forget(id)
    agentStore.forget(id)
  })

  // ---------- 导出 ----------
  ipcMain.handle(IPC.inspectExport, (_e, id: string) => inspectExport(id))
  ipcMain.handle(IPC.startExport, (_e, id: string) => startExport(id))
  ipcMain.handle(IPC.cancelExport, (_e, id: string) => cancelExport(id))

  workspaces.on('update', (e: WorkspaceEvent) => broadcast(IPC.workspaceUpdate, e))

  // ---------- 剪辑 ----------
  ipcMain.handle(IPC.getPeaks, (_e, id: string) => getPeaks(id))
  ipcMain.handle(IPC.setCuts, (_e, id: string, cuts: Cut[]) => setCuts(id, cuts))
  ipcMain.handle(IPC.fetchSponsorBlock, (_e, id: string) => fetchSponsorBlock(id))
  ipcMain.handle(IPC.completeCut, (_e, id: string) => completeCut(id))

  // ---------- 字幕 ----------
  const Cues = z.array(CueSchema)
  ipcMain.handle(IPC.loadSubtitles, (_e, id: string) => loadSubtitles(id))
  ipcMain.handle(IPC.saveSubtitles, (_e, id: string, cues: unknown) =>
    saveSubtitles(id, Cues.parse(cues))
  )
  ipcMain.handle(
    IPC.snapshotSubtitles,
    (_e, id: string, cues: unknown, label: string, source: unknown) =>
      saveSnapshot(id, Cues.parse(cues), String(label), VersionSourceSchema.parse(source))
  )
  ipcMain.handle(IPC.readSnapshot, (_e, id: string, version: number) =>
    readSnapshot(id, Number(version))
  )
  ipcMain.handle(IPC.importVtt, async (_e, id: string) => {
    await importFromVtt(id)
  })
  ipcMain.handle(IPC.createEmptySubtitles, (_e, id: string) => createEmpty(id))
  ipcMain.handle(IPC.setSubtitleReviewed, async (_e, id: string, reviewed: boolean) => {
    await setSubtitleReviewed(id, Boolean(reviewed))
  })
  ipcMain.handle(IPC.setSubtitleStyle, async (_e, id: string, style: unknown) => {
    await setSubtitleStyle(id, ProjectSchema.shape.style.unwrap().parse(style))
  })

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

  registerTranslateIpc()

  // ---------- 字幕助手 ----------
  ipcMain.handle(IPC.agentOpen, (_e, id: string) =>
    agentStore.snapshot(id, subtitleAgent.isRunning(id))
  )
  ipcMain.handle(IPC.agentSend, (_e, id: string, text: string, ctx: AgentContext) =>
    subtitleAgent.send(id, String(text), ctx)
  )
  ipcMain.handle(IPC.agentStop, (_e, id: string) => subtitleAgent.stop(id))
  ipcMain.handle(IPC.agentClear, (_e, id: string) => subtitleAgent.clearChat(id))
  ipcMain.handle(
    IPC.agentDecide,
    (_e, id: string, decision: 'accept' | 'reject', changeIds?: string[], force?: boolean) => {
      if (subtitleAgent.isRunning(id)) throw new Error('助手还在处理，等它结束再确认')
      return agentStore.decide(id, decision, changeIds, Boolean(force))
    }
  )
  subtitleAgent.on('event', (e: AgentEvent) => broadcast(IPC.agentEvent, e))
  agentStore.on('changeset', (e: { workspaceId: string; changeset: Changeset | null }) =>
    broadcast(IPC.agentEvent, { ...e, type: 'changeset' } satisfies AgentEvent)
  )

  // 任务变化广播给所有窗口
  taskQueue.on('update', (task) => broadcast(IPC.taskUpdate, task))
}
