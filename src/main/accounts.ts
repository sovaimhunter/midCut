/**
 * B 站账号（方案 §10.1）。
 *
 * ~/Library/Application Support/BiliCut/accounts/
 *   index.json        账号列表：mid、昵称、添加时间
 *   <mid>.json        biliup 的 cookies 文件（登录接口返回的原始数据，biliup 刷新登录时会改写它）
 *   <mid>.avatar.jpg  头像
 *
 * 昵称和头像不写进 <mid>.json，免得 biliup 改写文件时把它们弄丢。
 */
import { app } from 'electron'
import { chmod, readFile, rm, writeFile } from 'fs/promises'
import { join } from 'path'
import QRCode from 'qrcode'
import { z } from 'zod'
import type { BiliAccount, QrLoginPoll, QrLoginStart } from '@shared/types'
import {
  BiliApiError,
  downloadAvatar,
  fetchNav,
  pollQrCode,
  requestQrCode,
  type LoginInfo
} from './bili'
import { writeJsonAtomic } from './fsutil'

const IndexSchema = z.array(z.object({ mid: z.number(), name: z.string(), addedAt: z.string() }))
type IndexEntry = z.infer<typeof IndexSchema>[number]

function accountsDir(): string {
  return join(app.getPath('userData'), 'accounts')
}

export function cookiePath(mid: number): string {
  return join(accountsDir(), `${mid}.json`)
}

function avatarPath(mid: number): string {
  return join(accountsDir(), `${mid}.avatar.jpg`)
}

async function readIndex(): Promise<IndexEntry[]> {
  try {
    return IndexSchema.parse(JSON.parse(await readFile(join(accountsDir(), 'index.json'), 'utf8')))
  } catch {
    return []
  }
}

async function writeIndex(list: IndexEntry[]): Promise<void> {
  await writeJsonAtomic(join(accountsDir(), 'index.json'), list)
}

export async function readLoginInfo(mid: number): Promise<LoginInfo | null> {
  try {
    return JSON.parse(await readFile(cookiePath(mid), 'utf8')) as LoginInfo
  } catch {
    return null
  }
}

async function avatarDataUrl(mid: number): Promise<string | undefined> {
  try {
    return `data:image/jpeg;base64,${(await readFile(avatarPath(mid))).toString('base64')}`
  } catch {
    return undefined
  }
}

/** 最近一次检查的结果，避免每次打开投稿页都联网 */
const statusCache = new Map<number, BiliAccount['status']>()

async function checkStatus(mid: number): Promise<BiliAccount['status']> {
  const info = await readLoginInfo(mid)
  if (!info) return 'expired'
  try {
    const nav = await fetchNav(info)
    return nav.isLogin ? 'ok' : 'expired'
  } catch {
    return 'unknown'
  }
}

export async function listAccounts(verify = false): Promise<BiliAccount[]> {
  const index = await readIndex()
  if (verify) {
    await Promise.all(index.map(async (a) => statusCache.set(a.mid, await checkStatus(a.mid))))
  }
  return Promise.all(
    index.map(async (a) => ({
      ...a,
      avatar: await avatarDataUrl(a.mid),
      status: statusCache.get(a.mid) ?? 'unknown'
    }))
  )
}

export async function removeAccount(mid: number): Promise<void> {
  await writeIndex((await readIndex()).filter((a) => a.mid !== mid))
  await rm(cookiePath(mid), { force: true })
  await rm(avatarPath(mid), { force: true })
  statusCache.delete(mid)
}

// ---------- 扫码登录 ----------

export async function startLogin(): Promise<QrLoginStart> {
  const { url, authCode } = await requestQrCode()
  const qrImage = await QRCode.toDataURL(url, { margin: 1, width: 240 })
  return { authCode, qrImage }
}

export async function pollLogin(authCode: string): Promise<QrLoginPoll> {
  try {
    const r = await pollQrCode(authCode)
    if (r.status !== 'done') return r
    return { status: 'done', account: await saveAccount(r.info) }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return {
      status: 'error',
      error: {
        code: err instanceof BiliApiError && err.code === undefined ? 'network' : 'bili.login',
        message: '登录失败',
        hint: message
      }
    }
  }
}

/** 登录成功：写 cookies 文件，读昵称和头像，加进列表（同一个账号重复登录就覆盖） */
async function saveAccount(info: LoginInfo): Promise<BiliAccount> {
  const mid = info.token_info.mid
  const file = cookiePath(mid)
  await writeJsonAtomic(file, info)
  // 文件里有登录凭证，只允许当前用户读写
  await chmod(file, 0o600)

  let name = `UID ${mid}`
  try {
    const nav = await fetchNav(info)
    if (nav.uname) name = nav.uname
    const face = nav.face ? await downloadAvatar(nav.face) : null
    if (face) await writeFile(avatarPath(mid), face)
  } catch {
    // 拿不到昵称不影响投稿
  }

  const index = await readIndex()
  const existing = index.find((a) => a.mid === mid)
  const entry: IndexEntry = { mid, name, addedAt: existing?.addedAt ?? new Date().toISOString() }
  await writeIndex([...index.filter((a) => a.mid !== mid), entry])
  statusCache.set(mid, 'ok')
  return { ...entry, avatar: await avatarDataUrl(mid), status: 'ok' }
}
