import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ZoomIn, ZoomOut } from 'lucide-react'
import { formatTime, round3, upperBound, type Cue } from '@shared/subtitle'
import type { Project } from '@shared/types'
import { clickRow, setTimeRange } from '@renderer/lib/subtitleActions'
import { cn } from '@renderer/lib/utils'
import { player, usePlayer } from '@renderer/stores/player'
import { useEditor } from '@renderer/stores/subtitleEditor'

const MIN_SPAN = 5
const MAX_SPAN = 600
const EDGE_PX = 6
const SNAP_PX = 6
const MIN_LEN = 0.2

type DragMode = 'start' | 'end' | 'move'
interface Drag {
  id: string
  mode: DragMode
  start: number
  end: number
}

/** 刻度间隔：保证两条刻度之间至少 70px */
function tickStep(span: number, width: number): number {
  const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600]
  const minSec = (70 / Math.max(width, 1)) * span
  return steps.find((s) => s >= minSec) ?? 600
}

/**
 * 字幕块轨道（§4.4）：拖块的边缘改起止时间，拖中间整体平移；点空白处跳转。
 * 滚轮左右平移，⌘ + 滚轮（或双指捏合）缩放。删除区间用斜纹标出来。
 */
export function CueTrack({
  cuts,
  duration
}: {
  cuts: Project['cuts']
  duration: number
}): React.JSX.Element {
  const cues = useEditor((s) => s.cues)
  const selected = useEditor((s) => s.selected)
  const ref = useRef<HTMLDivElement>(null)
  const headRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(800)
  const [span, setSpan] = useState(30)
  const [viewStart, setViewStart] = useState(0)
  const [drag, setDrag] = useState<Drag | null>(null)
  const view = useRef({ viewStart, span, width })
  useLayoutEffect(() => {
    view.current = { viewStart, span, width }
  }, [viewStart, span, width])

  const total = Math.max(duration, cues.at(-1)?.end ?? 0, 1)
  const pxPerSec = width / span
  const toX = (t: number): number => (t - viewStart) * pxPerSec
  const clampStart = (s: number, sp = span): number => Math.max(0, Math.min(s, total - sp))

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [])

  // 播放头直接改 DOM，不触发整条轨道重新渲染；播到边上时翻页
  // 只在时间变化时自动翻页；用户手动滚动轨道时不会被拉回去
  useEffect(() => {
    const place = (t: number): void => {
      const { viewStart: vs, span: sp, width: w } = view.current
      if (headRef.current) headRef.current.style.transform = `translateX(${((t - vs) / sp) * w}px)`
    }
    place(usePlayer.getState().time)
    return usePlayer.subscribe((p, prev) => {
      place(p.time)
      if (p.time === prev.time) return
      const { viewStart: vs, span: sp } = view.current
      if (p.time < vs || p.time > vs + sp * (p.playing ? 0.92 : 1)) {
        setViewStart(Math.max(0, Math.min(p.time - sp * (p.playing ? 0.08 : 0.3), total - sp)))
      }
    })
  }, [viewStart, span, width, total])

  // 原生 wheel 监听（React 的 onWheel 是 passive，不能 preventDefault）
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault()
      const { viewStart: vs, span: sp, width: w } = view.current
      if (e.ctrlKey || e.metaKey) {
        const x = e.clientX - el.getBoundingClientRect().left
        const anchor = vs + (x / w) * sp
        const next = Math.max(MIN_SPAN, Math.min(MAX_SPAN, sp * Math.exp(e.deltaY * 0.01)))
        setSpan(next)
        setViewStart(Math.max(0, anchor - (x / w) * next))
      } else {
        const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
        setViewStart((s) => Math.max(0, Math.min(s + (d / w) * sp, total - sp)))
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [total])

  const zoom = (factor: number): void => {
    const t = usePlayer.getState().time
    const next = Math.max(MIN_SPAN, Math.min(MAX_SPAN, span * factor))
    setSpan(next)
    setViewStart(clampStart(t - next / 2, next))
  }

  // 可见范围内的字幕（cues 按 start 排序；往前多看几条，防止长字幕被漏掉）
  const firstIdx = Math.max(0, upperBound(cues, viewStart) - 4)
  const lastIdx = upperBound(cues, viewStart + span)
  const visible: { cue: Cue; index: number }[] = []
  for (let i = firstIdx; i < lastIdx; i++) {
    if (cues[i].end >= viewStart) visible.push({ cue: cues[i], index: i })
  }

  /** 吸附到播放头和相邻字幕的边缘 */
  const snap = (t: number, selfId: string): number => {
    const tol = SNAP_PX / pxPerSec
    const candidates = [usePlayer.getState().time]
    for (const { cue } of visible) {
      if (cue.id === selfId) continue
      candidates.push(cue.start, cue.end)
    }
    let best = t
    let bestD = tol
    for (const c of candidates) {
      const d = Math.abs(c - t)
      if (d < bestD) {
        best = c
        bestD = d
      }
    }
    return best
  }

  const onBlockDown = (e: React.PointerEvent, cue: Cue): void => {
    e.stopPropagation()
    if (e.button !== 0) return
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const x = e.clientX - rect.left
    const mode: DragMode =
      rect.width > EDGE_PX * 3 && x < EDGE_PX
        ? 'start'
        : rect.width > EDGE_PX * 3 && x > rect.width - EDGE_PX
          ? 'end'
          : 'move'
    const x0 = e.clientX
    let moved = false
    let latest: Drag = { id: cue.id, mode, start: cue.start, end: cue.end }
    const target = e.currentTarget as HTMLElement
    target.setPointerCapture(e.pointerId)

    const move = (ev: PointerEvent): void => {
      const dt = (ev.clientX - x0) / pxPerSec
      if (!moved && Math.abs(ev.clientX - x0) < 3) return
      moved = true
      let { start, end } = cue
      if (mode === 'start') start = Math.min(snap(cue.start + dt, cue.id), cue.end - MIN_LEN)
      else if (mode === 'end') end = Math.max(snap(cue.end + dt, cue.id), cue.start + MIN_LEN)
      else {
        const len = cue.end - cue.start
        start = cue.start + dt
        // 平移时按开始或结束任意一边吸附
        const s1 = snap(start, cue.id)
        const s2 = snap(start + len, cue.id) - len
        start = s1 !== start ? s1 : s2
        start = Math.max(0, start)
        end = start + len
      }
      latest = { id: cue.id, mode, start: round3(Math.max(0, start)), end: round3(end) }
      setDrag(latest)
    }
    const up = (ev: PointerEvent): void => {
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', up)
      target.removeEventListener('pointercancel', up)
      setDrag(null)
      if (moved) {
        setTimeRange(cue.id, latest.start, latest.end, '拖动时间轴')
        useEditor.getState().select([cue.id], cue.id)
      } else {
        clickRow(cue.id, { shift: ev.shiftKey, meta: ev.metaKey || ev.ctrlKey })
      }
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', up)
    target.addEventListener('pointercancel', up)
  }

  const onBgDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return
    const el = e.currentTarget
    const left = el.getBoundingClientRect().left
    const seekTo = (clientX: number): void =>
      player.seek(viewStart + ((clientX - left) / width) * span)
    seekTo(e.clientX)
    el.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent): void => seekTo(ev.clientX)
    const up = (): void => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
  }

  const step = tickStep(span, width)
  const ticks: number[] = []
  for (let t = Math.ceil(viewStart / step) * step; t <= viewStart + span; t += step) ticks.push(t)

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span>字幕轨道</span>
        <span className="hidden lg:inline">· 拖边缘改起止，拖中间平移，⌘ + 滚轮缩放</span>
        {drag && (
          <span className="font-mono text-foreground tabular-nums">
            {formatTime(drag.start, 2)} → {formatTime(drag.end, 2)}（
            {(drag.end - drag.start).toFixed(2)} 秒）
          </span>
        )}
        <div className="ml-auto flex items-center gap-1">
          <button
            className="rounded p-1 hover:bg-accent"
            onClick={() => zoom(1.5)}
            aria-label="缩小"
          >
            <ZoomOut className="size-3.5" />
          </button>
          <span className="w-10 text-center tabular-nums">{Math.round(span)} 秒</span>
          <button
            className="rounded p-1 hover:bg-accent"
            onClick={() => zoom(1 / 1.5)}
            aria-label="放大"
          >
            <ZoomIn className="size-3.5" />
          </button>
        </div>
      </div>
      <div
        ref={ref}
        className="relative h-[72px] overflow-hidden rounded-md border bg-muted/40"
        onPointerDown={onBgDown}
      >
        {/* 刻度 */}
        {ticks.map((t) => (
          <div
            key={t}
            className="pointer-events-none absolute top-0 h-full border-l border-foreground/10"
            style={{ left: toX(t) }}
          >
            <span className="ml-1 text-[10px] text-muted-foreground tabular-nums">
              {formatTime(t, step < 1 ? 1 : 0)}
            </span>
          </div>
        ))}
        {/* 删除区间 */}
        {cuts.map((c, i) =>
          c.end < viewStart || c.start > viewStart + span ? null : (
            <div
              key={i}
              className="pointer-events-none absolute inset-y-0 bg-[repeating-linear-gradient(135deg,transparent_0_6px,rgb(239_68_68/0.18)_6px_12px)]"
              style={{ left: toX(c.start), width: (c.end - c.start) * pxPerSec }}
              title="这段会在导出时删掉"
            />
          )
        )}
        {/* 字幕块 */}
        {visible.map(({ cue, index }) => {
          const d = drag?.id === cue.id ? drag : null
          const start = d ? d.start : cue.start
          const end = d ? d.end : cue.end
          const sel = selected.has(cue.id)
          return (
            <div
              key={cue.id}
              onPointerDown={(e) => onBlockDown(e, cue)}
              className={cn(
                'group absolute top-5 h-11 cursor-grab overflow-hidden rounded border px-1.5 py-0.5 text-[11px] leading-tight active:cursor-grabbing',
                sel
                  ? 'z-10 border-sky-500 bg-sky-500/30 text-foreground'
                  : 'border-foreground/20 bg-background/90 text-foreground/80 hover:border-foreground/40',
                end <= start && 'border-amber-500 bg-amber-400/30'
              )}
              style={{ left: toX(start), width: Math.max(2, (end - start) * pxPerSec) }}
              title={`#${index + 1} ${cue.zh || cue.en}`}
            >
              <span className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize group-hover:bg-foreground/20" />
              <span className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize group-hover:bg-foreground/20" />
              <span className="line-clamp-2 pointer-events-none">{cue.zh || cue.en}</span>
            </div>
          )
        })}
        {/* 播放头 */}
        <div
          ref={headRef}
          className="pointer-events-none absolute inset-y-0 left-0 z-20 w-px bg-red-500"
        />
      </div>
    </div>
  )
}
