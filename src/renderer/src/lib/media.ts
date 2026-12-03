import { mediaUrl, WS_FILES, type Project } from '@shared/types'

export function coverUrl(p: Project): string | undefined {
  return p.source.hasCover ? mediaUrl(p.id, WS_FILES.cover, p.createdAt) : undefined
}

export function previewUrl(p: Project): string | undefined {
  return p.source.hasPreview ? mediaUrl(p.id, WS_FILES.preview) : undefined
}
