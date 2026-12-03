/**
 * ② 剪辑（方案 §4.3）：波形峰值、删除区间的保存、SponsorBlock 预填。
 */
import { spawn } from 'child_process'
import { createHash } from 'crypto'
import { readFile } from 'fs/promises'
import { session, type Session } from 'electron'
import { normalizeCuts, newCutId } from '@shared/cuts'
import { CutSchema, SPONSOR_CATEGORIES, type Cut, type Project } from '@shared/project'
import { WS_FILES, type GetPeaksResult, type Peaks, type SponsorBlockResult } from '@shared/types'
import { toolPath } from './bin'
import { writeJsonAtomic, nonEmptyFile } from './fsutil'
import { getSettings } from './settings'
import { workspaces } from './workspaces'

// ---------- 波形峰值 ----------

/** 每秒多少个峰值点。50 足够放大到 0.02 秒/像素 */
const PEAK_RATE = 50
/** 解码用的采样率；只用来画波形，8 kHz 足够 */
const DECODE_RATE = 8000

/** 同一个工作区同时只算一次 */
const peaksJobs = new Map<string, Promise<GetPeaksResult>>()

export function getPeaks(id: string): Promise<GetPeaksResult> {
  let job = peaksJobs.get(id)
  if (!job) {
    job = loadOrComputePeaks(id).finally(() => peaksJobs.delete(id))
    peaksJobs.set(id, job)
  }
  return job
}

async function loadOrComputePeaks(id: string): Promise<GetPeaksResult> {
  const project = await workspaces.get(id)
  if (!project) return { ok: false, error: { code: 'notfound', message: '工作区不存在' } }
  const peaksPath = await workspaces.file(id, WS_FILES.peaks)
  if (await nonEmptyFile(peaksPath)) {
    try {
      return { ok: true, peaks: JSON.parse(await readFile(peaksPath, 'utf8')) as Peaks }
    } catch {
      // 文件损坏：重新算
    }
  }
  const previewPath = await workspaces.file(id, WS_FILES.preview)
  if (!(await nonEmptyFile(previewPath))) {
    return { ok: false, error: { code: 'nopreview', message: '预览视频还没生成好' } }
  }
  try {
    const peaks = await computePeaks(previewPath, project.duration)
    await writeJsonAtomic(peaksPath, peaks)
    return { ok: true, peaks }
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err)
    console.error('[cut] 生成波形失败', id, raw)
    return {
      ok: false,
      error: { code: 'peaks', message: '生成波形失败', hint: '可以直接用进度条剪辑', raw }
    }
  }
}

/**
 * 用 ffmpeg 把音轨解码成 8 kHz 单声道 16 位 PCM，从 stdout 流式读入，
 * 每 1/PEAK_RATE 秒取一个绝对值最大值。30 分钟的视频大约 30 MB 数据，不落盘。
 */
function computePeaks(input: string, fallbackDuration: number): Promise<Peaks> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      toolPath('ffmpeg'),
      [
        '-hide_banner',
        '-nostats',
        '-loglevel',
        'error',
        '-i',
        input,
        '-map',
        '0:a:0',
        '-ac',
        '1',
        '-ar',
        String(DECODE_RATE),
        '-f',
        's16le',
        '-acodec',
        'pcm_s16le',
        'pipe:1'
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    )
    const bucket = DECODE_RATE / PEAK_RATE
    const data: number[] = []
    let max = 0
    let count = 0
    /** 上一个数据块剩下的半个采样（奇数字节） */
    let carry: Buffer | null = null
    let stderr = ''

    child.stdout.on('data', (chunk: Buffer) => {
      let buf = carry ? Buffer.concat([carry, chunk]) : chunk
      const usable = buf.length - (buf.length % 2)
      carry = usable < buf.length ? buf.subarray(usable) : null
      buf = buf.subarray(0, usable)
      for (let i = 0; i < usable; i += 2) {
        const v = Math.abs(buf.readInt16LE(i))
        if (v > max) max = v
        if (++count === bucket) {
          data.push(Math.round((max / 32768) * 1000) / 1000)
          max = 0
          count = 0
        }
      }
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (d: string) => {
      stderr += d
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) {
        if (count > 0) data.push(Math.round((max / 32768) * 1000) / 1000)
        resolve({ rate: PEAK_RATE, duration: data.length / PEAK_RATE, data })
      } else if (/matches no streams|does not contain any stream/i.test(stderr)) {
        // 没有音轨：给一条平线，时间轴照样能用
        const n = Math.ceil(fallbackDuration * PEAK_RATE)
        resolve({ rate: PEAK_RATE, duration: fallbackDuration, data: new Array(n).fill(0) })
      } else {
        reject(new Error(stderr.trim() || `ffmpeg 退出码 ${code}`))
      }
    })
  })
}

// ---------- 删除区间 ----------

/** 剪辑变了：已经导出的成片就过期了（翻译不受影响，方案 §7.4） */
function markDownstreamStale(p: Project): void {
  if (p.steps.export.status === 'done') {
    p.steps.export = { status: 'stale', message: '剪辑区间改过了，需要重新导出' }
  }
}

function sameCuts(a: Cut[], b: Cut[]): boolean {
  return a.length === b.length && a.every((c, i) => c.start === b[i].start && c.end === b[i].end)
}

export async function setCuts(id: string, input: Cut[]): Promise<Cut[]> {
  const parsed = CutSchema.array().parse(input)
  const p = await workspaces.update(id, (p) => {
    const next = normalizeCuts(parsed, p.duration)
    if (!sameCuts(next, p.cuts)) markDownstreamStale(p)
    p.cuts = next
  })
  return p.cuts
}

export async function completeCut(id: string): Promise<void> {
  await workspaces.update(id, (p) => {
    p.steps.cut = { status: 'done' }
  })
}

// ---------- SponsorBlock ----------

const SPONSORBLOCK_API = 'https://sponsor.ajay.app/api/skipSegments'

interface SbVideo {
  videoID: string
  segments: { segment: [number, number]; category: string; actionType: string; UUID: string }[]
}

/** 单独的网络会话：按设置里的代理走；没设代理就跟随系统 */
let sbSession: Session | null = null
async function netSession(): Promise<Session> {
  sbSession ??= session.fromPartition('bilicut-net')
  const { proxy } = await getSettings()
  await sbSession.setProxy(proxy ? { proxyRules: proxy } : { mode: 'system' })
  return sbSession
}

/**
 * 查询 SponsorBlock。用视频 id 的 SHA-256 前缀查询（SponsorBlock 推荐的隐私友好方式），
 * 服务器返回同前缀的所有视频，再在本地挑出这一个。
 */
async function querySponsorBlock(videoId: string): Promise<SbVideo['segments']> {
  const prefix = createHash('sha256').update(videoId).digest('hex').slice(0, 4)
  const url = new URL(`${SPONSORBLOCK_API}/${prefix}`)
  url.searchParams.set('categories', JSON.stringify(SPONSOR_CATEGORIES))
  url.searchParams.set('actionTypes', JSON.stringify(['skip']))

  const ses = await netSession()
  const res = await ses.fetch(url.toString(), { signal: AbortSignal.timeout(15_000) })
  if (res.status === 404) return [] // 没有人标过
  if (!res.ok) throw new Error(`SponsorBlock 返回 ${res.status}`)
  const list = (await res.json()) as SbVideo[]
  return list.find((v) => v.videoID === videoId)?.segments ?? []
}

export async function fetchSponsorBlock(id: string): Promise<SponsorBlockResult> {
  const project = await workspaces.get(id)
  if (!project) throw new Error('工作区不存在')

  let segments: SbVideo['segments']
  try {
    segments = await querySponsorBlock(project.videoId)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[cut] SponsorBlock 查询失败', id, msg)
    const p = await workspaces.update(id, (p) => {
      p.sponsorBlock = {
        fetchedAt: new Date().toISOString(),
        found: 0,
        error: /abort|timeout/i.test(msg)
          ? '连接 SponsorBlock 超时，检查网络或代理后重试'
          : '查询 SponsorBlock 失败，检查网络或代理后重试'
      }
    })
    return { project: p, added: 0 }
  }

  let added = 0
  const p = await workspaces.update(id, (p) => {
    const manual = p.cuts.filter((c) => c.origin === 'manual')
    const fromSb: Cut[] = segments.map((s) => ({
      id: newCutId(),
      start: s.segment[0],
      end: s.segment[1],
      origin: 'sponsorblock',
      category: s.category
    }))
    // 被手动区间完全盖住的不算「新加的」
    added = fromSb.filter((s) => !manual.some((m) => m.start <= s.start && m.end >= s.end)).length
    const next = normalizeCuts([...manual, ...fromSb], p.duration)
    if (!sameCuts(next, p.cuts)) markDownstreamStale(p)
    p.cuts = next
    p.sponsorBlock = { fetchedAt: new Date().toISOString(), found: segments.length }
  })
  return { project: p, added }
}
