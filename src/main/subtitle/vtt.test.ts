import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { parseTimestamp, vttToWords } from './vtt'

const fixture = (name: string): string =>
  readFileSync(join(__dirname, '__fixtures__', name), 'utf8')

describe('parseTimestamp', () => {
  it('支持时分秒和分秒两种格式', () => {
    expect(parseTimestamp('01:02:03.456')).toBe(3723.456)
    expect(parseTimestamp('02:03.5')).toBe(123.5)
    expect(parseTimestamp('00:00:01,250')).toBe(1.25)
  })
})

describe('自动字幕', () => {
  const wf = vttToWords(fixture('auto.en.vtt'))

  it('识别为 auto', () => {
    expect(wf.kind).toBe('auto')
  })

  it('去掉滚动重复和 [Music]，解码实体和 >> 标记', () => {
    expect(wf.words.map((w) => w.text).join(' ')).toBe(
      "welcome back to the LCK Faker is going for the baron wow that's incredible T1 & GEN"
    )
  })

  it('第一个词用 cue 开始时间，其余用内联时间戳', () => {
    const byText = Object.fromEntries(wf.words.map((w) => [w.text, w]))
    expect(byText['welcome'].start).toBe(0)
    expect(byText['back'].start).toBe(0.32)
    expect(byText['Faker'].start).toBe(2.34)
    expect(byText['is'].start).toBe(2.9)
    // 单个词的行没有内联时间戳，也要当成新内容
    expect(byText['wow'].start).toBe(9.01)
    expect(byText["that's"].start).toBe(10.51)
  })

  it('end 取下一个词的 start，但不超过所在 cue 的结束', () => {
    const w = wf.words
    for (let k = 0; k < w.length; k++) {
      expect(w[k].i).toBe(k)
      expect(w[k].end).toBeGreaterThan(w[k].start)
      if (k + 1 < w.length) expect(w[k].end).toBeLessThanOrEqual(w[k + 1].start)
    }
    const baron = w.find((x) => x.text === 'baron')!
    // baron 所在 cue 在 5.0 结束，下一个词 wow 在 9.01 开始：停顿期间不应该拖着
    expect(baron.end).toBe(5)
    expect(w[w.length - 1].end).toBe(13)
  })
})

describe('人工字幕', () => {
  const wf = vttToWords(fixture('manual.en.vtt'))

  it('识别为 manual，每个 cue 是一个词组', () => {
    expect(wf.kind).toBe('manual')
    expect(wf.words.map((w) => w.text)).toEqual([
      'Welcome back to the LCK.',
      'Faker is going for the baron!',
      "That's incredible."
    ])
  })

  it('时间取 cue 的起止', () => {
    expect(wf.words[0]).toMatchObject({ start: 1, end: 3.5 })
    expect(wf.words[1]).toMatchObject({ start: 3.5, end: 6 })
    expect(wf.words[2]).toMatchObject({ start: 68, end: 70.25 })
  })
})
