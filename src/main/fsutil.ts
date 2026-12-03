import { mkdir, rename, stat, writeFile } from 'fs/promises'
import { dirname } from 'path'

/** 先写临时文件再 rename，避免写到一半崩溃导致 JSON 损坏 */
export async function writeJsonAtomic(path: string, data: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  await writeFile(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8')
  await rename(tmp, path)
}

/** 文件存在且非空 */
export async function nonEmptyFile(path: string): Promise<boolean> {
  try {
    const s = await stat(path)
    return s.isFile() && s.size > 0
  } catch {
    return false
  }
}
