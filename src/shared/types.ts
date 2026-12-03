/**
 * 主进程、preload、渲染进程共用的类型。
 * 这里只放类型和常量，不能引用 Node 或 DOM 的 API。
 */
import type {
  AgentContext,
  AgentEvent,
  ChatLog,
  GlossaryEntry,
  LlmConfigPatch,
  LlmConfigView,
  LlmTestResult,
  SubtitleSnapshot,
  SubtitleUpdate
} from './subtitle'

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
  llm: {
    get(): Promise<LlmConfigView>
    set(patch: LlmConfigPatch): Promise<LlmConfigView>
    /** 测试连接，并检查模型是否支持工具调用 */
    test(): Promise<LlmTestResult>
  }
  glossary: {
    getGlobal(): Promise<GlossaryEntry[]>
    setGlobal(list: GlossaryEntry[]): Promise<GlossaryEntry[]>
  }
  subtitles: {
    /** 有字幕（subtitles/current.json）的工作区 */
    listWorkspaces(): Promise<{ id: string; title: string }[]>
    /** 生成一个示例工作区（开发和体验字幕助手用），返回 id */
    createDemo(): Promise<string>
    open(workspaceId: string): Promise<SubtitleSnapshot>
    /** 手动改一行的中文或英文，直接生效 */
    editCue(workspaceId: string, cueId: string, patch: { zh?: string; en?: string }): Promise<void>
    undo(workspaceId: string): Promise<void>
    redo(workspaceId: string): Promise<void>
    restore(workspaceId: string, version: number): Promise<void>
    /**
     * 接受或拒绝暂存区的修改；changeIds 为空 = 全部。
     * force：冲突时用助手的版本覆盖。返回因冲突没能接受的数量
     */
    decide(
      workspaceId: string,
      decision: 'accept' | 'reject',
      changeIds?: string[],
      force?: boolean
    ): Promise<{ conflicts: number }>
    onUpdate(listener: (u: SubtitleUpdate) => void): () => void
  }
  agent: {
    send(workspaceId: string, text: string, ctx: AgentContext): Promise<void>
    stop(workspaceId: string): Promise<void>
    clear(workspaceId: string): Promise<ChatLog>
    onEvent(listener: (e: AgentEvent) => void): () => void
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
  llmGet: 'llm:get',
  llmSet: 'llm:set',
  llmTest: 'llm:test',
  glossaryGetGlobal: 'glossary:getGlobal',
  glossarySetGlobal: 'glossary:setGlobal',
  subListWorkspaces: 'subtitles:listWorkspaces',
  subCreateDemo: 'subtitles:createDemo',
  subOpen: 'subtitles:open',
  subEditCue: 'subtitles:editCue',
  subUndo: 'subtitles:undo',
  subRedo: 'subtitles:redo',
  subRestore: 'subtitles:restore',
  subDecide: 'subtitles:decide',
  subUpdate: 'subtitles:update',
  agentSend: 'agent:send',
  agentStop: 'agent:stop',
  agentClear: 'agent:clear',
  agentEvent: 'agent:event'
} as const
