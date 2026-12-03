import { generateText, Output, tool, type LanguageModel } from 'ai'
import { z } from 'zod'
import {
  formatTime,
  proposeCueChange,
  stagedView,
  type Change,
  type Changeset,
  type Cue,
  type GlossaryEntry,
  type GlossaryScope,
  type Word
} from '@shared/subtitle'
import { lookupGlossary } from './glossary'

/** 一次调用最多返回多少行，防止把上下文撑爆 */
const MAX_SEARCH_RESULTS = 200
const MAX_GET_CUES = 80

/**
 * 一轮对话里工具共享的状态。
 * 工具只读写 `changes`（暂存区），不直接改字幕；这一轮结束后由 agent.ts 交给 subtitleStore。
 */
export interface ToolState {
  workspaceId: string
  /** current.json 的内容（这一轮开始时） */
  current: () => Cue[]
  words: Word[]
  changes: Change[]
  glossary: GlossaryEntry[]
  translatePrompt: string
  maxChars: number
  model: LanguageModel
  abortSignal: AbortSignal
  newId: () => string
}

function staged(st: ToolState): Cue[] {
  const cs: Changeset = { turnId: '', prompt: '', baseVersion: 0, changes: st.changes }
  return stagedView(st.current(), cs).cues
}

/** 给模型看的一行 */
function row(c: Cue, index: number, st: ToolState, withWords = false): Record<string, unknown> {
  const r: Record<string, unknown> = {
    id: c.id,
    row: index + 1,
    time: `${formatTime(c.start)} → ${formatTime(c.end)}`,
    en: c.en,
    zh: c.zh
  }
  if (c.edited?.time) r.timeLocked = true
  if (c.edited?.zh) r.zhEditedByUser = true
  if (withWords && c.from !== undefined && c.to !== undefined) {
    r.words = st.words
      .slice(c.from, c.to + 1)
      .map((w) => `${w.i}:${w.text}`)
      .join(' ')
  }
  return r
}

function propose(
  st: ToolState,
  targetIds: string[],
  after: Cue[],
  kind: 'edit' | 'split' | 'merge' | 'retranslate',
  reason?: string
): void {
  st.changes = proposeCueChange({
    current: st.current(),
    changes: st.changes,
    targetIds,
    after,
    kind,
    reason,
    newId: st.newId()
  })
}

function wordsText(st: ToolState, from: number, to: number): string {
  return st.words
    .slice(from, to + 1)
    .map((w) => w.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// 返回类型交给 TS 推断：每个工具的输入输出类型都要保留，手写太长
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function buildTools(st: ToolState) {
  return {
    search_cues: tool({
      description:
        '按文字查找字幕，返回匹配的行（暂存修改已叠加）。要找全某个词时，en 和 zh 都要搜，也要考虑大小写、复数、常见误识别和已有的中文译法。',
      inputSchema: z.object({
        query: z.string().min(1).describe('要找的文字；regex 为 true 时是 JavaScript 正则'),
        field: z.enum(['en', 'zh', 'both']).default('both'),
        regex: z.boolean().default(false)
      }),
      execute: async (input) => {
        const { query, field, regex } = input
        let test: (s: string) => boolean
        if (regex) {
          let re: RegExp
          try {
            re = new RegExp(query, 'i')
          } catch (err) {
            return { error: `正则写错了：${(err as Error).message}` }
          }
          test = (s) => re.test(s)
        } else {
          const q = query.toLowerCase()
          test = (s) => s.toLowerCase().includes(q)
        }
        const cues = staged(st)
        const hits = cues
          .map((c, i) => ({ c, i }))
          .filter(({ c }) => (field !== 'zh' && test(c.en)) || (field !== 'en' && test(c.zh)))
        return {
          total: hits.length,
          truncated: hits.length > MAX_SEARCH_RESULTS,
          matches: hits.slice(0, MAX_SEARCH_RESULTS).map(({ c, i }) => row(c, i, st))
        }
      }
    }),

    get_cues: tool({
      description:
        '读取字幕行（原文、译文、时间）。可以按 id、按时间范围（秒）或按行号范围读。带 words 字段的行可以用词编号拆分。',
      inputSchema: z.object({
        ids: z.array(z.string()).optional(),
        timeRange: z.object({ start: z.number(), end: z.number() }).optional(),
        rowRange: z
          .object({ from: z.number().int().min(1), to: z.number().int().min(1) })
          .optional()
          .describe('行号，从 1 开始，含两端')
      }),
      execute: async (input) => {
        const { ids, timeRange, rowRange } = input
        const cues = staged(st)
        let picked = cues.map((c, i) => ({ c, i }))
        if (ids?.length) picked = picked.filter(({ c }) => ids.includes(c.id))
        if (timeRange) {
          picked = picked.filter(({ c }) => c.end >= timeRange.start && c.start <= timeRange.end)
        }
        if (rowRange)
          picked = picked.filter(({ i }) => i + 1 >= rowRange.from && i + 1 <= rowRange.to)
        if (!ids?.length && !timeRange && !rowRange)
          return { error: '至少给 ids、timeRange、rowRange 之一' }
        const missing = ids?.filter((id) => !cues.some((c) => c.id === id)) ?? []
        return {
          total: picked.length,
          truncated: picked.length > MAX_GET_CUES,
          cues: picked.slice(0, MAX_GET_CUES).map(({ c, i }) => row(c, i, st, true)),
          ...(missing.length ? { notFound: missing } : {})
        }
      }
    }),

    propose_edit: tool({
      description: '修改译文（中文）。可以一次改多行。修改进入暂存区，用户确认后才生效。',
      inputSchema: z.object({
        edits: z.array(z.object({ id: z.string(), zh: z.string() })).min(1),
        reason: z.string().optional().describe('一句话说明为什么改，显示给用户')
      }),
      execute: async (input) => {
        const { edits, reason } = input
        const failed: { id: string; error: string }[] = []
        let staged_ = 0
        for (const e of edits) {
          const cur = staged(st).find((c) => c.id === e.id)
          if (!cur) {
            failed.push({ id: e.id, error: '找不到这一行' })
            continue
          }
          if (cur.zh === e.zh) continue
          try {
            propose(st, [e.id], [{ ...cur, zh: e.zh }], 'edit', reason)
            staged_++
          } catch (err) {
            failed.push({ id: e.id, error: (err as Error).message })
          }
        }
        return { staged: staged_, unchanged: edits.length - staged_ - failed.length, failed }
      }
    }),

    propose_split: tool({
      description:
        '把一行拆成两行。有 words 的行用 atWord（第二行从这个词编号开始），时间从词时间戳里取；没有 words 的行用 atChar 按英文字符位置拆，时间按比例分。两行的译文都要给。',
      inputSchema: z.object({
        id: z.string(),
        atWord: z.number().int().optional(),
        atChar: z.number().int().optional(),
        zh: z.tuple([z.string(), z.string()]).describe('拆开后两行各自的中文'),
        reason: z.string().optional()
      }),
      execute: async (input) => {
        const { id, atWord, atChar, zh, reason } = input
        const cur = staged(st).find((c) => c.id === id)
        if (!cur) return { error: '找不到这一行' }
        let a: Cue
        let b: Cue
        const secondId = st.newId()
        if (cur.from !== undefined && cur.to !== undefined && atWord !== undefined) {
          if (atWord <= cur.from || atWord > cur.to) {
            return { error: `atWord 必须在 ${cur.from + 1}..${cur.to} 之间` }
          }
          const t = clampSplit(st.words[atWord].start, cur)
          a = { ...cur, to: atWord - 1, end: t, en: wordsText(st, cur.from, atWord - 1), zh: zh[0] }
          b = {
            ...cur,
            id: secondId,
            from: atWord,
            start: t,
            en: wordsText(st, atWord, cur.to),
            zh: zh[1]
          }
        } else {
          const pos = atChar ?? nearestSpace(cur.en, Math.floor(cur.en.length / 2))
          if (pos <= 0 || pos >= cur.en.length) return { error: 'atChar 超出范围' }
          const ratio = pos / cur.en.length
          const t = clampSplit(cur.start + (cur.end - cur.start) * ratio, cur)
          const base = { ...cur, from: undefined, to: undefined }
          a = { ...base, end: t, en: cur.en.slice(0, pos).trim(), zh: zh[0] }
          b = { ...base, id: secondId, start: t, en: cur.en.slice(pos).trim(), zh: zh[1] }
        }
        try {
          propose(st, [id], [a, b], 'split', reason)
        } catch (err) {
          return { error: (err as Error).message }
        }
        return { ok: true, newIds: [a.id, b.id], times: [formatTime(a.start), formatTime(b.start)] }
      }
    }),

    propose_merge: tool({
      description: '把相邻的几行合并成一行。不给 zh 时直接拼接原译文。',
      inputSchema: z.object({
        ids: z.array(z.string()).min(2),
        zh: z.string().optional(),
        reason: z.string().optional()
      }),
      execute: async (input) => {
        const { ids, zh, reason } = input
        const cues = staged(st)
        const rows = cues.filter((c) => ids.includes(c.id))
        if (rows.length !== ids.length) return { error: '有的行找不到' }
        const first = rows[0]
        const last = rows[rows.length - 1]
        const hasWords = rows.every((r) => r.from !== undefined && r.to !== undefined)
        const merged: Cue = {
          id: first.id,
          start: first.start,
          end: last.end,
          from: hasWords ? first.from : undefined,
          to: hasWords ? last.to : undefined,
          en: rows.map((r) => r.en).join(' '),
          zh: zh ?? rows.map((r) => r.zh).join(' '),
          edited: rows.some((r) => r.edited?.time) ? { time: true } : undefined
        }
        try {
          propose(st, ids, [merged], 'merge', reason)
        } catch (err) {
          return { error: (err as Error).message }
        }
        return { ok: true, id: merged.id, zh: merged.zh }
      }
    }),

    retranslate: tool({
      description:
        '按新的要求重新翻译这几行（会参考前后文和词表），结果作为修改提议进入暂存区。适合「这段翻得太生硬」这类整体重翻的要求；只改个别词时用 propose_edit 更快。',
      inputSchema: z.object({
        ids: z.array(z.string()).min(1).max(60),
        instruction: z.string().describe('重新翻译的要求，比如「更口语」「保留选手 ID 不翻译」')
      }),
      execute: async (input) => {
        const { ids, instruction } = input
        const cues = staged(st)
        const idx = ids.map((id) => cues.findIndex((c) => c.id === id)).filter((i) => i >= 0)
        if (idx.length === 0) return { error: '找不到这些行' }
        const lo = Math.max(0, Math.min(...idx) - 3)
        const hi = Math.min(cues.length - 1, Math.max(...idx) + 3)
        const context = cues.slice(lo, hi + 1).map((c) => ({
          id: c.id,
          en: c.en,
          zh: c.zh,
          translate: ids.includes(c.id)
        }))
        const glossary = st.glossary.map((g) => `${g.en} → ${g.zh}`).join('\n')
        const { output } = await generateText({
          model: st.model,
          abortSignal: st.abortSignal,
          output: Output.object({
            schema: z.object({ items: z.array(z.object({ id: z.string(), zh: z.string() })) })
          }),
          system: [
            '你是英译中字幕翻译。只翻译 translate 为 true 的行，其余行只作上下文。',
            '直译为主，忠实原意，用中文口语习惯表达；LOL 赛事术语、选手和战队名按词表翻译。',
            `每行中文不超过 ${st.maxChars} 个字，不加句末句号。`,
            st.translatePrompt ? `用户的翻译要求：\n${st.translatePrompt}` : '',
            glossary ? `词表：\n${glossary}` : ''
          ]
            .filter(Boolean)
            .join('\n\n'),
          prompt: `这次的要求：${instruction}\n\n输入：\n${JSON.stringify(context)}\n\n输出 JSON：{"items":[{"id":"...","zh":"..."}]}，每个要翻译的行一条。`
        })
        const results: { id: string; zh: string }[] = []
        for (const item of output.items) {
          if (!ids.includes(item.id)) continue
          const cur = staged(st).find((c) => c.id === item.id)
          if (!cur || cur.zh === item.zh) continue
          try {
            propose(st, [cur.id], [{ ...cur, zh: item.zh }], 'retranslate', instruction)
            results.push(item)
          } catch {
            // 单行失败不影响其他行
          }
        }
        return { staged: results.length, results }
      }
    }),

    add_glossary: tool({
      description:
        '加一条词表（也需要用户确认）。scope：global 所有视频都用；project 只用于这个视频。',
      inputSchema: z.object({
        en: z.string().min(1),
        zh: z.string().min(1),
        scope: z.enum(['global', 'project']).default('global')
      }),
      execute: async (input) => {
        const { en, zh, scope } = input
        const previous = await lookupGlossary(st.workspaceId, en, scope as GlossaryScope)
        if (previous === zh) return { ok: true, note: '词表里已经有这一条了' }
        st.changes = [
          ...st.changes.filter(
            (c) =>
              !(
                c.type === 'glossary' &&
                c.scope === scope &&
                c.entry.en.toLowerCase() === en.toLowerCase()
              )
          ),
          {
            id: st.newId(),
            type: 'glossary',
            status: 'pending',
            entry: { en, zh },
            scope,
            previous
          }
        ]
        return { ok: true, staged: true, ...(previous ? { replaces: previous } : {}) }
      }
    })
  }
}

export type AgentTools = ReturnType<typeof buildTools>

/** 拆分点至少离两端 0.2 秒 */
function clampSplit(t: number, c: Cue): number {
  const min = c.start + 0.2
  const max = c.end - 0.2
  if (min >= max) return (c.start + c.end) / 2
  return Math.min(max, Math.max(min, t))
}

function nearestSpace(s: string, pos: number): number {
  for (let d = 0; d < s.length; d++) {
    if (s[pos + d] === ' ') return pos + d
    if (s[pos - d] === ' ') return pos - d
  }
  return pos
}

/** 工具调用的一句话描述（对话面板里显示） */
export function describeToolCall(name: string, input: Record<string, unknown>): string {
  switch (name) {
    case 'search_cues':
      return `搜索「${input.query}」`
    case 'get_cues':
      return input.ids
        ? `读取 ${(input.ids as unknown[]).length} 行`
        : input.timeRange
          ? `读取 ${formatTime((input.timeRange as { start: number }).start)} 附近的字幕`
          : '读取字幕'
    case 'propose_edit':
      return `修改 ${(input.edits as unknown[])?.length ?? 0} 行译文`
    case 'propose_split':
      return '拆分一行'
    case 'propose_merge':
      return `合并 ${(input.ids as unknown[])?.length ?? 0} 行`
    case 'retranslate':
      return `重新翻译 ${(input.ids as unknown[])?.length ?? 0} 行`
    case 'add_glossary':
      return `加词条 ${input.en} → ${input.zh}`
    default:
      return name
  }
}

export function describeToolResult(name: string, output: unknown): string | undefined {
  const o = output as Record<string, unknown> | undefined
  if (!o) return undefined
  if (typeof o.error === 'string') return o.error
  if (name === 'search_cues') return `找到 ${o.total} 处`
  if (name === 'get_cues') return `${o.total} 行`
  if (name === 'propose_edit' || name === 'retranslate') {
    const failed = (o.failed as unknown[] | undefined)?.length ?? 0
    return `暂存 ${o.staged} 处${failed ? `，${failed} 处失败` : ''}`
  }
  return undefined
}
