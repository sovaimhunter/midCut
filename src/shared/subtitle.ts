/**
 * 字幕数据结构（方案 §7.3）。subtitles/current.json 的格式：{ cues: Cue[] }。
 * 字幕时间一直以**原片时间轴**为准，剪辑换算只在导出时做（方案 §7.4）。
 */
import { z } from 'zod'

export const CueSchema = z.object({
  id: z.string(),
  /** 对应的词编号；手动新增的字幕没有 */
  from: z.number().optional(),
  to: z.number().optional(),
  /** 秒，原片时间轴 */
  start: z.number(),
  end: z.number(),
  en: z.string().default(''),
  zh: z.string().default(''),
  edited: z
    .object({
      time: z.boolean().optional(),
      en: z.boolean().optional(),
      zh: z.boolean().optional()
    })
    .optional()
})
export type Cue = z.infer<typeof CueSchema>

export const SubtitleFileSchema = z.object({ cues: z.array(CueSchema) })
export type SubtitleFile = z.infer<typeof SubtitleFileSchema>

/** 兼容直接存成数组的写法 */
export function parseSubtitleFile(raw: unknown): SubtitleFile {
  return SubtitleFileSchema.parse(Array.isArray(raw) ? { cues: raw } : raw)
}
