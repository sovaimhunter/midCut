/**
 * 字幕样式预设（方案 §7.5）。
 *
 * 所有尺寸（字号、描边、阴影、边距，包括 project.style.marginV）都按「画面高度 1080」来定义，
 * 生成 ASS 时再按原片实际高度等比缩放。这样同一个预设在 720p 和 4K 上看起来一样大，
 * 字幕预览浮层也只需要按 显示高度 / 1080 换算。
 */

export const REFERENCE_HEIGHT = 1080

export interface SubtitleStylePreset {
  id: string
  name: string
  fontName: string
  /** 字号（1080 基准） */
  fontSize: number
  bold: boolean
  /** #RRGGBB */
  color: string
  outlineColor: string
  /** 描边宽度（1080 基准）；boxed 时是底框的内边距 */
  outline: number
  /** 阴影距离（1080 基准） */
  shadow: number
  /** 阴影 / 底框颜色 */
  backColor: string
  /** 阴影 / 底框不透明度 0–1 */
  backOpacity: number
  /** true = 半透明底框（ASS BorderStyle 3），false = 描边 + 阴影 */
  boxed: boolean
}

/** macOS 自带的中文字体；以后打包思源黑体后改成 Noto Sans SC */
const FONT = 'PingFang SC'

export const STYLE_PRESETS: SubtitleStylePreset[] = [
  {
    id: 'default',
    name: '白字黑边',
    fontName: FONT,
    fontSize: 64,
    bold: true,
    color: '#FFFFFF',
    outlineColor: '#000000',
    outline: 3.5,
    shadow: 1.5,
    backColor: '#000000',
    backOpacity: 0.6,
    boxed: false
  },
  {
    id: 'box',
    name: '半透明底框',
    fontName: FONT,
    fontSize: 60,
    bold: false,
    color: '#FFFFFF',
    outlineColor: '#000000',
    outline: 10,
    shadow: 0,
    backColor: '#000000',
    backOpacity: 0.55,
    boxed: true
  },
  {
    id: 'yellow',
    name: '黄字黑边',
    fontName: FONT,
    fontSize: 64,
    bold: true,
    color: '#FFE14D',
    outlineColor: '#000000',
    outline: 3.5,
    shadow: 1.5,
    backColor: '#000000',
    backOpacity: 0.6,
    boxed: false
  },
  {
    id: 'large',
    name: '大字号',
    fontName: FONT,
    fontSize: 80,
    bold: true,
    color: '#FFFFFF',
    outlineColor: '#000000',
    outline: 4.5,
    shadow: 2,
    backColor: '#000000',
    backOpacity: 0.6,
    boxed: false
  }
]

export function getPreset(id: string): SubtitleStylePreset {
  return STYLE_PRESETS.find((p) => p.id === id) ?? STYLE_PRESETS[0]
}
