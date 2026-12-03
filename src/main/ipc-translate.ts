import { BrowserWindow, dialog, ipcMain } from 'electron'
import { readFile, writeFile } from 'fs/promises'
import { IPC, type AppError } from '@shared/types'
import type { GlossaryEntry } from '@shared/subtitle'
import { glossaryFromCsv, glossaryToCsv } from './csv'
import { getGlossary, setGlossary } from './glossary'
import { testLlm } from './llm/client'
import { saveSnapshot, subtitleEvents } from './subtitles'
import { getOverview, loadCues, resetTranslation, runTranslate } from './subtitle/translate'
import { taskQueue, type TaskContext } from './tasks'
import { workspaces } from './workspaces'

const focused = (): BrowserWindow | undefined =>
  BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]

// ---------- ③ 翻译任务 ----------

/** 开始或继续翻译（已完成的批次会跳过） */
export async function startTranslate(id: string): Promise<void> {
  if (taskQueue.findActive(id, 'translate')) return
  const project = await workspaces.update(id, (p) => {
    p.steps.translate = { status: 'queued', progress: 0, message: '排队中' }
  })
  taskQueue.enqueue({
    kind: 'translate',
    title: `翻译：${project.title}`,
    workspaceId: id,
    runner: (ctx) => runTranslateTask(id, ctx)
  })
}

/** 清掉翻译进度，从头翻（覆盖现有字幕；之前的字幕仍在版本历史里） */
export async function retranslate(id: string): Promise<void> {
  const task = taskQueue.findActive(id, 'translate')
  if (task) await taskQueue.cancelAndWait(task.id, 'user')
  await resetTranslation(await workspaces.dir(id))
  await startTranslate(id)
}

export async function cancelTranslate(id: string): Promise<void> {
  const task = taskQueue.findActive(id, 'translate')
  if (task) await taskQueue.cancelAndWait(task.id, 'user')
}

/** 应用启动时调用：上次没翻完的接着翻（已完成的批次存在 translate.state.json 里） */
export async function resumeTranslations(): Promise<void> {
  for (const p of await workspaces.list()) {
    const s = p.steps.translate.status
    if (s === 'queued' || s === 'running') await startTranslate(p.id)
  }
}

async function runTranslateTask(id: string, ctx: TaskContext): Promise<void> {
  const dir = await workspaces.dir(id)
  const hadCues = (await loadCues(dir)) !== null
  await workspaces.update(id, (p) => {
    p.steps.translate = { status: 'running', progress: 0, message: '准备中' }
  })
  // 任务进度同时写进 project.json，步骤栏和首页能看到
  const report: TaskContext['report'] = (u) => {
    ctx.report(u)
    void workspaces.update(
      id,
      (p) => {
        p.steps.translate = {
          status: 'running',
          progress: u.progress ?? p.steps.translate.progress,
          message: u.message ?? p.steps.translate.message
        }
      },
      { lazy: true }
    )
  }
  try {
    await runTranslate(dir, { signal: ctx.signal, report })
  } catch (err) {
    const reason = ctx.signal.aborted ? ctx.signal.reason : undefined
    // 退出应用：保持 running，下次启动接着翻
    if (reason === 'shutdown') throw err
    if (reason === 'user') {
      await workspaces.update(id, (p) => {
        p.steps.translate = { status: 'paused', message: '已停止，已完成的部分会保留' }
      })
      throw err
    }
    const error: AppError = {
      code: 'translate',
      message: '翻译失败',
      hint: err instanceof Error ? err.message : String(err)
    }
    await workspaces.update(id, (p) => {
      p.steps.translate = { status: 'error', progress: p.steps.translate.progress, error }
    })
    throw err
  }

  // 翻译完成：存一个版本快照（重新翻译时，之前的字幕还能从版本历史找回）
  const cues = (await loadCues(dir)) ?? []
  await saveSnapshot(id, cues, hadCues ? '重新翻译' : '初始翻译', 'init')
  subtitleEvents.emit('replaced', id)
  await workspaces.update(id, (p) => {
    p.steps.translate = { status: 'done', progress: 1, message: `共 ${cues.length} 条字幕` }
    p.steps.subtitle = { status: 'idle', message: '待校对' }
    if (p.steps.export.status === 'done')
      p.steps.export = { status: 'stale', message: '字幕重新翻译过了，需要重新导出' }
  })
}

// ---------- IPC：词表、翻译 ----------

export function registerTranslateIpc(): void {
  ipcMain.handle(IPC.testLlm, () => testLlm())

  ipcMain.handle(IPC.getGlossary, () => getGlossary())
  ipcMain.handle(IPC.setGlossary, (_e, entries: GlossaryEntry[]) => setGlossary(entries))

  ipcMain.handle(IPC.importGlossaryCsv, async () => {
    const win = focused()
    const opts = {
      title: '导入词表',
      filters: [{ name: 'CSV', extensions: ['csv', 'txt'] }],
      properties: ['openFile' as const]
    }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (r.canceled || !r.filePaths[0]) return null
    return glossaryFromCsv(await readFile(r.filePaths[0], 'utf8'))
  })

  ipcMain.handle(IPC.exportGlossaryCsv, async (_e, entries: GlossaryEntry[]) => {
    const win = focused()
    const opts = {
      title: '导出词表',
      defaultPath: 'BiliCut-词表.csv',
      filters: [{ name: 'CSV', extensions: ['csv'] }]
    }
    const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (r.canceled || !r.filePath) return null
    await writeFile(r.filePath, glossaryToCsv(entries), 'utf8')
    return r.filePath
  })

  ipcMain.handle(IPC.translateOverview, async (_e, id: string) =>
    getOverview(await workspaces.dir(id))
  )
  ipcMain.handle(IPC.translateGetCues, async (_e, id: string) => loadCues(await workspaces.dir(id)))
  ipcMain.handle(IPC.translateStart, (_e, id: string) => startTranslate(id))
  ipcMain.handle(IPC.translateReset, (_e, id: string) => retranslate(id))
  ipcMain.handle(IPC.translateCancel, (_e, id: string) => cancelTranslate(id))
}
