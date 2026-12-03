import { create } from 'zustand'

/**
 * 预览视频的播放状态。<video> 元素由 VideoPane 注册进来，
 * 其他组件（表格、时间轴、快捷键）通过这里控制播放和读取当前时间。
 */
interface PlayerState {
  time: number
  duration: number
  playing: boolean
  setTime(t: number): void
  setDuration(d: number): void
  setPlaying(p: boolean): void
}

export const usePlayer = create<PlayerState>((set) => ({
  time: 0,
  duration: 0,
  playing: false,
  setTime: (time) => set({ time }),
  setDuration: (duration) => set({ duration }),
  setPlaying: (playing) => set({ playing })
}))

let video: HTMLVideoElement | null = null

export function registerVideo(el: HTMLVideoElement | null): void {
  video = el
}

export const player = {
  seek(t: number): void {
    const d = usePlayer.getState().duration || video?.duration || Infinity
    const time = Math.max(0, Math.min(t, Number.isFinite(d) ? d : t))
    if (video) video.currentTime = time
    usePlayer.getState().setTime(time)
  },
  toggle(): void {
    if (!video) return
    if (video.paused) void video.play()
    else video.pause()
  },
  pause(): void {
    video?.pause()
  },
  /** 从 start 播到 end 停下（试听一条字幕） */
  playRange(start: number, end: number): void {
    if (!video) return
    player.seek(start)
    stopAt = end
    void video.play()
  },
  now(): number {
    return video?.currentTime ?? usePlayer.getState().time
  }
}

/** playRange 的停止点；VideoPane 每帧检查 */
let stopAt: number | null = null
export function checkStopAt(t: number): boolean {
  if (stopAt !== null && t >= stopAt) {
    stopAt = null
    return true
  }
  return false
}
export function clearStopAt(): void {
  stopAt = null
}
