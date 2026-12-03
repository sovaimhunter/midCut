import { describe, expect, it } from 'vitest'
import { getPreset } from './styles'
import type { Cue, Word } from './subtitle'
import { layoutSubtitleLines, type SubtitleLine } from './subtitleLayout'
import { remapCues } from './timeline'

const preset = getPreset('default')
const measure = (text: string): number => [...new Intl.Segmenter('zh').segment(text)].length * 10
const cue = (zh: string, start = 0, end = 4): Cue => ({ id: zh, zh, start, end, en: '' })
const layout = (cues: Cue[], words: Word[] = [], width = 125): SubtitleLine[] =>
  layoutSubtitleLines(cues, words, width, 1080, preset, measure)

describe('单行字幕时间轴', () => {
  it('保留能放下的短句；长句保持完整、顺序播放', () => {
    const long = '好像是说，有人解开了一道千禧年数学难题'
    const lines = layout([cue('短句', 0, 1), cue(long, 1, 5)])
    expect(lines[0]).toMatchObject({ text: '短句', start: 0, end: 1 })
    expect(
      lines
        .slice(1)
        .map((line) => line.text)
        .join('')
    ).toBe(long)
    expect(lines[1].start).toBe(1)
    expect(lines.at(-1)?.end).toBe(5)
    for (const [i, line] of lines.entries()) {
      expect(measure(line.text)).toBeLessThanOrEqual(104)
      if (i > 0) expect(line.start).toBe(lines[i - 1].end)
    }
  })

  it('把手工换行转为相邻时间段，有附近的原音停顿时优先对齐', () => {
    expect(
      layout(
        [{ ...cue('第一句\n第二句'), from: 0, to: 1 }],
        [
          { i: 0, text: 'First', start: 0, end: 1.8 },
          { i: 1, text: 'Second', start: 2.2, end: 4 }
        ]
      )
    ).toMatchObject([
      { text: '第一句', start: 0, end: 2.2 },
      { text: '第二句', start: 2.2, end: 4 }
    ])
  })

  it('重叠时优先显示较晚的原字幕，结束后恢复，剪辑不会把它们叠在一起', () => {
    const lines = layout([cue('第一句\n第二句', 0, 6), cue('插一句', 2, 4)])
    expect(lines).toMatchObject([
      { text: '第一句', start: 0, end: 2 },
      { text: '插一句', start: 2, end: 4 },
      { text: '第二句', start: 4, end: 6 }
    ])
    expect(remapCues(lines, [{ start: 1, end: 5 }], 6, 0)).toMatchObject([
      { text: '第一句', start: 0, end: 1 },
      { text: '第二句', start: 1, end: 2 }
    ])
  })

  it('极窄画面保留完整字形，并按需要缩小宽度', () => {
    expect(layout([cue('👩‍💻难')], [], 15)).toMatchObject([
      { text: '👩‍💻', scaleX: 0.5, start: 0, end: 2 },
      { text: '难', scaleX: 0.5, start: 2, end: 4 }
    ])
  })
})
