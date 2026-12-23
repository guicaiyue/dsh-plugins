/**
 * 原子 JSON 写：临时文件 + `rename`，文件权限 0600；读损坏文件给明确错误，不吞。
 *
 * 语义：
 * - 写：同目录下建唯一临时文件（`open(..., 'wx', 0o600)` 独占创建）→ 写入并
 *   `fsync` → `rename` 覆盖目标。失败时清理临时文件，**旧文件原样保留**。
 * - 并发：每个写者各用各的临时文件，`rename` 是原子的，所以并发写同一文件
 *   不会出现半截内容；最后落盘的是某一次的完整文档。
 * - 读：文件不存在 / 不可读 / JSON 损坏分别抛 `JsonFileError`（带 `code`、
 *   文件路径与原始 `cause`），不返回 undefined、不吞错。
 */
import { randomBytes } from 'node:crypto'
import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

export type JsonFileErrorCode = 'not-found' | 'unreadable' | 'invalid-json'

/** 读 JSON 文件失败时的明确错误。 */
export class JsonFileError extends Error {
  readonly code: JsonFileErrorCode
  readonly file: string

  constructor(code: JsonFileErrorCode, file: string, detail: string, options?: { readonly cause?: unknown }) {
    super(
      `kernel: ${file}: ${detail}`,
      options?.cause === undefined ? undefined : { cause: options.cause },
    )
    this.name = 'JsonFileError'
    this.code = code
    this.file = file
  }
}

export interface ReadJsonOptions {
  /** 读取上限（字节）；默认 16 MiB，防止误读巨大文件。 */
  readonly maxBytes?: number | undefined
}

function errnoOf(error: unknown): string | undefined {
  if (error !== null && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code
    return typeof code === 'string' ? code : undefined
  }
  return undefined
}

/** 读并解析一个 JSON 文件；任何失败都抛 `JsonFileError`。 */
export async function readJsonFile<T = unknown>(file: string, options: ReadJsonOptions = {}): Promise<T> {
  const maxBytes = options.maxBytes ?? 16 * 1024 * 1024
  if (typeof file !== 'string' || file.trim() === '') {
    throw new TypeError('kernel: json file path must be a non-empty string')
  }
  let raw: string
  try {
    raw = await readFile(file, 'utf8')
  } catch (error) {
    if (errnoOf(error) === 'ENOENT') {
      throw new JsonFileError('not-found', file, 'file does not exist', { cause: error })
    }
    throw new JsonFileError('unreadable', file, `cannot be read (${errnoOf(error) ?? 'unknown error'})`, {
      cause: error,
    })
  }
  if (Buffer.byteLength(raw, 'utf8') > maxBytes) {
    throw new JsonFileError('unreadable', file, `exceeds ${String(maxBytes)} bytes`, {
      cause: new RangeError('json file too large'),
    })
  }
  try {
    return JSON.parse(raw) as T
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new JsonFileError('invalid-json', file, `is not valid JSON (${detail})`, { cause: error })
  }
}

export interface AtomicWriteOptions {
  /** 文件权限；默认 0600（仅属主可读写）。 */
  readonly mode?: number | undefined
  /**
   * 故障注入钩子（测试用）：临时文件写完、`rename` 之前调用；抛错即模拟
   * 「写一半失败」，此时临时文件会被清理、目标旧文件必须原样保留。
   */
  readonly beforeRename?: ((tempFile: string) => void | Promise<void>) | undefined
}

export interface WriteJsonOptions extends AtomicWriteOptions {
  /** `JSON.stringify` 的缩进；默认 2。 */
  readonly spacing?: number | string | undefined
  /** 是否在末尾加换行；默认 true。 */
  readonly trailingNewline?: boolean | undefined
}

/**
 * 原子写文本：同目录唯一临时文件 + fsync + rename；权限默认 0600。
 * 失败时清理临时文件并重抛；目标文件在失败时保持原样。
 */
export async function writeTextAtomic(file: string, text: string, options: AtomicWriteOptions = {}): Promise<void> {
  if (typeof file !== 'string' || file.trim() === '') {
    throw new TypeError('kernel: target file path must be a non-empty string')
  }
  if (typeof text !== 'string') throw new TypeError('kernel: text must be a string')
  const mode = options.mode ?? 0o600
  const dir = dirname(file)
  await mkdir(dir, { recursive: true })
  const tempFile = join(dir, `.${basename(file)}.${String(process.pid)}.${randomBytes(6).toString('hex')}.tmp`)
  let created = false
  try {
    const handle = await open(tempFile, 'wx', mode)
    created = true
    try {
      await handle.writeFile(text, 'utf8')
      await handle.sync()
    } finally {
      await handle.close()
    }
    if (options.beforeRename !== undefined) await options.beforeRename(tempFile)
    await rename(tempFile, file)
  } catch (error) {
    if (created) await unlink(tempFile).catch(() => undefined)
    throw error
  }
}

/** 原子写 JSON 文档（默认 2 空格缩进 + 末尾换行）；序列化失败时不碰目标文件。 */
export async function writeJsonFile(file: string, value: unknown, options: WriteJsonOptions = {}): Promise<void> {
  const spacing = options.spacing ?? 2
  const body = JSON.stringify(value, null, spacing)
  if (typeof body !== 'string') {
    throw new TypeError('kernel: value is not representable as JSON (undefined / function / symbol)')
  }
  const text = options.trailingNewline === false ? body : `${body}\n`
  await writeTextAtomic(file, text, options)
}
