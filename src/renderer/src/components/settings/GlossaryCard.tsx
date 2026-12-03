import { useEffect, useMemo, useState } from 'react'
import { Download, Loader2, Plus, Save, Trash2, Upload } from 'lucide-react'
import type { GlossaryEntry } from '@shared/subtitle'
import { Button } from '@renderer/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@renderer/components/ui/card'
import { Input } from '@renderer/components/ui/input'

/** 全局词表：表格编辑，支持 CSV 导入导出（方案 §11） */
export function GlossaryCard(): React.JSX.Element {
  const [saved, setSaved] = useState<GlossaryEntry[] | null>(null)
  const [rows, setRows] = useState<GlossaryEntry[]>([])
  const [filter, setFilter] = useState('')
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')

  useEffect(() => {
    void window.api.glossary.get().then((g) => {
      setSaved(g)
      setRows(g)
    })
  }, [])

  const dirty = saved !== null && JSON.stringify(rows) !== JSON.stringify(saved)

  // 带上原始下标，过滤后编辑也能改到正确的行
  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase()
    const all = rows.map((r, idx) => ({ r, idx }))
    return q
      ? all.filter(({ r }) => r.en.toLowerCase().includes(q) || r.zh.includes(filter.trim()))
      : all
  }, [rows, filter])

  const edit = (idx: number, patch: Partial<GlossaryEntry>): void =>
    setRows((rs) => rs.map((r, k) => (k === idx ? { ...r, ...patch } : r)))

  const save = async (): Promise<void> => {
    setSaving(true)
    try {
      const g = await window.api.glossary.set(rows)
      setSaved(g)
      setRows(g)
      setNotice(`已保存 ${g.length} 条`)
    } finally {
      setSaving(false)
    }
  }

  const importCsv = async (): Promise<void> => {
    const entries = await window.api.glossary.importCsv()
    if (!entries) return
    // 同一个英文词以导入的为准
    const map = new Map(rows.map((r) => [r.en.trim().toLowerCase(), r]))
    let added = 0
    for (const e of entries) {
      if (!map.has(e.en.toLowerCase())) added++
      map.set(e.en.toLowerCase(), e)
    }
    setRows([...map.values()])
    setNotice(`导入 ${entries.length} 条（新增 ${added} 条），记得保存`)
  }

  const exportCsv = async (): Promise<void> => {
    const path = await window.api.glossary.exportCsv(rows)
    if (path) setNotice(`已导出到 ${path}`)
  }

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between">
        <div className="flex flex-col gap-1">
          <CardTitle>全局词表</CardTitle>
          <CardDescription>翻译时必须遵守的译法，对所有工作区生效</CardDescription>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={importCsv}>
            <Upload />
            导入 CSV
          </Button>
          <Button variant="outline" size="sm" onClick={exportCsv} disabled={rows.length === 0}>
            <Download />
            导出
          </Button>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {saved === null ? (
          <p className="text-sm text-muted-foreground">加载中…</p>
        ) : (
          <>
            {rows.length > 8 && (
              <Input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="搜索词条"
                className="h-8"
              />
            )}
            <div className="max-h-80 overflow-y-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-muted text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="w-[32%] px-3 py-2 font-medium">英文</th>
                    <th className="w-[32%] px-3 py-2 font-medium">中文</th>
                    <th className="px-3 py-2 font-medium">备注</th>
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {visible.map(({ r, idx }) => (
                    <tr key={idx}>
                      {(['en', 'zh', 'note'] as const).map((k) => (
                        <td key={k} className="px-1 py-1">
                          <Input
                            className="h-7 border-transparent bg-transparent px-2 shadow-none hover:border-border"
                            value={r[k] ?? ''}
                            onChange={(e) => edit(idx, { [k]: e.target.value })}
                            placeholder={k === 'en' ? 'Faker' : k === 'zh' ? '李哥' : ''}
                            spellCheck={false}
                          />
                        </td>
                      ))}
                      <td className="px-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-7"
                          title="删除"
                          onClick={() => setRows((rs) => rs.filter((_, k) => k !== idx))}
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={4} className="px-3 py-6 text-center text-muted-foreground">
                        还没有词条
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setFilter('')
                  setRows((rs) => [...rs, { en: '', zh: '' }])
                }}
              >
                <Plus />
                添加词条
              </Button>
              <Button size="sm" onClick={save} disabled={!dirty || saving}>
                {saving ? <Loader2 className="animate-spin" /> : <Save />}
                保存
              </Button>
              <span className="text-xs text-muted-foreground">
                {notice || `共 ${rows.length} 条；英文或中文为空的行保存时会被忽略`}
              </span>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}
