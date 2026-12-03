import { EventEmitter } from 'events'
import { existsSync } from 'fs'
import { mkdir, readdir, readFile } from 'fs/promises'
import { join, resolve, sep } from 'path'
import { ProjectSchema, type Project } from '@shared/project'
import { WS_FILES, type WorkspaceEvent } from '@shared/types'
import { writeJsonAtomic } from './fsutil'
import { getSettings } from './settings'

/** 只改进度这类高频字段时，最多每隔这么久落盘一次 */
const LAZY_WRITE_MS = 1000

/**
 * 工作区读写（方案 §6）。
 * project.json 是唯一真相源；内存里缓存一份，所有修改都走 update()，
 * 改完立刻广播给渲染进程，并按顺序写回磁盘。
 *
 * 事件：'update' (WorkspaceEvent)
 */
class WorkspaceStore extends EventEmitter {
  private cache = new Map<string, Project>()
  /** 每个工作区一条写入链，保证写入顺序 */
  private writes = new Map<string, Promise<void>>()
  private lazyTimers = new Map<string, NodeJS.Timeout>()
  private loadedRoot: string | null = null

  async root(): Promise<string> {
    return (await getSettings()).workspaceRoot
  }

  async dir(id: string): Promise<string> {
    return join(await this.root(), id)
  }

  /** 工作区内文件的绝对路径；拒绝跳出工作区目录的路径 */
  async file(id: string, rel: string): Promise<string> {
    const base = resolve(await this.dir(id))
    const full = resolve(base, rel)
    if (full !== base && !full.startsWith(base + sep)) throw new Error('非法路径')
    return full
  }

  /** 扫描根目录，加载所有工作区。根目录变了会重新扫描 */
  async list(): Promise<Project[]> {
    const root = await this.root()
    if (this.loadedRoot !== root) {
      this.cache.clear()
      await mkdir(root, { recursive: true })
      const entries = await readdir(root, { withFileTypes: true })
      await Promise.all(
        entries
          .filter((e) => e.isDirectory())
          .map(async (e) => {
            const p = await this.readFromDisk(join(root, e.name), e.name)
            if (p) this.cache.set(p.id, p)
          })
      )
      this.loadedRoot = root
    }
    return [...this.cache.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  async get(id: string): Promise<Project | null> {
    await this.list()
    return this.cache.get(id) ?? null
  }

  async findByVideoId(videoId: string): Promise<Project | null> {
    return (await this.list()).find((p) => p.videoId === videoId) ?? null
  }

  private async readFromDisk(dir: string, id: string): Promise<Project | null> {
    try {
      const raw = JSON.parse(await readFile(join(dir, WS_FILES.project), 'utf8'))
      // id 以目录名为准，用户在访达里改了目录名也不会错乱
      return ProjectSchema.parse({ ...raw, id })
    } catch {
      return null
    }
  }

  async create(
    init: Omit<
      Project,
      'id' | 'createdAt' | 'updatedAt' | 'steps' | 'source' | 'cuts' | 'style'
    > & {
      source?: Partial<Project['source']>
    }
  ): Promise<Project> {
    const root = await this.root()
    await this.list()
    const now = new Date()
    const base = `${dateStamp(now)}-${slugify(init.title)}-${init.videoId}`
    let id = base
    for (let n = 2; existsSync(join(root, id)); n++) id = `${base}-${n}`

    const project = ProjectSchema.parse({
      ...init,
      id,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString()
    })
    await mkdir(join(root, id, 'source'), { recursive: true })
    await writeJsonAtomic(join(root, id, WS_FILES.project), project)
    this.cache.set(id, project)
    this.emitUpdate({ id, project })
    return project
  }

  /**
   * 修改工作区。fn 直接改传入的对象即可。
   * lazy = true 时（例如只更新进度）合并写盘，但广播仍然是实时的。
   */
  async update(
    id: string,
    fn: (p: Project) => void,
    opts: { lazy?: boolean } = {}
  ): Promise<Project> {
    const current = await this.get(id)
    if (!current) throw new Error(`工作区不存在：${id}`)
    const next = structuredClone(current)
    fn(next)
    if (!opts.lazy) next.updatedAt = new Date().toISOString()
    this.cache.set(id, next)
    this.emitUpdate({ id, project: next })

    if (opts.lazy) {
      if (!this.lazyTimers.has(id)) {
        this.lazyTimers.set(
          id,
          setTimeout(() => {
            this.lazyTimers.delete(id)
            void this.flush(id)
          }, LAZY_WRITE_MS)
        )
      }
    } else {
      clearTimeout(this.lazyTimers.get(id))
      this.lazyTimers.delete(id)
      await this.flush(id)
    }
    return next
  }

  /** 把内存里的最新状态写到磁盘 */
  private flush(id: string): Promise<void> {
    const prev = this.writes.get(id) ?? Promise.resolve()
    const next = prev.then(async () => {
      const p = this.cache.get(id)
      if (!p) return
      const dir = await this.dir(id)
      if (!existsSync(dir)) return // 已被删除
      await writeJsonAtomic(join(dir, WS_FILES.project), p)
    })
    const settled = next.catch((err) => console.error('[workspace] 写入失败', id, err))
    this.writes.set(id, settled)
    return settled
  }

  /** 退出前把还没落盘的修改写完 */
  async flushAll(): Promise<void> {
    for (const [id, t] of this.lazyTimers) {
      clearTimeout(t)
      void this.flush(id)
    }
    this.lazyTimers.clear()
    await Promise.all(this.writes.values())
  }

  /** 只从缓存中移除（文件由调用方处理） */
  forget(id: string): void {
    clearTimeout(this.lazyTimers.get(id))
    this.lazyTimers.delete(id)
    this.cache.delete(id)
    this.emitUpdate({ id, project: null })
  }

  private emitUpdate(e: WorkspaceEvent): void {
    this.emit('update', e)
  }
}

function dateStamp(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`
}

/** 标题转成适合做目录名的形式：保留各国文字和数字，其他字符换成 - */
export function slugify(title: string, max = 40): string {
  const s = title
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
  return s.slice(0, max).replace(/-+$/, '') || 'video'
}

export const workspaces = new WorkspaceStore()
