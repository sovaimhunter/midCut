import type { Project, StepId, StepState } from '@shared/types'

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

export interface ProjectStatus {
  text: string
  tone: Tone
  progress?: number
  active?: boolean
}

const STEP_LABEL: Record<StepId, string> = {
  source: '素材',
  cut: '剪辑',
  translate: '翻译',
  subtitle: '字幕',
  export: '导出',
  upload: '投稿'
}

const REVERSE_STEPS: StepId[] = ['upload', 'export', 'subtitle', 'translate', 'cut', 'source']

function findStep(
  p: Project,
  statuses: StepState['status'][]
): { id: StepId; state: StepState } | undefined {
  const id = REVERSE_STEPS.find((stepId) => statuses.includes(p.steps[stepId].status))
  return id ? { id, state: p.steps[id] } : undefined
}

function activeStepStatus(id: StepId, state: StepState): ProjectStatus {
  const label = STEP_LABEL[id]
  const detail = state.message && state.message !== '排队中' ? state.message : undefined
  return {
    text: detail ? `${label} · ${detail}` : `${label}等待中`,
    tone: 'busy',
    progress: state.progress,
    active: true
  }
}

/** 首页卡片上的一句话状态 */
export function projectStatus(p: Project): ProjectStatus {
  if (p.bvid) return { text: `已投稿 ${p.bvid}`, tone: 'ok' }

  const active = findStep(p, ['running', 'queued'])
  if (active) return activeStepStatus(active.id, active.state)

  const failed = findStep(p, ['error'])
  if (failed)
    return {
      text: failed.state.error?.message ?? `${STEP_LABEL[failed.id]}失败`,
      tone: 'error'
    }

  const paused = findStep(p, ['paused'])
  if (paused)
    return {
      text: `${STEP_LABEL[paused.id]}已暂停`,
      tone: 'warn',
      progress: paused.state.progress
    }

  if (p.steps.upload.status === 'done') return { text: '已投稿', tone: 'ok' }
  if (p.steps.export.status === 'stale') return { text: '成片需要重新导出', tone: 'warn' }
  if (p.steps.export.status === 'done') return { text: '成片已导出', tone: 'ok' }
  if (p.steps.subtitle.status === 'done') return { text: '字幕已校对', tone: 'ok' }
  if (p.steps.subtitle.message)
    return {
      text: p.steps.subtitle.message === '待校对' ? '字幕待校对' : '字幕校对中',
      tone: 'busy'
    }
  if (p.steps.translate.status === 'done') return { text: '翻译已完成', tone: 'ok' }
  if (p.steps.cut.status === 'done') return { text: '剪辑已确认', tone: 'ok' }
  if (p.steps.source.status === 'done') return { text: '素材已就绪', tone: 'ok' }
  return { text: '未开始', tone: 'muted' }
}
