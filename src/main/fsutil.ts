import { mkdir, readFile, rename, stat, writeFile } from 'fs/promises'
import { dirname } from 'path'

let tmpSeq = 0

/** 先写临时文件再 rename，避免写到一半崩溃导致 JSON 损坏 */
export async function writeJsonAtomic(path: string, data: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  // 临时文件名带序号：同一个文件被并发写时互不干扰
  const tmp = `${path}.${process.pid}.${++tmpSeq}.tmp`
  await writeFile(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8')
  await rename(tmp, path)
}

/** 读 JSON；文件不存在返回 fallback，其他错误照常抛出 */
export async function readJson<T>(path: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return fallback
    throw err
  }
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
