import { app } from 'electron'
import { chmod, mkdir, rm, stat } from 'fs/promises'
import { join } from 'path'
import type { Settings } from '@shared/types'
import { binDir, toolPath } from './bin'
import { ProcessError, run, type RunOptions, type RunResult } from './proc'
import { getSettings } from './settings'

/**
 * 浏览器 cookies 缓存。
 * --cookies-from-browser 每次都要解密浏览器的 cookies 数据库，Chrome 等会因此每次都弹钥匙串授权。
 * 所以只在第一次（或缓存过期、登录失效时）从浏览器读，同时用 --cookies 把结果存成文件，
 * 之后的调用都直接读这个文件。
 */
const COOKIE_TTL_MS = 12 * 60 * 60 * 1000

function cookieFile(browser: string): string {
  return join(app.getPath('userData'), 'cookies', `${browser}.txt`)
}

/** 正在从浏览器读 cookies 的那次调用；其他调用等它结束再用缓存文件，避免同时弹多个授权框 */
let extracting: Promise<unknown> | null = null

async function cookieCacheFresh(path: string): Promise<boolean> {
  try {
    const s = await stat(path)
    return s.size > 0 && Date.now() - s.mtimeMs < COOKIE_TTL_MS
  } catch {
    return false
  }
}

/** 清掉缓存的 cookies（换了浏览器、或登录失效时） */
export async function clearCookieCache(): Promise<void> {
  await rm(join(app.getPath('userData'), 'cookies'), { recursive: true, force: true })
}

async function cookieArgs(settings: Settings): Promise<{ args: string[]; fromBrowser: boolean }> {
  const browser = settings.cookiesFromBrowser
  if (!browser) return { args: [], fromBrowser: false }
  if (extracting) await extracting.catch(() => {})
  const file = cookieFile(browser)
  if (await cookieCacheFresh(file)) return { args: ['--cookies', file], fromBrowser: false }
  await mkdir(join(app.getPath('userData'), 'cookies'), { recursive: true })
  return { args: ['--cookies-from-browser', browser, '--cookies', file], fromBrowser: true }
}

/**
 * 从各种 YouTube 链接里取出视频 id：
 * youtube.com/watch?v=ID、youtu.be/ID、/shorts/ID、/live/ID、/embed/ID，以及直接粘贴的 11 位 id
 */
export function parseVideoId(input: string): string | null {
  const s = input.trim()
  if (/^[\w-]{11}$/.test(s)) return s
  let url: URL
  try {
    url = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`)
  } catch {
    return null
  }
  const host = url.hostname.replace(/^(www\.|m\.|music\.)/, '')
  let id: string | null = null
  if (host === 'youtu.be') id = url.pathname.slice(1).split('/')[0]
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id =
      url.searchParams.get('v') ??
      url.pathname.match(/^\/(?:shorts|live|embed|v)\/([\w-]{11})/)?.[1] ??
      null
  }
  return id && /^[\w-]{11}$/.test(id) ? id : null
}

export function canonicalUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`
}

/**
 * 每次调用 yt-dlp 都带上的参数：
 * - 新版 YouTube 解析需要 JS 运行时。Electron 本身就能当 Node 用（ELECTRON_RUN_AS_NODE=1），
 *   这样用户不用另外装 deno / node。
 * - ffmpeg 用我们自带的（合并音视频、转封面格式）。
 * - 忽略用户机器上可能存在的 yt-dlp 全局配置。
 */
function baseArgs(settings: Settings): string[] {
  const args = [
    '--ignore-config',
    '--no-playlist',
    '--js-runtimes',
    `node:${process.execPath}`,
    '--ffmpeg-location',
    binDir()
  ]
  if (settings.proxy) args.push('--proxy', settings.proxy)
  return args
}

export async function ytdlp(args: string[], opts: RunOptions = {}): Promise<RunResult> {
  const settings = await getSettings()
  const cookies = await cookieArgs(settings)
  const promise = run(toolPath('yt-dlp'), [...baseArgs(settings), ...cookies.args, ...args], {
    ...opts,
    env: { ...opts.env, ELECTRON_RUN_AS_NODE: '1' }
  })
  if (cookies.fromBrowser) {
    extracting = promise
    void promise
      .catch(() => {})
      .finally(() => {
        if (extracting === promise) extracting = null
      })
  }
  try {
    const result = await promise
    if (cookies.fromBrowser)
      await chmod(cookieFile(settings.cookiesFromBrowser), 0o600).catch(() => {})
    return result
  } catch (err) {
    // 缓存的登录状态失效了：删掉，下次重试时重新从浏览器读
    if (
      settings.cookiesFromBrowser &&
      err instanceof ProcessError &&
      /Sign in to confirm|not a bot/i.test(err.result.stderr)
    ) {
      await clearCookieCache()
    }
    throw err
  }
}

/** yt-dlp -J 的输出里我们用到的字段 */
export interface YtInfo {
  id: string
  title: string
  duration?: number
  channel?: string
  uploader?: string
  upload_date?: string
  thumbnail?: string
  width?: number
  height?: number
  fps?: number
  vcodec?: string
  filesize?: number
  filesize_approx?: number
  requested_formats?: { format_id: string; filesize?: number; filesize_approx?: number }[]
  subtitles?: Record<string, unknown>
  automatic_captions?: Record<string, unknown>
  is_live?: boolean
  live_status?: string
}

/** 读取视频元数据，返回解析后的对象和原始 JSON 文本 */
export async function fetchInfo(
  url: string,
  signal?: AbortSignal
): Promise<{ info: YtInfo; json: string }> {
  const { stdout } = await ytdlp(['-J', url], { signal })
  const info = JSON.parse(stdout) as YtInfo
  return { info, json: stdout }
}

/** 预估下载体积：分开的音视频流相加 */
export function estimateSize(info: YtInfo): number | undefined {
  if (info.requested_formats?.length) {
    const sizes = info.requested_formats.map((f) => f.filesize ?? f.filesize_approx ?? 0)
    const total = sizes.reduce((a, b) => a + b, 0)
    return total > 0 ? total : undefined
  }
  return info.filesize ?? info.filesize_approx
}

/**
 * 选英文字幕：有人工字幕优先用人工字幕，没有再用自动字幕（方案 §7.1）。
 * 返回 yt-dlp --sub-langs 要用的确切语言代码。
 */
export function pickEnglishSubs(info: YtInfo): { kind: 'manual' | 'auto'; lang: string } | null {
  const isEn = (k: string): boolean => /^en(?:[-_]|$)/i.test(k)
  const manual = Object.keys(info.subtitles ?? {}).filter(isEn)
  if (manual.length) {
    const lang = ['en', 'en-US', 'en-GB'].find((k) => manual.includes(k)) ?? manual[0]
    return { kind: 'manual', lang }
  }
  // 自动字幕里，en-orig 是原始识别结果；en 对英文视频来说也是原始识别，
  // 但对非英文视频是机器翻译出来的，所以优先 en-orig
  const auto = Object.keys(info.automatic_captions ?? {}).filter(isEn)
  const lang =
    ['en-orig', 'en'].find((k) => auto.includes(k)) ?? auto.find((k) => k.endsWith('-orig'))
  return lang ? { kind: 'auto', lang } : null
}
