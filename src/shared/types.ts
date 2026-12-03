/**
 * 主进程、preload、渲染进程共用的类型。
 * 这里只放类型和常量，不能引用 Node 或 DOM 的 API。
 */

// ---------- 外部程序 ----------

export const TOOL_NAMES = ['yt-dlp', 'ffmpeg', 'ffprobe', 'biliup'] as const
export type ToolName = (typeof TOOL_NAMES)[number]

export interface ToolStatus {
  name: ToolName
  path: string
  found: boolean
  version?: string
  error?: string
}

/** 导出功能依赖的 ffmpeg 能力 */
export interface FfmpegCapabilities {
  /** subtitles 滤镜（libass），烧字幕必需 */
  libass: boolean
  /** delogo 滤镜，去 Logo 用 */
  delogo: boolean
  hevcVideotoolbox: boolean
  h264Videotoolbox: boolean
}

export interface ToolsReport {
  binDir: string
  tools: ToolStatus[]
  ffmpeg: FfmpegCapabilities | null
}

// ---------- 后台任务 ----------

/** 同一种任务全局同时只跑一个，不同种类可以并行 */
export type TaskKind = 'download' | 'translate' | 'export' | 'upload' | 'selftest'

export type TaskStatus = 'queued' | 'running' | 'done' | 'error' | 'canceled'

export interface TaskInfo {
  id: string
  kind: TaskKind
  title: string
  /** 所属工作区；系统任务为空 */
  workspaceId?: string
  status: TaskStatus
  /** 0–1，未知时为空 */
  progress?: number
  /** 当前在做什么，给用户看的一句话 */
  message?: string
  error?: string
  /** 产出文件的路径（如果有） */
  output?: string
  createdAt: number
  finishedAt?: number
}

// ---------- 暴露给渲染进程的 API ----------

export interface BiliCutApi {
  system: {
    checkTools(): Promise<ToolsReport>
    /** 用 ffmpeg 生成一段测试视频，烧中文字幕并用 VideoToolbox 编码，返回任务 id */
    runEncodeSelfTest(): Promise<string>
    /** 在访达中显示文件 */
    showInFolder(path: string): Promise<void>
  }
  tasks: {
    list(): Promise<TaskInfo[]>
    cancel(id: string): Promise<void>
    /** 订阅任务变化，返回取消订阅函数 */
    onUpdate(listener: (task: TaskInfo) => void): () => void
  }
}

/** IPC 通道名，集中定义防止拼错 */
export const IPC = {
  checkTools: 'system:checkTools',
  runEncodeSelfTest: 'system:runEncodeSelfTest',
  showInFolder: 'system:showInFolder',
  listTasks: 'tasks:list',
  cancelTask: 'tasks:cancel',
  taskUpdate: 'tasks:update'
} as const
