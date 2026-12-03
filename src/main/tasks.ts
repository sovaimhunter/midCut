import { EventEmitter } from 'events'
import { randomUUID } from 'crypto'
import type { TaskInfo, TaskKind } from '@shared/types'

/** 任务执行函数可以用来汇报进度 */
export interface TaskContext {
  signal: AbortSignal
  report(update: { progress?: number; message?: string; output?: string }): void
}

export type TaskRunner = (ctx: TaskContext) => Promise<void>

interface Entry {
  info: TaskInfo
  runner: TaskRunner
  abort: AbortController
}

/**
 * 后台任务队列。
 * 同一种任务（kind）同时只跑一个，其余排队；不同种类之间互不阻塞。
 * 例如：下载和导出可以同时进行，但两个导出会排队。
 *
 * 事件：'update' (TaskInfo) —— 任务任何字段变化时触发。
 */
export class TaskQueue extends EventEmitter {
  private entries = new Map<string, Entry>()
  private running = new Set<TaskKind>()

  enqueue(params: {
    kind: TaskKind
    title: string
    workspaceId?: string
    runner: TaskRunner
  }): string {
    const info: TaskInfo = {
      id: randomUUID(),
      kind: params.kind,
      title: params.title,
      workspaceId: params.workspaceId,
      status: 'queued',
      createdAt: Date.now()
    }
    this.entries.set(info.id, { info, runner: params.runner, abort: new AbortController() })
    this.emitUpdate(info)
    this.pump()
    return info.id
  }

  list(): TaskInfo[] {
    return [...this.entries.values()].map((e) => ({ ...e.info }))
  }

  cancel(id: string): void {
    const entry = this.entries.get(id)
    if (!entry) return
    if (entry.info.status === 'queued') {
      this.finish(entry, 'canceled')
    } else if (entry.info.status === 'running') {
      // runner 收到 abort 后会 reject，状态在 execute 里更新
      entry.abort.abort()
    }
  }

  private pump(): void {
    for (const entry of this.entries.values()) {
      if (entry.info.status !== 'queued') continue
      if (this.running.has(entry.info.kind)) continue
      void this.execute(entry)
    }
  }

  private async execute(entry: Entry): Promise<void> {
    const { info } = entry
    this.running.add(info.kind)
    info.status = 'running'
    info.progress = 0
    this.emitUpdate(info)

    const ctx: TaskContext = {
      signal: entry.abort.signal,
      report: ({ progress, message, output }) => {
        if (progress !== undefined) info.progress = Math.max(0, Math.min(1, progress))
        if (message !== undefined) info.message = message
        if (output !== undefined) info.output = output
        this.emitUpdate(info)
      }
    }

    try {
      await entry.runner(ctx)
      info.progress = 1
      this.finish(entry, 'done')
    } catch (err) {
      if (entry.abort.signal.aborted) {
        this.finish(entry, 'canceled')
      } else {
        info.error = err instanceof Error ? err.message : String(err)
        this.finish(entry, 'error')
      }
    } finally {
      this.running.delete(info.kind)
      this.pump()
    }
  }

  private finish(entry: Entry, status: 'done' | 'error' | 'canceled'): void {
    entry.info.status = status
    entry.info.finishedAt = Date.now()
    this.emitUpdate(entry.info)
  }

  private emitUpdate(info: TaskInfo): void {
    this.emit('update', { ...info })
  }
}

export const taskQueue = new TaskQueue()
