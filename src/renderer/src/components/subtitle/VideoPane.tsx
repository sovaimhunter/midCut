import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Pause, Play } from 'lucide-react'
import { REFERENCE_HEIGHT, getPreset, type SubtitleStylePreset } from '@shared/styles'
import { ALIGN_BOTTOM, ALIGN_TOP, cueIndexAt, formatTime } from '@shared/subtitle'
import type { Project } from '@shared/types'
import { previewUrl } from '@renderer/lib/media'
import { measureSubtitleLayout } from '@renderer/lib/subtitleLayout'
import { cn } from '@renderer/lib/utils'
import { checkStopAt, clearStopAt, player, registerVideo, usePlayer } from '@renderer/stores/player'
import { useEditor } from '@renderer/stores/subtitleEditor'

type Style = Project['style']

/** 视频在容器里实际显示的区域（object-contain 之后） */
interface Rect {
  left: number
  top: number
  width: number
  height: number
}

function rgba(hex: string, alpha: number): string {
  const n = parseInt(hex.replace('#', ''), 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`
}

/**
 * 字幕浮层的 CSS，尽量贴近 libass 的效果（预设定义见 @shared/styles，和 M6 生成 ASS 用的是同一份）。
 * preset 的数值按 1080 定义，这里按「显示高度 / 1080」缩放，和 ASS 里按原片高度缩放是同一个比例。
 */
function overlayTextStyle(preset: SubtitleStylePreset, scale: number): CSSProperties {
  const outline = preset.outline * scale
  const shadow = preset.shadow * scale
  const back = rgba(preset.backColor, preset.backOpacity)
  const base: CSSProperties = {
    fontFamily: `'${preset.fontName}', 'PingFang SC', sans-serif`,
    fontSize: preset.fontSize * scale,
    fontWeight: preset.bold ? 700 : 400,
    lineHeight: 1.2,
    color: preset.color
  }
  if (preset.boxed) {
    // BorderStyle 3：底框向外扩 outline，阴影是底框的偏移
    return {
      ...base,
      background: back,
      padding: outline,
      boxShadow: shadow > 0 ? `${shadow}px ${shadow}px 0 ${back}` : undefined
    }
  }
  return {
    ...base,
    // 描边画在文字外侧：stroke 宽度要翻倍，再让填充盖住内侧一半
    WebkitTextStroke: outline > 0 ? `${outline * 2}px ${preset.outlineColor}` : undefined,
    paintOrder: 'stroke fill',
    textShadow: shadow > 0 ? `${shadow}px ${shadow}px 0 ${back}` : undefined
  }
}

function useVideoRect(
  box: React.RefObject<HTMLDivElement | null>,
  natural: { w: number; h: number }
): Rect | null {
  const [rect, setRect] = useState<Rect | null>(null)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const compute = (): void => {
      const cw = el.clientWidth
      const ch = el.clientHeight
      if (!cw || !ch || !natural.w || !natural.h) return setRect(null)
      const s = Math.min(cw / natural.w, ch / natural.h)
      const width = natural.w * s
      const height = natural.h * s
      setRect({ left: (cw - width) / 2, top: (ch - height) / 2, width, height })
    }
    compute()
    const ro = new ResizeObserver(compute)
    ro.observe(el)
    return () => ro.disconnect()
  }, [box, natural.w, natural.h])
  return rect
}

/** 字幕浮层：显示当前时间的中文，并且可以上下拖动改位置 */
function SubtitleOverlay({
  rect,
  natural,
  style,
  onStyleChange
}: {
  rect: Rect
  natural: { w: number; h: number }
  style: Style
  onStyleChange(s: Style): void
}): React.JSX.Element {
  // 只有显示的文字变了才重新渲染，播放时不会每帧都渲染
  const cues = useEditor((s) => s.cues)
  const words = useEditor((s) => s.words)
  const lines = useMemo(
    () => measureSubtitleLayout(cues, words ?? [], natural.w, natural.h, style.preset),
    [cues, words, natural.w, natural.h, style.preset]
  )
  const shown = usePlayer((p) => {
    return lines[cueIndexAt(lines, p.time)]
  })

  const [drag, setDrag] = useState<Style | null>(null)
  const [hover, setHover] = useState(false)
  const current = drag ?? style
  const preset = getPreset(current.preset)
  const scale = rect.height / REFERENCE_HEIGHT
  const offset = current.marginV * scale
  const top = current.alignment === ALIGN_TOP

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    e.preventDefault()
    const target = e.currentTarget
    target.setPointerCapture(e.pointerId)
    const parent = target.parentElement!.getBoundingClientRect()
    const textH = target.getBoundingClientRect().height
    let latest = style
    const move = (ev: PointerEvent): void => {
      // 字幕中心在画面里的 y（0 = 顶端，1 = 底端）
      const y = (ev.clientY - parent.top) / parent.height
      const toTop = y < 0.5
      const edgePx = toTop
        ? ev.clientY - parent.top - textH / 2
        : parent.bottom - ev.clientY - textH / 2
      const marginV = Math.round(Math.max(0, Math.min(edgePx / scale, REFERENCE_HEIGHT / 2)))
      latest = { ...style, alignment: toTop ? ALIGN_TOP : ALIGN_BOTTOM, marginV }
      setDrag(latest)
    }
    const up = (): void => {
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', up)
      target.removeEventListener('pointercancel', up)
      setDrag(null)
      if (latest !== style) onStyleChange(latest)
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', up)
    target.addEventListener('pointercancel', up)
  }

  const visible = shown || hover || drag
  return (
    <div
      className="pointer-events-none absolute overflow-hidden"
      style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
    >
      {/* 鼠标在画面上时显示可拖动的占位 */}
      <div
        className="pointer-events-auto absolute inset-0"
        onPointerEnter={() => setHover(true)}
        onPointerLeave={() => setHover(false)}
        onClick={() => player.toggle()}
      />
      <div
        onPointerDown={onPointerDown}
        onPointerEnter={() => setHover(true)}
        className={cn(
          'pointer-events-auto absolute left-1/2 w-max -translate-x-1/2 cursor-ns-resize text-center whitespace-nowrap',
          !shown && 'opacity-60',
          (hover || drag) && 'outline outline-1 outline-dashed outline-white/70',
          !visible && 'invisible'
        )}
        style={{
          ...(top ? { top: offset } : { bottom: offset }),
          ...overlayTextStyle(preset, scale),
          scale: shown && shown.scaleX < 1 ? `${shown.scaleX} 1` : undefined
        }}
        title="上下拖动调整字幕位置"
      >
        {shown?.text ?? '字幕位置'}
      </div>
      {drag && (
        <div className="absolute top-2 left-2 rounded bg-black/70 px-2 py-1 text-xs text-white">
          {top ? '顶部' : '底部'} · 边距 {current.marginV}
        </div>
      )}
    </div>
  )
}

/** 播放按钮 + 时间 + 进度条；单独一个组件，播放时只有它每帧重新渲染 */
function Transport({ fallbackDuration }: { fallbackDuration: number }): React.JSX.Element {
  const playing = usePlayer((s) => s.playing)
  const time = usePlayer((s) => s.time)
  const duration = usePlayer((s) => s.duration) || fallbackDuration
  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
      <button
        className="rounded p-1 hover:bg-accent hover:text-foreground"
        onClick={() => player.toggle()}
        aria-label={playing ? '暂停' : '播放'}
        title="播放 / 暂停（空格）"
      >
        {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
      </button>
      <span>
        {formatTime(time)} / {formatTime(duration, 0)}
      </span>
      <input
        type="range"
        min={0}
        max={duration || 1}
        step={0.1}
        value={time}
        onChange={(e) => player.seek(Number(e.target.value))}
        className="h-1 flex-1 accent-foreground"
        aria-label="播放进度"
      />
    </div>
  )
}

export function VideoPane({
  project,
  onStyleChange
}: {
  project: Project
  onStyleChange(s: Style): void
}): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const [natural, setNatural] = useState({
    w: project.source.width ?? 1920,
    h: project.source.height ?? 1080
  })
  const rect = useVideoRect(box, natural)
  const playing = usePlayer((s) => s.playing)
  const src = previewUrl(project)

  useEffect(() => {
    const v = videoRef.current
    registerVideo(v)
    const p = usePlayer.getState()
    p.setTime(0)
    p.setPlaying(false)
    return () => registerVideo(null)
  }, [])

  // 播放时每帧更新时间（timeupdate 一秒只有 4 次，字幕会对不上）
  useEffect(() => {
    if (!playing) return
    let raf = 0
    const tick = (): void => {
      const v = videoRef.current
      if (v) {
        if (checkStopAt(v.currentTime)) v.pause()
        usePlayer.getState().setTime(v.currentTime)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing])

  return (
    <div className="flex flex-col gap-1.5">
      <div ref={box} className="relative aspect-video w-full overflow-hidden rounded-md bg-black">
        {src ? (
          <video
            ref={videoRef}
            src={src}
            className="absolute inset-0 size-full object-contain"
            preload="auto"
            onLoadedMetadata={(e) => {
              const v = e.currentTarget
              usePlayer.getState().setDuration(v.duration)
              // 预览代理是 720p，比例和原片一样；以原片分辨率为准
              if (!project.source.width && v.videoWidth)
                setNatural({ w: v.videoWidth, h: v.videoHeight })
            }}
            onPlay={() => usePlayer.getState().setPlaying(true)}
            onPause={(e) => {
              clearStopAt()
              usePlayer.getState().setPlaying(false)
              usePlayer.getState().setTime(e.currentTarget.currentTime)
            }}
            onSeeked={(e) => usePlayer.getState().setTime(e.currentTarget.currentTime)}
            onTimeUpdate={(e) => {
              if (e.currentTarget.paused) usePlayer.getState().setTime(e.currentTarget.currentTime)
            }}
          />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-white/60">
            预览视频还没准备好
          </div>
        )}
        {rect && (
          <SubtitleOverlay
            rect={rect}
            natural={natural}
            style={project.style}
            onStyleChange={onStyleChange}
          />
        )}
      </div>
      <Transport fallbackDuration={project.duration} />
    </div>
  )
}
