import { app } from 'electron'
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
