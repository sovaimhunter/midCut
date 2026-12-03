/**
 * 字幕和翻译相关的共享类型（方案 §7）。
 * 只放类型和常量，不能引用 Node 或 DOM 的 API。
 */

/** 去重后的一个词（人工字幕时是一整个 cue，当成「词组」） */
export interface Word {
  i: number
  text: string
  /** 秒 */
  start: number
  end: number
}

/** subtitles/words.json */
export interface WordsFile {
  version: 1
  /** auto：自动字幕，有逐词时间戳；manual：人工字幕，按 cue 粒度 */
  kind: 'auto' | 'manual'
  words: Word[]
}

export interface Cue {
  id: string
  /** 对应的词编号；手动新增的字幕没有这两个字段 */
  from?: number
  to?: number
  /** 秒；翻译时由词时间戳推出，之后可以手动修改 */
  start: number
  end: number
  en: string
  zh: string
  /** 被手动改过的字段 */
  edited?: { time?: boolean; en?: boolean; zh?: boolean }
}

/** subtitles/current.json */
export interface CuesFile {
  version: 1
  cues: Cue[]
}

// ---------- 设置 ----------

export interface LlmSettings {
  baseURL: string
  model: string
  /** 渲染进程拿不到明文 Key，只知道有没有配置 */
  hasApiKey: boolean
}

export interface TranslateSettings {
  /** 用户自定义的翻译要求，追加在默认 Prompt 后面 */
  customPrompt: string
  /** 单条中文字数上限 */
  maxChars: number
  /** 单条时长上限（秒） */
  maxDuration: number
  /** 同时翻译几批 */
  concurrency: number
}

export interface GlossaryEntry {
  en: string
  zh: string
  note?: string
}

export interface AppSettings {
  llm: LlmSettings
  translate: TranslateSettings
}

/** 渲染进程提交的设置修改；apiKey 不传表示不改，传空字符串表示清除 */
export interface AppSettingsPatch {
  llm?: Partial<Omit<LlmSettings, 'hasApiKey'>> & { apiKey?: string }
  translate?: Partial<TranslateSettings>
}

export const DEFAULT_TRANSLATE_SETTINGS: TranslateSettings = {
  customPrompt: '',
  maxChars: 20,
  maxDuration: 6,
  concurrency: 3
}

export interface LlmTestResult {
  ok: boolean
  /** 模型能不能调用工具（字幕助手需要） */
  toolCalling: boolean
  latencyMs?: number
  message: string
}

// ---------- 翻译状态 ----------

/** 某个工作区翻译步骤的概况，给界面显示用 */
export interface TranslateOverview {
  workspaceDir: string
  /** 有没有找到 source/subs.en.vtt */
  hasVtt: boolean
  kind?: WordsFile['kind']
  wordCount?: number
  /** 已完成 / 总批次（有中间进度时） */
  batchesDone?: number
  batchesTotal?: number
  /** current.json 是否存在 */
  hasCues: boolean
  cueCount?: number
}

/** 校验提示（不阻止保存，只标黄） */
export type CueWarning = 'tooLong' | 'tooLongDuration' | 'tooShort' | 'overlap' | 'emptyZh'

/** 把字幕翻译结果的问题标出来；渲染进程和主进程都能用 */
export function cueWarnings(
  cue: Cue,
  next: Cue | undefined,
  s: Pick<TranslateSettings, 'maxChars' | 'maxDuration'>
): CueWarning[] {
  const w: CueWarning[] = []
  if (!cue.zh.trim()) w.push('emptyZh')
  if ([...cue.zh].length > s.maxChars) w.push('tooLong')
  const dur = cue.end - cue.start
  if (dur > s.maxDuration + 0.5) w.push('tooLongDuration')
  if (dur < 0.3) w.push('tooShort')
  if (next && next.start < cue.end - 0.001) w.push('overlap')
  return w
}
