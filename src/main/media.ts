/**
 * 自定义协议 bilicut-media://local/<工作区 id>/<相对路径>
 * 让渲染进程能显示封面、播放预览视频，同时只允许访问工作区目录里的文件。
 * 自己处理 Range 请求，<video> 才能拖动进度条。
 */
import { protocol } from 'electron'
import { createReadStream } from 'fs'
import { stat } from 'fs/promises'
import { extname } from 'path'
import { Readable } from 'stream'
import { MEDIA_SCHEME } from '@shared/types'
import { workspaces } from './workspaces'

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mkv': 'video/x-matroska',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.vtt': 'text/vtt; charset=utf-8',
  '.json': 'application/json; charset=utf-8'
}

/** 必须在 app ready 之前调用 */
export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: MEDIA_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true }
    }
  ])
}

export function handleMediaProtocol(): void {
  protocol.handle(MEDIA_SCHEME, async (request) => {
    try {
      const url = new URL(request.url)
      const [encodedId, ...rest] = url.pathname.replace(/^\//, '').split('/')
      const id = decodeURIComponent(encodedId)
      const rel = rest.map(decodeURIComponent).join('/')
      const path = await workspaces.file(id, rel)
      const { size } = await stat(path)
      const type = MIME[extname(path).toLowerCase()] ?? 'application/octet-stream'

      const range = request.headers.get('range')?.match(/^bytes=(\d*)-(\d*)$/)
      if (range && (range[1] || range[2])) {
        let start: number
        let end: number
        if (range[1]) {
          start = Number(range[1])
          end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1
        } else {
          // bytes=-N：最后 N 个字节
          start = Math.max(0, size - Number(range[2]))
          end = size - 1
        }
        if (start >= size || start > end) {
          return new Response(null, {
            status: 416,
            headers: { 'Content-Range': `bytes */${size}` }
          })
        }
        return new Response(toWeb(createReadStream(path, { start, end })), {
          status: 206,
          headers: {
            'Content-Type': type,
            'Content-Length': String(end - start + 1),
            'Content-Range': `bytes ${start}-${end}/${size}`,
            'Accept-Ranges': 'bytes'
          }
        })
      }

      return new Response(toWeb(createReadStream(path)), {
        status: 200,
        headers: { 'Content-Type': type, 'Content-Length': String(size), 'Accept-Ranges': 'bytes' }
      })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
}

function toWeb(stream: Readable): ReadableStream {
  return Readable.toWeb(stream) as unknown as ReadableStream
}
