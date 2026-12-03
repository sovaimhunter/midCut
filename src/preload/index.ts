import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC, type BiliCutApi, type TaskInfo, type WorkspaceEvent } from '@shared/types'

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
  settings: {
    get: () => ipcRenderer.invoke(IPC.getSettings),
    set: (patch) => ipcRenderer.invoke(IPC.setSettings, patch),
    chooseWorkspaceRoot: () => ipcRenderer.invoke(IPC.chooseWorkspaceRoot)
  },
  workspaces: {
    list: () => ipcRenderer.invoke(IPC.listWorkspaces),
    get: (id) => ipcRenderer.invoke(IPC.getWorkspace, id),
    create: (url) => ipcRenderer.invoke(IPC.createWorkspace, url),
    startSource: (id) => ipcRenderer.invoke(IPC.startSource, id),
    pauseSource: (id) => ipcRenderer.invoke(IPC.pauseSource, id),
    remove: (id) => ipcRenderer.invoke(IPC.removeWorkspace, id),
    openFolder: (id) => ipcRenderer.invoke(IPC.openWorkspaceFolder, id),
    onUpdate: (listener) => subscribe<WorkspaceEvent>(IPC.workspaceUpdate, listener)
  },
  accounts: {
    list: (verify) => ipcRenderer.invoke(IPC.listAccounts, verify),
    startLogin: () => ipcRenderer.invoke(IPC.startLogin),
    pollLogin: (authCode) => ipcRenderer.invoke(IPC.pollLogin, authCode),
    remove: (mid) => ipcRenderer.invoke(IPC.removeAccount, mid)
  },
  upload: {
    prepare: (id) => ipcRenderer.invoke(IPC.prepareUpload, id),
    saveDraft: (id, draft) => ipcRenderer.invoke(IPC.saveUploadDraft, id, draft),
    categories: (mid) => ipcRenderer.invoke(IPC.uploadCategories, mid),
    chooseCover: (id) => ipcRenderer.invoke(IPC.chooseCover, id),
    captureCover: (id, seconds) => ipcRenderer.invoke(IPC.captureCover, id, seconds),
    start: (id) => ipcRenderer.invoke(IPC.startUpload, id),
    cancel: (id) => ipcRenderer.invoke(IPC.cancelUpload, id)
  },
  tasks: {
    list: () => ipcRenderer.invoke(IPC.listTasks),
    cancel: (id) => ipcRenderer.invoke(IPC.cancelTask, id),
    onUpdate: (listener) => subscribe<TaskInfo>(IPC.taskUpdate, listener)
  }
}

// 只暴露封装好的 api，不暴露整个 ipcRenderer
contextBridge.exposeInMainWorld('api', api)
