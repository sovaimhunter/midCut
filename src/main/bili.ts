/**
 * 直接调用的 B 站接口：扫码登录、读取账号信息、分区列表。
 *
 * biliup 的 `login` 子命令只能在终端里交互，GUI 接不上（方案 §10.1 的待验证项），
 * 所以扫码登录在这里自己实现。用的是和 biliup 相同的 TV 端扫码接口和 appkey，
 * 登录成功后接口返回的 data 原样写成 cookies 文件，biliup 的 `-u` 可以直接读。
 *
 * 用 Node 自带的 fetch（不走系统代理）：设置里的代理是给 YouTube 用的，B 站应该直连。
 */
import { createHash } from 'crypto'
import type { BiliCategory } from '@shared/types'

/** biliup-rs 里 BiliTV 的 appkey / appsec */
const TV_APPKEY = '4409e2ce8ffd12b8'
const TV_APPSEC = '59b43e04ad6965f34319062b478f83dd'

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

const TIMEOUT_MS = 10_000

interface BiliResponse<T> {
  code: number
  message: string
  data: T | null
}

/** 登录接口返回的 data，就是 biliup cookies 文件的内容 */
export interface LoginInfo {
  cookie_info: { cookies: { name: string; value: string }[]; domains?: string[] }
  sso?: string[]
  token_info: { mid: number; access_token: string; refresh_token: string; expires_in: number }
  platform?: string
  [key: string]: unknown
}

export class BiliApiError extends Error {
  constructor(
    message: string,
    readonly code?: number
  ) {
    super(message)
    this.name = 'BiliApiError'
  }
}

/** APP 接口签名：参数按 key 排序后拼接，加上 appsec 取 md5 */
function signedForm(params: Record<string, string>): URLSearchParams {
  const sorted = new URLSearchParams(
    Object.entries(params).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  )
  sorted.append(
    'sign',
    createHash('md5')
      .update(sorted.toString() + TV_APPSEC)
      .digest('hex')
  )
  return sorted
}

async function request<T>(url: string, init: RequestInit = {}): Promise<BiliResponse<T>> {
  let res: Response
  try {
    res = await fetch(url, {
      ...init,
      headers: { 'User-Agent': UA, ...init.headers },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
  } catch (err) {
    throw new BiliApiError(`网络连接失败：${err instanceof Error ? err.message : String(err)}`)
  }
  if (!res.ok) throw new BiliApiError(`HTTP ${res.status}`, res.status)
  return (await res.json()) as BiliResponse<T>
}

function tvParams(extra: Record<string, string> = {}): Record<string, string> {
  return {
    appkey: TV_APPKEY,
    local_id: '0',
    ts: String(Math.floor(Date.now() / 1000)),
    ...extra
  }
}

// ---------- 扫码登录 ----------

/** 申请二维码。url 编码成二维码给手机 B 站扫 */
export async function requestQrCode(): Promise<{ url: string; authCode: string }> {
  const r = await request<{ url: string; auth_code: string }>(
    'https://passport.bilibili.com/x/passport-tv-login/qrcode/auth_code',
    { method: 'POST', body: signedForm(tvParams()) }
  )
  if (r.code !== 0 || !r.data) throw new BiliApiError(r.message || '获取二维码失败', r.code)
  return { url: r.data.url, authCode: r.data.auth_code }
}

export type QrPollResult =
  { status: 'waiting' | 'scanned' | 'expired' } | { status: 'done'; info: LoginInfo }

export async function pollQrCode(authCode: string): Promise<QrPollResult> {
  const r = await request<LoginInfo>(
    'https://passport.bilibili.com/x/passport-tv-login/qrcode/poll',
    { method: 'POST', body: signedForm(tvParams({ auth_code: authCode })) }
  )
  switch (r.code) {
    case 0:
      if (!r.data?.token_info?.mid || !r.data.cookie_info) {
        throw new BiliApiError('登录返回的数据不完整')
      }
      return { status: 'done', info: r.data }
    case 86039: // 还没扫
      return { status: 'waiting' }
    case 86090: // 扫了，还没在手机上点确认
      return { status: 'scanned' }
    case 86038: // 二维码过期
      return { status: 'expired' }
    default:
      throw new BiliApiError(r.message || `登录失败（${r.code}）`, r.code)
  }
}

// ---------- 账号信息 ----------

export function cookieHeader(info: LoginInfo): string {
  return info.cookie_info.cookies.map((c) => `${c.name}=${c.value}`).join('; ')
}

export interface NavInfo {
  isLogin: boolean
  mid?: number
  uname?: string
  face?: string
}

/** 用 cookies 读取当前登录的账号；isLogin = false 表示登录已失效 */
export async function fetchNav(info: LoginInfo): Promise<NavInfo> {
  const r = await request<NavInfo>('https://api.bilibili.com/x/web-interface/nav', {
    headers: { Cookie: cookieHeader(info), Referer: 'https://www.bilibili.com/' }
  })
  // 未登录时 code = -101，data 里 isLogin = false
  if (r.code === -101) return { isLogin: false }
  if (r.code !== 0 || !r.data) throw new BiliApiError(r.message || '读取账号信息失败', r.code)
  return r.data
}

/** 下载头像（缩到 96px），失败返回 null */
export async function downloadAvatar(face: string): Promise<Buffer | null> {
  try {
    const url = face.replace(/^http:/, 'https:') + '@96w_96h_1c.jpg'
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Referer: 'https://www.bilibili.com/' },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    if (!res.ok) return null
    return Buffer.from(await res.arrayBuffer())
  } catch {
    return null
  }
}

// ---------- 分区 ----------

interface RawType {
  id: number
  name: string
  desc?: string
  children?: RawType[]
}

/** 创作中心投稿页用的分区树（需要登录） */
export async function fetchCategories(info: LoginInfo): Promise<BiliCategory[]> {
  const r = await request<{ typelist?: RawType[] }>(
    'https://member.bilibili.com/x/vupre/web/archive/pre?lang=cn',
    { headers: { Cookie: cookieHeader(info), Referer: 'https://member.bilibili.com/' } }
  )
  const list = r.data?.typelist
  if (r.code !== 0 || !list?.length) throw new BiliApiError(r.message || '读取分区失败', r.code)
  return list
    .map((t) => ({
      id: t.id,
      name: t.name,
      children: (t.children ?? []).map((c) => ({ id: c.id, name: c.name, desc: c.desc }))
    }))
    .filter((t) => t.children.length > 0)
}

/** 拉不到分区列表时用的常用分区 */
export const FALLBACK_CATEGORIES: BiliCategory[] = [
  {
    id: 4,
    name: '游戏',
    children: [
      { id: 171, name: '电子竞技' },
      { id: 65, name: '网络游戏' },
      { id: 17, name: '单机游戏' },
      { id: 172, name: '手机游戏' },
      { id: 173, name: '桌游棋牌' },
      { id: 136, name: '音游' },
      { id: 121, name: 'GMV' }
    ]
  },
  {
    id: 234,
    name: '运动',
    children: [
      { id: 235, name: '篮球' },
      { id: 249, name: '足球' },
      { id: 164, name: '健身' },
      { id: 238, name: '运动文化' },
      { id: 239, name: '运动综合' }
    ]
  },
  {
    id: 36,
    name: '知识',
    children: [
      { id: 201, name: '科学科普' },
      { id: 124, name: '社科·法律·心理' },
      { id: 228, name: '人文历史' },
      { id: 207, name: '财经商业' },
      { id: 208, name: '校园学习' },
      { id: 209, name: '职业职场' }
    ]
  },
  {
    id: 188,
    name: '科技',
    children: [
      { id: 95, name: '数码' },
      { id: 230, name: '软件应用' },
      { id: 231, name: '计算机技术' }
    ]
  },
  {
    id: 160,
    name: '生活',
    children: [
      { id: 138, name: '搞笑' },
      { id: 21, name: '日常' },
      { id: 162, name: '绘画' }
    ]
  }
]
