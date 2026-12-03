import { app } from 'electron'
import { existsSync } from 'fs'
import { join } from 'path'
import type { ToolName } from '@shared/types'

/**
 * 外部程序所在目录。
 * - 开发：项目根目录下的 resources/bin（由 scripts/fetch-binaries.mjs 下载）
 * - 打包：electron-builder 的 extraResources 会把它复制到 Contents/Resources/bin
 */
export function binDir(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'bin')
    : join(app.getAppPath(), 'resources', 'bin')
}

export function toolPath(name: ToolName): string {
  return join(binDir(), name)
}

/**
 * 随应用分发的字体目录（烧字幕时作为 libass 的 fontsdir）。
 * 目录不存在时返回 undefined，libass 只用系统字体。
 */
export function fontsDir(): string | undefined {
  const dir = app.isPackaged
    ? join(process.resourcesPath, 'fonts')
    : join(app.getAppPath(), 'resources', 'fonts')
  return existsSync(dir) ? dir : undefined
}
