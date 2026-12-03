import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC, type BiliCutApi, type TaskInfo, type WorkspaceEvent } from '@shared/types'
import type { AgentEvent } from '@shared/subtitle'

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
    chooseWorkspaceRoot: () => ipcRenderer.invoke(IPC.chooseWorkspaceRoot),
    testLlm: () => ipcRenderer.invoke(IPC.testLlm)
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
  cut: {
    getPeaks: (id) => ipcRenderer.invoke(IPC.getPeaks, id),
    setCuts: (id, cuts) => ipcRenderer.invoke(IPC.setCuts, id, cuts),
    fetchSponsorBlock: (id) => ipcRenderer.invoke(IPC.fetchSponsorBlock, id),
    complete: (id) => ipcRenderer.invoke(IPC.completeCut, id)
  },
  subtitles: {
    load: (id) => ipcRenderer.invoke(IPC.loadSubtitles, id),
    save: (id, cues) => ipcRenderer.invoke(IPC.saveSubtitles, id, cues),
    snapshot: (id, cues, label, source) =>
      ipcRenderer.invoke(IPC.snapshotSubtitles, id, cues, label, source),
    readSnapshot: (id, version) => ipcRenderer.invoke(IPC.readSnapshot, id, version),
    importFromVtt: (id) => ipcRenderer.invoke(IPC.importVtt, id),
    createEmpty: (id) => ipcRenderer.invoke(IPC.createEmptySubtitles, id),
    setReviewed: (id, reviewed) => ipcRenderer.invoke(IPC.setSubtitleReviewed, id, reviewed),
    setStyle: (id, style) => ipcRenderer.invoke(IPC.setSubtitleStyle, id, style)
  },
  exports: {
    inspect: (id) => ipcRenderer.invoke(IPC.inspectExport, id),
    start: (id) => ipcRenderer.invoke(IPC.startExport, id),
    cancel: (id) => ipcRenderer.invoke(IPC.cancelExport, id)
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
  },
  glossary: {
    get: () => ipcRenderer.invoke(IPC.getGlossary),
    set: (entries) => ipcRenderer.invoke(IPC.setGlossary, entries),
    importCsv: () => ipcRenderer.invoke(IPC.importGlossaryCsv),
    exportCsv: (entries) => ipcRenderer.invoke(IPC.exportGlossaryCsv, entries)
  },
  translate: {
    overview: (id) => ipcRenderer.invoke(IPC.translateOverview, id),
    start: (id) => ipcRenderer.invoke(IPC.translateStart, id),
    reset: (id) => ipcRenderer.invoke(IPC.translateReset, id),
    getCues: (id) => ipcRenderer.invoke(IPC.translateGetCues, id),
    cancel: (id) => ipcRenderer.invoke(IPC.translateCancel, id)
  },
  agent: {
    open: (id) => ipcRenderer.invoke(IPC.agentOpen, id),
    send: (id, text, ctx) => ipcRenderer.invoke(IPC.agentSend, id, text, ctx),
    stop: (id) => ipcRenderer.invoke(IPC.agentStop, id),
    clear: (id) => ipcRenderer.invoke(IPC.agentClear, id),
    decide: (id, decision, changeIds, force) =>
      ipcRenderer.invoke(IPC.agentDecide, id, decision, changeIds, force),
    onEvent: (listener) => subscribe<AgentEvent>(IPC.agentEvent, listener)
  }
}

// 只暴露封装好的 api，不暴露整个 ipcRenderer
contextBridge.exposeInMainWorld('api', api)
