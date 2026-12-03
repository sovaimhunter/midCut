import { BrowserWindow, ipcMain, shell } from 'electron'
import { IPC } from '@shared/types'
import { checkTools, encodeSelfTest } from './system'
import { taskQueue } from './tasks'
import { subtitleAgent } from './agent'
import { getGlobalGlossary, setGlobalGlossary } from './glossary'
import { getLlmConfig, setLlmConfig, testLlm } from './llm'
import { subtitleStore } from './subtitleStore'
import { createDemoWorkspace, listSubtitleWorkspaces } from './subtitleWorkspaces'

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(channel, payload)
  }
}

export function registerIpc(): void {
  ipcMain.handle(IPC.checkTools, () => checkTools())

  ipcMain.handle(IPC.runEncodeSelfTest, () =>
    taskQueue.enqueue({ kind: 'selftest', title: '编码自检', runner: encodeSelfTest })
  )

  ipcMain.handle(IPC.showInFolder, (_e, path: string) => {
    shell.showItemInFolder(path)
  })

  ipcMain.handle(IPC.listTasks, () => taskQueue.list())
  ipcMain.handle(IPC.cancelTask, (_e, id: string) => taskQueue.cancel(id))

  // ---------- LLM 与词表 ----------
  ipcMain.handle(IPC.llmGet, () => getLlmConfig())
  ipcMain.handle(IPC.llmSet, (_e, patch) => setLlmConfig(patch))
  ipcMain.handle(IPC.llmTest, () => testLlm())
  ipcMain.handle(IPC.glossaryGetGlobal, () => getGlobalGlossary())
  ipcMain.handle(IPC.glossarySetGlobal, (_e, list) => setGlobalGlossary(list))

  // ---------- 字幕 ----------
  ipcMain.handle(IPC.subListWorkspaces, () => listSubtitleWorkspaces())
  ipcMain.handle(IPC.subCreateDemo, () => createDemoWorkspace())
  ipcMain.handle(IPC.subOpen, async (_e, id: string) => {
    const s = await subtitleStore.get(id)
    return {
      workspaceId: id,
      title: s.title,
      cues: s.cues,
      history: s.history,
      changeset: s.changeset,
      chat: s.chat,
      agentRunning: subtitleAgent.isRunning(id),
      hasWords: s.words.length > 0
    }
  })
  ipcMain.handle(IPC.subEditCue, (_e, id: string, cueId: string, patch) =>
    subtitleStore.editCue(id, cueId, patch)
  )
  ipcMain.handle(IPC.subUndo, (_e, id: string) => subtitleStore.undo(id))
  ipcMain.handle(IPC.subRedo, (_e, id: string) => subtitleStore.redo(id))
  ipcMain.handle(IPC.subRestore, (_e, id: string, version: number) =>
    subtitleStore.restore(id, version)
  )
  ipcMain.handle(IPC.subDecide, (_e, id: string, decision, changeIds, force) => {
    if (subtitleAgent.isRunning(id)) throw new Error('助手还在处理，等它结束再确认')
    return subtitleStore.decide(id, decision, changeIds, force)
  })
  subtitleStore.on('update', (u) => broadcast(IPC.subUpdate, u))

  // ---------- 字幕助手 ----------
  ipcMain.handle(IPC.agentSend, (_e, id: string, text: string, ctx) =>
    subtitleAgent.send(id, text, ctx)
  )
  ipcMain.handle(IPC.agentStop, (_e, id: string) => subtitleAgent.stop(id))
  ipcMain.handle(IPC.agentClear, (_e, id: string) => subtitleAgent.clearChat(id))
  subtitleAgent.on('event', (e) => broadcast(IPC.agentEvent, e))

  // 任务变化广播给所有窗口
  taskQueue.on('update', (task) => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send(IPC.taskUpdate, task)
    }
  })
}
