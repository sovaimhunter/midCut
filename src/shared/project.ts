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

  cuts: z
    .array(
      z.object({
        start: z.number(),
        end: z.number(),
        origin: z.enum(['sponsorblock', 'manual'])
      })
    )
    .default(() => []),
  style: z
    .object({ preset: z.string(), marginV: z.number(), alignment: z.number() })
    .default(() => ({ preset: 'default', marginV: 60, alignment: 2 })),
  glossaryOverride: z.record(z.string(), z.string()).optional(),
  upload: UploadDraftSchema.optional(),
  bvid: z.string().optional(),
  /** 投稿成功的时间（ISO） */
  uploadedAt: z.string().optional()
})
export type Project = z.infer<typeof ProjectSchema>
