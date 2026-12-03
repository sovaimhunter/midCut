import { BrowserWindow } from 'electron'
import { is } from '@electron-toolkit/utils'
import { join } from 'path'
import type { Cue, Word } from '@shared/subtitle'
import type { SubtitleLine } from '@shared/subtitleLayout'

export async function measureSubtitleLayout(
  cues: readonly Cue[],
  words: readonly Word[],
  width: number,
  height: number,
  preset: string,
  signal: AbortSignal
): Promise<SubtitleLine[]> {
  signal.throwIfAborted()
  if (!cues.some((cue) => cue.zh.trim() && cue.end > cue.start)) return []
  const window = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } })
  const close = (): void => {
    if (!window.isDestroyed()) window.destroy()
  }
  signal.addEventListener('abort', close, { once: true })
  try {
    const server = process.env.ELECTRON_RENDERER_URL
    if (is.dev && server) await window.loadURL(new URL('subtitle-layout.html', server).href)
    else await window.loadFile(join(__dirname, '../renderer/subtitle-layout.html'))
    const args = JSON.stringify([cues, words, width, height, preset])
    return await window.webContents.executeJavaScript(`window.measureSubtitleLayout(...${args})`)
  } finally {
    signal.removeEventListener('abort', close)
    close()
  }
}
