/** 秒 → 3:12.4 / 1:02:03.4（精确到 0.1 秒，用于剪辑点） */
export function formatTime(sec: number): string {
  const tenths = Math.max(0, Math.round(sec * 10))
  const h = Math.floor(tenths / 36000)
  const m = Math.floor((tenths % 36000) / 600)
  const s = Math.floor((tenths % 600) / 10)
  const t = tenths % 10
  const ss = `${String(s).padStart(2, '0')}.${t}`
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/**
 * 解析用户输入的时间：3:12.4、03:12、1:02:03.5、192.4（纯秒数）。
 * 全角冒号、句号也认。无法解析返回 null。
 */
export function parseTime(input: string): number | null {
  const s = input.trim().replace(/：/g, ':').replace(/。/g, '.')
  if (!/^\d+(?::\d+){0,2}(?:\.\d+)?$/.test(s)) return null
  const parts = s.split(':')
  const last = Number(parts.pop())
  if (parts.length > 0 && last >= 60) return null
  let total = last
  let mul = 60
  for (let i = parts.length - 1; i >= 0; i--) {
    const v = Number(parts[i])
    if (i > 0 && v >= 60) return null
    total += v * mul
    mul *= 60
  }
  return Number.isFinite(total) ? total : null
}
