/**
 * ⑥ 投稿（方案 §10）：表单草稿、封面、调用 biliup 上传、拿 BV 号。
 *
 * 上传进度：biliup 用 indicatif 画进度条，但只在终端里才画。所以用 macOS 自带的
 * `script` 给它分配一个伪终端，从输出里解析「已传 / 总量」。拿不到进度时界面显示不确定进度。
 *
 * 上传不能续传：应用中途退出的话，下次启动把这一步标成「上传被中断」，由用户重新点投稿。
 */
import { app, dialog, type BrowserWindow } from 'electron'
import { existsSync } from 'fs'
import { mkdir, readFile, stat } from 'fs/promises'
import { dirname, join } from 'path'
import { UploadDraftSchema, type UploadDraft } from '@shared/project'
import {
  WS_FILES,
  type AppError,
  type BiliCategory,
  type UploadPrefs,
  type UploadPrep
} from '@shared/types'
import { validateDraft } from '@shared/upload'
import { cookiePath, readLoginInfo } from './accounts'
import { FALLBACK_CATEGORIES, fetchCategories, fetchNav } from './bili'
import { toolPath } from './bin'
import { buildBiliupArgs, findBvid, lastBiliMessage, parseProgress, stripAnsi } from './biliup'
import { BILIUP_RULES, classifyError } from './errors'
import { nonEmptyFile, writeJsonAtomic } from './fsutil'
import { ProcessError, run } from './proc'
import { taskQueue, type TaskContext } from './tasks'
import { workspaces } from './workspaces'

// ---------- 跨工作区的投稿偏好 ----------

function prefsPath(): string {
  return join(app.getPath('userData'), 'upload-prefs.json')
}

export async function getPrefs(): Promise<UploadPrefs> {
  try {
    return JSON.parse(await readFile(prefsPath(), 'utf8')) as UploadPrefs
  } catch {
    return {}
  }
}

async function savePrefs(patch: UploadPrefs): Promise<void> {
  await writeJsonAtomic(prefsPath(), { ...(await getPrefs()), ...patch })
}

// ---------- 表单 ----------

export async function prepareUpload(id: string): Promise<UploadPrep> {
  const prefs = await getPrefs()
  try {
    const s = await stat(await workspaces.file(id, WS_FILES.final))
    return { finalExists: s.isFile() && s.size > 0, finalSize: s.size, prefs }
  } catch {
    return { finalExists: false, prefs }
  }
}

export async function saveDraft(id: string, draft: UploadDraft): Promise<void> {
  const parsed = UploadDraftSchema.parse(draft)
  await workspaces.update(id, (p) => {
    p.upload = parsed
  })
}

/** 分区列表按账号缓存，一次运行期间只拉一次 */
const categoryCache = new Map<number, BiliCategory[]>()

export async function getCategories(mid?: number): Promise<BiliCategory[]> {
  if (mid === undefined) return FALLBACK_CATEGORIES
  const cached = categoryCache.get(mid)
  if (cached) return cached
  const info = await readLoginInfo(mid)
  if (!info) return FALLBACK_CATEGORIES
  try {
    const list = await fetchCategories(info)
    categoryCache.set(mid, list)
    return list
  } catch {
    return FALLBACK_CATEGORIES
  }
}

// ---------- 封面 ----------

/**
 * 用 ffmpeg 把图片或视频帧转成 jpg 写到 upload/cover.jpg。
 * 宽度超过 1920 的缩小一点：B 站封面最大 5 MB，4K 截图容易超。
 */
async function writeCover(id: string, inputArgs: string[]): Promise<void> {
  const out = await workspaces.file(id, WS_FILES.uploadCover)
  await mkdir(dirname(out), { recursive: true })
  await run(toolPath('ffmpeg'), [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    ...inputArgs,
    '-frames:v',
    '1',
    '-vf',
    "scale='min(1920,iw)':-2",
    '-q:v',
    '2',
    out
  ])
}

export async function chooseCover(id: string, win: BrowserWindow | null): Promise<boolean> {
  const opts: Electron.OpenDialogOptions = {
    title: '选择封面图片',
    properties: ['openFile'],
    filters: [{ name: '图片', extensions: ['jpg', 'jpeg', 'png', 'webp'] }]
  }
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
  if (r.canceled || !r.filePaths[0]) return false
  await writeCover(id, ['-i', r.filePaths[0]])
  return true
}

export async function captureCover(id: string, seconds: number): Promise<void> {
  // 优先从原片截（画质最好）；原片不在的话用预览代理
  let video = await workspaces.file(id, WS_FILES.video)
  if (!existsSync(video)) video = await workspaces.file(id, WS_FILES.preview)
  await writeCover(id, ['-ss', Math.max(0, seconds).toFixed(3), '-i', video])
}

// ---------- 上传 ----------

async function failStep(id: string, error: AppError): Promise<void> {
  await workspaces.update(id, (p) => {
    p.steps.upload = { status: 'error', error }
  })
}

export async function startUpload(id: string): Promise<void> {
  if (taskQueue.findActive(id, 'upload')) return
  const project = await workspaces.get(id)
  if (!project) return
  const draft = project.upload

  // 提交前再校验一遍：表单上的提示可能被绕过，时间也可能在填表期间过了
  const problems = draft ? Object.values(validateDraft(draft)) : ['表单还没填']
  if (problems.length > 0) {
    await failStep(id, {
      code: 'upload.invalid',
      message: '投稿信息不完整',
      hint: problems.join('；')
    })
    return
  }
  if (!(await nonEmptyFile(await workspaces.file(id, WS_FILES.final)))) {
    await failStep(id, {
      code: 'upload.nofinal',
      message: '还没有成片',
      hint: '先在「导出」这一步生成成片'
    })
    return
  }
  if (!existsSync(cookiePath(draft!.accountMid!))) {
    await failStep(id, {
      code: 'biliup.login',
      message: '找不到这个账号的登录信息',
      hint: '重新扫码登录'
    })
    return
  }

  await workspaces.update(id, (p) => {
    p.steps.upload = { status: 'queued', message: '排队中' }
  })
  taskQueue.enqueue({
    kind: 'upload',
    title: `投稿：${project.title}`,
    workspaceId: id,
    runner: (ctx) => runUpload(id, ctx)
  })
}

export async function cancelUpload(id: string): Promise<void> {
  const task = taskQueue.findActive(id, 'upload')
  if (task) await taskQueue.cancelAndWait(task.id, 'user')
  const p = await workspaces.get(id)
  if (p && (p.steps.upload.status === 'queued' || p.steps.upload.status === 'running')) {
    await workspaces.update(id, (p) => {
      p.steps.upload = { status: 'idle', message: '已取消上传' }
    })
  }
}

/** 应用启动时调用：上次没传完的投稿标成中断（B 站上传不能续传，需要用户重新点） */
export async function markInterruptedUploads(): Promise<void> {
  for (const p of await workspaces.list()) {
    const s = p.steps.upload.status
    if (s !== 'queued' && s !== 'running') continue
    await failStep(p.id, {
      code: 'upload.interrupted',
      message: '上传被中断了',
      hint: '应用在上传过程中退出了，重新点「投稿」即可（会从头上传）'
    })
  }
}

/** biliup 失败时，把 B 站接口返回的 message 提出来（例如「标题过长」「分区不存在」） */
function classifyUploadError(err: unknown): AppError {
  const e = classifyError(err, '投稿失败', BILIUP_RULES)
  if (err instanceof ProcessError && e.code !== 'biliup.login') {
    const biliMsg = lastBiliMessage(err.result.stdout + err.result.stderr)
    if (biliMsg) return { ...e, hint: `B 站返回：${biliMsg}${e.hint ? `。${e.hint}` : ''}` }
  }
  return e
}

async function runUpload(id: string, ctx: TaskContext): Promise<void> {
  const project = await workspaces.get(id)
  if (!project?.upload) throw new Error('工作区不存在')
  const draft = project.upload

  const setStep = (patch: { progress?: number; message: string }, lazy = true): Promise<unknown> =>
    workspaces.update(
      id,
      (p) => {
        p.steps.upload = { status: 'running', ...patch }
      },
      { lazy }
    )

  await setStep({ progress: 0, message: '正在连接 B 站…' }, false)
  ctx.report({ progress: 0, message: '正在连接 B 站…' })

  // 先确认登录还有效：biliup 遇到失效的登录只会报一个笼统的「请求错误」
  const info = await readLoginInfo(draft.accountMid!)
  const nav = info ? await fetchNav(info).catch(() => null) : null
  if (!info || nav?.isLogin === false) {
    await failStep(id, {
      code: 'biliup.login',
      message: 'B 站登录已过期',
      hint: '点「重新扫码」登录这个账号后再投稿'
    })
    throw new Error('B 站登录已过期')
  }

  const coverPath = await workspaces.file(id, draft.cover ?? WS_FILES.cover)
  const args = buildBiliupArgs({
    cookie: cookiePath(draft.accountMid!),
    video: await workspaces.file(id, WS_FILES.final),
    draft,
    defaultSource: project.url,
    cover: (await nonEmptyFile(coverPath)) ? coverPath : undefined
  })

  let lastProgress = -1
  try {
    const result = await run('/usr/bin/script', ['-q', '/dev/null', toolPath('biliup'), ...args], {
      cwd: await workspaces.dir(id),
      signal: ctx.signal,
      onStdoutLine: (raw) => {
        const progress = parseProgress(stripAnsi(raw))
        if (progress === undefined) return
        // 进度变化不到 0.5% 就不广播，免得刷屏
        if (progress - lastProgress < 0.005 && progress < 1) return
        lastProgress = progress
        const message =
          progress >= 1 ? '上传完成，正在提交稿件…' : `正在上传 ${Math.floor(progress * 100)}%`
        ctx.report({ progress, message })
        void setStep({ progress, message })
      }
    })

    const bvid = findBvid(stripAnsi(result.stdout))
    await workspaces.update(id, (p) => {
      p.steps.upload = {
        status: 'done',
        message: bvid ? undefined : '已提交，但没有拿到 BV 号，请到 B 站创作中心查看'
      }
      if (bvid) p.bvid = bvid
      p.uploadedAt = new Date().toISOString()
    })
    await savePrefs({ lastAccount: draft.accountMid, lastTid: draft.tid, lastTags: draft.tags })
    ctx.report({ progress: 1, message: bvid ? `投稿成功 ${bvid}` : '投稿成功' })
  } catch (err) {
    if (ctx.signal.aborted) {
      // 用户取消：cancelUpload 负责改状态；应用退出：保持 running，下次启动标成中断
      throw err
    }
    await failStep(id, classifyUploadError(err))
    throw err
  }
}
