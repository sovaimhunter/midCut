/**
 * 主进程、preload、渲染进程共用的类型。
 * 这里只放类型和常量，不能引用 Node 或 DOM 的 API。
 */
import type { Project } from './project'

export type { Project, StepId, StepState, SourceInfo } from './project'
import type { Cue, SubtitleBundle, VersionInfo, VersionSource } from './subtitle'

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
  /** 单条中文字幕的字数上限（翻译断句和校对提示共用） */
  maxChars: number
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
  words: 'subtitles/words.json',
  cues: 'subtitles/current.json'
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
  subtitles: {
    load(id: string): Promise<SubtitleBundle>
    /** 覆盖写入 current.json */
    save(id: string, cues: Cue[]): Promise<void>
    /** 存一份版本快照 */
    snapshot(id: string, cues: Cue[], label: string, source: VersionSource): Promise<VersionInfo>
    readSnapshot(id: string, version: number): Promise<Cue[]>
    /** 还没翻译时：用英文字幕生成字幕行（中文留空） */
    importFromVtt(id: string): Promise<void>
    createEmpty(id: string): Promise<void>
    setReviewed(id: string, reviewed: boolean): Promise<void>
    setStyle(id: string, style: Project['style']): Promise<void>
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
  loadSubtitles: 'subtitles:load',
  saveSubtitles: 'subtitles:save',
  snapshotSubtitles: 'subtitles:snapshot',
  readSnapshot: 'subtitles:readSnapshot',
  importVtt: 'subtitles:importVtt',
  createEmptySubtitles: 'subtitles:createEmpty',
  setSubtitleReviewed: 'subtitles:setReviewed',
  setSubtitleStyle: 'subtitles:setStyle'
} as const
