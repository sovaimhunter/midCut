/**
 * 投稿表单的规则（方案 §10.2）。主进程提交前校验，渲染进程用来在表单上即时提示。
 * 限制取自 B 站创作中心的投稿页。
 */
import type { UploadDraft } from './project'

export const UPLOAD_LIMITS = {
  title: 80,
  desc: 2000,
  source: 200,
  tagCount: 12,
  tagLength: 20,
  /** 定时发布：最早 2 小时后，最晚 15 天内 */
  dtimeMinSec: 2 * 3600,
  dtimeMaxSec: 15 * 86400
} as const

/** 内置的分区 id：游戏 › 电子竞技。拉不到分区列表、也没用过别的分区时默认用它 */
export const DEFAULT_TID = 171

export type DraftField = 'account' | 'title' | 'tid' | 'tags' | 'desc' | 'source' | 'dtime'

/** 返回有问题的字段和原因；空对象 = 可以提交 */
export function validateDraft(
  d: UploadDraft,
  nowSec = Math.floor(Date.now() / 1000)
): Partial<Record<DraftField, string>> {
  const errors: Partial<Record<DraftField, string>> = {}
  const title = d.title.trim()

  if (d.accountMid === undefined) errors.account = '选择一个投稿账号'

  if (!title) errors.title = '标题不能为空'
  else if ([...title].length > UPLOAD_LIMITS.title)
    errors.title = `标题最多 ${UPLOAD_LIMITS.title} 个字`

  if (d.tid === undefined) errors.tid = '选择分区'

  if (d.tags.length === 0) errors.tags = '至少添加 1 个标签'
  else if (d.tags.length > UPLOAD_LIMITS.tagCount)
    errors.tags = `标签最多 ${UPLOAD_LIMITS.tagCount} 个`
  else if (d.tags.some((t) => [...t].length > UPLOAD_LIMITS.tagLength))
    errors.tags = `每个标签最多 ${UPLOAD_LIMITS.tagLength} 个字`

  if ([...d.desc].length > UPLOAD_LIMITS.desc) errors.desc = `简介最多 ${UPLOAD_LIMITS.desc} 个字`

  if (d.copyright === 2) {
    const src = (d.source ?? '').trim()
    if (src && [...src].length > UPLOAD_LIMITS.source)
      errors.source = `转载来源最多 ${UPLOAD_LIMITS.source} 个字`
  }

  if (d.dtime !== undefined) {
    if (d.dtime < nowSec + UPLOAD_LIMITS.dtimeMinSec)
      errors.dtime = '定时发布时间至少要在 2 小时以后'
    else if (d.dtime > nowSec + UPLOAD_LIMITS.dtimeMaxSec)
      errors.dtime = '定时发布时间不能超过 15 天'
  }

  return errors
}

/**
 * 把输入框里的文字拆成标签：逗号（中英文）、顿号、换行都算分隔符，
 * 去掉首尾空白和 #，去重。biliup 用英文逗号拼接标签，所以标签里不能有逗号。
 */
export function splitTags(input: string): string[] {
  const out: string[] = []
  for (const raw of input.split(/[,，、\n]/)) {
    const t = raw
      .trim()
      .replace(/^#+|#+$/g, '')
      .trim()
    if (t && !out.includes(t)) out.push(t)
  }
  return out
}
