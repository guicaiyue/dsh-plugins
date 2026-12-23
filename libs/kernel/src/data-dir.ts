/**
 * 数据目录解析：`$DSH_HOME/<包数据目录>/…`，每个模块一个独立子目录
 * `modules/<id>/`。
 *
 * - `DSH_HOME` 设了（非空）就用它；为空 / 空白 / 未设置时回落到 `~/.dsh`
 *   （`~` 取 `os.homedir()`，**不硬编码** `~/.dsh` 的具体路径）。
 * - `DSH_HOME=~/foo` 形式把 `~` 展开到 home。
 * - 模块 id 必须是单个安全路径段（防 `../` 越界）；包数据目录同理。
 * - 本文件只算字符串，不创建目录、不碰真实 `~/.dsh`。
 */
import { homedir } from 'node:os'
import { isAbsolute, join, normalize } from 'node:path'

/** 默认的包数据目录名（`$DSH_HOME/dsh-harness/`）。 */
export const DEFAULT_PACKAGE_DATA_DIR = 'dsh-harness'

export interface DshHomeOptions {
  /** 环境变量来源；默认 `process.env`。测试传显式对象，不读宿主环境。 */
  readonly env?: Readonly<Record<string, string | undefined>> | undefined
  /** home 目录；默认 `os.homedir()`。 */
  readonly home?: string | undefined
}

export interface PackageDataOptions extends DshHomeOptions {
  /** 包数据目录名（单段）；默认 `DEFAULT_PACKAGE_DATA_DIR`。 */
  readonly packageDir?: string | undefined
}

function expandHome(value: string, home: string): string {
  if (value === '~') return home
  if (value.startsWith('~/') || value.startsWith('~\\')) return join(home, value.slice(2))
  return value
}

/**
 * 解析 DSH 主目录。
 *
 * `DSH_HOME` 非空 → 展开 `~` 后规范化（相对值原样保留，不引入 cwd 依赖）；
 * 空 → `join(home, '.dsh')`。
 */
export function resolveDshHome(options: DshHomeOptions = {}): string {
  const env = options.env ?? process.env
  const home = options.home ?? homedir()
  const raw = env.DSH_HOME
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (trimmed !== '') return normalize(expandHome(trimmed, home))
  }
  return join(home, '.dsh')
}

function assertSingleSegment(value: string, label: string): string {
  const trimmed = value.trim()
  if (trimmed === '') throw new TypeError(`kernel: ${label} must be a non-empty string`)
  if (trimmed === '.' || trimmed === '..') throw new TypeError(`kernel: ${label} must not be "." or ".."`)
  if (trimmed.includes('/') || trimmed.includes('\\')) {
    throw new TypeError(`kernel: ${label} must be a single path segment`)
  }
  if (trimmed.includes('\0')) throw new TypeError(`kernel: ${label} must not contain NUL`)
  return trimmed
}

/** `$DSH_HOME/<包数据目录>`。 */
export function resolvePackageDataDir(options: PackageDataOptions = {}): string {
  const packageDir = assertSingleSegment(options.packageDir ?? DEFAULT_PACKAGE_DATA_DIR, 'packageDir')
  return join(resolveDshHome(options), packageDir)
}

/**
 * `$DSH_HOME/<包数据目录>/modules/<moduleId>`。
 *
 * `moduleId` 限定为 `[A-Za-z0-9][A-Za-z0-9._-]*` 的单段名字（拒绝路径分隔符、
 * `..`、绝对路径），模块数据互相隔离。
 */
export function resolveModuleDataDir(moduleId: string, options: PackageDataOptions = {}): string {
  if (typeof moduleId !== 'string') throw new TypeError('kernel: moduleId must be a string')
  const id = moduleId.trim()
  if (id === '') throw new TypeError('kernel: moduleId must be a non-empty string')
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) {
    throw new TypeError(`kernel: moduleId "${moduleId}" must be a single safe path segment ([A-Za-z0-9][A-Za-z0-9._-]*)`)
  }
  if (id.includes('..') || isAbsolute(id)) {
    throw new TypeError(`kernel: moduleId "${moduleId}" must not traverse paths`)
  }
  return join(resolvePackageDataDir(options), 'modules', id)
}
