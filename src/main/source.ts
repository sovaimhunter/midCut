/**
 * ① 素材：封面、英文字幕、最高画质原片、720p 预览代理（方案 §3、§6.3、§7.1）。
 *
 * 每个阶段都是幂等的——产物已经存在就跳过，所以「继续」「重试」「重启后恢复」
 * 都只是把整个流程再跑一遍：
 * - 封面 / 字幕：很快，没有就重新抓
 * - 原片：yt-dlp 会接着 .part 文件续传
 * - 预览代理：先写临时文件，完成后再改名，没完成就从头转
 */
import { existsSync } from 'fs'
import { readdir, readFile, rename, stat, unlink, writeFile } from 'fs/promises'
import { join } from 'path'
import { WS_FILES, type AppError, type CreateWorkspaceResult } from '@shared/types'
import { toolPath } from './bin'
import { classifyError } from './errors'
import { nonEmptyFile } from './fsutil'
import { run, ProcessError } from './proc'
import { taskQueue, type TaskContext } from './tasks'
import { workspaces } from './workspaces'
import {
  canonicalUrl,
  estimateSize,
  fetchInfo,
  parseVideoId,
  pickEnglishSubs,
  ytdlp,
  type YtInfo
} from './ytdlp'

/** info.json 里的下载地址几小时后会过期；这个时间内直接复用，省掉一次解析（约 10 秒） */
const INFO_FRESH_MS = 60 * 60 * 1000

/** 各阶段在总进度里占的区间 */
const PHASE = {
  assets: [0, 0.02],
  video: [0.02, 0.9],
  preview: [0.9, 1]
} as const

// ---------- 新建工作区 ----------

export async function createWorkspace(input: string): Promise<CreateWorkspaceResult> {
  const videoId = parseVideoId(input)
  if (!videoId) {
    return {
      ok: false,
      error: {
        code: 'ytdlp.badurl',
        message: '不是有效的 YouTube 视频链接',
        hint: '复制浏览器地址栏里的视频链接再试，例如 https://www.youtube.com/watch?v=…'
      }
    }
  }

  const existing = await workspaces.findByVideoId(videoId)
  if (existing) {
    return {
      ok: false,
      existingId: existing.id,
      error: { code: 'exists', message: '这个视频已经有工作区了' }
    }
  }

  const url = canonicalUrl(videoId)
  let info: YtInfo
  let json: string
  try {
    ;({ info, json } = await fetchInfo(url))
  } catch (err) {
    return { ok: false, error: classifyError(err, '读取视频信息失败') }
  }

  if (info.is_live || info.live_status === 'is_upcoming') {
    return {
      ok: false,
      error: {
        code: 'live',
        message: '这是直播或还没开始的首映',
        hint: '等直播结束、回放生成后再来'
      }
    }
  }

  const project = await workspaces.create({
    url,
    videoId,
    title: info.title,
    duration: info.duration ?? 0,
    source: {
      channel: info.channel ?? info.uploader,
      uploadDate: info.upload_date,
      width: info.width,
      height: info.height,
      fps: info.fps,
      vcodec: info.vcodec,
      filesize: estimateSize(info)
    }
  })
  await writeFile(await workspaces.file(project.id, WS_FILES.info), json, 'utf8')
  await startSource(project.id)
  return { ok: true, project: (await workspaces.get(project.id)) ?? project }
}

// ---------- 开始 / 暂停 ----------

export async function startSource(id: string): Promise<void> {
  if (taskQueue.findActive(id, 'download')) return
  const project = await workspaces.update(id, (p) => {
    p.steps.source = { status: 'queued', progress: p.steps.source.progress, message: '排队中' }
  })
  taskQueue.enqueue({
    kind: 'download',
    title: `下载素材：${project.title}`,
    workspaceId: id,
    runner: (ctx) => runSourceTask(id, ctx)
  })
}

export async function pauseSource(id: string): Promise<void> {
  const task = taskQueue.findActive(id, 'download')
  if (task) await taskQueue.cancelAndWait(task.id, 'user')
  // 排队中的任务没开始跑，runner 不会更新状态，这里统一改成已暂停
  const p = await workspaces.get(id)
  if (p && (p.steps.source.status === 'queued' || p.steps.source.status === 'running')) {
    await workspaces.update(id, (p) => {
      p.steps.source = { status: 'paused', progress: p.steps.source.progress, message: '已暂停' }
    })
  }
}

/** 应用启动时调用：上次没跑完（排队中 / 运行中）的素材任务自动接着跑 */
export async function resumeInterrupted(): Promise<void> {
  for (const p of await workspaces.list()) {
    const s = p.steps.source.status
    if (s === 'queued' || s === 'running') await startSource(p.id)
  }
}

// ---------- 任务主体 ----------

async function runSourceTask(id: string, ctx: TaskContext): Promise<void> {
  let lastPush = 0
  /** 进度和说明同时报给任务队列和 project.json；高频进度节流 */
  const report = (progress: number, message: string, force = false): void => {
    ctx.report({ progress, message })
    const now = Date.now()
    if (!force && now - lastPush < 300) return
    lastPush = now
    void workspaces.update(
      id,
      (p) => {
        p.steps.source = { status: 'running', progress, message }
      },
      { lazy: true }
    )
  }

  await workspaces.update(id, (p) => {
    p.steps.source = {
      status: 'running',
      progress: p.steps.source.progress ?? 0,
      message: '准备中'
    }
  })

  try {
    await runSource(id, ctx, report)
    await workspaces.update(id, (p) => {
      p.steps.source = { status: 'done', progress: 1 }
    })
  } catch (err) {
    const reason = ctx.signal.aborted ? ctx.signal.reason : undefined
    if (reason === 'shutdown') {
      // 应用退出：project.json 里保持 running，下次启动自动恢复
      throw err
    }
    if (reason === 'user') {
      await workspaces.update(id, (p) => {
        p.steps.source = { status: 'paused', progress: p.steps.source.progress, message: '已暂停' }
      })
      throw err
    }
    const error: AppError = classifyError(err, '下载素材失败')
    console.error('[source]', id, error.code, error.raw)
    await workspaces.update(id, (p) => {
      p.steps.source = { status: 'error', progress: p.steps.source.progress, error }
    })
    throw err
  }
}

type Report = (progress: number, message: string, force?: boolean) => void

async function runSource(id: string, ctx: TaskContext, report: Report): Promise<void> {
  const project = await workspaces.get(id)
  if (!project) throw new Error('工作区不存在')
  const ws = await workspaces.dir(id)
  const sourceDir = join(ws, 'source')
  const infoPath = join(ws, WS_FILES.info)

  // 0. 元数据（新建时已经拿到；文件丢了就重新拿）
  if (!(await nonEmptyFile(infoPath))) {
    report(0, '正在读取视频信息', true)
    const { json } = await fetchInfo(project.url, ctx.signal)
    await writeFile(infoPath, json, 'utf8')
  }
  const info = JSON.parse(await readFile(infoPath, 'utf8')) as YtInfo
  const fresh = Date.now() - (await stat(infoPath)).mtimeMs < INFO_FRESH_MS
  /** 新鲜的 info.json 直接复用，否则让 yt-dlp 重新解析链接 */
  const target = fresh ? ['--load-info-json', infoPath] : [project.url]

  // 1. 封面 + 英文字幕
  await fetchAssets(id, sourceDir, info, target, ctx, report)

  // 2. 原片
  const videoPath = join(ws, WS_FILES.video)
  if (!(await nonEmptyFile(videoPath))) {
    await downloadVideo(sourceDir, info, target, ctx, report)
    if (!(await nonEmptyFile(videoPath))) throw new Error('下载结束了，但没有找到视频文件')
  }
  await workspaces.update(id, (p) => {
    p.source.hasVideo = true
  })

  // 3. 预览代理
  const previewPath = join(ws, WS_FILES.preview)
  if (!(await nonEmptyFile(previewPath))) {
    await makePreview(videoPath, previewPath, project.duration, ctx, report)
  }
  await workspaces.update(id, (p) => {
    p.source.hasPreview = true
  })
}

async function fetchAssets(
  id: string,
  sourceDir: string,
  info: YtInfo,
  target: string[],
  ctx: TaskContext,
  report: Report
): Promise<void> {
  const coverPath = join(sourceDir, 'cover.jpg')
  const subsPath = join(sourceDir, 'subs.en.vtt')
  const subs = pickEnglishSubs(info)
  const needCover = !(await nonEmptyFile(coverPath))
  const needSubs = subs !== null && !(await nonEmptyFile(subsPath))

  if (needCover || needSubs) {
    report(PHASE.assets[0], '正在获取封面和字幕', true)
    const args = ['--skip-download', '-P', sourceDir]
    if (needCover) {
      args.push('--write-thumbnail', '--convert-thumbnails', 'jpg', '-o', 'thumbnail:cover.%(ext)s')
    }
    if (needSubs && subs) {
      args.push(
        subs.kind === 'manual' ? '--write-subs' : '--write-auto-subs',
        '--sub-langs',
        subs.lang,
        '--sub-format',
        'vtt',
        '-o',
        'subtitle:subs.%(ext)s'
      )
    }
    await ytdlp([...args, ...target], { signal: ctx.signal })

    // yt-dlp 生成的是 subs.<lang>.vtt，统一改名成 subs.en.vtt
    if (needSubs && subs) {
      const produced = join(sourceDir, `subs.${subs.lang}.vtt`)
      if (produced !== subsPath && existsSync(produced)) await rename(produced, subsPath)
    }
    // 万一转换失败，留下的是 webp 等格式：清理掉，下次重试
    for (const f of await readdir(sourceDir)) {
      if (/^cover\.(?!jpg$)\w+$/.test(f)) await unlink(join(sourceDir, f)).catch(() => {})
    }
  }

  const hasCover = await nonEmptyFile(coverPath)
  const hasSubs = await nonEmptyFile(subsPath)
  await workspaces.update(id, (p) => {
    p.source.hasCover = hasCover
    p.source.subs = hasSubs && subs ? subs : null
  })
}

async function downloadVideo(
  sourceDir: string,
  info: YtInfo,
  target: string[],
  ctx: TaskContext,
  report: Report
): Promise<void> {
  // 已知各个流的预估大小，用来把「先下视频再下音频」合成一条连续的总进度
  const expected = new Map<string, number>()
  for (const f of info.requested_formats ?? []) {
    const size = f.filesize ?? f.filesize_approx
    if (size) expected.set(f.format_id, size)
  }
  const done = new Map<string, number>()
  /** yt-dlp 报的是瞬时速度，抖得厉害；做指数平滑后再显示和估算剩余时间 */
  let smoothSpeed: number | undefined
  const [lo, hi] = PHASE.video

  report(lo, '正在下载视频', true)
  await ytdlp(
    [
      '-f',
      'bv*+ba/b',
      '--merge-output-format',
      'mkv',
      '--remux-video',
      'mkv',
      '-P',
      sourceDir,
      '-o',
      'video.%(ext)s',
      '--continue',
      '--newline',
      '--progress-template',
      'download:BILICUT|%(progress.status)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(info.format_id)s',
      ...target
    ],
    {
      signal: ctx.signal,
      onStdoutLine: (line) => {
        if (line.startsWith('BILICUT|')) {
          const [, , dl, total, estimate, speed, formatId] = line.split('|')
          const downloaded = num(dl)
          const size = num(total) ?? num(estimate)
          if (downloaded === undefined) return
          done.set(formatId, downloaded)
          if (size && !expected.has(formatId)) expected.set(formatId, size)
          const sumDone = [...done.values()].reduce((a, b) => a + b, 0)
          const sumTotal = Math.max(
            [...expected.values()].reduce((a, b) => a + b, 0),
            sumDone
          )
          const ratio = sumTotal > 0 ? sumDone / sumTotal : 0
          const parts = [
            '正在下载视频',
            formatBytes(sumDone) + (sumTotal ? ` / ${formatBytes(sumTotal)}` : '')
          ]
          const sp = num(speed)
          if (sp) smoothSpeed = smoothSpeed === undefined ? sp : smoothSpeed * 0.9 + sp * 0.1
          if (smoothSpeed) {
            parts.push(`${formatBytes(smoothSpeed)}/s`)
            const remaining = sumTotal - sumDone
            if (remaining > 0) parts.push(`剩余 ${formatDuration(remaining / smoothSpeed)}`)
          }
          report(lo + (hi - lo) * Math.min(ratio, 0.999), parts.join(' · '))
        } else if (/^\[(Merger|VideoRemuxer)\]/.test(line)) {
          report(hi, '正在合并音视频', true)
        }
      }
    }
  )
}

async function makePreview(
  videoPath: string,
  previewPath: string,
  duration: number,
  ctx: TaskContext,
  report: Report
): Promise<void> {
  const tmp = previewPath.replace(/\.mp4$/, '.part.mp4')
  const [lo, hi] = PHASE.preview
  report(lo, '正在生成预览', true)

  const encode = (videoArgs: string[]): Promise<unknown> =>
    run(
      toolPath('ffmpeg'),
      [
        '-y',
        '-hide_banner',
        '-nostats',
        '-i',
        videoPath,
        '-map',
        '0:v:0',
        '-map',
        '0:a:0?',
        // 720p、8bit；关键帧密一些，拖动进度条更跟手
        '-vf',
        "scale=-2:'min(720,ih)',format=yuv420p",
        ...videoArgs,
        '-g',
        '60',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-ac',
        '2',
        '-movflags',
        '+faststart',
        '-progress',
        'pipe:1',
        tmp
      ],
      {
        signal: ctx.signal,
        onStdoutLine: (line) => {
          const m = line.match(/^out_time_us=(\d+)/)
          if (m && duration > 0) {
            const ratio = Math.min(Number(m[1]) / (duration * 1e6), 1)
            report(lo + (hi - lo) * ratio, `正在生成预览 ${Math.round(ratio * 100)}%`)
          }
        }
      }
    )

  try {
    await encode(['-c:v', 'h264_videotoolbox', '-b:v', '3M'])
  } catch (err) {
    if (ctx.signal.aborted || !(err instanceof ProcessError)) throw err
    // 硬件编码不可用时退回软件编码
    await encode(['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23'])
  }
  await rename(tmp, previewPath)
}

// ---------- 小工具 ----------

function num(s: string | undefined): number | undefined {
  if (!s || s === 'NA' || s === 'None') return undefined
  const n = Number(s)
  return Number.isFinite(n) ? n : undefined
}

function formatBytes(n: number): string {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GB`
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB`
  return `${Math.max(1, Math.round(n / 1024))} KB`
}

function formatDuration(sec: number): string {
  if (sec < 60) return `${Math.round(sec)} 秒`
  if (sec < 3600) return `${Math.round(sec / 60)} 分钟`
  return `${Math.floor(sec / 3600)} 小时 ${Math.round((sec % 3600) / 60)} 分`
}
