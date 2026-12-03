/**
 * 导出用的 ffmpeg 参数（方案 §9）：删除区间、烧字幕、编码，一条命令完成。
 * 纯函数，不依赖 Electron，方便单独测试。
 */
import type { Range } from '../shared/timeline'

export type VideoEncoder = 'hevc_videotoolbox' | 'h264_videotoolbox' | 'libx264'

export interface ExportPlan {
  input: string
  output: string
  /** 原片里要保留的片段；null = 不剪 */
  segments: Range[] | null
  /** ASS 文件路径（建议用相对 cwd 的路径，免得转义）；空 = 不烧字幕 */
  assFile?: string
  /** libass 额外的字体目录 */
  fontsDir?: string
  hasAudio: boolean
  encoder: VideoEncoder
  /** 视频码率 bit/s（硬件编码用） */
  videoBitrate: number
  audioBitrate?: number
}

/**
 * 滤镜参数值的转义。ffmpeg 有两层：滤镜参数（\ ' :）和滤镜图（\ ' [ ] , ;），
 * 两层都要转义一次。
 */
export function escapeFilterValue(v: string): string {
  const level1 = v.replace(/[\\':]/g, (c) => `\\${c}`)
  return level1.replace(/[\\'[\],;]/g, (c) => `\\${c}`)
}

function sec(t: number): string {
  return String(Math.round(t * 1e6) / 1e6)
}

export function buildFilterGraph(plan: ExportPlan): { graph: string; audioLabel: string | null } {
  const parts: string[] = []
  let v = '[0:v:0]'
  let a: string | null = plan.hasAudio ? '[0:a:0]' : null

  const segs = plan.segments
  if (segs && segs.length > 0) {
    if (segs.length === 1) {
      const s = segs[0]
      parts.push(`${v}trim=start=${sec(s.start)}:end=${sec(s.end)},setpts=PTS-STARTPTS[vcut]`)
      if (a)
        parts.push(`${a}atrim=start=${sec(s.start)}:end=${sec(s.end)},asetpts=PTS-STARTPTS[acut]`)
    } else {
      const concatIn: string[] = []
      segs.forEach((s, i) => {
        parts.push(`${v}trim=start=${sec(s.start)}:end=${sec(s.end)},setpts=PTS-STARTPTS[v${i}]`)
        concatIn.push(`[v${i}]`)
        if (a) {
          parts.push(
            `${a}atrim=start=${sec(s.start)}:end=${sec(s.end)},asetpts=PTS-STARTPTS[a${i}]`
          )
          concatIn.push(`[a${i}]`)
        }
      })
      parts.push(
        `${concatIn.join('')}concat=n=${segs.length}:v=1:a=${a ? 1 : 0}[vcut]${a ? '[acut]' : ''}`
      )
    }
    v = '[vcut]'
    if (a) a = '[acut]'
  }

  const vf: string[] = []
  if (plan.assFile) {
    let f = `subtitles=filename=${escapeFilterValue(plan.assFile)}`
    if (plan.fontsDir) f += `:fontsdir=${escapeFilterValue(plan.fontsDir)}`
    vf.push(f)
  }
  // B 站和硬件编码器最稳妥的像素格式
  vf.push('format=yuv420p')
  parts.push(`${v}${vf.join(',')}[vout]`)

  return { graph: parts.join(';'), audioLabel: a }
}

export function buildExportArgs(plan: ExportPlan): string[] {
  const { graph, audioLabel } = buildFilterGraph(plan)
  const args = ['-y', '-hide_banner', '-nostats', '-i', plan.input]
  args.push('-filter_complex', graph, '-map', '[vout]')
  if (audioLabel) {
    // 不剪的时候音频没经过滤镜，直接映射原始音轨
    args.push('-map', audioLabel === '[0:a:0]' ? '0:a:0' : audioLabel)
  }

  switch (plan.encoder) {
    case 'hevc_videotoolbox':
      args.push('-c:v', 'hevc_videotoolbox', '-tag:v', 'hvc1', '-b:v', String(plan.videoBitrate))
      break
    case 'h264_videotoolbox':
      args.push('-c:v', 'h264_videotoolbox', '-b:v', String(plan.videoBitrate))
      break
    case 'libx264':
      // 软件编码兜底：按质量编码
      args.push('-c:v', 'libx264', '-preset', 'medium', '-crf', '20')
      break
  }
  if (audioLabel) {
    args.push('-c:a', 'aac', '-b:a', String(plan.audioBitrate ?? 192_000), '-ac', '2')
  }
  args.push('-movflags', '+faststart', '-progress', 'pipe:1', plan.output)
  return args
}

/**
 * 估算视频码率（bit/s）。B 站还会再转码，不追求无损：
 * 按分辨率给一个基准，再参考原片码率在 [基准×0.5, 基准×1.5] 内浮动。
 */
export function pickBitrate(opts: {
  height: number
  fps?: number
  /** 原片视频码率，未知时为空 */
  sourceBitrate?: number
  codec: 'hevc' | 'h264'
  quality: 'standard' | 'high'
}): number {
  const h = opts.height
  const base = h >= 2160 ? 28e6 : h >= 1440 ? 16e6 : h >= 1080 ? 8e6 : h >= 720 ? 5e6 : 3e6
  let target = base
  if (opts.sourceBitrate && opts.sourceBitrate > 0) {
    // YouTube 的 VP9/AV1 比 VideoToolbox 的 HEVC 效率高，多给一些
    target = Math.min(base * 1.5, Math.max(base * 0.5, opts.sourceBitrate * 1.3))
  }
  if ((opts.fps ?? 30) > 31) target *= 1.4
  if (opts.codec === 'h264') target *= 1.6
  if (opts.quality === 'high') target *= 1.5
  return Math.round(target / 1e5) * 1e5
}
