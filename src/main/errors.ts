import type { AppError } from '@shared/types'
import { ProcessError } from './proc'

/** 原始日志只保留最后这么多字符，免得 project.json 过大 */
const RAW_LIMIT = 4000

interface Rule {
  test: RegExp
  code: string
  message: string
  hint?: string
}

/** 方案 §12：把外部程序的报错归类成用户看得懂的提示 */
const YTDLP_RULES: Rule[] = [
  {
    test: /Sign in to confirm|not a bot|confirm your age|age-restricted/i,
    code: 'ytdlp.signin',
    message: 'YouTube 要求验证身份',
    hint: '在「设置 → 下载」里开启「使用浏览器登录状态」，并确保该浏览器已登录 YouTube'
  },
  {
    test: /could not (?:find|copy|decrypt).*cookie|failed to decrypt|cookies database|Operation not permitted/i,
    code: 'ytdlp.cookies',
    message: '读取浏览器登录状态失败',
    hint: '换一个浏览器试试；Chrome 会弹出钥匙串授权，请点「允许」；Safari 需要在系统设置里给 BiliCut「完全磁盘访问权限」'
  },
  {
    test: /Private video|Video unavailable|This video (?:is|has been) (?:private|removed|unavailable)|members-only|does not exist/i,
    code: 'ytdlp.unavailable',
    message: '视频无法访问',
    hint: '检查链接是否正确、视频是否为公开状态'
  },
  {
    test: /Unsupported URL|is not a valid URL/i,
    code: 'ytdlp.badurl',
    message: '不是有效的 YouTube 视频链接',
    hint: '复制浏览器地址栏里的视频链接再试'
  },
  {
    test: /HTTP Error 429|Too Many Requests/i,
    code: 'ytdlp.ratelimit',
    message: 'YouTube 限制了请求频率',
    hint: '过一会儿再试，或开启「使用浏览器登录状态」'
  },
  {
    test: /timed out|Connection refused|Connection reset|Network is unreachable|Unable to connect|Failed to resolve|Temporary failure in name resolution|getaddrinfo|SSL|ProxyError|Remote end closed/i,
    code: 'network',
    message: '网络连接失败',
    hint: '检查网络或代理设置后重试'
  },
  {
    test: /No space left on device/i,
    code: 'disk.full',
    message: '磁盘空间不足',
    hint: '清理磁盘空间后重试，或在设置里换一个工作区目录'
  },
  {
    test: /Unable to extract|Unable to download (?:API|webpage)|nsig|n challenge|Requested format is not available|HTTP Error 403/i,
    code: 'ytdlp.outdated',
    message: '下载组件可能需要更新',
    hint: '重试一次；仍然失败的话，需要更新 yt-dlp'
  }
]

/** ffmpeg 导出相关 */
const FFMPEG_RULES: Rule[] = [
  {
    test: /No such filter: 'subtitles'|Filter not found/i,
    code: 'ffmpeg.libass',
    message: '当前的 ffmpeg 不支持烧录字幕',
    hint: '需要带 libass 的 ffmpeg，请在「设置 → 组件」里检查'
  },
  {
    test: /videotoolbox|Error while opening encoder|Could not open encoder|Error initializing output stream/i,
    code: 'ffmpeg.encoder',
    message: '视频编码器启动失败',
    hint: '在「设置 → 导出」里换成 H.264 再试'
  },
  {
    test: /Unable to open .*\.ass|Unable to parse .*\.ass/i,
    code: 'ffmpeg.ass',
    message: '字幕文件读取失败',
    hint: '重试一次；仍然失败请查看详情'
  },
  {
    test: /Invalid data found when processing input|moov atom not found|End of file/i,
    code: 'ffmpeg.input',
    message: '原片文件损坏或不完整',
    hint: '回到「素材」重新下载原片'
  }
]

function tail(s: string): string {
  return s.length > RAW_LIMIT ? '…' + s.slice(-RAW_LIMIT) : s
}

export function classifyError(err: unknown, fallback = '操作失败'): AppError {
  if (err instanceof ProcessError) {
    const raw = tail([err.result.stderr, err.result.stdout].filter(Boolean).join('\n').trim())
    // 只看 ERROR 行，WARNING 里常有无关的关键词
    const errorLines = raw
      .split('\n')
      .filter((l) => /^ERROR|error/i.test(l))
      .join('\n')
    const haystack = errorLines || raw
    for (const rule of [...YTDLP_RULES, ...FFMPEG_RULES]) {
      if (rule.test.test(haystack)) {
        return { code: rule.code, message: rule.message, hint: rule.hint, raw }
      }
    }
    return {
      code: 'process',
      message: fallback,
      hint: '重试一次；仍然失败请查看详情',
      raw: raw || err.message
    }
  }
  const message = err instanceof Error ? err.message : String(err)
  return { code: 'unknown', message: fallback, raw: message }
}
