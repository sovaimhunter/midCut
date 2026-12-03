import { getPreset, REFERENCE_HEIGHT } from '@shared/styles'
import { layoutSubtitleLines, type SubtitleLine } from '@shared/subtitleLayout'
import type { Cue, Word } from '@shared/subtitle'

export function measureSubtitleLayout(
  cues: readonly Cue[],
  words: readonly Word[],
  width: number,
  height: number,
  presetId: string
): SubtitleLine[] {
  const preset = getPreset(presetId)
  const context = document.createElement('canvas').getContext('2d')!
  const size = Math.round((preset.fontSize * height * 10) / REFERENCE_HEIGHT) / 10
  context.font = `${preset.bold ? 700 : 400} ${size}px '${preset.fontName}', 'PingFang SC', sans-serif`
  return layoutSubtitleLines(cues, words, width, height, preset, (text) => {
    const metrics = context.measureText(text)
    return Math.max(metrics.width, metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight)
  })
}
