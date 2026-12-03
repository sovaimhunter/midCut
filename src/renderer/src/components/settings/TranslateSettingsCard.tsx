import { useState } from 'react'
import { Loader2, Save } from 'lucide-react'
import type { AppSettings, TranslateSettings } from '@shared/subtitle'
import { Button } from '@renderer/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@renderer/components/ui/card'
import { Input } from '@renderer/components/ui/input'
import { Textarea } from '@renderer/components/ui/textarea'
import { useSettings } from '@renderer/stores/settings'
import { Field } from './LlmCard'

function TranslateForm({ settings }: { settings: AppSettings }): React.JSX.Element {
  const update = useSettings((s) => s.update)
  const [form, setForm] = useState<TranslateSettings>(settings.translate)
  const [saving, setSaving] = useState(false)
  const dirty = JSON.stringify(form) !== JSON.stringify(settings.translate)

  const set = <K extends keyof TranslateSettings>(k: K, v: TranslateSettings[K]): void =>
    setForm((f) => ({ ...f, [k]: v }))

  const save = async (): Promise<void> => {
    setSaving(true)
    try {
      setForm((await update({ translate: form })).translate)
    } finally {
      setSaving(false)
    }
  }

  return (
    <CardContent className="flex flex-col gap-4">
      <Field
        label="自定义翻译要求"
        hint="会追加在内置 Prompt 后面，优先遵守。例如：「解说的口头禅翻得口语一点」「Faker 统一叫李哥」"
      >
        <Textarea
          rows={4}
          value={form.customPrompt}
          onChange={(e) => set('customPrompt', e.target.value)}
          placeholder="（可以不填）"
        />
      </Field>
      <div className="grid grid-cols-3 gap-4">
        <Field label="单条字数上限">
          <Input
            type="number"
            min={5}
            max={60}
            value={form.maxChars}
            onChange={(e) => set('maxChars', Number(e.target.value))}
          />
        </Field>
        <Field label="单条时长上限（秒）">
          <Input
            type="number"
            min={1}
            max={20}
            step={0.5}
            value={form.maxDuration}
            onChange={(e) => set('maxDuration', Number(e.target.value))}
          />
        </Field>
        <Field label="同时翻译批数" hint="接口限流严格就调小">
          <Input
            type="number"
            min={1}
            max={8}
            value={form.concurrency}
            onChange={(e) => set('concurrency', Number(e.target.value))}
          />
        </Field>
      </div>
      <div>
        <Button size="sm" onClick={save} disabled={!dirty || saving}>
          {saving ? <Loader2 className="animate-spin" /> : <Save />}
          保存
        </Button>
      </div>
    </CardContent>
  )
}

export function TranslateSettingsCard(): React.JSX.Element {
  const settings = useSettings((s) => s.settings)
  return (
    <Card>
      <CardHeader>
        <CardTitle>翻译</CardTitle>
        <CardDescription>断句和翻译的规则，对之后开始的翻译生效</CardDescription>
      </CardHeader>
      {settings ? (
        <TranslateForm settings={settings} />
      ) : (
        <CardContent className="text-sm text-muted-foreground">加载中…</CardContent>
      )}
    </Card>
  )
}
