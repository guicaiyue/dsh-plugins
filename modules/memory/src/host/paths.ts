/**
 * Horon 本地运行时的路径与模块资产定位。
 *
 * - 数据目录：`config.dataDir`，默认 `~/.horon`（旧包 `paths.js` 的冻结面 `data.horon.dir`）：
 *   数据库、`.env`、`runtime/`、`tag_plugins/`、`local/` 都由它派生。
 * - 模块资产（`console_api.py` / `graph.py` / `horon.lock.json` / `requirements.lock.txt` /
 *   `env.example` / `tag_plugins/` / `horon-project/` / `web/` / `locale/`）：源码树 → 仓库构建
 *   回退 → npm 安装包内 `lib/modules/memory/assets/`（构建拷进去，见 assets.mjs）。
 */
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { MemoryConfig } from './types.ts'

const HERE = path.dirname(fileURLToPath(import.meta.url))

/** 源码树模块根：`modules/memory/src/host` → `modules/memory`。 */
const SOURCE_MODULE_DIR = path.resolve(HERE, '..', '..')

/** 构建产物：`packages/dsh-harness/lib/modules/memory` 往上五级是仓库根，再进 `modules/memory`。 */
const BUILT_MODULE_DIR = path.resolve(HERE, '..', '..', '..', '..', '..', 'modules', 'memory')

/** 模块根候选（源码树 → 仓库构建产物回退 → npm 安装包内 lib/modules/memory/assets/）。 */
export function moduleDirCandidates(): string[] {
  return [SOURCE_MODULE_DIR, BUILT_MODULE_DIR, path.join(HERE, 'assets')]
}

/** 模块内资产的候选路径（按相对模块根的 POSIX 路径给）。 */
export function moduleFileCandidates(rel: string): string[] {
  return moduleDirCandidates().map((dir) => path.join(dir, ...rel.split('/')))
}

/** 模块内第一个存在的资产路径；都没有时回落到源码树候选（调用方自己处理缺失）。 */
export function moduleFile(rel: string): string {
  for (const candidate of moduleFileCandidates(rel)) {
    if (existsSync(candidate)) return candidate
  }
  return path.join(SOURCE_MODULE_DIR, ...rel.split('/'))
}

/** The public release proxy used when downloading from GitHub by default. */
export const DEFAULT_PROXY = 'https://gh-proxy.com'

export function expandHome(value: string): string {
  return value === '~' || /^~[\\/]/.test(value) ? path.join(os.homedir(), value.slice(1)) : value
}

export function defaultDataDir(): string {
  return path.join(os.homedir(), '.horon')
}

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined

/** The configured data directory, absolute. */
export function resolveDataDir(config?: MemoryConfig | undefined): string {
  const given = text(config?.dataDir)
  return given === undefined ? defaultDataDir() : path.resolve(expandHome(given))
}

/** The key/value file (API keys, proxies) lives at `<root>/.env`. */
export function envFileFor(root: string): string {
  return path.join(root, '.env')
}

export const dbFileFor = (root: string): string => path.join(root, 'horon.db')
export const runtimeDirFor = (root: string): string => path.join(root, 'runtime')
export const tagPluginsDirFor = (root: string): string => path.join(root, 'tag_plugins')
export const localDirFor = (root: string): string => path.join(root, 'local')

/** Download proxy: empty means a direct connection. */
export function proxyOf(config?: MemoryConfig | undefined): string {
  const given = config?.proxy
  if (given === null) return ''
  return typeof given === 'string' ? given.trim() : DEFAULT_PROXY
}

/** Prefix a URL with the proxy: https://gh-proxy.com/https://github.com/... */
export function proxied(url: string, proxy: string): string {
  const base = String(proxy ?? '').trim().replace(/\/+$/, '')
  return base === '' ? url : `${base}/${url}`
}
