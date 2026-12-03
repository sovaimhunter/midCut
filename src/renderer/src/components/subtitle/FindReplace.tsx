import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { applyReplace, buildMatcher, findCues, previewReplace } from '@shared/subtitle'
import { Button } from '@renderer/components/ui/button'
import { Dialog } from '@renderer/components/ui/dialog'
import { Input } from '@renderer/components/ui/input'
import { cn } from '@renderer/lib/utils'
import { player } from '@renderer/stores/player'
import { useEditor } from '@renderer/stores/subtitleEditor'

/** 把匹配的部分高亮出来 */
function Highlight({ text, re }: { text: string; re: RegExp }): React.JSX.Element {
  const parts: React.ReactNode[] = []
  let last = 0
  for (const m of text.matchAll(new RegExp(re))) {
    if (m.index === undefined || m[0] === '') continue
    parts.push(text.slice(last, m.index))
    parts.push(
      <mark key={m.index} className="rounded-sm bg-yellow-300/70 text-inherit">
        {m[0]}
      </mark>
    )
    last = m.index + m[0].length
  }
  parts.push(text.slice(last))
  return <>{parts}</>
}

/**
 * 查找替换（§4.4）：查找同时搜英文和中文；替换只改中文列，替换前先预览命中的行，可以逐条取消。
 */
export function FindReplace({
  onClose,
  onHits
}: {
  onClose(): void
  onHits(hits: Set<string>): void
}): React.JSX.Element {
  const cues = useEditor((s) => s.cues)
  const [query, setQuery] = useState('')
  const [replacement, setReplacement] = useState('')
  const [regex, setRegex] = useState(false)
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [preview, setPreview] = useState(false)
  const [excluded, setExcluded] = useState<Set<string>>(new Set())
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => inputRef.current?.focus(), [])

  const matcher = useMemo(
    () => buildMatcher({ query, regex, caseSensitive }),
    [query, regex, caseSensitive]
  )
  const re = matcher instanceof RegExp ? matcher : null
  const error = typeof matcher === 'string' ? matcher : null
  const hits = useMemo(() => findCues(cues, re), [cues, re])
  const replaceHits = useMemo(
    () => (re && preview ? previewReplace(cues, re, replacement) : []),
    [cues, re, replacement, preview]
  )

  useEffect(() => onHits(hits), [hits, onHits])
  useEffect(() => () => onHits(new Set()), [onHits])

  const go = (dir: 1 | -1): void => {
    if (!hits.size) return
    const { active, select } = useEditor.getState()
    const ordered = cues.filter((c) => hits.has(c.id))
    const cur = active ? cues.findIndex((c) => c.id === active) : -1
    const next =
      dir === 1
        ? (ordered.find((c) => cues.indexOf(c) > cur) ?? ordered[0])
        : (ordered.findLast((c) => cues.indexOf(c) < cur) ?? ordered.at(-1)!)
    select([next.id], next.id)
    player.seek(next.start)
  }

  const chosen = replaceHits.filter((h) => !excluded.has(h.id))
  const apply = (): void => {
    const { cues: current, commit } = useEditor.getState()
    commit(applyReplace(current, chosen), `替换「${query}」`)
    setPreview(false)
    setExcluded(new Set())
  }

  const check = (label: string, value: boolean, set: (v: boolean) => void): React.JSX.Element => (
    <label className="flex items-center gap-1 text-xs whitespace-nowrap text-muted-foreground">
      <input type="checkbox" checked={value} onChange={(e) => set(e.target.checked)} />
      {label}
    </label>
  )

  return (
    <div className="flex flex-col gap-1.5 border-b bg-muted/30 px-2 py-2">
      <div className="flex items-center gap-1.5">
        <Input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="查找（英文和中文）"
          className={cn('h-8', error && 'border-destructive')}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter') go(e.shiftKey ? -1 : 1)
            if (e.key === 'Escape') onClose()
          }}
        />
        <span className="w-14 shrink-0 text-center text-xs text-muted-foreground tabular-nums">
          {error ? '无效' : query ? `${hits.size} 行` : ''}
        </span>
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          onClick={() => go(-1)}
          aria-label="上一个"
        >
          <ChevronUp />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          onClick={() => go(1)}
          aria-label="下一个"
        >
          <ChevronDown />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          onClick={onClose}
          aria-label="关闭查找"
        >
          <X />
        </Button>
      </div>
      <div className="flex items-center gap-1.5">
        <Input
          value={replacement}
          onChange={(e) => setReplacement(e.target.value)}
          placeholder={regex ? '替换为（中文列，可用 $1 引用分组）' : '替换为（只改中文列）'}
          className="h-8"
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter' && re) setPreview(true)
            if (e.key === 'Escape') onClose()
          }}
        />
        {check('正则', regex, setRegex)}
        {check('区分大小写', caseSensitive, setCaseSensitive)}
        <Button
          size="sm"
          variant="outline"
          disabled={!re}
          onClick={() => {
            setExcluded(new Set())
            setPreview(true)
          }}
        >
          替换…
        </Button>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}

      <Dialog
        open={preview}
        onClose={() => setPreview(false)}
        title="替换预览"
        className="max-w-2xl"
      >
        {replaceHits.length === 0 ? (
          <p className="text-sm text-muted-foreground">中文列里没有可以替换的内容。</p>
        ) : (
          <>
            <p className="mb-2 text-sm text-muted-foreground">
              共 {replaceHits.length} 行，取消勾选的行不会替换。
            </p>
            <ul className="max-h-[50vh] divide-y overflow-y-auto rounded-md border text-sm">
              {replaceHits.map((h) => {
                const idx = cues.findIndex((c) => c.id === h.id)
                const on = !excluded.has(h.id)
                return (
                  <li key={h.id} className="flex items-start gap-2 px-3 py-2">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={on}
                      onChange={() =>
                        setExcluded((s) => {
                          const n = new Set(s)
                          if (on) n.add(h.id)
                          else n.delete(h.id)
                          return n
                        })
                      }
                    />
                    <span className="w-10 shrink-0 text-xs text-muted-foreground tabular-nums">
                      #{idx + 1}
                    </span>
                    <div className={cn('min-w-0 flex-1', !on && 'opacity-40')}>
                      <p className="text-muted-foreground line-through decoration-red-500/60">
                        {re && <Highlight text={h.before} re={re} />}
                      </p>
                      <p className="text-emerald-700 dark:text-emerald-400">{h.after}</p>
                    </div>
                  </li>
                )
              })}
            </ul>
          </>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setPreview(false)}>
            取消
          </Button>
          <Button disabled={chosen.length === 0} onClick={apply}>
            替换 {chosen.length} 行
          </Button>
        </div>
      </Dialog>
    </div>
  )
}
