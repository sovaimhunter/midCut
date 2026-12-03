/**
 * biliup 命令行的参数拼装和输出解析。纯函数，不依赖 Electron，方便单独测试。
 */
import type { UploadDraft } from '@shared/project'

/** biliup 参数统一用 --key=value，标题以 - 开头也不会被当成选项 */
export function buildBiliupArgs(opts: {
  cookie: string
  video: string
  draft: UploadDraft
  defaultSource: string
  cover?: string
}): string[] {
  const { draft: d } = opts
  const args = [
    `--user-cookie=${opts.cookie}`,
    'upload',
    `--copyright=${d.copyright}`,
    `--tid=${d.tid}`,
    `--title=${d.title.trim()}`,
    `--tag=${d.tags.join(',')}`
  ]
  if (d.desc.trim()) args.push(`--desc=${d.desc.trim()}`)
  if (d.copyright === 2) args.push(`--source=${(d.source ?? '').trim() || opts.defaultSource}`)
  if (opts.cover) args.push(`--cover=${opts.cover}`)
  if (d.dtime !== undefined) args.push(`--dtime=${d.dtime}`)
  args.push(opts.video)
  return args
}

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07|[\x00-\x08\x0b\x0c\x0e-\x1f]/g // eslint-disable-line no-control-regex

const UNIT: Record<string, number> = {
  B: 1,
  KB: 1e3,
  MB: 1e6,
  GB: 1e9,
  KiB: 1024,
  MiB: 1024 ** 2,
  GiB: 1024 ** 3
}

/** 从 indicatif 的进度行里取「已传 / 总量」，例如 `[####>---] 12.30 MiB/1.02 GiB (5.1 MiB/s, 3m)` */
export function parseProgress(line: string): number | undefined {
  const re = /([\d.]+)\s?(GiB|MiB|KiB|GB|MB|KB|B)\s*\/\s*([\d.]+)\s?(GiB|MiB|KiB|GB|MB|KB|B)/g
  let last: RegExpExecArray | null = null
  for (let m = re.exec(line); m; m = re.exec(line)) last = m
  if (!last) return undefined
  const done = Number(last[1]) * UNIT[last[2]]
  const total = Number(last[3]) * UNIT[last[4]]
  return total > 0 ? done / total : undefined
}

export function findBvid(output: string): string | undefined {
  const all = output.match(/BV[0-9A-Za-z]{10}/g)
  return all?.[all.length - 1]
}

export function stripAnsi(s: string): string {
  return s.replace(ANSI, '')
}

/**
 * biliup 打印的 B 站接口返回里最后一个有意义的 message（例如「标题过长」「分区不存在」）。
 * 两种格式都有：JSON `"message":"请求错误"` 和 Rust Debug `message: "标题过长"`
 */
export function lastBiliMessage(output: string): string | undefined {
  const msgs = [...stripAnsi(output).matchAll(/"?message"?\s*:\s*"([^"]+)"/g)]
    .map((m) => m[1])
    .filter((m) => m !== '0' && m !== 'OK' && m !== 'success')
  return msgs[msgs.length - 1]
}
