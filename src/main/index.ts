import { app, shell, BrowserWindow } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { resumeExports } from './export'
import { resumeTranslations } from './ipc-translate'
import { registerIpc } from './ipc'
import { handleMediaProtocol, registerMediaScheme } from './media'
import { resumeInterrupted } from './source'
import { taskQueue } from './tasks'
import { markInterruptedUploads } from './upload'
import { workspaces } from './workspaces'

registerMediaScheme()

function createWindow(): void {
  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1024,
    minHeight: 680,
    title: 'BiliCut',
    show: false,
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  // 页面里的外链用系统浏览器打开
  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.bilicut.app')

  // 开发时 F12 打开 DevTools；生产环境屏蔽 Cmd+R 刷新
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  handleMediaProtocol()
  registerIpc()
  createWindow()

  // 上次没跑完的下载自动继续
  resumeInterrupted().catch((err) => console.error('[resume]', err))
  // 上次没翻完的接着翻（已完成的批次会跳过）
  resumeTranslations().catch((err) => console.error('[resume translate]', err))
  // 上次没导出完的从头重跑
  resumeExports().catch((err) => console.error('[resume export]', err))
  // 上次没传完的投稿不能续传，标成中断
  markInterruptedUploads().catch((err) => console.error('[upload]', err))

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

/**
 * 退出前：终止 yt-dlp / ffmpeg 子进程（不然它们会在后台继续跑），
 * 并把还没落盘的状态写完。被中断的任务在 project.json 里保持「运行中」，下次启动自动恢复。
 */
let quitting = false
app.on('before-quit', (e) => {
  if (quitting) return
  e.preventDefault()
  quitting = true
  void (async () => {
    try {
      await taskQueue.shutdown()
      await workspaces.flushAll()
    } finally {
      app.quit()
    }
  })()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
