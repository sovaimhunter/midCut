import { useEffect, useState } from 'react'
import { CheckCircle2, Loader2, Plus, Trash2, XCircle } from 'lucide-react'
import type { GlossaryEntry, LlmConfigView, LlmTestResult } from '@shared/subtitle'
import { Button } from '@renderer/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@renderer/components/ui/card'

const inputCls =
  'h-9 w-full rounded-md border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring/50'

/** 设置 → LLM（方案 §11）。TODO(合并 M3)：和 M3 的翻译设置合并成一张卡片 */
export function LlmCard(): React.JSX.Element {
  const [cfg, setCfg] = useState<LlmConfigView | null>(null)
  const [baseURL, setBaseURL] = useState('')
  const [model, setModel] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [result, setResult] = useState<LlmTestResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void window.api.llm.get().then((c) => {
      setCfg(c)
      setBaseURL(c.baseURL)
      setModel(c.model)
    })
  }, [])

  const save = async (): Promise<LlmConfigView | null> => {
    setSaving(true)
    setError(null)
    try {
      const next = await window.api.llm.set({ baseURL, model, ...(apiKey ? { apiKey } : {}) })
      setCfg(next)
      setApiKey('')
      return next
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      return null
    } finally {
      setSaving(false)
    }
  }

  const test = async (): Promise<void> => {
    if (!(await save())) return
    setTesting(true)
    setResult(null)
    try {
      setResult(await window.api.llm.test())
    } finally {
      setTesting(false)
    }
  }

  const dirty = cfg && (baseURL !== cfg.baseURL || model !== cfg.model || apiKey !== '')

  return (
    <Card>
      <CardHeader>
        <CardTitle>LLM</CardTitle>
        <CardDescription>
          翻译和字幕助手用的模型，OpenAI 兼容接口；字幕助手需要模型支持工具调用
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <label className="flex flex-col gap-1">
          <span className="text-muted-foreground">Base URL</span>
          <input
            className={inputCls}
            value={baseURL}
            onChange={(e) => setBaseURL(e.target.value)}
            placeholder="https://api.openai.com/v1"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-muted-foreground">API Key</span>
          <input
            className={inputCls}
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={cfg?.hasKey ? '已保存（加密存储在钥匙串），留空不修改' : 'sk-…'}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-muted-foreground">模型名</span>
          <input
            className={inputCls}
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="gpt-4.1 / deepseek-chat / …"
          />
        </label>
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={save} disabled={!dirty || saving}>
            {saving && <Loader2 className="animate-spin" />}
            保存
          </Button>
          <Button size="sm" variant="outline" onClick={test} disabled={testing}>
            {testing && <Loader2 className="animate-spin" />}
            测试连接
          </Button>
          {cfg?.hasKey && (
            <Button
              size="sm"
              variant="ghost"
              onClick={async () => setCfg(await window.api.llm.set({ apiKey: '' }))}
            >
              删除 Key
            </Button>
          )}
        </div>
        {error && <p className="text-destructive">{error}</p>}
        {result && (
          <p className="flex items-start gap-2">
            {result.ok && result.tools ? (
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
            ) : (
              <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
            )}
            {result.message}
          </p>
        )}
      </CardContent>
    </Card>
  )
}

/** 设置 → 全局词表（方案 §11）。导入导出 CSV 留给 M3 */
export function GlossaryCard(): React.JSX.Element {
  const [list, setList] = useState<GlossaryEntry[] | null>(null)
  const [en, setEn] = useState('')
  const [zh, setZh] = useState('')

  useEffect(() => {
    void window.api.glossary.getGlobal().then(setList)
  }, [])

  const save = async (next: GlossaryEntry[]): Promise<void> => {
    setList(await window.api.glossary.setGlobal(next))
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>全局词表</CardTitle>
        <CardDescription>
          所有视频的翻译和字幕助手都会遵守；字幕助手提议的词条确认后也会加到这里
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (!list || !en.trim() || !zh.trim()) return
            void save([...list, { en, zh }])
            setEn('')
            setZh('')
          }}
        >
          <input
            className={inputCls}
            value={en}
            onChange={(e) => setEn(e.target.value)}
            placeholder="英文，如 Faker"
          />
          <input
            className={inputCls}
            value={zh}
            onChange={(e) => setZh(e.target.value)}
            placeholder="中文，如 李哥"
          />
          <Button type="submit" size="icon" variant="outline" title="添加">
            <Plus />
          </Button>
        </form>
        {list && list.length > 0 && (
          <ul className="max-h-64 divide-y overflow-y-auto rounded-lg border">
            {list.map((e) => (
              <li key={e.en} className="flex items-center gap-3 px-3 py-1.5">
                <span className="w-1/3 truncate font-medium">{e.en}</span>
                <span className="flex-1 truncate">{e.zh}</span>
                <button
                  className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                  title="删除"
                  onClick={() => save(list.filter((x) => x.en !== e.en))}
                >
                  <Trash2 className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
