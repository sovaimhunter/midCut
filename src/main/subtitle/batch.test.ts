import { describe, expect, it } from 'vitest'
import type { Word } from '@shared/subtitle'
import { glossaryFromCsv, glossaryToCsv } from '../csv'
import { buildCues, extractJson, planBatches, splitBatch, tidyZh, validateSegments } from './batch'
import { buildUserPrompt } from './prompt'

/** 生成 n 个词，每 12 个词一句（句末带句号，后面停顿 1 秒） */
function makeWords(n: number): Word[] {
  const words: Word[] = []
  let t = 0
  for (let i = 0; i < n; i++) {
    const endOfSentence = i % 12 === 11
    words.push({ i, text: endOfSentence ? `w${i}.` : `w${i}`, start: t, end: t + 0.3 })
    t += endOfSentence ? 1.3 : 0.3
  }
  return words
}

describe('planBatches', () => {
  it('完整覆盖、首尾相接，每批大小在窗口内', () => {
    const words = makeWords(3500)
    const batches = planBatches(words, 300)
    expect(batches[0].start).toBe(0)
    expect(batches[batches.length - 1].end).toBe(3499)
    for (let k = 1; k < batches.length; k++) expect(batches[k].start).toBe(batches[k - 1].end + 1)
    for (const b of batches.slice(0, -1)) {
      const size = b.end - b.start + 1
      expect(size).toBeGreaterThanOrEqual(240)
      expect(size).toBeLessThanOrEqual(360)
      // 分界点落在句末
      expect(words[b.end].text.endsWith('.')).toBe(true)
    }
  })

  it('词不多时只有一批', () => {
    expect(planBatches(makeWords(350), 300)).toEqual([{ start: 0, end: 349 }])
    expect(planBatches([], 300)).toEqual([])
  })

  it('人工字幕的词组按英文单词数计算', () => {
    const words: Word[] = Array.from({ length: 100 }, (_, i) => ({
      i,
      text: 'one two three four five six seven eight nine ten',
      start: i * 3,
      end: i * 3 + 3
    }))
    const batches = planBatches(words, 300)
    expect(batches.length).toBeGreaterThanOrEqual(3)
    expect(batches[0].end - batches[0].start + 1).toBeLessThanOrEqual(36)
  })
})

describe('splitBatch', () => {
  it('拆成两半，首尾相接', () => {
    const words = makeWords(100)
    const [a, b] = splitBatch(words, { start: 10, end: 89 })!
    expect(a.start).toBe(10)
    expect(b.end).toBe(89)
    expect(b.start).toBe(a.end + 1)
  })
})

describe('validateSegments', () => {
  const b = { start: 10, end: 19 }
  const ok = [
    { from: 10, to: 13, zh: '一' },
    { from: 14, to: 19, zh: '二' }
  ]
  it('完整覆盖时通过', () => {
    expect(validateSegments(ok, b)).toBeNull()
  })
  it('开头不对', () => {
    expect(validateSegments([{ from: 11, to: 19, zh: 'x' }], b)).toMatch(/第一条的 from 应该是 10/)
  })
  it('结尾不对', () => {
    expect(validateSegments([{ from: 10, to: 18, zh: 'x' }], b)).toMatch(/最后一条的 to 应该是 19/)
  })
  it('遗漏', () => {
    expect(
      validateSegments(
        [
          { from: 10, to: 12, zh: 'a' },
          { from: 15, to: 19, zh: 'b' }
        ],
        b
      )
    ).toMatch(/漏掉了词 13–14/)
  })
  it('重叠', () => {
    expect(
      validateSegments(
        [
          { from: 10, to: 14, zh: 'a' },
          { from: 14, to: 19, zh: 'b' }
        ],
        b
      )
    ).toMatch(/重叠/)
  })
  it('to < from、空译文、越界', () => {
    expect(validateSegments([{ from: 10, to: 9, zh: 'a' }], b)).toMatch(/小于/)
    expect(validateSegments([{ from: 10, to: 19, zh: ' ' }], b)).toMatch(/空的/)
    expect(validateSegments([{ from: 10, to: 25, zh: 'a' }], b)).toMatch(/超出/)
  })
})

describe('extractJson', () => {
  it('兼容代码块和多余文字', () => {
    expect(extractJson('```json\n{"segments":[]}\n```')).toEqual({ segments: [] })
    expect(extractJson('好的，结果如下：{"a":1} 以上')).toEqual({ a: 1 })
    expect(() => extractJson('没有 JSON')).toThrow()
  })
})

describe('buildCues', () => {
  const words: Word[] = [
    { i: 0, text: 'Faker', start: 1, end: 1.3 },
    { i: 1, text: 'is', start: 1.3, end: 1.5 },
    { i: 2, text: 'here', start: 1.5, end: 2 },
    { i: 3, text: 'wow', start: 2.1, end: 2.2 },
    { i: 4, text: 'nice', start: 5, end: 5.5 }
  ]
  const cues = buildCues(words, [
    { from: 0, to: 2, zh: 'Faker 来了。' },
    { from: 3, to: 3, zh: '哇' },
    { from: 4, to: 4, zh: '漂亮' }
  ])

  it('时间来自词时间戳，英文由词拼出来', () => {
    expect(cues[0]).toMatchObject({
      from: 0,
      to: 2,
      start: 1,
      end: 2,
      en: 'Faker is here',
      zh: 'Faker 来了'
    })
  })
  it('太短的字幕往后延，但不压到下一条', () => {
    expect(cues[1].start).toBe(2.1)
    expect(cues[1].end).toBeCloseTo(2.7)
    expect(cues[2].end).toBe(5.6) // 最后一条只有 0.5 秒，延到 0.6
  })
  it('id 唯一', () => {
    expect(new Set(cues.map((c) => c.id)).size).toBe(cues.length)
  })
})

describe('tidyZh', () => {
  it('去掉句末句号、合并空白', () => {
    expect(tidyZh('  这波  团战。 ')).toBe('这波 团战')
    expect(tidyZh('真的吗？')).toBe('真的吗？')
  })
})

describe('buildUserPrompt', () => {
  it('带前后文和用到的词条', () => {
    const words = makeWords(500)
    words[120].text = 'Faker'
    const p = buildUserPrompt(words, { start: 100, end: 199 }, [
      { en: 'Faker', zh: '李哥' },
      ...Array.from({ length: 50 }, (_, i) => ({ en: `unused${i}`, zh: 'x' }))
    ])
    expect(p).toContain('Faker → 李哥')
    expect(p).not.toContain('unused')
    expect(p).toContain('【前文，只用来理解，不要翻译】\n50 [')
    expect(p).toContain('【要翻译的部分：编号 100–199】')
    expect(p).toMatch(/【后文[^】]*】\n200 \[/)
    expect(p).not.toContain('\n250 [')
  })
})

describe('词表 CSV', () => {
  it('导出再导入保持一致（含逗号、引号、换行）', () => {
    const entries = [
      { en: 'Faker', zh: '李哥' },
      { en: 'baron', zh: '大龙', note: '纳什男爵, "Baron Nashor"' },
      { en: 'multi\nline', zh: '多行' }
    ]
    expect(glossaryFromCsv(glossaryToCsv(entries))).toEqual(entries)
  })
  it('没有表头也能导入，跳过不完整的行', () => {
    expect(glossaryFromCsv('Faker,李哥\nbaron,\n,空\r\nGEN,GEN')).toEqual([
      { en: 'Faker', zh: '李哥' },
      { en: 'GEN', zh: 'GEN' }
    ])
  })
})
