import { EventEmitter } from 'events'
import { randomUUID } from 'crypto'
import type { TaskInfo, TaskKind } from '@shared/types'

/** 任务执行函数可以用来汇报进度 */
export interface TaskContext {
  signal: AbortSignal
  report(update: { progress?: number; message?: string; output?: string }): void
}

export type TaskRunner = (ctx: TaskContext) => Promise<void>

export type CancelReason = 'user' | 'shutdown'

interface Entry {
  info: TaskInfo
  runner: TaskRunner
  abort: AbortController
  /** 运行中时，runner 结束（无论成功失败）后 resolve */
  done?: Promise<void>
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

  /** 某个工作区某种任务里还没结束的那个（排队中或运行中） */
  findActive(workspaceId: string, kind: TaskKind): TaskInfo | undefined {
    for (const { info } of this.entries.values()) {
      if (info.workspaceId !== workspaceId || info.kind !== kind) continue
      if (info.status === 'queued' || info.status === 'running') return { ...info }
    }
    return undefined
  }

  /**
   * 取消任务。reason 会作为 signal.reason 传给 runner，
   * runner 可以据此区分「用户暂停」和「应用退出」。
   */
  cancel(id: string, reason: CancelReason = 'user'): void {
    const entry = this.entries.get(id)
    if (!entry) return
    if (entry.info.status === 'queued') {
      entry.abort.abort(reason)
      this.finish(entry, 'canceled')
    } else if (entry.info.status === 'running') {
      // runner 收到 abort 后会 reject，状态在 execute 里更新
      entry.abort.abort(reason)
    }
  }

  /** 取消并等待 runner 收尾（子进程退出），最多 timeoutMs */
  async cancelAndWait(id: string, reason: CancelReason = 'user', timeoutMs = 5000): Promise<void> {
    const done = this.entries.get(id)?.done
    this.cancel(id, reason)
    if (done) await Promise.race([done, new Promise((r) => setTimeout(r, timeoutMs))])
  }

  /** 应用退出前调用：终止所有子进程，并等运行中的任务收尾（最多 timeoutMs） */
  async shutdown(timeoutMs = 3000): Promise<void> {
    const running: Promise<void>[] = []
    for (const entry of this.entries.values()) {
      if (entry.info.status === 'running' && entry.done) running.push(entry.done)
      this.cancel(entry.info.id, 'shutdown')
    }
    await Promise.race([Promise.allSettled(running), new Promise((r) => setTimeout(r, timeoutMs))])
  }

  private pump(): void {
    for (const entry of this.entries.values()) {
      if (entry.info.status !== 'queued') continue
      if (this.running.has(entry.info.kind)) continue
      entry.done = this.execute(entry)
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
