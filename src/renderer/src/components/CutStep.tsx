import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import {
  Check,
  Crosshair,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Scissors,
  Trash2,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import {
  cutAt,
  cutLabel,
  finalDuration,
  MIN_CUT,
  newCutId,
  normalizeCuts,
  totalCut
} from '@shared/cuts'
import type { AppError, Cut, Peaks, Project } from '@shared/types'
import { Button } from '@renderer/components/ui/button'
import { CutTimeline } from '@renderer/components/CutTimeline'
import { ErrorNotice } from '@renderer/components/ErrorNotice'
import { formatDuration } from '@renderer/lib/format'
import { previewUrl } from '@renderer/lib/media'
import { formatTime, parseTime } from '@renderer/lib/time'
import { cn } from '@renderer/lib/utils'

/** 本地改动多久之后保存 */
const SAVE_DELAY = 300
/** 新增区间的默认长度（秒） */
const DEFAULT_CUT_LEN = 5

function sameCuts(a: Cut[], b: Cut[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (c, i) =>
        c.id === b[i].id && c.start === b[i].start && c.end === b[i].end && c.origin === b[i].origin
    )
  )
}

/** 焦点在输入框（或滑块）里时，按键交给它自己处理 */
function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null
  if (!t) return false
  if (t instanceof HTMLInputElement) return t.type !== 'checkbox'
  return t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable
}

/** video 元素存在 state 里（作为 effect 的依赖），改播放位置统一走这里 */
function setVideoTime(video: HTMLVideoElement, t: number): void {
  video.currentTime = t
}

// ---------- 时间输入框 ----------

function TimeInput({
  value,
  onCommit,
  label
}: {
  value: number
  onCommit(v: number): void
  label: string
}): React.JSX.Element {
  const [draft, setDraft] = useState<string | null>(null)
  const invalid = draft !== null && parseTime(draft) === null
  const commit = (): void => {
    if (draft === null) return
    const v = parseTime(draft)
    if (v !== null && Math.abs(v - value) >= 0.05) onCommit(v)
    setDraft(null)
  }
  return (
    <input
      aria-label={label}
      value={draft ?? formatTime(value)}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        else if (e.key === 'Escape') {
          setDraft(null)
          e.currentTarget.blur()
        }
      }}
      className={cn(
        'h-7 w-[5.5rem] rounded-md border bg-transparent px-2 font-mono text-xs tabular-nums outline-none select-text focus-visible:ring-[3px] focus-visible:ring-ring/50',
        invalid && 'border-destructive'
      )}
    />
  )
}

// ---------- SponsorBlock 状态 ----------

function SponsorBlockBar({
  project: p,
  busy,
  onFetch
}: {
  project: Project
  busy: boolean
  onFetch(): void
}): React.JSX.Element {
  const sb = p.sponsorBlock
  let text: string
  let tone = 'text-muted-foreground'
  if (busy) text = '正在查询 SponsorBlock…'
  else if (!sb) text = '还没有查询 SponsorBlock'
  else if (sb.error) {
    text = sb.error
    tone = 'text-amber-600 dark:text-amber-500'
  } else if (sb.found === 0) text = 'SponsorBlock 上还没有人标过这个视频的广告段'
  else text = `已从 SponsorBlock 预填 ${sb.found} 段广告，请确认位置是否准确`

  return (
    <div className="flex items-center gap-2 text-xs">
      {busy && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
      <span className={tone}>{text}</span>
      {!busy && (
        <button
          className="inline-flex items-center gap-1 text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          onClick={onFetch}
          title="重新查询；之前预填的 SponsorBlock 区间会按最新结果替换，手动添加的不受影响"
        >
          <RefreshCw className="size-3" />
          {sb ? '重新查询' : '查询'}
        </button>
      )}
    </div>
  )
}

// ---------- 主体 ----------

export function CutStep({ project: p }: { project: Project }): React.JSX.Element {
  const src = previewUrl(p)
  if (!src) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-sm text-muted-foreground">
        素材下载完成、预览生成好以后才能剪辑
      </div>
    )
  }
  // key：切换工作区时整体重建，本地状态不会串
  return <CutEditor key={p.id} project={p} src={src} />
}

function CutEditor({ project: p, src }: { project: Project; src: string }): React.JSX.Element {
  const id = p.id
  const [video, setVideo] = useState<HTMLVideoElement | null>(null)
  const [peaks, setPeaks] = useState<Peaks | null>(null)
  const [peaksError, setPeaksError] = useState<AppError | null>(null)
  const [mediaDuration, setMediaDuration] = useState(0)
  const duration = p.duration || mediaDuration

  const [cuts, setCutsState] = useState<Cut[]>(p.cuts)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [markIn, setMarkIn] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  /** 预览成片：播放时自动跳过删除区间 */
  const [skipCuts, setSkipCuts] = useState(true)
  /** 缩放滑块 0–1（对数刻度），0 = 铺满宽度 */
  const [zoomLevel, setZoomLevel] = useState(0)
  const [sbBusy, setSbBusy] = useState(false)
  const [completing, setCompleting] = useState(false)

  // ---------- 保存 ----------

  /** 还没保存到主进程的本地修改 */
  const pendingRef = useRef<Cut[] | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** 保存请求串成一条链，保证按顺序到达主进程 */
  const savingRef = useRef<Promise<void>>(Promise.resolve())

  const flush = useCallback((): Promise<void> => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = null
    const pending = pendingRef.current
    pendingRef.current = null
    if (pending) {
      savingRef.current = savingRef.current.then(async () => {
        try {
          const saved = await window.api.cut.setCuts(id, pending)
          // 主进程整理后的结果和本地不一致时以主进程为准；
          // 但如果保存期间用户又改了，就保留用户最新的修改
          if (!pendingRef.current) setCutsState((cur) => (sameCuts(cur, saved) ? cur : saved))
        } catch (err) {
          console.error('[cut] 保存失败', err)
        }
      })
    }
    return savingRef.current
  }, [id])

  /** 改动先在本地生效（立即整理），稍后保存 */
  const changeCuts = useCallback(
    (fn: (cur: Cut[]) => Cut[]) => {
      setCutsState((cur) => {
        const next = normalizeCuts(fn(cur), duration)
        pendingRef.current = next
        return next
      })
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => void flush(), SAVE_DELAY)
    },
    [duration, flush]
  )

  // 离开页面时把没保存的改动存掉
  useEffect(() => () => void flush(), [flush])

  // ---------- 波形 ----------

  useEffect(() => {
    let alive = true
    void window.api.cut.getPeaks(id).then((r) => {
      if (!alive) return
      if (r.ok) setPeaks(r.peaks)
      else setPeaksError(r.error)
    })
    return () => {
      alive = false
    }
  }, [id])

  // ---------- SponsorBlock ----------

  const fetchSponsorBlock = useCallback(async (): Promise<void> => {
    setSbBusy(true)
    try {
      await flush()
      const r = await window.api.cut.fetchSponsorBlock(id)
      setCutsState(r.project.cuts)
    } finally {
      setSbBusy(false)
    }
  }, [flush, id])

  // 第一次进入剪辑页：自动查一次 SponsorBlock 预填广告段
  const autoFetched = useRef(false)
  useEffect(() => {
    if (p.sponsorBlock || autoFetched.current) return
    autoFetched.current = true
    void fetchSponsorBlock()
  }, [p.sponsorBlock, fetchSponsorBlock])

  // ---------- 播放 ----------

  const seek = useCallback(
    (t: number) => {
      if (!video) return
      setVideoTime(video, Math.min(Math.max(0, t), duration || Infinity))
      setTime(video.currentTime)
    },
    [video, duration]
  )

  const togglePlay = useCallback(() => {
    if (!video) return
    if (video.paused) void video.play()
    else video.pause()
  }, [video])

  // 播放中逐帧检查：更新时间显示；「预览成片」时跳过删除区间
  const onFrame = useEffectEvent(() => {
    if (!video) return
    const t = video.currentTime
    if (skipCuts && !video.paused) {
      const c = cutAt(cuts, t)
      if (c) {
        setVideoTime(video, c.end)
        return
      }
    }
    setTime(t)
  })
  useEffect(() => {
    if (!video || !playing) return
    let raf = 0
    const loop = (): void => {
      onFrame()
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [video, playing])

  useEffect(() => {
    if (!video) return
    const sync = (): void => {
      setPlaying(!video.paused)
      setTime(video.currentTime)
    }
    const onMeta = (): void => setMediaDuration(video.duration || 0)
    const events = ['play', 'pause', 'ended', 'seeked'] as const
    events.forEach((e) => video.addEventListener(e, sync))
    video.addEventListener('loadedmetadata', onMeta)
    if (video.readyState >= 1) onMeta()
    return () => {
      events.forEach((e) => video.removeEventListener(e, sync))
      video.removeEventListener('loadedmetadata', onMeta)
    }
  }, [video])

  // ---------- 编辑操作 ----------

  const addCutAt = useCallback(
    (start: number, end: number, select = true) => {
      const c: Cut = { id: newCutId(), start, end, origin: 'manual' }
      changeCuts((cur) => [...cur, c])
      if (select) setSelectedId(c.id)
    },
    [changeCuts]
  )

  const updateCut = useCallback(
    (cid: string, patch: Partial<Pick<Cut, 'start' | 'end'>>) => {
      // 手动改过的 SponsorBlock 区间就算手动的了，重新查询时不会被覆盖
      changeCuts((cur) => cur.map((c) => (c.id === cid ? { ...c, ...patch, origin: 'manual' } : c)))
    },
    [changeCuts]
  )

  const removeCut = useCallback(
    (cid: string) => {
      changeCuts((cur) => cur.filter((c) => c.id !== cid))
      setSelectedId((s) => (s === cid ? null : s))
    },
    [changeCuts]
  )

  /** 按 I 标起点、按 O 标终点：两次按键之间的部分成为删除区间 */
  const markOut = useCallback(() => {
    if (markIn === null || !video) return
    const t = video.currentTime
    if (Math.abs(t - markIn) >= MIN_CUT) addCutAt(Math.min(markIn, t), Math.max(markIn, t))
    setMarkIn(null)
  }, [markIn, video, addCutAt])

  const addCutAtPlayhead = (): void => {
    const start = video?.currentTime ?? 0
    const end = Math.min(start + DEFAULT_CUT_LEN, duration || start + DEFAULT_CUT_LEN)
    if (end - start >= MIN_CUT) addCutAt(start, end)
  }

  const selectCut = useCallback(
    (cid: string, jump: boolean) => {
      setSelectedId(cid)
      const c = cuts.find((x) => x.id === cid)
      if (c && jump) seek(c.start)
    },
    [cuts, seek]
  )

  // ---------- 快捷键 ----------

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey) return
    const step = e.shiftKey ? 5 : 1
    // 刚点过的按钮 / 复选框还带着焦点，空格会再「点」它一次；先让它失焦
    if (e.key === ' ' && e.target instanceof HTMLElement && e.target !== document.body) {
      e.target.blur()
    }
    switch (e.key) {
      case ' ':
        togglePlay()
        break
      case 'ArrowLeft':
        seek((video?.currentTime ?? 0) - step)
        break
      case 'ArrowRight':
        seek((video?.currentTime ?? 0) + step)
        break
      case 'i':
      case 'I':
        if (video) setMarkIn(video.currentTime)
        break
      case 'o':
      case 'O':
        markOut()
        break
      case 'Escape':
        setMarkIn(null)
        setSelectedId(null)
        break
      case 'Delete':
      case 'Backspace':
        if (selectedId) removeCut(selectedId)
        break
      default:
        return
    }
    e.preventDefault()
  })
  useEffect(() => {
    const h = (e: KeyboardEvent): void => onKey(e)
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])

  // ---------- 完成 ----------

  const complete = async (): Promise<void> => {
    setCompleting(true)
    try {
      await flush()
      await window.api.cut.complete(id)
    } finally {
      setCompleting(false)
    }
  }

  const removed = totalCut(cuts)
  const finalLen = finalDuration(duration, cuts)
  const inCut = cutAt(cuts, time)
  const done = p.steps.cut.status === 'done'

  return (
    <div className="flex h-full flex-col">
      {/* 视频预览 */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center bg-black">
        <video
          ref={setVideo}
          src={src}
          preload="auto"
          className="max-h-full max-w-full"
          onClick={togglePlay}
        />
        {inCut && (
          <span className="pointer-events-none absolute top-3 left-3 rounded bg-red-500/90 px-2 py-0.5 text-xs text-white">
            此处将被删除
          </span>
        )}
      </div>

      <div className="shrink-0 border-t">
        {/* 播放控制 */}
        <div className="flex flex-wrap items-center gap-2 px-4 pt-3">
          <Button size="icon" variant="outline" onClick={togglePlay} aria-label="播放/暂停">
            {playing ? <Pause /> : <Play />}
          </Button>
          <span className="font-mono text-xs tabular-nums">
            {formatTime(time)}{' '}
            <span className="text-muted-foreground">/ {formatTime(duration)}</span>
          </span>
          <label className="ml-2 flex items-center gap-1.5 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={skipCuts}
              onChange={(e) => setSkipCuts(e.target.checked)}
            />
            播放时跳过删除区间（预览成片）
          </label>
          <div className="ml-auto flex items-center gap-1.5">
            <Button
              size="sm"
              variant={markIn !== null ? 'secondary' : 'outline'}
              onClick={() => video && setMarkIn(video.currentTime)}
              title="快捷键 I"
            >
              <Crosshair />
              {markIn !== null ? `起点 ${formatTime(markIn)}` : '标记起点 (I)'}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={markOut}
              disabled={markIn === null}
              title="快捷键 O：从起点删到当前位置"
            >
              <Scissors />
              删到这里 (O)
            </Button>
            <span className="mx-1 h-5 w-px bg-border" />
            <ZoomOut className="size-4 text-muted-foreground" />
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={zoomLevel}
              onChange={(e) => setZoomLevel(Number(e.target.value))}
              className="w-24"
              aria-label="缩放时间轴"
            />
            <ZoomIn className="size-4 text-muted-foreground" />
          </div>
        </div>

        {/* 波形时间轴 */}
        <div className="px-4 pt-2">
          {peaks ? (
            <CutTimeline
              media={video}
              peaks={peaks}
              duration={duration}
              cuts={cuts}
              selectedId={selectedId}
              markIn={markIn}
              zoom={zoomLevel}
              onCreate={(s, e) => addCutAt(s, e)}
              onUpdate={(cid, s, e) => updateCut(cid, { start: s, end: e })}
              onSelect={(cid) => selectCut(cid, false)}
            />
          ) : peaksError ? (
            <ErrorNotice error={peaksError} />
          ) : (
            <div className="flex h-[90px] items-center justify-center gap-2 rounded-md bg-muted/50 text-xs text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              正在生成波形…
            </div>
          )}
          <p className="mt-1 text-[11px] text-muted-foreground">
            在波形上拖动新建删除区间；拖动色块边缘调整起止，拖动中间整体平移。空格 播放/暂停，← →
            前后 1 秒（Shift 5 秒），Delete 删掉选中的区间
          </p>
        </div>

        {/* 删除区间列表 */}
        <div className="flex flex-col gap-2 px-4 py-3">
          <div className="flex items-center justify-between gap-4">
            <SponsorBlockBar project={p} busy={sbBusy} onFetch={() => void fetchSponsorBlock()} />
            <span className="shrink-0 text-xs text-muted-foreground">
              原片 {formatDuration(duration)}
              {cuts.length > 0 && ` · 删除 ${cuts.length} 段共 ${formatTime(removed)}`} · 成片{' '}
              <span className="font-medium text-foreground">{formatDuration(finalLen)}</span>
            </span>
          </div>

          <div className="max-h-44 overflow-y-auto rounded-md border">
            {cuts.length === 0 ? (
              <p className="px-3 py-4 text-center text-xs text-muted-foreground">
                没有删除区间，成片就是完整的原片
              </p>
            ) : (
              <ul className="divide-y">
                {cuts.map((c, i) => (
                  <li
                    key={c.id}
                    onClick={() => setSelectedId(c.id)}
                    className={cn(
                      'flex items-center gap-2 px-3 py-1.5 text-xs',
                      c.id === selectedId && 'bg-accent'
                    )}
                  >
                    <span
                      className={cn(
                        'size-2.5 shrink-0 rounded-sm',
                        c.origin === 'sponsorblock' ? 'bg-amber-500' : 'bg-red-500'
                      )}
                    />
                    <span className="w-5 text-muted-foreground tabular-nums">{i + 1}</span>
                    <TimeInput
                      label="开始时间"
                      value={c.start}
                      onCommit={(v) => updateCut(c.id, { start: v })}
                    />
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-6"
                      title="用当前播放位置作为开始"
                      onClick={() => updateCut(c.id, { start: video?.currentTime ?? c.start })}
                    >
                      <Crosshair className="size-3.5" />
                    </Button>
                    <span className="text-muted-foreground">–</span>
                    <TimeInput
                      label="结束时间"
                      value={c.end}
                      onCommit={(v) => updateCut(c.id, { end: v })}
                    />
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-6"
                      title="用当前播放位置作为结束"
                      onClick={() => updateCut(c.id, { end: video?.currentTime ?? c.end })}
                    >
                      <Crosshair className="size-3.5" />
                    </Button>
                    <span className="w-14 text-muted-foreground tabular-nums">
                      {(c.end - c.start).toFixed(1)} 秒
                    </span>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">
                      {cutLabel(c)}
                    </span>
                    <Button size="sm" variant="ghost" onClick={() => selectCut(c.id, true)}>
                      跳到
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={(e) => {
                        e.stopPropagation()
                        removeCut(c.id)
                      }}
                    >
                      <Trash2 />
                      删掉
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={addCutAtPlayhead}>
              <Plus />
              在当前位置添加删除区间
            </Button>
            <div className="ml-auto flex items-center gap-2">
              {done && (
                <span className="flex items-center gap-1 text-xs text-success">
                  <Check className="size-3.5" />
                  剪辑已确认，之后的修改会自动保存
                </span>
              )}
              {!done && (
                <Button size="sm" onClick={() => void complete()} disabled={completing}>
                  {completing ? <Loader2 className="animate-spin" /> : <Check />}
                  {cuts.length === 0 ? '不剪，确认' : '确认剪辑'}
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
