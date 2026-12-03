import { app, safeStorage } from 'electron'
import { join } from 'path'
import { generateText, tool, type LanguageModel } from 'ai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { z } from 'zod'
import type { LlmConfigPatch, LlmConfigView, LlmTestResult } from '@shared/subtitle'
import { readJson, writeJsonAtomic } from './fsutil'

/**
 * LLM 配置（方案 §5.1、§11）：OpenAI 兼容接口，用户自己提供 Key。
 * Key 用 safeStorage（底层是 macOS 钥匙串）加密后落盘。
 *
 * TODO(合并 M3)：翻译和字幕助手共用这份配置，M3 的设置项（自定义 Prompt、字数上限）也放这里。
 */

interface StoredConfig {
  baseURL: string
  model: string
  /** base64(safeStorage.encryptString(key)) */
  apiKeyEnc?: string
  translatePrompt: string
  maxChars: number
}

const DEFAULTS: StoredConfig = {
  baseURL: 'https://api.openai.com/v1',
  model: '',
  translatePrompt: '',
  maxChars: 20
}

function configPath(): string {
  return join(app.getPath('userData'), 'llm.json')
}

let cache: StoredConfig | null = null

async function load(): Promise<StoredConfig> {
  if (!cache) cache = { ...DEFAULTS, ...(await readJson<Partial<StoredConfig>>(configPath(), {})) }
  return cache
}

function decryptKey(cfg: StoredConfig): string {
  if (!cfg.apiKeyEnc) return ''
  try {
    return safeStorage.decryptString(Buffer.from(cfg.apiKeyEnc, 'base64'))
  } catch {
    return ''
  }
}

function view(cfg: StoredConfig): LlmConfigView {
  return {
    baseURL: cfg.baseURL,
    model: cfg.model,
    hasKey: Boolean(cfg.apiKeyEnc),
    translatePrompt: cfg.translatePrompt,
    maxChars: cfg.maxChars
  }
}

export async function getLlmConfig(): Promise<LlmConfigView> {
  return view(await load())
}

export async function setLlmConfig(patch: LlmConfigPatch): Promise<LlmConfigView> {
  const cfg = { ...(await load()) }
  if (patch.baseURL !== undefined) cfg.baseURL = patch.baseURL.trim().replace(/\/+$/, '')
  if (patch.model !== undefined) cfg.model = patch.model.trim()
  if (patch.translatePrompt !== undefined) cfg.translatePrompt = patch.translatePrompt
  if (patch.maxChars !== undefined) {
    cfg.maxChars = Math.max(8, Math.min(60, Math.round(patch.maxChars)))
  }
  if (patch.apiKey !== undefined) {
    const key = patch.apiKey.trim()
    if (!key) delete cfg.apiKeyEnc
    else {
      if (!safeStorage.isEncryptionAvailable())
        throw new Error('系统钥匙串不可用，无法保存 API Key')
      cfg.apiKeyEnc = safeStorage.encryptString(key).toString('base64')
    }
  }
  await writeJsonAtomic(configPath(), cfg)
  cache = cfg
  return view(cfg)
}

export class LlmNotConfiguredError extends Error {
  constructor() {
    super('还没有配置 LLM：请在设置里填写 Base URL、API Key 和模型名')
  }
}

export async function getModel(): Promise<{ model: LanguageModel; config: LlmConfigView }> {
  const cfg = await load()
  const apiKey = decryptKey(cfg)
  if (!cfg.baseURL || !cfg.model || !apiKey) throw new LlmNotConfiguredError()
  const provider = createOpenAICompatible({
    name: 'bilicut',
    baseURL: cfg.baseURL,
    apiKey,
    supportsStructuredOutputs: false
  })
  return { model: provider(cfg.model), config: view(cfg) }
}

/** 把 LLM 报错归类成用户看得懂的提示（方案 §12） */
export function describeLlmError(err: unknown): string {
  if (err instanceof LlmNotConfiguredError) return err.message
  const e = err as { statusCode?: number; message?: string; responseBody?: string }
  const raw = `${e?.message ?? ''} ${e?.responseBody ?? ''}`
  if (e?.statusCode === 401 || /401|invalid.*api.?key|unauthorized/i.test(raw)) {
    return 'API Key 无效，请去设置页检查'
  }
  if (e?.statusCode === 404 || /model.*not.*(found|exist)/i.test(raw)) {
    return '找不到这个模型，请检查模型名和 Base URL'
  }
  if (e?.statusCode === 429) return '请求太频繁或额度不足（429），稍后再试'
  if (/tool|function.?call/i.test(raw) && /support|invalid|unknown/i.test(raw)) {
    return '当前模型不支持工具调用，字幕助手用不了，请换一个模型'
  }
  if (/fetch failed|ECONN|ETIMEDOUT|ENOTFOUND|network/i.test(raw)) {
    return '网络连接失败，请检查网络或 Base URL'
  }
  return e?.message ? `调用 LLM 出错：${e.message}` : '调用 LLM 出错'
}

/** 测试连接，同时检查能否调用工具（方案 §11） */
export async function testLlm(): Promise<LlmTestResult> {
  let model: LanguageModel
  try {
    model = (await getModel()).model
  } catch (err) {
    return { ok: false, tools: false, message: describeLlmError(err) }
  }
  try {
    const res = await generateText({
      model,
      prompt: '调用 ping 工具，参数 text 填 "ok"。',
      tools: {
        ping: tool({
          description: '连通性测试',
          inputSchema: z.object({ text: z.string() }),
          execute: async ({ text }) => text
        })
      },
      toolChoice: 'required',
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(30_000)
    })
    const called = res.toolCalls.some((c) => c.toolName === 'ping')
    return called
      ? { ok: true, tools: true, message: '连接成功，模型支持工具调用' }
      : { ok: true, tools: false, message: '连接成功，但模型没有调用工具，字幕助手可能用不了' }
  } catch (err) {
    const msg = describeLlmError(err)
    // 工具调用失败时再试一次纯文本，区分「连不上」和「不支持工具」
    try {
      await generateText({
        model,
        prompt: '回复 ok',
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(30_000)
      })
      return { ok: true, tools: false, message: `连接成功，但工具调用失败：${msg}` }
    } catch {
      return { ok: false, tools: false, message: msg }
    }
  }
}
