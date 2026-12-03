import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { generateText, tool, type LanguageModel } from 'ai'
import { z } from 'zod'
import type { LlmTestResult } from '@shared/subtitle'
import { getLlmConfig } from '../settings'

/** LLM 报错归类成用户看得懂的提示（方案 §12） */
export function describeLlmError(err: unknown): string {
  const e = err as { statusCode?: number; message?: string; cause?: unknown }
  const msg = e?.message ?? String(err)
  const status = e?.statusCode
  if (status === 401 || status === 403 || /401|unauthorized|invalid api key/i.test(msg)) {
    return 'API Key 无效，请到设置页检查'
  }
  if (status === 404 || /model.*not.*(found|exist)/i.test(msg)) {
    return '找不到这个模型，请检查 Base URL 和模型名'
  }
  if (status === 429 || /rate limit|quota|insufficient/i.test(msg)) {
    return '请求太频繁或额度不足，稍后再试'
  }
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|fetch failed|network|timeout/i.test(msg)) {
    return '网络连接失败，请检查网络或 Base URL'
  }
  return msg
}

export async function getModel(): Promise<LanguageModel> {
  const cfg = await getLlmConfig()
  if (!cfg.baseURL || !cfg.model)
    throw new Error('还没有配置 LLM，请到设置页填写 Base URL 和模型名')
  if (!cfg.apiKey) throw new Error('还没有填写 API Key，请到设置页填写')
  const provider = createOpenAICompatible({
    name: 'bilicut-llm',
    baseURL: cfg.baseURL.replace(/\/+$/, ''),
    apiKey: cfg.apiKey
  })
  return provider.chatModel(cfg.model)
}

/** 测试连接：先发一句普通请求，再测能不能调用工具（字幕助手需要） */
export async function testLlm(): Promise<LlmTestResult> {
  let model: LanguageModel
  try {
    model = await getModel()
  } catch (err) {
    return { ok: false, toolCalling: false, message: (err as Error).message }
  }

  const t0 = Date.now()
  try {
    await generateText({
      model,
      prompt: '回复 OK 两个字母即可。',
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(30_000)
    })
  } catch (err) {
    return { ok: false, toolCalling: false, message: describeLlmError(err) }
  }
  const latencyMs = Date.now() - t0

  let toolCalling: boolean
  try {
    const res = await generateText({
      model,
      prompt: '现在是几点？请调用 get_time 工具。',
      tools: {
        get_time: tool({
          description: '获取当前时间',
          inputSchema: z.object({ timezone: z.string().describe('时区，例如 Asia/Shanghai') })
        })
      },
      toolChoice: 'required',
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(30_000)
    })
    toolCalling = res.toolCalls.length > 0
  } catch {
    toolCalling = false
  }

  return {
    ok: true,
    toolCalling,
    latencyMs,
    message: toolCalling
      ? '连接成功，支持工具调用'
      : '连接成功，但这个模型不支持工具调用，字幕助手无法使用'
  }
}
