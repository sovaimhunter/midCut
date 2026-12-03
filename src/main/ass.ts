/**
 * 生成 ASS 字幕（方案 §7.5）。纯函数，不依赖 Electron，方便单独测试。
 * - 样式预设写进 [V4+ Styles]
 * - 位置用 Alignment + MarginV
 * - PlayResX/PlayResY = 原片分辨率，尺寸按 高度/1080 缩放
 */
import { getPreset, REFERENCE_HEIGHT } from '../shared/styles'
import { SUBTITLE_SIDE_MARGIN } from '../shared/subtitleLayout'

export interface AssCue {
  start: number
  end: number
  text: string
  scaleX?: number
}

export interface AssOptions {
  width: number
  height: number
  /** project.style */
  style: { preset: string; marginV: number; alignment: number }
  title?: string
}

/** #RRGGBB + 不透明度 → ASS 的 &HAABBGGRR（AA：00 = 不透明） */
export function assColor(hex: string, opacity = 1): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  const rgb = m ? m[1] : 'FFFFFF'
  const [r, g, b] = [rgb.slice(0, 2), rgb.slice(2, 4), rgb.slice(4, 6)]
  const a = Math.round((1 - Math.min(1, Math.max(0, opacity))) * 255)
  return `&H${hex2(a)}${b}${g}${r}`.toUpperCase()
}

function hex2(n: number): string {
  return n.toString(16).padStart(2, '0')
}

/** 秒 → ASS 时间 h:mm:ss.cc */
export function assTime(sec: number): string {
  const cs = Math.max(0, Math.round(sec * 100))
  const h = Math.floor(cs / 360000)
  const m = Math.floor((cs % 360000) / 6000)
  const s = Math.floor((cs % 6000) / 100)
  const c = cs % 100
  return `${h}:${pad(m)}:${pad(s)}.${pad(c)}`
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/** 字幕文字里的 { } \ 在 ASS 里有特殊含义，换成全角；换行转成 \N */
export function escapeAssText(text: string): string {
  return text
    .trim()
    .replace(/\\/g, '＼')
    .replace(/\{/g, '｛')
    .replace(/\}/g, '｝')
    .replace(/\r?\n/g, '\\N')
}

export function buildAss(cues: readonly AssCue[], opts: AssOptions): string {
  const { width, height } = opts
  const preset = getPreset(opts.style.preset)
  const k = height / REFERENCE_HEIGHT
  const px = (v: number): string => String(Math.round(v * k * 10) / 10)
  const alignment = Number.isInteger(opts.style.alignment)
    ? Math.min(9, Math.max(1, opts.style.alignment))
    : 2
  const marginLR = Math.round(width * SUBTITLE_SIDE_MARGIN)

  const style = [
    'Default',
    preset.fontName,
    px(preset.fontSize),
    assColor(preset.color),
    assColor(preset.color), // SecondaryColour，卡拉 OK 才用
    assColor(preset.outlineColor),
    assColor(preset.backColor, preset.backOpacity),
    preset.bold ? -1 : 0, // Bold
    0, // Italic
    0, // Underline
    0, // StrikeOut
    100, // ScaleX
    100, // ScaleY
    0, // Spacing
    0, // Angle
    preset.boxed ? 3 : 1, // BorderStyle：1 描边 + 阴影，3 底框
    px(preset.outline),
    px(preset.shadow),
    alignment,
    marginLR,
    marginLR,
    px(Math.max(0, opts.style.marginV)),
    1 // Encoding
  ].join(',')

  const events = [...cues]
    .filter((c) => c.text.trim() && c.end > c.start && assTime(c.end) !== assTime(c.start))
    .sort((a, b) => a.start - b.start)
    .map((c) => {
      const scale =
        c.scaleX !== undefined && c.scaleX < 1 ? `{\\fscx${(c.scaleX * 100).toFixed(3)}}` : ''
      return `Dialogue: 0,${assTime(c.start)},${assTime(c.end)},Default,,0,0,0,,${scale}${escapeAssText(c.text)}`
    })

  return [
    '[Script Info]',
    `Title: ${(opts.title ?? 'BiliCut').replace(/[\r\n]/g, ' ')}`,
    'ScriptType: v4.00+',
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    'YCbCr Matrix: TV.709',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: ${style}`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events,
    ''
  ].join('\n')
}
