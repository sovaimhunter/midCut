/**
 * 主进程、preload、渲染进程共用的类型。
 * 这里只放类型和常量，不能引用 Node 或 DOM 的 API。
 */
import type { Cut, Project, UploadDraft } from './project'

export type { Cut, Project, SourceInfo, SponsorBlockState, StepId, StepState } from './project'
export type { ExportResult, UploadDraft } from './project'
import type {
  AgentContext,
  AgentEvent,
  AgentSnapshot,
  ChatLog,
  Cue,
  GlossaryEntry,
  LlmTestResult,
  SubtitleBundle,
  TranslateOverview,
  VersionInfo,
  VersionSource
} from './subtitle'

/** 接受 / 拒绝助手修改的结果 */
export interface AgentDecideResult {
  /** 因冲突没能接受的数量 */
  conflicts: number
  /** 有字幕修改被接受时：新的字幕和对应的版本（主进程已经写好盘） */
  cues?: Cue[]
  version?: VersionInfo
}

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
  /** LLM（翻译和字幕助手共用） */
  llm: LlmSettings
  /** 翻译；maxChars 同时用于字幕校对的超长提示 */
  translate: TranslateSettings
}

/** 渲染进程提交的设置修改；llm.apiKey 不传表示不改，传空字符串表示清除 */
export type SettingsPatch = Partial<Omit<Settings, 'llm' | 'translate'>> & {
  llm?: Partial<Omit<LlmSettings, 'hasApiKey'>> & { apiKey?: string }
  translate?: Partial<TranslateSettings>
}

export interface LlmSettings {
  /** OpenAI 兼容接口地址 */
  baseURL: string
  model: string
  /** 渲染进程拿不到明文 Key，只知道有没有配置 */
  hasApiKey: boolean
}

export interface TranslateSettings {
  /** 用户自定义的翻译要求，追加在默认 Prompt 后面 */
  customPrompt: string
  /** 单条中文字数上限 */
  maxChars: number
  /** 单条时长上限（秒） */
  maxDuration: number
  /** 同时翻译几批 */
  concurrency: number
}

export const DEFAULT_TRANSLATE_SETTINGS: TranslateSettings = {
  customPrompt: '',
  maxChars: 20,
  maxDuration: 6,
  concurrency: 3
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
  /** 波形峰值（由预览代理的音轨算出来，剪辑页时间轴用） */
  peaks: 'source/peaks.json',
  words: 'subtitles/words.json',
  cues: 'subtitles/current.json',
  subtitles: 'subtitles/current.json',
  finalAss: 'output/final.ass',
  finalVideo: 'output/final.mp4',
  final: 'output/final.mp4',
  /** 投稿时换的封面（自选图片或从视频截取的一帧） */
  uploadCover: 'upload/cover.jpg'
} as const

/** 渲染进程访问工作区文件用的自定义协议（见 main/media.ts） */
export const MEDIA_SCHEME = 'bilicut-media'

export function mediaUrl(workspaceId: string, relPath: string, version?: string | number): string {
  const base = `${MEDIA_SCHEME}://local/${encodeURIComponent(workspaceId)}/${relPath}`
  return version === undefined ? base : `${base}?v=${encodeURIComponent(String(version))}`
}

// ---------- 剪辑 ----------

/** 波形峰值：每秒 rate 个点，每个点是该时间段内音量绝对值的最大值（0–1） */
export interface Peaks {
  rate: number
  /** 音轨实际时长（秒） */
  duration: number
  data: number[]
}

export type GetPeaksResult = { ok: true; peaks: Peaks } | { ok: false; error: AppError }

export interface SponsorBlockResult {
  /** 更新后的工作区 */
  project: Project
  /** 这次新加进来的区间数 */
  added: number
}

// ---------- B 站账号与投稿（方案 §10） ----------

export interface BiliAccount {
  mid: number
  name: string
  /** 头像（data URL）；没下载到时为空 */
  avatar?: string
  addedAt: string
  /** ok = 登录有效；expired = 需要重新扫码；unknown = 没检查成功（例如断网） */
  status: 'ok' | 'expired' | 'unknown'
}

export interface QrLoginStart {
  authCode: string
  /** 二维码图片（data URL） */
  qrImage: string
}

export type QrLoginPoll =
  | { status: 'waiting' }
  | { status: 'scanned' }
  | { status: 'expired' }
  | { status: 'done'; account: BiliAccount }
  | { status: 'error'; error: AppError }

export interface BiliCategory {
  id: number
  name: string
  children: { id: number; name: string; desc?: string }[]
}

/** 跨工作区记住的投稿选项：下次默认用上次的账号、分区和标签 */
export interface UploadPrefs {
  lastAccount?: number
  lastTid?: number
  lastTags?: string[]
}

export interface UploadPrep {
  /** output/final.mp4 是否存在 */
  finalExists: boolean
  finalSize?: number
  prefs: UploadPrefs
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
    set(patch: SettingsPatch): Promise<Settings>
    /** 弹出目录选择框修改工作区根目录；取消时返回 null */
    chooseWorkspaceRoot(): Promise<Settings | null>
    /** 测试 LLM 连接，同时检查是否支持工具调用 */
    testLlm(): Promise<LlmTestResult>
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
  cut: {
    /** 读取（没有就现算）波形峰值 */
    getPeaks(id: string): Promise<GetPeaksResult>
    /** 保存删除区间（主进程会再整理一遍），返回整理后的结果 */
    setCuts(id: string, cuts: Cut[]): Promise<Cut[]>
    /**
     * 查询 SponsorBlock 并把广告段加进删除区间。
     * 已有的 SponsorBlock 区间会先移除再按最新结果加回来；手动区间不动。
     */
    fetchSponsorBlock(id: string): Promise<SponsorBlockResult>
    /** 确认剪辑（可以一个区间都没有 = 不剪） */
    complete(id: string): Promise<void>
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
  exports: {
    /** 检查导出的输入（字幕、剪辑）和成片是否过期 */
    inspect(id: string): Promise<ExportInspect>
    /** 开始导出（排进导出队列） */
    start(id: string): Promise<void>
    /** 取消导出（已编码的部分会被丢弃） */
    cancel(id: string): Promise<void>
  }
  accounts: {
    /** verify = true 时顺便检查每个账号的登录是否还有效（会联网） */
    list(verify?: boolean): Promise<BiliAccount[]>
    /** 生成扫码登录的二维码 */
    startLogin(): Promise<QrLoginStart>
    /** 查询扫码结果；成功时保存账号 */
    pollLogin(authCode: string): Promise<QrLoginPoll>
    remove(mid: number): Promise<void>
  }
  upload: {
    prepare(id: string): Promise<UploadPrep>
    saveDraft(id: string, draft: UploadDraft): Promise<void>
    /** 分区列表：用账号登录状态从 B 站拉取，失败时用内置的常用分区 */
    categories(mid?: number): Promise<BiliCategory[]>
    /** 选一张图片当封面；取消时返回 false */
    chooseCover(id: string): Promise<boolean>
    /** 从原片第 seconds 秒截一帧当封面 */
    captureCover(id: string, seconds: number): Promise<void>
    start(id: string): Promise<void>
    cancel(id: string): Promise<void>
  }
  tasks: {
    list(): Promise<TaskInfo[]>
    cancel(id: string): Promise<void>
    /** 订阅任务变化，返回取消订阅函数 */
    onUpdate(listener: (task: TaskInfo) => void): () => void
  }
  glossary: {
    get(): Promise<GlossaryEntry[]>
    set(entries: GlossaryEntry[]): Promise<GlossaryEntry[]>
    /** 弹出文件选择框读 CSV；用户取消时返回 null */
    importCsv(): Promise<GlossaryEntry[] | null>
    /** 弹出保存框写 CSV；返回保存路径，取消时返回 null */
    exportCsv(entries: GlossaryEntry[]): Promise<string | null>
  }
  translate: {
    overview(id: string): Promise<TranslateOverview>
    /** 开始或继续翻译（已完成的批次会跳过） */
    start(id: string): Promise<void>
    /** 清掉翻译进度，然后从头翻（会覆盖现有字幕） */
    reset(id: string): Promise<void>
    getCues(id: string): Promise<Cue[] | null>
    /** 停止翻译（已完成的批次保留，下次接着翻） */
    cancel(id: string): Promise<void>
  }
  agent: {
    /** 打开字幕页时读取暂存区和对话记录 */
    open(id: string): Promise<AgentSnapshot>
    /** 发一条消息；立即返回，结果通过 onEvent 推送 */
    send(id: string, text: string, ctx: AgentContext): Promise<void>
    stop(id: string): Promise<void>
    clear(id: string): Promise<ChatLog>
    /**
     * 接受或拒绝暂存区的修改；changeIds 为空 = 全部。
     * force：冲突时用助手的版本覆盖。调用前先把编辑器里没保存的内容存下来。
     */
    decide(
      id: string,
      decision: 'accept' | 'reject',
      changeIds?: string[],
      force?: boolean
    ): Promise<AgentDecideResult>
    onEvent(listener: (e: AgentEvent) => void): () => void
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
  getPeaks: 'cut:getPeaks',
  setCuts: 'cut:setCuts',
  fetchSponsorBlock: 'cut:fetchSponsorBlock',
  completeCut: 'cut:complete',
  loadSubtitles: 'subtitles:load',
  saveSubtitles: 'subtitles:save',
  snapshotSubtitles: 'subtitles:snapshot',
  readSnapshot: 'subtitles:readSnapshot',
  importVtt: 'subtitles:importVtt',
  createEmptySubtitles: 'subtitles:createEmpty',
  setSubtitleReviewed: 'subtitles:setReviewed',
  setSubtitleStyle: 'subtitles:setStyle',
  inspectExport: 'exports:inspect',
  startExport: 'exports:start',
  cancelExport: 'exports:cancel',
  listAccounts: 'accounts:list',
  startLogin: 'accounts:startLogin',
  pollLogin: 'accounts:pollLogin',
  removeAccount: 'accounts:remove',
  prepareUpload: 'upload:prepare',
  saveUploadDraft: 'upload:saveDraft',
  uploadCategories: 'upload:categories',
  chooseCover: 'upload:chooseCover',
  captureCover: 'upload:captureCover',
  startUpload: 'upload:start',
  cancelUpload: 'upload:cancel',
  testLlm: 'settings:testLlm',
  getGlossary: 'glossary:get',
  setGlossary: 'glossary:set',
  importGlossaryCsv: 'glossary:importCsv',
  exportGlossaryCsv: 'glossary:exportCsv',
  translateOverview: 'translate:overview',
  translateStart: 'translate:start',
  translateReset: 'translate:reset',
  translateGetCues: 'translate:getCues',
  translateCancel: 'translate:cancel',
  agentOpen: 'agent:open',
  agentSend: 'agent:send',
  agentStop: 'agent:stop',
  agentClear: 'agent:clear',
  agentDecide: 'agent:decide',
  agentEvent: 'agent:event'
} as const
