/**
 * ⑤ 导出（方案 §7.4、§7.5、§9）：
 * 1. 字幕按删除区间换算到成片时间轴，生成 output/final.ass
 * 2. 一条 ffmpeg 命令完成删除区间、烧字幕、编码，-progress 汇报进度
 * 3. 先写 final.part.mp4，完成后改名成 final.mp4
 *
 * 导出不能断点续传：应用退出时中断的导出，下次启动从头重跑。
 */
import { createHash } from 'crypto'
import { existsSync } from 'fs'
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'fs/promises'
import { join } from 'path'
import type { Project } from '@shared/project'
import { getPreset } from '@shared/styles'
import { parseCuesFile, type Cue, type Word } from '@shared/subtitle'
import { keptSegments, normalizeCuts, remapCues } from '@shared/timeline'
import { WS_FILES, type AppError, type ExportInspect, type Settings } from '@shared/types'
import { buildAss } from './ass'
import { fontsDir, toolPath } from './bin'
import { classifyError } from './errors'
import { buildExportArgs, pickBitrate, type ExportPlan, type VideoEncoder } from './exportPlan'
import { ProcessError, run } from './proc'
import { getSettings } from './settings'
import { measureSubtitleLayout } from './subtitleLayout'
import { readWords } from './subtitles'
import { taskQueue, type TaskContext } from './tasks'
import { workspaces } from './workspaces'

// ---------- 输入 ----------

interface Inputs {
  project: Project
  settings: Settings
  /** null = 没有字幕文件 */
  cues: Cue[] | null
  words: Word[]
  subtitleError?: string
  fingerprint: string
}

async function readCues(id: string): Promise<{ cues: Cue[] | null; error?: string }> {
  const path = await workspaces.file(id, WS_FILES.subtitles)
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch {
    return { cues: null }
  }
  try {
    return { cues: parseCuesFile(JSON.parse(text)) }
  } catch (err) {
    return { cues: null, error: err instanceof Error ? err.message : String(err) }
  }
}

async function loadInputs(id: string): Promise<Inputs> {
  const project = await workspaces.get(id)
  if (!project) throw new Error('工作区不存在')
  const settings = await getSettings()
  const { cues, error } = await readCues(id)
  const words = cues?.some((cue) => cue.from !== undefined && cue.to !== undefined)
    ? await readWords(id)
    : []

  // 影响成片内容的输入都算进指纹；任何一项变了，已有的成片就过期了
  const fingerprint = createHash('sha1')
    .update(
      JSON.stringify({
        v: 2,
        cuts: normalizeCuts(project.cuts, project.duration),
        style: project.style,
        preset: getPreset(project.style.preset),
        cues: cues?.map((c) => [c.start, c.end, c.zh, c.from, c.to]) ?? null,
        words: words.map((word) => [word.i, word.start, word.end]),
        codec: settings.exportCodec,
        quality: settings.exportQuality
      })
    )
    .digest('hex')

  return { project, settings, cues, words, subtitleError: error, fingerprint }
}

export async function inspectExport(id: string): Promise<ExportInspect> {
  const { project: p, settings, cues, subtitleError, fingerprint } = await loadInputs(id)
  const cuts = normalizeCuts(p.cuts, p.duration)
  const segments = keptSegments(cuts, p.duration)
  const outputDuration = segments.reduce((sum, s) => sum + s.end - s.start, 0)
  const remapped = cues
    ? remapCues(
        cues.filter((c) => c.zh.trim()),
        cuts,
        p.duration
      )
    : []
  const outputPath = await workspaces.file(id, WS_FILES.finalVideo)
  const hasOutput = existsSync(outputPath)
  const upToDate = hasOutput && p.export?.fingerprint === fingerprint

  // 顺手把步骤状态和实际情况对齐：输入变了 → 需要更新；改回去了 → 恢复完成
  const status = p.steps.export.status
  if (status === 'done' && !upToDate) {
    await workspaces.update(id, (x) => {
      x.steps.export = { status: 'stale', message: '剪辑、字幕或导出设置有变化，需要重新导出' }
    })
  } else if (status === 'stale' && upToDate) {
    await workspaces.update(id, (x) => {
      x.steps.export = { status: 'done', progress: 1 }
    })
  }

  return {
    hasVideo: p.source.hasVideo && existsSync(await workspaces.file(id, WS_FILES.video)),
    hasSubtitles: cues !== null,
    cueCount: remapped.length,
    sourceCueCount: cues?.length ?? 0,
    subtitleError,
    duration: p.duration,
    outputDuration,
    cutCount: cuts.length,
    fingerprint,
    upToDate,
    hasOutput,
    outputPath,
    codec: settings.exportCodec,
    quality: settings.exportQuality
  }
}

// ---------- 开始 / 取消 / 恢复 ----------

export async function startExport(id: string): Promise<void> {
  if (taskQueue.findActive(id, 'export')) return
  const project = await workspaces.update(id, (p) => {
    p.steps.export = { status: 'queued', progress: 0, message: '排队中' }
  })
  taskQueue.enqueue({
    kind: 'export',
    title: `导出成片：${project.title}`,
    workspaceId: id,
    runner: (ctx) => runExportTask(id, ctx)
  })
}

export async function cancelExport(id: string): Promise<void> {
  const task = taskQueue.findActive(id, 'export')
  if (task) await taskQueue.cancelAndWait(task.id, 'user')
  const p = await workspaces.get(id)
  if (p && (p.steps.export.status === 'queued' || p.steps.export.status === 'running')) {
    await restoreAfterCancel(id)
  }
}

/** 取消后：有旧成片就回到「完成 / 需要更新」，没有就回到未开始 */
async function restoreAfterCancel(id: string): Promise<void> {
  const p = await workspaces.get(id)
  if (!p) return
  const hasOld =
    p.export !== undefined && existsSync(await workspaces.file(id, WS_FILES.finalVideo))
  await workspaces.update(id, (x) => {
    x.steps.export = hasOld
      ? { status: 'done', progress: 1, message: '已取消，保留上一次的成片' }
      : { status: 'idle', message: '已取消' }
  })
  if (hasOld) await inspectExport(id).catch(() => {})
}

/** 应用启动时调用：上次没跑完的导出从头重跑 */
export async function resumeExports(): Promise<void> {
  for (const p of await workspaces.list()) {
    const s = p.steps.export.status
    if (s === 'queued' || s === 'running') await startExport(p.id)
  }
}

// ---------- 任务主体 ----------

interface Probe {
  width: number
  height: number
  fps?: number
  duration: number
  hasAudio: boolean
  /** 估算的视频码率 bit/s */
  videoBitrate?: number
}

async function probe(path: string, signal: AbortSignal): Promise<Probe> {
  const { stdout } = await run(
    toolPath('ffprobe'),
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', path],
    { signal }
  )
  const data = JSON.parse(stdout) as {
    format?: { duration?: string; bit_rate?: string }
    streams?: {
      codec_type?: string
      width?: number
      height?: number
      avg_frame_rate?: string
      r_frame_rate?: string
      bit_rate?: string
      disposition?: { attached_pic?: number }
    }[]
  }
  const streams = data.streams ?? []
  const v = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic)
  if (!v?.width || !v.height) throw new Error('原片里没有找到视频画面')
  const audio = streams.filter((s) => s.codec_type === 'audio')
  const duration = Number(data.format?.duration) || 0
  const total = Number(data.format?.bit_rate) || 0
  const audioBits = audio.reduce((sum, a) => sum + (Number(a.bit_rate) || 160_000), 0)
  const videoBitrate = Number(v.bit_rate) || (total > audioBits ? total - audioBits : undefined)
  return {
    width: v.width,
    height: v.height,
    fps: parseRate(v.avg_frame_rate) ?? parseRate(v.r_frame_rate),
    duration,
    hasAudio: audio.length > 0,
    videoBitrate
  }
}

function parseRate(r?: string): number | undefined {
  if (!r) return undefined
  const [n, d] = r.split('/').map(Number)
  const v = d ? n / d : n
  return Number.isFinite(v) && v > 0 ? v : undefined
}

async function runExportTask(id: string, ctx: TaskContext): Promise<void> {
  let lastPush = 0
  const report = (progress: number, message: string, force = false): void => {
    ctx.report({ progress, message })
    const now = Date.now()
    if (!force && now - lastPush < 300) return
    lastPush = now
    void workspaces.update(
      id,
      (p) => {
        p.steps.export = { status: 'running', progress, message }
      },
      { lazy: true }
    )
  }

  await workspaces.update(id, (p) => {
    p.steps.export = { status: 'running', progress: 0, message: '准备中' }
  })

  const outDir = await workspaces.dir(id).then((d) => join(d, 'output'))
  const partPath = join(outDir, 'final.part.mp4')

  try {
    await runExport(id, outDir, ctx, report)
  } catch (err) {
    await unlink(partPath).catch(() => {})
    const reason = ctx.signal.aborted ? ctx.signal.reason : undefined
    // 应用退出：project.json 里保持 running，下次启动从头重跑
    if (reason === 'shutdown') throw err
    if (reason === 'user') {
      await restoreAfterCancel(id)
      throw err
    }
    const error: AppError = classifyError(err, '导出失败')
    console.error('[export]', id, error.code, error.raw)
    await workspaces.update(id, (p) => {
      p.steps.export = { status: 'error', progress: p.steps.export.progress, error }
    })
    throw err
  }
}

type Report = (progress: number, message: string, force?: boolean) => void

async function runExport(
  id: string,
  outDir: string,
  ctx: TaskContext,
  report: Report
): Promise<void> {
  const startedAt = Date.now()
  const { project, settings, cues, words, subtitleError, fingerprint } = await loadInputs(id)
  if (subtitleError) throw new Error(`字幕文件格式不对：${subtitleError}`)
  const videoPath = await workspaces.file(id, WS_FILES.video)
  if (!existsSync(videoPath)) throw new Error('原片还没有下载完成')

  report(0, '正在读取原片信息', true)
  const info = await probe(videoPath, ctx.signal)
  const duration = info.duration || project.duration

  // 1. 剪辑区间 → 保留片段；字幕换算到成片时间轴
  const cuts = normalizeCuts(project.cuts, duration)
  const segments = keptSegments(cuts, duration)
  if (segments.length === 0) throw new Error('删除区间覆盖了整个视频，没有可以导出的内容')
  const outDuration = segments.reduce((sum, s) => sum + s.end - s.start, 0)
  const lines = await measureSubtitleLayout(
    cues ?? [],
    words,
    info.width,
    info.height,
    project.style.preset,
    ctx.signal
  )
  const remapped = remapCues(lines, cuts, duration, 0)

  // 2. 生成 ASS
  await mkdir(outDir, { recursive: true })
  const assPath = join(outDir, 'final.ass')
  if (remapped.length > 0) {
    const ass = buildAss(remapped, {
      width: info.width,
      height: info.height,
      style: project.style,
      title: project.title
    })
    await writeFile(assPath, ass, 'utf8')
  } else {
    await unlink(assPath).catch(() => {})
  }

  // 3. 编码
  const codec = settings.exportCodec
  const videoBitrate = pickBitrate({
    height: Math.min(info.width, info.height),
    fps: info.fps,
    sourceBitrate: info.videoBitrate,
    codec,
    quality: settings.exportQuality
  })
  const basePlan: Omit<ExportPlan, 'encoder'> = {
    input: videoPath,
    output: 'final.part.mp4',
    // 只有一个从头到尾的片段 = 没剪，不加 trim
    segments: cuts.length === 0 ? null : segments,
    assFile: remapped.length > 0 ? 'final.ass' : undefined,
    fontsDir: fontsDir(),
    hasAudio: info.hasAudio,
    videoBitrate
  }

  const encode = async (encoder: VideoEncoder): Promise<void> => {
    const encodeStart = Date.now()
    await run(toolPath('ffmpeg'), buildExportArgs({ ...basePlan, encoder }), {
      cwd: outDir,
      signal: ctx.signal,
      onStdoutLine: (line) => {
        const m = line.match(/^out_time_us=(\d+)/)
        if (!m || outDuration <= 0) return
        const ratio = Math.min(Number(m[1]) / (outDuration * 1e6), 0.999)
        const parts = [`正在编码 ${Math.round(ratio * 100)}%`]
        const elapsed = (Date.now() - encodeStart) / 1000
        if (ratio > 0.01 && elapsed > 3) {
          parts.push(`${((ratio * outDuration) / elapsed).toFixed(1)}x`)
          parts.push(`剩余 ${formatEta((elapsed * (1 - ratio)) / ratio)}`)
        }
        report(ratio, parts.join(' · '))
      }
    })
  }

  let encoder: VideoEncoder = codec === 'h264' ? 'h264_videotoolbox' : 'hevc_videotoolbox'
  report(0, '正在编码', true)
  try {
    await encode(encoder)
  } catch (err) {
    if (ctx.signal.aborted || !(err instanceof ProcessError) || !isEncoderFailure(err)) throw err
    // 硬件编码器打不开（例如在虚拟机里）：退回软件编码，会慢很多
    console.warn('[export] 硬件编码失败，改用 libx264', err.result.stderr.slice(-500))
    encoder = 'libx264'
    report(0, '硬件编码不可用，改用软件编码', true)
    await encode(encoder)
  }

  // 4. 收尾
  report(0.999, '正在写入文件', true)
  const finalPath = join(outDir, 'final.mp4')
  await rename(join(outDir, 'final.part.mp4'), finalPath)
  const { size } = await stat(finalPath)

  await workspaces.update(id, (p) => {
    p.export = {
      fingerprint,
      finishedAt: new Date().toISOString(),
      duration: outDuration,
      size,
      width: info.width,
      height: info.height,
      encoder,
      videoBitrate: encoder === 'libx264' ? undefined : videoBitrate,
      cueCount: remapped.length,
      elapsed: (Date.now() - startedAt) / 1000
    }
    p.steps.export = { status: 'done', progress: 1 }
  })
  ctx.report({ progress: 1, message: '导出完成', output: finalPath })
}

function isEncoderFailure(err: ProcessError): boolean {
  return /videotoolbox|Error while opening encoder|Could not open encoder|Error initializing output stream|Generic error in an external library/i.test(
    err.result.stderr
  )
}

function formatEta(sec: number): string {
  if (sec < 60) return `${Math.max(1, Math.round(sec))} 秒`
  if (sec < 3600) return `${Math.round(sec / 60)} 分钟`
  return `${Math.floor(sec / 3600)} 小时 ${Math.round((sec % 3600) / 60)} 分`
}
