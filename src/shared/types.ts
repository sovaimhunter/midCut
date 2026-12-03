/**
 * 主进程、preload、渲染进程共用的类型。
 * 这里只放类型和常量，不能引用 Node 或 DOM 的 API。
 */
import type { Project } from './project'

export type { Project, StepId, StepState, SourceInfo, ExportResult } from './project'
export type { Cue, SubtitleFile } from './subtitle'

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

// ---------- 错误 ----------

/** 归类后的错误（方案 §12）：给用户看的提示 + 建议操作 + 原始日志 */
export interface AppError {
  code: string
  message: string
  hint?: string
  raw?: string
}

// ---------- 设置 ----------

export const COOKIE_BROWSERS = ['chrome', 'safari', 'firefox', 'edge', 'brave'] as const
export type CookieBrowser = (typeof COOKIE_BROWSERS)[number]

export interface Settings {
  /** 工作区根目录，默认 ~/Movies/BiliCut */
  workspaceRoot: string
  /** yt-dlp --cookies-from-browser，应对 YouTube 人机验证；空 = 不使用 */
  cookiesFromBrowser: CookieBrowser | ''
  /** yt-dlp --proxy；空 = 跟随系统代理 */
  proxy: string
  /** 导出编码器：hevc_videotoolbox（默认，文件小）或 h264_videotoolbox（兼容性好） */
  exportCodec: ExportCodec
  /** 码率策略：standard = 按分辨率和原片估算；high = 再提高 50% */
  exportQuality: ExportQuality
}

export const EXPORT_CODECS = ['hevc', 'h264'] as const
export type ExportCodec = (typeof EXPORT_CODECS)[number]
export const EXPORT_QUALITIES = ['standard', 'high'] as const
export type ExportQuality = (typeof EXPORT_QUALITIES)[number]

// ---------- 导出 ----------

/** 导出前的检查结果，导出页显示用 */
export interface ExportInspect {
  /** 原片是否已下载 */
  hasVideo: boolean
  /** 有没有字幕文件（subtitles/current.json） */
  hasSubtitles: boolean
  /** 换算到成片时间轴后剩下的字幕条数 */
  cueCount: number
  /** 原片里的字幕条数 */
  sourceCueCount: number
  /** 字幕文件读取失败的原因 */
  subtitleError?: string
  /** 原片时长 / 成片时长（秒） */
  duration: number
  outputDuration: number
  /** 删除区间数（规整之后） */
  cutCount: number
  /** 当前输入的指纹 */
  fingerprint: string
  /** 已有成片，且和当前输入一致 */
  upToDate: boolean
  /** 成片文件存在 */
  hasOutput: boolean
  /** 成片的绝对路径（在访达中显示用） */
  outputPath: string
  codec: ExportCodec
  quality: ExportQuality
}

// ---------- 工作区 ----------

export type CreateWorkspaceResult =
  | { ok: true; project: Project }
  | { ok: false; error: AppError; /** 这个视频已经有工作区了 */ existingId?: string }

export interface WorkspaceEvent {
  id: string
  /** null = 工作区被删除 */
  project: Project | null
}

/** 工作区内的固定文件路径（相对工作区目录） */
export const WS_FILES = {
  project: 'project.json',
  info: 'source/info.json',
  video: 'source/video.mkv',
  preview: 'source/preview.mp4',
  subs: 'source/subs.en.vtt',
  cover: 'source/cover.jpg',
  subtitles: 'subtitles/current.json',
  finalAss: 'output/final.ass',
  finalVideo: 'output/final.mp4'
} as const

/** 渲染进程访问工作区文件用的自定义协议（见 main/media.ts） */
export const MEDIA_SCHEME = 'bilicut-media'

export function mediaUrl(workspaceId: string, relPath: string, version?: string | number): string {
  const base = `${MEDIA_SCHEME}://local/${encodeURIComponent(workspaceId)}/${relPath}`
  return version === undefined ? base : `${base}?v=${encodeURIComponent(String(version))}`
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
  settings: {
    get(): Promise<Settings>
    set(patch: Partial<Settings>): Promise<Settings>
    /** 弹出目录选择框修改工作区根目录；取消时返回 null */
    chooseWorkspaceRoot(): Promise<Settings | null>
  }
  workspaces: {
    list(): Promise<Project[]>
    get(id: string): Promise<Project | null>
    /** 读取视频信息并创建工作区，然后自动开始下载素材 */
    create(url: string): Promise<CreateWorkspaceResult>
    /** 开始 / 继续 / 重试素材下载 */
    startSource(id: string): Promise<void>
    /** 暂停素材下载（已下载的部分保留，之后可以继续） */
    pauseSource(id: string): Promise<void>
    /** 移到废纸篓 */
    remove(id: string): Promise<void>
    openFolder(id: string): Promise<void>
    onUpdate(listener: (e: WorkspaceEvent) => void): () => void
  }
  exports: {
    /** 检查导出的输入（字幕、剪辑）和成片是否过期 */
    inspect(id: string): Promise<ExportInspect>
    /** 开始导出（排进导出队列） */
    start(id: string): Promise<void>
    /** 取消导出（已编码的部分会被丢弃） */
    cancel(id: string): Promise<void>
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
  taskUpdate: 'tasks:update',
  getSettings: 'settings:get',
  setSettings: 'settings:set',
  chooseWorkspaceRoot: 'settings:chooseWorkspaceRoot',
  listWorkspaces: 'workspaces:list',
  getWorkspace: 'workspaces:get',
  createWorkspace: 'workspaces:create',
  startSource: 'workspaces:startSource',
  pauseSource: 'workspaces:pauseSource',
  removeWorkspace: 'workspaces:remove',
  openWorkspaceFolder: 'workspaces:openFolder',
  workspaceUpdate: 'workspaces:update',
  inspectExport: 'exports:inspect',
  startExport: 'exports:start',
  cancelExport: 'exports:cancel'
} as const
