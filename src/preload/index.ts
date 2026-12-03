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
  }
}

// 只暴露封装好的 api，不暴露整个 ipcRenderer
contextBridge.exposeInMainWorld('api', api)
