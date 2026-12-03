import { useState } from 'react'
import { CheckCircle2, CircleAlert, Loader2, PlugZap, Save } from 'lucide-react'
import type { LlmTestResult } from '@shared/subtitle'
import type { Settings } from '@shared/types'
import { Button } from '@renderer/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@renderer/components/ui/card'
import { Input } from '@renderer/components/ui/input'
import { useSettings } from '@renderer/stores/settings'

export function Field({
  label,
  hint,
  children
}: {
  label: string
  hint?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="font-medium">{label}</span>
      {children}
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </label>
  )
}

/** 表单只在挂载时从 settings 初始化，所以由外层在 settings 加载后再渲染 */
function LlmForm({ settings }: { settings: Settings }): React.JSX.Element {
  const update = useSettings((s) => s.update)
  const [baseURL, setBaseURL] = useState(settings.llm.baseURL)
  const [model, setModel] = useState(settings.llm.model)
  const [apiKey, setApiKey] = useState('')
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [result, setResult] = useState<LlmTestResult | null>(null)

  const dirty =
    baseURL !== settings.llm.baseURL || model !== settings.llm.model || apiKey.trim() !== ''

  const save = async (): Promise<void> => {
    setSaving(true)
    try {
      await update({ llm: { baseURL, model, ...(apiKey.trim() ? { apiKey } : {}) } })
      setApiKey('')
    } finally {
      setSaving(false)
    }
  }

  const test = async (): Promise<void> => {
    if (dirty) await save()
    setTesting(true)
    setResult(null)
    try {
      setResult(await window.api.settings.testLlm())
    } finally {
      setTesting(false)
    }
  }

  return (
    <CardContent className="flex flex-col gap-4">
      <Field label="Base URL" hint="OpenAI 兼容接口地址，一般以 /v1 结尾">
        <Input
          value={baseURL}
          onChange={(e) => setBaseURL(e.target.value)}
          placeholder="https://api.deepseek.com/v1"
          spellCheck={false}
        />
      </Field>
      <Field label="模型名">
        <Input
          value={model}
          onChange={(e) => setModel(e.target.value)}
          placeholder="deepseek-chat"
          spellCheck={false}
        />
      </Field>
      <Field
        label="API Key"
        hint={
          settings.llm.hasApiKey
            ? '已保存（加密存在系统钥匙串里）。留空表示不修改'
            : '加密后保存在本机，不会上传到任何地方'
        }
      >
        <Input
          type="password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder={settings.llm.hasApiKey ? '••••••••' : 'sk-...'}
          autoComplete="off"
        />
      </Field>
      <div className="flex items-center gap-2">
        <Button size="sm" onClick={save} disabled={!dirty || saving}>
          {saving ? <Loader2 className="animate-spin" /> : <Save />}
          保存
        </Button>
        <Button size="sm" variant="outline" onClick={test} disabled={testing || saving}>
          {testing ? <Loader2 className="animate-spin" /> : <PlugZap />}
          测试连接
        </Button>
      </div>
      {result && (
        <div
          className={
            result.ok && result.toolCalling
              ? 'flex items-start gap-2 text-sm text-success'
              : result.ok
                ? 'flex items-start gap-2 text-sm text-amber-600 dark:text-amber-400'
                : 'flex items-start gap-2 text-sm text-destructive'
          }
        >
          {result.ok ? (
            <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
          ) : (
            <CircleAlert className="mt-0.5 size-4 shrink-0" />
          )}
          <span className="break-all">
            {result.message}
            {result.latencyMs !== undefined && `（${(result.latencyMs / 1000).toFixed(1)} 秒）`}
          </span>
        </div>
      )}
    </CardContent>
  )
}

export function LlmCard(): React.JSX.Element {
  const settings = useSettings((s) => s.settings)
  return (
    <Card>
      <CardHeader>
        <CardTitle>大模型</CardTitle>
        <CardDescription>用来翻译字幕和运行字幕助手，需要自己提供 Key</CardDescription>
      </CardHeader>
      {settings ? (
        <LlmForm settings={settings} />
      ) : (
        <CardContent className="text-sm text-muted-foreground">加载中…</CardContent>
      )}
    </Card>
  )
}
