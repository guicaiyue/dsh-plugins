/**
 * GitNexus 本地注册表的只读解析（唯一仓库白名单）。
 *
 * 上游位置（与 `gitnexus` 1.6.12 的 `storage/global-dir.js` 一致）：
 *   `$GITNEXUS_HOME/registry.json`，未设 `GITNEXUS_HOME` 时是 `~/.gitnexus/registry.json`。
 *
 * 读取规则比上游的宽松 `readRegistry()` 更严格：注册表存在但损坏、不是数组、或任一行
 * 缺少可用 `name` / 绝对 `path` 时，整份注册表视为不可用（`state: 'unreadable'`）并带
 * warning，**不把坏注册表当成「没有仓库」**。这样监视页不会把一个损坏的注册表显示成干净空列表。
 *
 * 每一行还要在磁盘上验证：canonical 化路径（realpath）、是目录、且存在 `.git`（目录或
 * worktree/submodule 的 `.git` 文件）。不是 Git 根的注册行仍会列出来（带 `isGitRoot:false`
 * 与 `detail`），但永远不能被启动或写入启用集。
 */
import { readFile, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'

export interface GitNexusRegistryEntry {
  readonly name: string
  /** canonical 绝对路径（realpath 成功时）；也是启动子进程时传给 `gitnexus analyze` 的路径。 */
  readonly path: string
  readonly isGitRoot: boolean
  readonly detail?: string
}

export type GitNexusRegistryState = 'ok' | 'missing' | 'unreadable'

export interface GitNexusRegistryRead {
  readonly state: GitNexusRegistryState
  readonly repositories: readonly GitNexusRegistryEntry[]
  readonly warning?: string
}

export interface GitNexusHomeOptions {
  readonly env?: Readonly<Record<string, string | undefined>> | undefined
  readonly home?: string | undefined
}

export interface ReadRegistryOptions extends GitNexusHomeOptions {
  readonly gitnexusHome?: string | undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 与上游 `getGlobalDir()` 对齐：`GITNEXUS_HOME` 优先，否则 `~/.gitnexus`。 */
export function resolveGitNexusHome(options: GitNexusHomeOptions = {}): string {
  const env = options.env ?? process.env
  const raw = env.GITNEXUS_HOME
  if (typeof raw === 'string' && raw.trim() !== '') return raw.trim()
  return join(options.home ?? homedir(), '.gitnexus')
}

/** 注册表文件路径（`<gitnexusHome>/registry.json`）。 */
export function resolveRegistryFile(gitnexusHome: string): string {
  return join(gitnexusHome, 'registry.json')
}

interface RawEntry {
  readonly name: string
  readonly path: string
}

function malformed(registryFile: string, detail: string): GitNexusRegistryRead {
  return {
    state: 'unreadable',
    repositories: [],
    warning: `GitNexus registry is malformed (${detail}): ${registryFile}`,
  }
}

/** 严格解析注册表内容；任何一行不合法都整份拒绝。 */
function parseRegistry(raw: string, registryFile: string): { entries: RawEntry[] } | { failure: GitNexusRegistryRead } {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { failure: malformed(registryFile, 'invalid JSON') }
  }
  if (!Array.isArray(parsed)) return { failure: malformed(registryFile, 'not a JSON array') }
  const entries: RawEntry[] = []
  for (let index = 0; index < parsed.length; index += 1) {
    const value: unknown = parsed[index]
    if (!isRecord(value)) return { failure: malformed(registryFile, `entry ${String(index)} is not an object`) }
    const name = typeof value.name === 'string' ? value.name.trim() : ''
    if (name === '') return { failure: malformed(registryFile, `entry ${String(index)} has no name`) }
    const path = typeof value.path === 'string' ? value.path.trim() : ''
    if (path === '') return { failure: malformed(registryFile, `entry ${String(index)} has no path`) }
    if (!isAbsolute(path)) {
      return { failure: malformed(registryFile, `entry ${String(index)} path is not absolute`) }
    }
    if (value.storagePath !== undefined) {
      if (typeof value.storagePath !== 'string' || value.storagePath.trim() === '') {
        return { failure: malformed(registryFile, `entry ${String(index)} storagePath is invalid`) }
      }
    }
    entries.push({ name, path })
  }
  return { entries }
}

async function inspectEntry(entry: RawEntry): Promise<GitNexusRegistryEntry> {
  let canonicalPath: string
  let real = false
  try {
    canonicalPath = await realpath(entry.path)
    real = true
  } catch {
    canonicalPath = resolve(entry.path)
  }
  if (!real) {
    return {
      name: entry.name,
      path: canonicalPath,
      isGitRoot: false,
      detail: 'path does not exist or is not readable',
    }
  }
  let directory = false
  try {
    directory = (await stat(canonicalPath)).isDirectory()
  } catch {
    directory = false
  }
  if (!directory) {
    return { name: entry.name, path: canonicalPath, isGitRoot: false, detail: 'path is not a directory' }
  }
  try {
    await stat(join(canonicalPath, '.git'))
  } catch {
    return {
      name: entry.name,
      path: canonicalPath,
      isGitRoot: false,
      detail: 'not a Git repository (missing .git)',
    }
  }
  return { name: entry.name, path: canonicalPath, isGitRoot: true }
}

/**
 * 读取并严格校验 GitNexus 注册表。
 *
 * 返回的 `repositories` 只在 `state: 'ok'` 时可能非空；`missing` / `unreadable` 都带
 * warning，调用方必须把它带进响应，而不是显示成「没有仓库」。
 */
export async function readGitNexusRegistry(options: ReadRegistryOptions = {}): Promise<GitNexusRegistryRead> {
  const gitnexusHome = options.gitnexusHome ?? resolveGitNexusHome(options)
  const registryFile = resolveRegistryFile(gitnexusHome)
  let raw: string
  try {
    raw = await readFile(registryFile, 'utf8')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') {
      return {
        state: 'missing',
        repositories: [],
        warning: `GitNexus registry not found: ${registryFile}`,
      }
    }
    return {
      state: 'unreadable',
      repositories: [],
      warning: `GitNexus registry cannot be read (${code ?? 'unknown error'}): ${registryFile}`,
    }
  }
  const parsed = parseRegistry(raw, registryFile)
  if ('failure' in parsed) return parsed.failure
  const repositories: GitNexusRegistryEntry[] = []
  const seen = new Set<string>()
  for (const entry of parsed.entries) {
    const inspected = await inspectEntry(entry)
    if (seen.has(inspected.path)) continue
    seen.add(inspected.path)
    repositories.push(inspected)
  }
  return { state: 'ok', repositories }
}
