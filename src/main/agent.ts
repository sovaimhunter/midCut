import { EventEmitter } from 'events'
import { randomUUID } from 'crypto'
import { generateText, isStepCount, streamText, type ModelMessage } from 'ai'
import {
  formatTime,
  isOpen,
  stagedView,
  type AgentContext,
  type AgentEvent,
  type ChatLog,
  type ChatMessage,
  type Cue,
  type GlossaryEntry
} from '@shared/subtitle'
import { buildTools, describeToolCall, describeToolResult, type ToolState } from './agentTools'
import { agentStore } from './agentStore'
import { effectiveGlossary } from './glossary'
import { describeLlmError, getModel } from './llm/client'
import { getSettings } from './settings'
import { readHistory } from './subtitles'

/** 最大步数，防止死循环（方案 §8.5） */
const MAX_STEPS = 24
/** 带给模型的最近对话轮数 */
const KEEP_ROUNDS = 8
/** 超过这么多轮没有摘要的对话，就把旧的压成摘要 */
const SUMMARIZE_AFTER_ROUNDS = 14
/** 选中行超过这个数，只给 id 让模型自己用工具读 */
const MAX_INLINE_SELECTED = 30

/**
 * 字幕智能体（方案 §8）。跑在主进程里，流式结果通过 'event' 推给渲染进程。
 * 每个工作区同时只有一轮对话在跑。
 */
class SubtitleAgent extends EventEmitter {
  private running = new Map<string, AbortController>()

  isRunning(workspaceId: string): boolean {
    return this.running.has(workspaceId)
  }

  stop(workspaceId: string): void {
    this.running.get(workspaceId)?.abort()
  }

  private emitEvent(e: AgentEvent): void {
    this.emit('event', e)
  }

  async clearChat(workspaceId: string): Promise<ChatLog> {
    if (this.isRunning(workspaceId)) throw new Error('助手正在处理，先停止再清空')
    const chat: ChatLog = { messages: [] }
    await agentStore.saveChat(workspaceId, chat)
    return chat
  }

  /** 发一条消息。立即返回，结果通过事件推送 */
  async send(workspaceId: string, text: string, ctx: AgentContext): Promise<void> {
    if (this.isRunning(workspaceId)) throw new Error('助手还在处理上一条消息')
    const prompt = text.trim()
    if (!prompt) return

    const session = await agentStore.get(workspaceId)
    const abort = new AbortController()
    this.running.set(workspaceId, abort)

    const now = new Date().toISOString()
    const userMsg: ChatMessage = { id: randomUUID(), role: 'user', text: prompt, createdAt: now }
    const reply: ChatMessage = {
      id: randomUUID(),
      role: 'assistant',
      text: '',
      createdAt: now,
      tools: []
    }
    const prior = session.chat
    let chat: ChatLog = { ...prior, messages: [...prior.messages, userMsg, reply] }
    await agentStore.saveChat(workspaceId, chat)
    this.emitEvent({ workspaceId, type: 'start', message: userMsg })
    this.emitEvent({ workspaceId, type: 'start', message: reply })

    // 后台跑，不阻塞 IPC 调用
    void this.run(workspaceId, prompt, ctx, prior, reply, abort)
      .catch((err) => {
        if (!abort.signal.aborted) reply.error = describeLlmError(err)
      })
      .finally(async () => {
        if (abort.signal.aborted) reply.aborted = true
        this.running.delete(workspaceId)
        await agentStore.endRun(workspaceId)
        chat = { ...(await agentStore.get(workspaceId)).chat }
        chat.messages = chat.messages.map((m) => (m.id === reply.id ? { ...reply } : m))
        await agentStore.saveChat(workspaceId, chat)
        this.emitEvent({ workspaceId, type: 'done', message: { ...reply } })
      })
  }

  private async run(
    workspaceId: string,
    prompt: string,
    ctx: AgentContext,
    prior: ChatLog,
    reply: ChatMessage,
    abort: AbortController
  ): Promise<void> {
    const [model, settings] = await Promise.all([getModel(), getSettings()])
    const config = {
      translatePrompt: settings.translate.customPrompt,
      maxChars: settings.translate.maxChars
    }
    await agentStore.beginRun(workspaceId)
    const session = await agentStore.get(workspaceId)
    const glossary = await effectiveGlossary(workspaceId)
    const baseVersion = (await readHistory(workspaceId)).head

    const history = await this.compactHistory(workspaceId, prior, model)
    const baseChanges = session.changeset?.changes.filter(isOpen) ?? []
    const state: ToolState = {
      workspaceId,
      current: () => session.cues,
      words: session.words,
      changes: baseChanges,
      glossary,
      translatePrompt: config.translatePrompt,
      maxChars: config.maxChars,
      model,
      abortSignal: abort.signal,
      newId: () => agentStore.newId()
    }

    const system = buildSystemPrompt({
      cues: stagedView(session.cues, session.changeset).cues,
      ctx,
      glossary,
      translatePrompt: config.translatePrompt,
      maxChars: config.maxChars,
      pending: baseChanges.length,
      summary: history.summary
    })

    const result = streamText({
      model,
      system,
      messages: [...history.messages, { role: 'user', content: prompt }],
      tools: buildTools(state),
      stopWhen: isStepCount(MAX_STEPS),
      abortSignal: abort.signal,
      maxRetries: 1
    })

    const tools = reply.tools!
    for await (const part of result.fullStream) {
      switch (part.type) {
        case 'text-delta':
          reply.text += part.text
          this.emitEvent({ workspaceId, type: 'text', messageId: reply.id, delta: part.text })
          break
        case 'tool-call': {
          const t = {
            id: part.toolCallId,
            name: part.toolName,
            summary: describeToolCall(part.toolName, (part.input ?? {}) as Record<string, unknown>),
            status: 'running' as const
          }
          tools.push(t)
          this.emitEvent({ workspaceId, type: 'tool', messageId: reply.id, tool: t })
          break
        }
        case 'tool-result':
        case 'tool-error': {
          const t = tools.find((x) => x.id === part.toolCallId)
          if (!t) break
          const out =
            part.type === 'tool-result' ? part.output : { error: describeLlmError(part.error) }
          const note = describeToolResult(part.toolName, out)
          const failed =
            part.type === 'tool-error' || typeof (out as { error?: unknown })?.error === 'string'
          t.status = failed ? 'error' : 'done'
          if (note) t.summary = `${t.summary.split(' · ')[0]} · ${note}`
          this.emitEvent({ workspaceId, type: 'tool', messageId: reply.id, tool: { ...t } })
          // 每次提议后都把暂存区推给界面
          if (
            part.toolName.startsWith('propose_') ||
            part.toolName === 'retranslate' ||
            part.toolName === 'add_glossary'
          ) {
            await this.publishChangeset(workspaceId, prompt, state, baseVersion)
          }
          break
        }
        case 'error':
          throw part.error
      }
    }

    await this.publishChangeset(workspaceId, prompt, state, baseVersion)
    const added = state.changes.filter((c) => !baseChanges.some((b) => b.id === c.id)).length
    reply.changeCount = added
    if (!reply.text.trim()) {
      reply.text = added ? `已提出 ${added} 处修改，请在右侧确认。` : '没有需要修改的地方。'
    }
  }

  private async publishChangeset(
    workspaceId: string,
    prompt: string,
    state: ToolState,
    baseVersion: number
  ): Promise<void> {
    const changeset = state.changes.length
      ? { turnId: randomUUID(), prompt, baseVersion, changes: state.changes }
      : null
    // agentStore 会发 'changeset' 事件推给界面
    await agentStore.setChangeset(workspaceId, changeset)
  }

  /**
   * 上下文太长时只保留最近 KEEP_ROUNDS 轮，更早的压成一段摘要（方案 §8.5）。
   */
  private async compactHistory(
    workspaceId: string,
    chat: ChatLog,
    model: Awaited<ReturnType<typeof getModel>>
  ): Promise<{ messages: ModelMessage[]; summary?: string }> {
    let { summary, summarizedUntil = 0 } = chat
    const msgs = chat.messages
    const unsummarized = msgs.slice(summarizedUntil)
    if (unsummarized.length > SUMMARIZE_AFTER_ROUNDS * 2) {
      const cut = msgs.length - KEEP_ROUNDS * 2
      const old = msgs.slice(summarizedUntil, cut)
      try {
        const res = await generateText({
          model,
          maxRetries: 1,
          system:
            '把字幕助手和用户的对话压缩成一段简短的中文摘要，保留用户提过的偏好、译法约定和尚未完成的要求。',
          prompt: `${summary ? `之前的摘要：${summary}\n\n` : ''}${old.map(toTranscript).join('\n')}`
        })
        summary = res.text.trim()
        summarizedUntil = cut
        const latest = await agentStore.get(workspaceId)
        await agentStore.saveChat(workspaceId, { ...latest.chat, summary, summarizedUntil })
      } catch {
        // 摘要失败就直接截断，不影响这一轮
      }
    }
    const recent = msgs.slice(Math.max(summarizedUntil, msgs.length - KEEP_ROUNDS * 2))
    const messages: ModelMessage[] = recent
      .filter((m) => m.text.trim() || m.tools?.length)
      .map((m) =>
        m.role === 'user'
          ? { role: 'user', content: m.text }
          : { role: 'assistant', content: toTranscript(m).replace(/^助手：/, '') }
      )
    return { messages, summary }
  }
}

function toTranscript(m: ChatMessage): string {
  if (m.role === 'user') return `用户：${m.text}`
  const tools = m.tools?.length ? `\n（调用了：${m.tools.map((t) => t.summary).join('；')}）` : ''
  return `助手：${m.text}${tools}`
}

function buildSystemPrompt(p: {
  cues: Cue[]
  ctx: AgentContext
  glossary: GlossaryEntry[]
  translatePrompt: string
  maxChars: number
  pending: number
  summary?: string
}): string {
  const { cues, ctx } = p
  const line = (c: Cue, i: number): string =>
    `- [${c.id}] #${i + 1} ${formatTime(c.start)}→${formatTime(c.end)}${c.edited?.time ? ' (时间已手动调整)' : ''}\n  en: ${c.en}\n  zh: ${c.zh}`

  const sections: string[] = []
  sections.push(`你是 BiliCut 的字幕助手。用户在校对一个英文 LOL 赛事相关视频的中文硬字幕，会用自然语言让你改字幕。

规则：
- 你不能直接改字幕。所有修改都用 propose_edit / propose_split / propose_merge / retranslate / add_glossary 提出，进入暂存区，用户在界面上逐条确认。
- 先用 search_cues / get_cues 读到要改的行再动手，不要凭记忆猜 id 或原文。全文没有给你，需要哪部分就用工具读。
- 「全部」「所有」类要求要找全：英文和中文两列都要搜，注意大小写、复数、所有格和自动字幕的误识别。
- 译文直译为主，忠实原意；每条中文不超过 ${p.maxChars} 个字，不加句末句号。
- 时间由词时间戳决定。标了「时间已手动调整」的行，除非用户明确要求，不要拆分或合并它。
- 用户说「这段」「这几句」「选中的」，指的是下面的「选中的行」；说「这里」「刚才那句」，指播放位置附近的行。
- 用户要求加词表时用 add_glossary，并且同时把字幕里对应的译法改掉。
- 完成后用一两句中文告诉用户做了什么、改了多少处；没找到就直说。不要把每一处修改都列出来，界面上会列出来。`)

  sections.push(
    `字幕概况：共 ${cues.length} 行，时长 ${formatTime(cues[cues.length - 1]?.end ?? 0)}。暂存区里已有 ${p.pending} 处待确认的修改（再次修改同一行会覆盖）。`
  )

  const selected = cues
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => p.ctx.selectedIds.includes(c.id))
  if (selected.length === 0) {
    sections.push('选中的行：无')
  } else if (selected.length <= MAX_INLINE_SELECTED) {
    sections.push(
      `选中的行（${selected.length} 行）：\n${selected.map(({ c, i }) => line(c, i)).join('\n')}`
    )
  } else {
    sections.push(
      `选中的行：共 ${selected.length} 行，#${selected[0].i + 1} 到 #${selected[selected.length - 1].i + 1}，需要时用 get_cues 读取。id：${selected.map(({ c }) => c.id).join(', ')}`
    )
  }

  if (ctx.playhead !== null) {
    const at = cues.findIndex((c) => c.end >= ctx.playhead!)
    const lo = Math.max(0, (at < 0 ? cues.length : at) - 2)
    const near = cues.slice(lo, lo + 5)
    sections.push(
      `视频播放位置：${formatTime(ctx.playhead)}。附近的行：\n${near.map((c, k) => line(c, lo + k)).join('\n')}`
    )
  }

  if (p.glossary.length) {
    const list = p.glossary.slice(0, 300).map((g) => `${g.en} → ${g.zh}`)
    sections.push(`词表：\n${list.join('\n')}`)
  }
  if (p.translatePrompt.trim()) sections.push(`用户的翻译要求：\n${p.translatePrompt.trim()}`)
  if (p.summary) sections.push(`更早的对话摘要：\n${p.summary}`)
  return sections.join('\n\n')
}

export const subtitleAgent = new SubtitleAgent()
