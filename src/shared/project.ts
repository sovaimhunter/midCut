/**
 * 工作区 project.json 的 schema（方案 §6.2）。
 * 主进程读写时用 zod 校验；渲染进程只用推导出的类型。
 */
import { z } from 'zod'

export const STEP_IDS = ['source', 'cut', 'translate', 'subtitle', 'export', 'upload'] as const
export type StepId = (typeof STEP_IDS)[number]

export const StepStateSchema = z.object({
  /**
   * queued / running 会被持久化：应用关闭或崩溃后，下次启动时据此自动恢复任务。
   * paused 表示用户手动暂停，不会自动恢复。
   */
  status: z.enum(['idle', 'queued', 'running', 'paused', 'done', 'stale', 'error']),
  progress: z.number().optional(),
  /** 给用户看的一句话，例如「正在下载视频 · 5.2 MB/s」 */
  message: z.string().optional(),
  error: z
    .object({
      code: z.string(),
      message: z.string(),
      /** 建议操作 */
      hint: z.string().optional(),
      raw: z.string().optional()
    })
    .optional()
})
export type StepState = z.infer<typeof StepStateSchema>

const idle = (): StepState => ({ status: 'idle' })

/** ① 素材 这一步各个产物的情况 */
export const SourceInfoSchema = z.object({
  channel: z.string().optional(),
  uploadDate: z.string().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  fps: z.number().optional(),
  vcodec: z.string().optional(),
  /** 预估下载体积（字节） */
  filesize: z.number().optional(),
  hasCover: z.boolean().default(false),
  /** null = 已检查过，没有英文字幕 */
  subs: z
    .object({ kind: z.enum(['manual', 'auto']), lang: z.string() })
    .nullable()
    .optional(),
  hasVideo: z.boolean().default(false),
  hasPreview: z.boolean().default(false)
})
export type SourceInfo = z.infer<typeof SourceInfoSchema>

/** SponsorBlock 的片段类别（只取和「广告」相关的几类） */
export const SPONSOR_CATEGORIES = ['sponsor', 'selfpromo', 'interaction'] as const
export type SponsorCategory = (typeof SPONSOR_CATEGORIES)[number]

/** ② 剪辑：一个删除区间，时间以原片为准（秒） */
export const CutSchema = z.object({
  /** 渲染进程用来对应时间轴上的色块；老数据没有就自动补 */
  id: z.string().default(() => globalThis.crypto.randomUUID().slice(0, 8)),
  start: z.number(),
  end: z.number(),
  origin: z.enum(['sponsorblock', 'manual']),
  /** SponsorBlock 的类别；手动添加的没有 */
  category: z.string().optional()
})
export type Cut = z.infer<typeof CutSchema>

/** SponsorBlock 查询结果，用来判断是否已经预填过 */
export const SponsorBlockStateSchema = z.object({
  fetchedAt: z.string(),
  /** 查到的片段数（0 = 没有人标过） */
  found: z.number(),
  /** 查询失败时的提示；成功时为空 */
  error: z.string().optional()
})
export type SponsorBlockState = z.infer<typeof SponsorBlockStateSchema>

/** 最近一次成功导出的成片 */
export const ExportResultSchema = z.object({
  /** 导出时输入（剪辑区间、字幕、样式、编码设置）的指纹；和现在的不一致 = 成片过期 */
  fingerprint: z.string(),
  finishedAt: z.string(),
  /** 成片时长（秒） */
  duration: z.number(),
  /** 文件大小（字节） */
  size: z.number(),
  width: z.number(),
  height: z.number(),
  encoder: z.string(),
  /** 视频码率 bit/s；软件编码按质量编码时为空 */
  videoBitrate: z.number().optional(),
  /** 烧进去的字幕条数 */
  cueCount: z.number(),
  /** 编码耗时（秒） */
  elapsed: z.number()
})
export type ExportResult = z.infer<typeof ExportResultSchema>

/** ⑥ 投稿表单草稿（方案 §10.2），边填边存，关掉应用也不会丢 */
export const UploadDraftSchema = z.object({
  /** 用哪个 B 站账号投稿 */
  accountMid: z.number().optional(),
  title: z.string().default(''),
  /** 分区 id */
  tid: z.number().optional(),
  tags: z.array(z.string()).default(() => []),
  desc: z.string().default(''),
  /** 1 = 自制，2 = 转载 */
  copyright: z.union([z.literal(1), z.literal(2)]).default(2),
  /** 转载来源；为空时用原视频链接 */
  source: z.string().optional(),
  /** 封面（工作区内相对路径）；为空时用 source/cover.jpg */
  cover: z.string().optional(),
  /** 定时发布时间（秒级时间戳）；为空 = 立即发布 */
  dtime: z.number().optional()
})
export type UploadDraft = z.infer<typeof UploadDraftSchema>

export const ProjectSchema = z.object({
  /** = 工作区目录名 */
  id: z.string(),
  url: z.string(),
  videoId: z.string(),
  /** YouTube 原标题 */
  title: z.string(),
  /** 秒 */
  duration: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),

  steps: z
    .object({
      source: StepStateSchema.default(idle),
      cut: StepStateSchema.default(idle),
      translate: StepStateSchema.default(idle),
      subtitle: StepStateSchema.default(idle),
      export: StepStateSchema.default(idle),
      upload: StepStateSchema.default(idle)
    })
    .default(() => ({
      source: idle(),
      cut: idle(),
      translate: idle(),
      subtitle: idle(),
      export: idle(),
      upload: idle()
    })),

  source: SourceInfoSchema.default(() => ({ hasCover: false, hasVideo: false, hasPreview: false })),

  cuts: z.array(CutSchema).default(() => []),
  /** 没有这个字段 = 还没查过 SponsorBlock，进入剪辑页时自动预填一次 */
  sponsorBlock: SponsorBlockStateSchema.optional(),
  /**
   * 字幕样式：preset 见 @shared/styles；alignment 用 ASS 的值（2 底部、8 顶部）；
   * marginV 和预设一样按画面高度 1080 定义，生成 ASS 时按原片高度缩放。
   */
  style: z
    .object({ preset: z.string(), marginV: z.number(), alignment: z.number() })
    .default(() => ({ preset: 'default', marginV: 60, alignment: 2 })),
  glossaryOverride: z.record(z.string(), z.string()).optional(),
  /** ⑤ 导出：最近一次成功导出的成片信息 */
  export: ExportResultSchema.optional(),
  upload: UploadDraftSchema.optional(),
  bvid: z.string().optional(),
  /** 投稿成功的时间（ISO） */
  uploadedAt: z.string().optional()
})
export type Project = z.infer<typeof ProjectSchema>
