import { spawn } from 'child_process'

export interface RunOptions {
  cwd?: string
  /** 额外的环境变量（会合并到 process.env 上） */
  env?: Record<string, string>
  /** 每收到一行 stdout 调用一次（已去掉换行符） */
  onStdoutLine?: (line: string) => void
  /** 每收到一行 stderr 调用一次 */
  onStderrLine?: (line: string) => void
  /** 中止时向子进程发送 SIGTERM */
  signal?: AbortSignal
}

export interface RunResult {
  code: number | null
  stdout: string
  stderr: string
}

export class ProcessError extends Error {
  constructor(
    message: string,
    readonly result: RunResult
  ) {
    super(message)
    this.name = 'ProcessError'
  }
}

/** 把数据块切成行；最后一段不完整的行留到下次 */
function lineSplitter(onLine?: (line: string) => void): (chunk: string, flush?: boolean) => void {
  let rest = ''
  return (chunk, flush = false) => {
    if (!onLine) return
    rest += chunk
    // ffmpeg 的进度行可能用 \r 分隔
    const parts = rest.split(/\r\n|\n|\r/)
    rest = flush ? '' : (parts.pop() ?? '')
    for (const p of parts) if (p) onLine(p)
  }
}

/**
 * 运行外部程序，收集完整输出。
 * 退出码非 0 时 reject ProcessError（带上 stdout/stderr，方便错误归类）。
 */
export function run(cmd: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(new ProcessError('已取消', { code: null, stdout: '', stderr: '' }))
      return
    }

    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: opts.env ? { ...process.env, ...opts.env } : process.env,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    let stdout = ''
    let stderr = ''
    const outLines = lineSplitter(opts.onStdoutLine)
    const errLines = lineSplitter(opts.onStderrLine)

    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (d: string) => {
      stdout += d
      outLines(d)
    })
    child.stderr.on('data', (d: string) => {
      stderr += d
      errLines(d)
    })

    const onAbort = (): void => {
      child.kill('SIGTERM')
    }
    opts.signal?.addEventListener('abort', onAbort, { once: true })

    child.on('error', (err) => {
      opts.signal?.removeEventListener('abort', onAbort)
      reject(new ProcessError(`无法启动 ${cmd}: ${err.message}`, { code: null, stdout, stderr }))
    })

    child.on('close', (code) => {
      opts.signal?.removeEventListener('abort', onAbort)
      outLines('', true)
      errLines('', true)
      const result = { code, stdout, stderr }
      if (opts.signal?.aborted) reject(new ProcessError('已取消', result))
      else if (code === 0) resolve(result)
      else reject(new ProcessError(`${cmd} 退出码 ${code}`, result))
    })
  })
}
