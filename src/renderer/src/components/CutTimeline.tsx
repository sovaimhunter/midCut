import { useEffect, useEffectEvent, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin from 'wavesurfer.js/plugins/regions'
import TimelinePlugin from 'wavesurfer.js/plugins/timeline'
import { MIN_CUT } from '@shared/cuts'
import type { Cut, Peaks } from '@shared/types'
import { formatDuration } from '@renderer/lib/format'

const MARK_IN_ID = '__mark_in'
/** 最大缩放：每秒多少像素 */
const MAX_PX_PER_SEC = 200

function regionColor(c: Cut, selected: boolean): string {
  if (c.origin === 'sponsorblock') {
    return selected ? 'rgba(245, 158, 11, 0.65)' : 'rgba(245, 158, 11, 0.35)'
  }
  return selected ? 'rgba(239, 68, 68, 0.6)' : 'rgba(239, 68, 68, 0.32)'
}

function regionContent(): HTMLElement {
  const el = document.createElement('div')
  el.textContent = '删除'
  el.style.cssText =
    'font-size:10px;line-height:1;padding:3px 4px;color:#fff;text-shadow:0 0 2px rgba(0,0,0,.6);pointer-events:none'
  return el
}

function isDark(): boolean {
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

/**
 * 波形时间轴：显示波形和删除区间。
 * - 点击：跳到那个位置
 * - 在空白处拖动：新建删除区间
 * - 拖动区间中间：整体平移；拖动边缘：改起止时间
 *
 * 删除区间以外部传入的 cuts 为准，每次变化都整体重画（区间数量很少，开销可以忽略）。
 */
export function CutTimeline({
  media,
  peaks,
  duration,
  cuts,
  selectedId,
  markIn,
  zoom,
  onCreate,
  onUpdate,
  onSelect
}: {
  media: HTMLVideoElement | null
  peaks: Peaks
  duration: number
  cuts: Cut[]
  selectedId: string | null
  markIn: number | null
  /** 缩放 0–1（对数刻度）：0 = 整个视频铺满宽度，1 = 每秒 MAX_PX_PER_SEC 像素 */
  zoom: number
  onCreate(start: number, end: number): void
  onUpdate(id: string, start: number, end: number): void
  onSelect(id: string): void
}): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)
  const wsRef = useRef<WaveSurfer | null>(null)
  const regionsRef = useRef<RegionsPlugin | null>(null)
  /** 程序化重画区间时为 true，用来区分「用户拖出来的新区间」 */
  const syncingRef = useRef(false)
  /** 每次波形重新加载完成就 +1，触发区间重画 */
  const [readyVersion, setReadyVersion] = useState(0)

  const handleCreate = useEffectEvent(onCreate)
  const handleUpdate = useEffectEvent(onUpdate)
  const handleSelect = useEffectEvent(onSelect)

  useEffect(() => {
    const container = containerRef.current
    if (!media || !container) return
    const dark = isDark()
    const regions = RegionsPlugin.create()
    const ws = WaveSurfer.create({
      container,
      media,
      peaks: [peaks.data],
      duration: duration || peaks.duration,
      height: 72,
      normalize: true,
      waveColor: dark ? '#71717a' : '#a1a1aa',
      progressColor: dark ? '#d4d4d8' : '#52525b',
      cursorColor: '#3b82f6',
      cursorWidth: 2,
      // 拖动用来新建删除区间，所以不开「拖动定位」，点击定位即可
      dragToSeek: false,
      autoScroll: true,
      autoCenter: false,
      plugins: [
        regions,
        TimelinePlugin.create({
          height: 18,
          formatTimeCallback: formatDuration,
          style: { fontSize: '10px', color: dark ? '#a1a1aa' : '#71717a' }
        })
      ]
    })
    regions.enableDragSelection({ color: 'rgba(239, 68, 68, 0.32)', minLength: MIN_CUT })
    regions.on('region-created', (r) => {
      if (syncingRef.current) return
      // 用户拖出来的：交给上层生成正式的区间，这个临时的删掉
      const { start, end } = r
      r.remove()
      handleCreate(start, end)
    })
    regions.on('region-updated', (r) => {
      if (r.id !== MARK_IN_ID) handleUpdate(r.id, r.start, r.end)
    })
    regions.on('region-clicked', (r) => {
      if (r.id !== MARK_IN_ID) handleSelect(r.id)
    })
    ws.on('ready', () => setReadyVersion((v) => v + 1))
    wsRef.current = ws
    regionsRef.current = regions
    return () => {
      wsRef.current = null
      regionsRef.current = null
      ws.destroy()
    }
  }, [media, peaks, duration])

  // 区间变化 → 重画
  useEffect(() => {
    const regions = regionsRef.current
    if (!regions || readyVersion === 0) return
    syncingRef.current = true
    try {
      regions.clearRegions()
      for (const c of cuts) {
        regions.addRegion({
          id: c.id,
          start: c.start,
          end: c.end,
          color: regionColor(c, c.id === selectedId),
          content: regionContent(),
          drag: true,
          resize: true,
          minLength: MIN_CUT
        })
      }
      if (markIn !== null) {
        regions.addRegion({
          id: MARK_IN_ID,
          start: markIn,
          color: '#22c55e',
          drag: false,
          resize: false
        })
      }
    } finally {
      syncingRef.current = false
    }
  }, [readyVersion, cuts, selectedId, markIn])

  useEffect(() => {
    const ws = wsRef.current
    const width = containerRef.current?.clientWidth ?? 0
    const total = ws?.getDuration() ?? 0
    if (!ws || readyVersion === 0 || !width || !total) return
    if (zoom <= 0) {
      ws.zoom(0)
      return
    }
    const fit = width / total
    ws.zoom(fit * Math.pow(Math.max(MAX_PX_PER_SEC / fit, 1), zoom))
  }, [readyVersion, zoom])

  return <div ref={containerRef} className="w-full" />
}
