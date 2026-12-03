import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC, type BiliCutApi, type TaskInfo } from '@shared/types'

const api: BiliCutApi = {
  system: {
    checkTools: () => ipcRenderer.invoke(IPC.checkTools),
    runEncodeSelfTest: () => ipcRenderer.invoke(IPC.runEncodeSelfTest),
    showInFolder: (path) => ipcRenderer.invoke(IPC.showInFolder, path)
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
  },
  settings: {
    get: () => ipcRenderer.invoke(IPC.getSettings),
    update: (patch) => ipcRenderer.invoke(IPC.updateSettings, patch),
    testLlm: () => ipcRenderer.invoke(IPC.testLlm)
  },
  glossary: {
    get: () => ipcRenderer.invoke(IPC.getGlossary),
    set: (entries) => ipcRenderer.invoke(IPC.setGlossary, entries),
    importCsv: () => ipcRenderer.invoke(IPC.importGlossaryCsv),
    exportCsv: (entries) => ipcRenderer.invoke(IPC.exportGlossaryCsv, entries)
  },
  translate: {
    overview: (dir) => ipcRenderer.invoke(IPC.translateOverview, dir),
    start: (dir) => ipcRenderer.invoke(IPC.translateStart, dir),
    reset: (dir) => ipcRenderer.invoke(IPC.translateReset, dir),
    getCues: (dir) => ipcRenderer.invoke(IPC.translateGetCues, dir),
    pickWorkspaceDir: () => ipcRenderer.invoke(IPC.pickWorkspaceDir)
  }
}

// 只暴露封装好的 api，不暴露整个 ipcRenderer
contextBridge.exposeInMainWorld('api', api)
