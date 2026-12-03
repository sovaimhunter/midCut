import type { GlossaryEntry } from '@shared/subtitle'

/** 最小的 CSV 解析（RFC 4180：双引号包裹、"" 转义、字段内换行） */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  const s = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"'
          i++
        } else quoted = false
      } else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') {
      row.push(field)
      field = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += c
  }
  if (field || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter((r) => r.some((f) => f.trim()))
}

const escapeField = (f: string): string => (/[",\r\n]/.test(f) ? `"${f.replace(/"/g, '""')}"` : f)

/** 词表 CSV：en,zh,note；第一行是表头时跳过 */
export function glossaryFromCsv(text: string): GlossaryEntry[] {
  const rows = parseCsv(text)
  if (rows[0] && /^(en|english|英文)$/i.test(rows[0][0]?.trim() ?? '')) rows.shift()
  return rows
    .map(([en = '', zh = '', note = '']) => ({
      en: en.trim(),
      zh: zh.trim(),
      ...(note.trim() ? { note: note.trim() } : {})
    }))
    .filter((e) => e.en && e.zh)
}

export function glossaryToCsv(entries: GlossaryEntry[]): string {
  const lines = [['en', 'zh', 'note'], ...entries.map((e) => [e.en, e.zh, e.note ?? ''])]
  // 带 BOM，Excel 打开中文不乱码
  return '\uFEFF' + lines.map((l) => l.map(escapeField).join(',')).join('\r\n') + '\r\n'
}
