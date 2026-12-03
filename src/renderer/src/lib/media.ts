import { mediaUrl, WS_FILES, type Project } from '@shared/types'

export function coverUrl(p: Project): string | undefined {
  return p.source.hasCover ? mediaUrl(p.id, WS_FILES.cover, p.createdAt) : undefined
}

export function previewUrl(p: Project): string | undefined {
  return p.source.hasPreview ? mediaUrl(p.id, WS_FILES.preview) : undefined
}

/** 成片；带上导出时间，重新导出后 <video> 不会用旧缓存 */
export function finalVideoUrl(p: Project): string | undefined {
  return p.export ? mediaUrl(p.id, WS_FILES.finalVideo, p.export.finishedAt) : undefined
}
