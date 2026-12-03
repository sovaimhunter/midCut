import type { Project } from '@shared/types'

/** 秒 → 24:31 或 1:02:03 */
export function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

export function formatBytes(n: number): string {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GB`
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(0)} MB`
  return `${Math.max(1, Math.round(n / 1024))} KB`
}

/** ISO 时间 → 「2 小时前」「昨天」 */
export function timeAgo(iso: string, now = Date.now()): string {
  const diff = (now - new Date(iso).getTime()) / 1000
  if (diff < 60) return '刚刚'
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`
  if (diff < 86400 * 2) return '昨天'
  if (diff < 86400 * 30) return `${Math.floor(diff / 86400)} 天前`
  return new Date(iso).toLocaleDateString('zh-CN')
}

/** YYYYMMDD → 2026-12-03 */
export function formatUploadDate(s?: string): string | undefined {
  return s && /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}` : s
}

export function resolutionLabel(p: Project): string | undefined {
  const { width, height, fps } = p.source
  if (!width || !height) return undefined
  const short = Math.min(width, height)
  const name =
    short >= 2160
      ? '4K'
      : short >= 1440
        ? '1440p'
        : short >= 1080
          ? '1080p'
          : short >= 720
            ? '720p'
            : `${short}p`
  return fps && fps > 30 ? `${name}${Math.round(fps)}` : name
}

export type Tone = 'muted' | 'busy' | 'ok' | 'warn' | 'error'

/** 首页卡片上的一句话状态 */
export function projectStatus(p: Project): { text: string; tone: Tone; progress?: number } {
  if (p.bvid) return { text: `已投稿 ${p.bvid}`, tone: 'ok' }
  const s = p.steps.source
  switch (s.status) {
    case 'queued':
      return { text: '等待下载', tone: 'busy', progress: s.progress }
    case 'running':
      return {
        text: `${s.message?.startsWith('正在生成预览') ? '生成预览' : '下载中'} ${Math.round((s.progress ?? 0) * 100)}%`,
        tone: 'busy',
        progress: s.progress
      }
    case 'paused':
      return {
        text: `已暂停 ${Math.round((s.progress ?? 0) * 100)}%`,
        tone: 'warn',
        progress: s.progress
      }
    case 'error':
      return { text: s.error?.message ?? '下载失败', tone: 'error' }
    case 'done': {
      if (p.steps.export.status === 'stale') return { text: '成片需要重新导出', tone: 'warn' }
      if (p.steps.subtitle.status === 'done') return { text: '字幕已校对', tone: 'ok' }
      if (p.steps.subtitle.message) return { text: '字幕校对中', tone: 'busy' }
      return { text: '素材已就绪', tone: 'ok' }
    }
    default:
      return { text: '未开始', tone: 'muted' }
  }
}
