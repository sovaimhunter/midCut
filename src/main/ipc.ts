import { BrowserWindow, ipcMain, shell } from 'electron'
import { IPC } from '@shared/types'
import { checkTools, encodeSelfTest } from './system'
import { taskQueue } from './tasks'
import { registerTranslateIpc } from './ipc-translate'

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

  registerTranslateIpc()

  // 任务变化广播给所有窗口
  taskQueue.on('update', (task) => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send(IPC.taskUpdate, task)
    }
  })
}
