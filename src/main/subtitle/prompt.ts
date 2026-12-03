import type { GlossaryEntry, Word, WordsFile } from '@shared/subtitle'
import type { TranslateSettings } from '@shared/types'
import type { Batch } from './batch'

/** 每批前后各多带多少个词作为上下文（只用来理解，不翻译） */
export const CONTEXT_WORDS = 50

export const DEFAULT_SYSTEM_PROMPT = `你是英译中字幕翻译。视频内容大多和英雄联盟（League of Legends）赛事有关：解说、复盘、采访、选手和战队新闻。

你的任务：把一段英文语音识别文本断句，并逐句直译成简体中文字幕。

要求：
1. 直译：忠实原意，不增不减，不要总结、不要意译成别的意思；口语化、通顺即可。
2. 断句：按语义断开，每条字幕是一个完整的意群；一条不要跨两个不相关的句子。
3. 输入是自动识别的文本，可能没有标点、有错词。按上下文理解，错词按正确意思翻。
4. 游戏术语用国内玩家和解说的通用叫法（如 baron→大龙，drake/dragon→小龙，herald→先锋，gank→抓人，jungle→打野，support→辅助，ADC/bot→下路/AD，mid→中路，top→上路，tower/turret→塔，inhibitor→水晶，nexus→基地，teamfight→团战，lane→线/对线，CS/farm→补刀/发育，ult→大招，flash→闪现）。
5. 选手名、战队名保留英文原样（如 Faker、T1、GEN），除非词表另有规定。
6. 字幕格式：句末不加句号；句中停顿用空格或逗号；问号、感叹号可以保留。
7. 词表里的译法必须遵守。`

function formatGlossary(entries: GlossaryEntry[], text: string): string {
  // 词表很长时只带这一批用得到的词条
  const lower = text.toLowerCase()
  const used =
    entries.length <= 40 ? entries : entries.filter((e) => lower.includes(e.en.toLowerCase()))
  if (used.length === 0) return ''
  return used.map((e) => `${e.en} → ${e.zh}${e.note ? `（${e.note}）` : ''}`).join('\n')
}

export function buildSystemPrompt(s: TranslateSettings, kind: WordsFile['kind']): string {
  const parts = [
    DEFAULT_SYSTEM_PROMPT,
    `断句限制：每条中文不超过 ${s.maxChars} 个字；每条对应的英文时长不超过 ${s.maxDuration} 秒（看每个词前面的时间）。超过就在语义合适的地方再断开。`,
    kind === 'manual'
      ? '注意：输入的每一行是一个短语，编号是短语编号。segments 只能按短语编号断开，不能把一个短语拆开。'
      : '',
    s.customPrompt.trim() ? `用户的额外要求（优先遵守）：\n${s.customPrompt.trim()}` : '',
    `输出格式：只输出一个 JSON 对象，不要输出其他文字：
{"segments":[{"from":起始编号,"to":结束编号,"zh":"这一句的中文"}, ...]}
- from/to 是输入里的编号（闭区间），按顺序排列。
- 第一条的 from 必须是要翻译部分的第一个编号，最后一条的 to 必须是最后一个编号。
- 相邻两条首尾相接：后一条的 from = 前一条的 to + 1。不能遗漏、不能重叠。`
  ]
  return parts.filter(Boolean).join('\n\n')
}

function formatWords(words: Word[], from: number, to: number): string {
  const lines: string[] = []
  for (let k = from; k <= to; k++) {
    const w = words[k]
    lines.push(`${w.i} [${w.start.toFixed(1)}] ${w.text}`)
  }
  return lines.join('\n')
}

export function buildUserPrompt(words: Word[], b: Batch, glossary: GlossaryEntry[]): string {
  const ctxFrom = Math.max(0, b.start - CONTEXT_WORDS)
  const ctxTo = Math.min(words.length - 1, b.end + CONTEXT_WORDS)
  const text = words
    .slice(ctxFrom, ctxTo + 1)
    .map((w) => w.text)
    .join(' ')
  const glossaryText = formatGlossary(glossary, text)

  const parts: string[] = []
  if (glossaryText) parts.push(`【词表】\n${glossaryText}`)
  if (ctxFrom < b.start) {
    parts.push(`【前文，只用来理解，不要翻译】\n${formatWords(words, ctxFrom, b.start - 1)}`)
  }
  parts.push(
    `【要翻译的部分：编号 ${b.start}–${b.end}】（每行：编号 [开始秒数] 英文）\n${formatWords(words, b.start, b.end)}`
  )
  if (ctxTo > b.end) {
    parts.push(`【后文，只用来理解，不要翻译】\n${formatWords(words, b.end + 1, ctxTo)}`)
  }
  parts.push(`请输出 JSON，segments 覆盖编号 ${b.start} 到 ${b.end}。`)
  return parts.join('\n\n')
}
