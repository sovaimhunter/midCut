import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  CheckCircle2,
  ClipboardCopy,
  ExternalLink,
  Film,
  ImageOff,
  ImageUp,
  Loader2,
  Plus,
  RotateCcw,
  Send,
  TriangleAlert,
  X
} from 'lucide-react'
import {
  mediaUrl,
  WS_FILES,
  type BiliAccount,
  type BiliCategory,
  type Project,
  type UploadDraft,
  type UploadPrep
} from '@shared/types'
import { DEFAULT_TID, splitTags, UPLOAD_LIMITS, validateDraft } from '@shared/upload'
import { AccountAvatar } from '@renderer/components/AccountAvatar'
import { ErrorNotice } from '@renderer/components/ErrorNotice'
import { LoginDialog } from '@renderer/components/LoginDialog'
import { Button } from '@renderer/components/ui/button'
import { Dialog } from '@renderer/components/ui/dialog'
import { Input } from '@renderer/components/ui/input'
import { Progress } from '@renderer/components/ui/progress'
import { formatBytes } from '@renderer/lib/format'
import { previewUrl } from '@renderer/lib/media'
import { cn } from '@renderer/lib/utils'
import { useAccounts } from '@renderer/stores/accounts'

const SAVE_DELAY_MS = 600

// ---------- 小工具 ----------

function charCount(s: string): number {
  return [...s].length
}

/** 秒级时间戳 ↔ <input type="datetime-local"> 的本地时间字符串 */
function toLocalInput(sec: number): string {
  const d = new Date(sec * 1000)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

function fromLocalInput(s: string): number | undefined {
  const t = new Date(s).getTime()
  return Number.isNaN(t) ? undefined : Math.floor(t / 1000)
}

/** 打开定时发布时的默认时间：明天这个时候，取整点 */
function defaultDtime(): number {
  const d = new Date(Date.now() + 86400_000)
  d.setMinutes(0, 0, 0)
  return Math.floor(d.getTime() / 1000)
}

function initialDraft(p: Project, prep: UploadPrep, accounts: BiliAccount[]): UploadDraft {
  if (p.upload) return p.upload
  const last = prep.prefs.lastAccount
  return {
    accountMid: accounts.some((a) => a.mid === last) ? last : accounts[0]?.mid,
    title: '',
    tid: prep.prefs.lastTid ?? DEFAULT_TID,
    tags: prep.prefs.lastTags ?? [],
    desc: '',
    copyright: 2
  }
}

// ---------- 表单部件 ----------

function Field({
  label,
  error,
  aside,
  children
}: {
  label: string
  error?: string
  aside?: ReactNode
  children: ReactNode
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-medium">{label}</span>
        {aside && <span className="text-xs text-muted-foreground">{aside}</span>}
      </div>
      {children}
      {error && <span className="text-xs text-destructive">{error}</span>}
    </div>
  )
}

function Counter({ value, max }: { value: string; max: number }): React.JSX.Element {
  const n = charCount(value)
  return <span className={cn(n > max && 'text-destructive')}>{`${n}/${max}`}</span>
}

function AccountBar({
  accounts,
  selected,
  onSelect,
  onAdd
}: {
  accounts: BiliAccount[]
  selected?: number
  onSelect(mid: number): void
  onAdd(): void
}): React.JSX.Element {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {accounts.map((a) => (
        <button
          key={a.mid}
          type="button"
          onClick={() => onSelect(a.mid)}
          title={a.status === 'expired' ? `${a.name}（登录已过期）` : a.name}
          className={cn(
            'flex items-center gap-2 rounded-full border py-1 pr-3 pl-1 text-sm transition-colors',
            selected === a.mid
              ? 'border-primary bg-accent font-medium'
              : 'text-muted-foreground hover:bg-accent/60'
          )}
        >
          <span className="relative">
            <AccountAvatar account={a} className="size-7" />
            {a.status === 'expired' && (
              <span className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-background bg-destructive" />
            )}
          </span>
          <span className="max-w-32 truncate">{a.name}</span>
        </button>
      ))}
      <Button type="button" variant="outline" size="sm" className="rounded-full" onClick={onAdd}>
        <Plus />
        {accounts.length === 0 ? '扫码登录 B 站账号' : '添加账号'}
      </Button>
    </div>
  )
}

function TagsInput({
  tags,
  onChange
}: {
  tags: string[]
  onChange(tags: string[]): void
}): React.JSX.Element {
  const [text, setText] = useState('')
  const commit = (): void => {
    const added = splitTags(text).filter((t) => !tags.includes(t))
    if (added.length) onChange([...tags, ...added])
    setText('')
  }
  return (
    <div className="flex min-h-9 flex-wrap items-center gap-1.5 rounded-md border border-input px-2 py-1.5 focus-within:ring-[3px] focus-within:ring-ring/50">
      {tags.map((t) => (
        <span
          key={t}
          className={cn(
            'flex items-center gap-1 rounded bg-secondary px-2 py-0.5 text-sm',
            charCount(t) > UPLOAD_LIMITS.tagLength && 'text-destructive'
          )}
        >
          {t}
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground"
            onClick={() => onChange(tags.filter((x) => x !== t))}
            aria-label={`删除标签 ${t}`}
          >
            <X className="size-3" />
          </button>
        </span>
      ))}
      <input
        value={text}
        onChange={(e) => {
          // 输入逗号就立刻成一个标签
          if (/[,，、]/.test(e.target.value)) {
            const added = splitTags(e.target.value).filter((t) => !tags.includes(t))
            if (added.length) onChange([...tags, ...added])
            setText('')
          } else setText(e.target.value)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault()
            commit()
          } else if (e.key === 'Backspace' && !text && tags.length) {
            onChange(tags.slice(0, -1))
          }
        }}
        onBlur={commit}
        placeholder={tags.length ? '' : '输入标签，按回车添加'}
        className="min-w-24 flex-1 bg-transparent text-sm outline-none select-text placeholder:text-muted-foreground"
      />
    </div>
  )
}

function CategorySelect({
  categories,
  value,
  onChange
}: {
  categories: BiliCategory[]
  value?: number
  onChange(tid: number): void
}): React.JSX.Element {
  const known = categories.some((c) => c.children.some((x) => x.id === value))
  return (
    <select
      value={value ?? ''}
      onChange={(e) => onChange(Number(e.target.value))}
      className="h-9 rounded-md border border-input bg-transparent px-2 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      {value === undefined && <option value="">选择分区</option>}
      {value !== undefined && !known && <option value={value}>分区 {value}</option>}
      {categories.map((c) => (
        <optgroup key={c.id} label={c.name}>
          {c.children.map((x) => (
            <option key={x.id} value={x.id} title={x.desc}>
              {c.name} › {x.name}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  )
}

function FramePickerDialog({
  project,
  open,
  onClose,
  onPicked
}: {
  project: Project
  open: boolean
  onClose(): void
  onPicked(): void
}): React.JSX.Element {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const src = previewUrl(project)

  const capture = async (): Promise<void> => {
    if (!videoRef.current) return
    setBusy(true)
    setError(null)
    try {
      await window.api.upload.captureCover(project.id, videoRef.current.currentTime)
      onPicked()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onClose={onClose} title="从视频截取封面" className="max-w-3xl">
      <div className="flex flex-col gap-3">
        {src ? (
          <video
            ref={videoRef}
            src={src}
            controls
            preload="metadata"
            className="aspect-video w-full rounded-lg bg-black"
          />
        ) : (
          <p className="text-sm text-muted-foreground">
            预览视频还没生成，先在「素材」这一步下载完成。
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          拖到想要的画面后暂停，再点「用这一帧」。会从原片截取，画质比预览清楚。
        </p>
        {error && <p className="text-sm text-destructive">截取失败：{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button onClick={capture} disabled={busy || !src}>
            {busy && <Loader2 className="animate-spin" />}
            用这一帧
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

function CoverPanel({
  project: p,
  draft,
  onChange,
  disabled
}: {
  project: Project
  draft: UploadDraft
  onChange(cover: string | undefined): void
  disabled: boolean
}): React.JSX.Element {
  // 封面文件路径不变、内容会变，用版本号让 <img> 重新加载
  const [version, setVersion] = useState(() => Date.now())
  const [picking, setPicking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)

  const rel = draft.cover ?? (p.source.hasCover ? WS_FILES.cover : undefined)
  const src = rel ? mediaUrl(p.id, rel, version) : undefined

  const applyCustomCover = (): void => {
    onChange(WS_FILES.uploadCover)
    setVersion(Date.now())
  }

  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium">封面</span>
      <div className="relative aspect-video overflow-hidden rounded-lg border bg-muted">
        {src && failed !== src ? (
          <img
            src={src}
            alt="封面"
            className="size-full object-cover"
            draggable={false}
            onError={() => setFailed(src)}
          />
        ) : (
          <div className="flex size-full flex-col items-center justify-center gap-1 text-xs text-muted-foreground">
            <ImageOff className="size-5" />
            没有封面，B 站会自动从视频里选一帧
          </div>
        )}
        {busy && (
          <div className="absolute inset-0 flex items-center justify-center bg-background/60">
            <Loader2 className="animate-spin" />
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled || busy}
          onClick={async () => {
            setBusy(true)
            try {
              if (await window.api.upload.chooseCover(p.id)) applyCustomCover()
            } finally {
              setBusy(false)
            }
          }}
        >
          <ImageUp />
          换图片
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled || busy || !p.source.hasPreview}
          title={p.source.hasPreview ? undefined : '预览视频还没生成'}
          onClick={() => setPicking(true)}
        >
          <Film />
          从视频截取
        </Button>
        {draft.cover && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={disabled || busy}
            onClick={() => onChange(undefined)}
          >
            <RotateCcw />
            用原封面
          </Button>
        )}
      </div>
      <FramePickerDialog
        project={p}
        open={picking}
        onClose={() => setPicking(false)}
        onPicked={applyCustomCover}
      />
    </div>
  )
}

// ---------- 投稿状态 ----------

function SuccessPanel({ project: p }: { project: Project }): React.JSX.Element {
  const dtime = p.upload?.dtime
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-success/40 bg-success/5 p-5">
      <div className="flex items-center gap-2">
        <CheckCircle2 className="size-5 text-success" />
        <span className="font-medium">投稿成功</span>
        {p.bvid && <span className="font-mono text-sm select-text">{p.bvid}</span>}
      </div>
      <p className="text-sm text-muted-foreground">
        稿件要通过 B 站审核后才会公开
        {dtime ? `，审核通过后将在 ${new Date(dtime * 1000).toLocaleString('zh-CN')} 发布` : ''}。
        {!p.bvid && p.steps.upload.message ? ` ${p.steps.upload.message}` : ''}
      </p>
      <div className="flex flex-wrap gap-2">
        {p.bvid && (
          <LinkButton href={`https://www.bilibili.com/video/${p.bvid}`}>打开稿件</LinkButton>
        )}
        <LinkButton href="https://member.bilibili.com/platform/upload-manager/article">
          创作中心稿件管理
        </LinkButton>
      </div>
    </div>
  )
}

/** 用系统浏览器打开的外链，样式和小号描边按钮一致 */
function LinkButton({ href, children }: { href: string; children: ReactNode }): React.JSX.Element {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex h-8 items-center gap-1.5 rounded-md border bg-background px-3 text-sm font-medium hover:bg-accent"
    >
      <ExternalLink className="size-4" />
      {children}
    </a>
  )
}

// ---------- 主体 ----------

export function UploadStep({ project: p }: { project: Project }): React.JSX.Element {
  const accounts = useAccounts((s) => s.accounts)
  const accountsLoaded = useAccounts((s) => s.loaded)
  const refreshAccounts = useAccounts((s) => s.refresh)

  const [prep, setPrep] = useState<UploadPrep | null>(null)
  const [draft, setDraft] = useState<UploadDraft | null>(null)
  const [categories, setCategories] = useState<BiliCategory[]>([])
  const [showErrors, setShowErrors] = useState(false)
  const [loggingIn, setLoggingIn] = useState(false)
  const [confirmAgain, setConfirmAgain] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const s = p.steps.upload
  const active = s.status === 'queued' || s.status === 'running'
  const exportStatus = p.steps.export.status

  // 账号列表：先读本地的马上显示，再联网检查登录是否还有效
  useEffect(() => {
    void refreshAccounts(false).then(() => refreshAccounts(true))
  }, [refreshAccounts])

  // 成片是否存在；导出状态变了就重新查
  useEffect(() => {
    let alive = true
    void window.api.upload.prepare(p.id).then((r) => alive && setPrep(r))
    return () => {
      alive = false
    }
  }, [p.id, exportStatus])

  // 草稿：两边都加载好以后初始化一次，之后以页面上的为准
  const ready = prep !== null && accountsLoaded
  const [initialized, setInitialized] = useState(false)
  if (ready && !initialized) {
    setInitialized(true)
    setDraft(initialDraft(p, prep, accounts))
  }

  // 还没选账号、账号列表里又有了（比如刚扫码登录）：自动选上
  const firstMid = accounts[0]?.mid
  if (draft && draft.accountMid === undefined && firstMid !== undefined) {
    setDraft({ ...draft, accountMid: firstMid })
  }

  // 防抖保存草稿
  const pendingSave = useRef<{ timer: ReturnType<typeof setTimeout>; draft: UploadDraft } | null>(
    null
  )
  const flushSave = useCallback(async () => {
    const pending = pendingSave.current
    if (!pending) return
    clearTimeout(pending.timer)
    pendingSave.current = null
    await window.api.upload.saveDraft(p.id, pending.draft)
  }, [p.id])

  // 草稿一变就排一次保存。刚从 project.json 读出来的那一份不用再写回去
  const skipFirstSave = useRef(Boolean(p.upload))
  useEffect(() => {
    if (!draft) return
    if (skipFirstSave.current) {
      skipFirstSave.current = false
      return
    }
    if (pendingSave.current) clearTimeout(pendingSave.current.timer)
    pendingSave.current = { draft, timer: setTimeout(() => void flushSave(), SAVE_DELAY_MS) }
  }, [draft, flushSave])

  // 离开页面时把没保存的写完
  useEffect(() => () => void flushSave(), [flushSave])

  // 分区列表跟着账号走
  const accountMid = draft?.accountMid
  useEffect(() => {
    let alive = true
    void window.api.upload.categories(accountMid).then((c) => alive && setCategories(c))
    return () => {
      alive = false
    }
  }, [accountMid])

  if (!draft || !prep) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="animate-spin text-muted-foreground" />
      </div>
    )
  }

  const set = (patch: Partial<UploadDraft>): void => setDraft({ ...draft, ...patch })
  const errors = validateDraft(draft)
  const shown = showErrors ? errors : {}
  const account = accounts.find((a) => a.mid === draft.accountMid)
  const accountMissing = draft.accountMid !== undefined && accountsLoaded && !account
  const canSubmit = prep.finalExists && !active && !submitting

  const submit = async (force = false): Promise<void> => {
    setShowErrors(true)
    if (Object.keys(errors).length > 0 || accountMissing) return
    if (p.bvid && !force) {
      setConfirmAgain(true)
      return
    }
    setSubmitting(true)
    try {
      // 先把最新的草稿写进 project.json，主进程按它上传
      if (pendingSave.current) await flushSave()
      else await window.api.upload.saveDraft(p.id, draft)
      await window.api.upload.start(p.id)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6 p-6">
      {/* 账号 */}
      <section className="flex flex-col gap-2">
        <h3 className="font-medium">投稿账号</h3>
        <AccountBar
          accounts={accounts}
          selected={draft.accountMid}
          onSelect={(mid) => set({ accountMid: mid })}
          onAdd={() => setLoggingIn(true)}
        />
        {account?.status === 'expired' && (
          <p className="flex items-center gap-1.5 text-sm text-destructive">
            <TriangleAlert className="size-4" />「{account.name}」的登录已过期，
            <button className="underline underline-offset-2" onClick={() => setLoggingIn(true)}>
              重新扫码
            </button>
          </p>
        )}
        {(shown.account || accountMissing) && (
          <p className="text-sm text-destructive">
            {accountMissing ? '之前选的账号已被删除，请重新选择' : shown.account}
          </p>
        )}
      </section>

      {/* 成片 */}
      <section
        className={cn(
          'flex items-start gap-2 rounded-lg border p-3 text-sm',
          !prep.finalExists && 'border-amber-500/40 bg-amber-500/5'
        )}
      >
        {prep.finalExists ? (
          <>
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
            <div className="flex flex-col gap-0.5">
              <span>
                成片 {WS_FILES.final}
                {prep.finalSize ? ` · ${formatBytes(prep.finalSize)}` : ''}
              </span>
              {exportStatus === 'stale' && (
                <span className="text-amber-600">
                  剪辑或字幕在导出后改过，这个成片不是最新的，建议先重新导出
                </span>
              )}
            </div>
          </>
        ) : (
          <>
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-500" />
            <span>还没有成片。先在「导出」这一步生成成片，然后再来投稿；表单可以先填好。</span>
          </>
        )}
      </section>

      {/* 表单 */}
      <fieldset disabled={active} className="grid grid-cols-[1fr_17rem] gap-6 disabled:opacity-70">
        <div className="flex flex-col gap-4">
          <Field
            label="标题"
            error={shown.title}
            aside={<Counter value={draft.title} max={UPLOAD_LIMITS.title} />}
          >
            <Input
              value={draft.title}
              onChange={(e) => set({ title: e.target.value })}
              placeholder="给 B 站观众看的中文标题"
            />
            <span className="flex items-start gap-1 text-xs text-muted-foreground">
              <span className="shrink-0">原标题：</span>
              <span className="min-w-0 select-text">{p.title}</span>
              <button
                type="button"
                className="ml-1 shrink-0 hover:text-foreground"
                title="复制原标题"
                onClick={() => void navigator.clipboard.writeText(p.title)}
              >
                <ClipboardCopy className="size-3.5" />
              </button>
            </span>
          </Field>

          <Field label="类型">
            <div className="flex gap-4 text-sm">
              {(
                [
                  [2, '转载'],
                  [1, '自制']
                ] as const
              ).map(([v, label]) => (
                <label key={v} className="flex items-center gap-1.5">
                  <input
                    type="radio"
                    name="copyright"
                    checked={draft.copyright === v}
                    onChange={() => set({ copyright: v })}
                  />
                  {label}
                </label>
              ))}
            </div>
          </Field>

          {draft.copyright === 2 && (
            <Field
              label="转载来源"
              error={shown.source}
              aside={<Counter value={draft.source ?? p.url} max={UPLOAD_LIMITS.source} />}
            >
              <Input
                value={draft.source ?? p.url}
                onChange={(e) => set({ source: e.target.value })}
                placeholder={p.url}
              />
            </Field>
          )}

          <Field label="分区" error={shown.tid}>
            <CategorySelect
              categories={categories}
              value={draft.tid}
              onChange={(tid) => set({ tid })}
            />
          </Field>

          <Field
            label="标签"
            error={shown.tags}
            aside={`${draft.tags.length}/${UPLOAD_LIMITS.tagCount}`}
          >
            <TagsInput tags={draft.tags} onChange={(tags) => set({ tags })} />
          </Field>

          <Field
            label="简介"
            error={shown.desc}
            aside={<Counter value={draft.desc} max={UPLOAD_LIMITS.desc} />}
          >
            <textarea
              value={draft.desc}
              onChange={(e) => set({ desc: e.target.value })}
              rows={5}
              placeholder="可以写上原视频作者、比赛信息等"
              className="w-full resize-y rounded-md border border-input bg-transparent px-3 py-2 text-sm outline-none select-text placeholder:text-muted-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
            />
          </Field>

          <Field label="定时发布" error={shown.dtime}>
            <div className="flex items-center gap-3 text-sm">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={draft.dtime !== undefined}
                  onChange={(e) => set({ dtime: e.target.checked ? defaultDtime() : undefined })}
                />
                {draft.dtime === undefined ? '关闭（审核通过后立即发布）' : '在指定时间发布'}
              </label>
              {draft.dtime !== undefined && (
                <Input
                  type="datetime-local"
                  className="w-auto"
                  value={toLocalInput(draft.dtime)}
                  onChange={(e) => {
                    const t = fromLocalInput(e.target.value)
                    if (t !== undefined) set({ dtime: t })
                  }}
                />
              )}
            </div>
            {draft.dtime !== undefined && (
              <span className="text-xs text-muted-foreground">可选 2 小时后到 15 天内的时间</span>
            )}
          </Field>
        </div>

        <CoverPanel
          project={p}
          draft={draft}
          onChange={(cover) => set({ cover })}
          disabled={active}
        />
      </fieldset>

      {/* 投稿 */}
      <section className="flex flex-col gap-3 border-t pt-5">
        {active ? (
          <div className="flex flex-col gap-2">
            <Progress value={s.progress} indeterminate={!s.progress} />
            <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <Loader2 className="size-3.5 animate-spin" />
                {s.message ?? '上传中'}
              </span>
              <Button size="sm" variant="outline" onClick={() => window.api.upload.cancel(p.id)}>
                取消上传
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-end gap-3">
            {showErrors && Object.keys(errors).length > 0 && (
              <span className="text-sm text-destructive">
                还有 {Object.keys(errors).length} 项没填好
              </span>
            )}
            {s.status === 'idle' && s.message && (
              <span className="text-sm text-muted-foreground">{s.message}</span>
            )}
            <Button onClick={() => void submit()} disabled={!canSubmit}>
              {submitting ? <Loader2 className="animate-spin" /> : <Send />}
              {s.status === 'error' ? '重新投稿' : p.bvid ? '再次投稿' : '投稿'}
            </Button>
          </div>
        )}

        {s.status === 'error' && s.error && (
          <ErrorNotice
            error={s.error}
            actions={
              s.error.code === 'biliup.login' && (
                <Button size="sm" variant="outline" onClick={() => setLoggingIn(true)}>
                  重新扫码
                </Button>
              )
            }
          />
        )}

        {s.status === 'done' && <SuccessPanel project={p} />}
      </section>

      <LoginDialog
        open={loggingIn}
        onClose={() => setLoggingIn(false)}
        onDone={(a) => set({ accountMid: a.mid })}
      />

      <Dialog open={confirmAgain} onClose={() => setConfirmAgain(false)} title="再次投稿？">
        <p className="text-sm">
          这个视频已经投稿过（{p.bvid}）。再投一次会在 B 站生成一个新的稿件，而不是更新原来那个。
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirmAgain(false)}>
            取消
          </Button>
          <Button
            onClick={() => {
              setConfirmAgain(false)
              void submit(true)
            }}
          >
            仍然投稿
          </Button>
        </div>
      </Dialog>
    </div>
  )
}
