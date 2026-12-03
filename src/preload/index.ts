import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC, type BiliCutApi, type TaskInfo } from '@shared/types'
import type { AgentEvent, SubtitleUpdate } from '@shared/subtitle'

/** 订阅主进程推送，返回取消订阅函数 */
function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const handler = (_e: IpcRendererEvent, payload: T): void => listener(payload)
  ipcRenderer.on(channel, handler)
  return () => {
    ipcRenderer.removeListener(channel, handler)
  }
}

const api: BiliCutApi = {
  system: {
    checkTools: () => ipcRenderer.invoke(IPC.checkTools),
    runEncodeSelfTest: () => ipcRenderer.invoke(IPC.runEncodeSelfTest),
    showInFolder: (path) => ipcRenderer.invoke(IPC.showInFolder, path)
  },
  llm: {
    get: () => ipcRenderer.invoke(IPC.llmGet),
    set: (patch) => ipcRenderer.invoke(IPC.llmSet, patch),
    test: () => ipcRenderer.invoke(IPC.llmTest)
  },
  glossary: {
    getGlobal: () => ipcRenderer.invoke(IPC.glossaryGetGlobal),
    setGlobal: (list) => ipcRenderer.invoke(IPC.glossarySetGlobal, list)
  },
  subtitles: {
    listWorkspaces: () => ipcRenderer.invoke(IPC.subListWorkspaces),
    createDemo: () => ipcRenderer.invoke(IPC.subCreateDemo),
    open: (id) => ipcRenderer.invoke(IPC.subOpen, id),
    editCue: (id, cueId, patch) => ipcRenderer.invoke(IPC.subEditCue, id, cueId, patch),
    undo: (id) => ipcRenderer.invoke(IPC.subUndo, id),
    redo: (id) => ipcRenderer.invoke(IPC.subRedo, id),
    restore: (id, version) => ipcRenderer.invoke(IPC.subRestore, id, version),
    decide: (id, decision, changeIds, force) =>
      ipcRenderer.invoke(IPC.subDecide, id, decision, changeIds, force),
    onUpdate: (listener) => subscribe<SubtitleUpdate>(IPC.subUpdate, listener)
  },
  agent: {
    send: (id, text, ctx) => ipcRenderer.invoke(IPC.agentSend, id, text, ctx),
    stop: (id) => ipcRenderer.invoke(IPC.agentStop, id),
    clear: (id) => ipcRenderer.invoke(IPC.agentClear, id),
    onEvent: (listener) => subscribe<AgentEvent>(IPC.agentEvent, listener)
  },
  tasks: {
    list: () => ipcRenderer.invoke(IPC.listTasks),
    cancel: (id) => ipcRenderer.invoke(IPC.cancelTask, id),
    onUpdate: (listener) => {
      const handler = (_e: IpcRendererEvent, task: TaskInfo): void => listener(task)
      ipcRenderer.on(IPC.taskUpdate, handler)
      return () => {
        ipcRenderer.removeListener(IPC.taskUpdate, handler)
      }
    }
  }
}

// 只暴露封装好的 api，不暴露整个 ipcRenderer
contextBridge.exposeInMainWorld('api', api)
