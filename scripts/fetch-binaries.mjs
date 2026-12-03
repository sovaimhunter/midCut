#!/usr/bin/env node
/**
 * 下载 BiliCut 依赖的外部程序到 resources/bin（macOS arm64）。
 *
 *   node scripts/fetch-binaries.mjs           只下载缺失的
 *   node scripts/fetch-binaries.mjs --force   全部重新下载
 *
 * 版本固定在下面的 SOURCES 里，升级时改这里。
 */
import { execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const BIN_DIR = resolve(import.meta.dirname, '..', 'resources', 'bin')
const FORCE = process.argv.includes('--force')

const FFMPEG_BUILD = 'https://ffmpeg.martin-riedl.de/download/macos/arm64/1795207104_9.1'
const BILIUP_VERSION = 'v0.2.4'

/** @type {{ name: string, url: string, kind: 'raw' | 'zip' | 'tar.xz', member: string }[]} */
const SOURCES = [
  {
    name: 'yt-dlp',
    url: 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos',
    kind: 'raw',
    member: 'yt-dlp_macos'
  },
  { name: 'ffmpeg', url: `${FFMPEG_BUILD}/ffmpeg.zip`, kind: 'zip', member: 'ffmpeg' },
  { name: 'ffprobe', url: `${FFMPEG_BUILD}/ffprobe.zip`, kind: 'zip', member: 'ffprobe' },
  {
    name: 'biliup',
    url: `https://github.com/biliup/biliup-rs/releases/download/${BILIUP_VERSION}/biliupR-${BILIUP_VERSION}-aarch64-macos.tar.xz`,
    kind: 'tar.xz',
    member: 'biliup'
  }
]

// 用系统 curl 而不是 Node fetch：curl 会读取 http(s)_proxy 环境变量，并且支持重试
async function download(url, dest) {
  execFileSync(
    'curl',
    ['-fsSL', '--retry', '3', '--retry-delay', '2', '--connect-timeout', '30', '-o', dest, url],
    { stdio: ['ignore', 'ignore', 'inherit'] }
  )
}

/** 在解压目录里递归找到名为 member 的文件 */
function findFile(dir, member) {
  const out = execFileSync('find', [dir, '-type', 'f', '-name', member]).toString().trim()
  const first = out.split('\n').filter(Boolean)[0]
  if (!first) throw new Error(`压缩包里没有找到 ${member}`)
  return first
}

async function fetchOne(src) {
  const target = join(BIN_DIR, src.name)
  if (existsSync(target) && !FORCE) {
    console.log(`✓ ${src.name} 已存在，跳过`)
    return
  }
  console.log(`↓ ${src.name}  ${src.url}`)
  const work = mkdtempSync(join(tmpdir(), `bilicut-${src.name}-`))
  try {
    const archive = join(work, 'download')
    await download(src.url, archive)

    let file = archive
    if (src.kind === 'zip') {
      execFileSync('unzip', ['-q', '-o', archive, '-d', join(work, 'x')])
      file = findFile(join(work, 'x'), src.member)
    } else if (src.kind === 'tar.xz') {
      mkdirSync(join(work, 'x'))
      execFileSync('tar', ['-xJf', archive, '-C', join(work, 'x')])
      file = findFile(join(work, 'x'), src.member)
    }

    // 临时目录可能和项目不在同一分区，rename 会报 EXDEV，所以用复制
    copyFileSync(file, target)
    chmodSync(target, 0o755)
    // 去掉隔离属性，否则 Gatekeeper 可能拦截（属性不存在时会报错，忽略）
    try {
      execFileSync('xattr', ['-d', 'com.apple.quarantine', target], { stdio: 'ignore' })
    } catch {
      /* 没有隔离属性 */
    }
    console.log(`✓ ${src.name}`)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

mkdirSync(BIN_DIR, { recursive: true })
for (const src of SOURCES) {
  await fetchOne(src)
}
console.log(`\n全部就绪：${BIN_DIR}`)
