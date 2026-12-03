import { app } from 'electron'
import { existsSync } from 'fs'
import { mkdir, writeFile } from 'fs/promises'
import { join } from 'path'
import {
  TOOL_NAMES,
  type FfmpegCapabilities,
  type ToolName,
  type ToolStatus,
  type ToolsReport
} from '@shared/types'
import { binDir, toolPath } from './bin'
import { run } from './proc'
import type { TaskContext } from './tasks'

/** 各程序打印版本号的参数，以及从输出里取版本号的方式 */
const VERSION_PROBES: Record<ToolName, { args: string[]; parse: (out: string) => string }> = {
  'yt-dlp': { args: ['--version'], parse: (o) => o.trim() },
  ffmpeg: {
    args: ['-version'],
    parse: (o) => o.match(/ffmpeg version (\d[^\s-]*)/)?.[1] ?? o.split('\n')[0]
  },
  ffprobe: {
    args: ['-version'],
    parse: (o) => o.match(/ffprobe version (\d[^\s-]*)/)?.[1] ?? o.split('\n')[0]
  },
  biliup: { args: ['--version'], parse: (o) => o.trim().replace(/^biliup-cli\s+/, '') }
}

async function probeTool(name: ToolName): Promise<ToolStatus> {
  const path = toolPath(name)
  if (!existsSync(path)) {
    return { name, path, found: false, error: '文件不存在，请运行 npm run fetch-bin' }
  }
  try {
    const { stdout } = await run(path, VERSION_PROBES[name].args)
    return { name, path, found: true, version: VERSION_PROBES[name].parse(stdout) }
  } catch (err) {
    return { name, path, found: true, error: err instanceof Error ? err.message : String(err) }
  }
}

async function probeFfmpeg(): Promise<FfmpegCapabilities | null> {
  const ffmpeg = toolPath('ffmpeg')
  if (!existsSync(ffmpeg)) return null
  try {
    const [filters, encoders] = await Promise.all([
      run(ffmpeg, ['-hide_banner', '-filters']),
      run(ffmpeg, ['-hide_banner', '-encoders'])
    ])
    const hasFilter = (n: string): boolean => new RegExp(`\\s${n}\\s`).test(filters.stdout)
    const hasEncoder = (n: string): boolean => new RegExp(`\\s${n}\\s`).test(encoders.stdout)
    return {
      libass: hasFilter('subtitles'),
      delogo: hasFilter('delogo'),
      hevcVideotoolbox: hasEncoder('hevc_videotoolbox'),
      h264Videotoolbox: hasEncoder('h264_videotoolbox')
    }
  } catch {
    return null
  }
}

export async function checkTools(): Promise<ToolsReport> {
  const [tools, ffmpeg] = await Promise.all([Promise.all(TOOL_NAMES.map(probeTool)), probeFfmpeg()])
  return { binDir: binDir(), tools, ffmpeg }
}

// ---------- 编码自检 ----------

const SELFTEST_SECONDS = 5

const SELFTEST_ASS = `[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,PingFang SC,72,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,4,1,2,40,40,80,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,0:00:02.50,Default,,0,0,0,,BiliCut 字幕烧录测试
Dialogue: 0,0:00:02.50,0:00:05.00,Default,,0,0,0,,大龙被偷了！这波团战直接崩盘
`

/**
 * 用 ffmpeg 生成 5 秒 1080p 测试画面 + 音频，烧中文字幕，用 hevc_videotoolbox 编码。
 * 一次验证：libass、中文字体、硬件编码、-progress 进度解析、TaskQueue。
 */
export async function encodeSelfTest(ctx: TaskContext): Promise<void> {
  const dir = join(app.getPath('temp'), 'bilicut-selftest')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'test.ass'), SELFTEST_ASS, 'utf8')
  const output = join(dir, 'selftest.mp4')

  ctx.report({ message: '正在编码测试视频…' })

  // cwd 设为 dir，subtitles 滤镜用相对路径，避免路径里的特殊字符需要转义
  await run(
    toolPath('ffmpeg'),
    [
      '-y',
      '-hide_banner',
      '-nostats',
      '-f',
      'lavfi',
      '-i',
      `testsrc2=size=1920x1080:rate=30:duration=${SELFTEST_SECONDS}`,
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=440:duration=${SELFTEST_SECONDS}`,
      '-vf',
      'subtitles=test.ass',
      '-c:v',
      'hevc_videotoolbox',
      '-tag:v',
      'hvc1',
      '-b:v',
      '6M',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-progress',
      'pipe:1',
      output
    ],
    {
      cwd: dir,
      signal: ctx.signal,
      onStdoutLine: (line) => {
        // -progress 输出形如 out_time_us=1234567
        const m = line.match(/^out_time_us=(\d+)/)
        if (m) ctx.report({ progress: Number(m[1]) / (SELFTEST_SECONDS * 1e6) })
      }
    }
  )

  ctx.report({ message: '编码完成', output })
}
