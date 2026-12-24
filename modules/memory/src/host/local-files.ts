/** 本地运行时的源码树与 venv 就绪判定（旧包 local.js 的 copySource / sourceReady 一段）。 */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expandHome, moduleFile, proxyOf, resolveDataDir } from './paths.ts'
import { writeRuntimeEnv } from './env.ts'
import type { LocalSettings } from './local-types.ts'
import type { MemoryConfig } from './types.ts'

export const LOCK_FILE = 'requirements.lock.txt'
export const HASH_FILE = '.horon-lock-hash'
export const STAMP_FILE = '.dsh-horon-source.json'
export const IS_WIN = process.platform === 'win32'
export const UTF8_ENV = { PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' } as const

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined
export const sha256 = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex')

export function readJson(file: string): any {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return undefined
  }
}

export function hasCli(root: string | undefined): boolean {
  return Boolean(root) && existsSync(path.join(root as string, 'frontend', 'cli.py'))
}

/** 模块内置的 Horon 源码（发布包里由组装脚本生成的 `horon-src/`）。 */
export function bundledSource(): string | undefined {
  const candidate = moduleFile('horon-src')
  return hasCli(candidate) ? candidate : undefined
}

interface SourceResolution {
  readonly dir: string
  readonly bundled: boolean
  readonly available: boolean
}

export function sourceFor(config?: MemoryConfig | undefined): SourceResolution {
  const explicit = text(config?.root) ? path.resolve(expandHome(text(config?.root) as string)) : undefined
  if (explicit && hasCli(explicit)) return { dir: explicit, bundled: false, available: true }
  const bundled = bundledSource()
  if (bundled) return { dir: bundled, bundled: true, available: true }
  const home = path.join(os.homedir(), 'horon')
  if (hasCli(home)) return { dir: home, bundled: false, available: true }
  return { dir: explicit ?? moduleFile('horon-src'), bundled: false, available: false }
}

export function bundledSourceAvailable(): boolean {
  return Boolean(bundledSource())
}

export function localSettings(config?: MemoryConfig | undefined): LocalSettings {
  const c = config ?? {}
  const dataDir = resolveDataDir(c)
  const runtimeDir = path.join(path.join(dataDir, 'runtime'), 'local')
  const source = sourceFor(c)
  const srcDir = source.bundled ? path.join(runtimeDir, 'src') : source.dir
  const venvDir = path.join(runtimeDir, 'venv')
  const venvPython = IS_WIN
    ? path.join(venvDir, 'Scripts', 'python.exe')
    : path.join(venvDir, 'bin', 'python')
  // 配置里的 `python` 优先；其次 `HORON_PYTHON`（临时指定本机解释器，不用 uv 管 Python）。
  const configuredPython = text(c.python) ?? text(process.env.HORON_PYTHON)
  const lockFile = path.join(source.dir, LOCK_FILE)
  const lockPath = existsSync(lockFile) ? lockFile : moduleFile(LOCK_FILE)
  const lock = readJson(moduleFile('horon.lock.json')) ?? {}
  return {
    dataDir,
    runtimeDir,
    venvDir,
    venvPython,
    managed: !configuredPython,
    python: configuredPython ?? venvPython,
    sourceDir: source.dir,
    sourceBundled: source.bundled,
    sourceAvailable: source.available,
    // The tree the tool and hooks actually run: a writable copy for the bundled source, or the
    // user's own checkout when `root` is set.
    root: srcDir,
    srcDir,
    dbFile: text(c.dbFile) ? path.resolve(expandHome(text(c.dbFile) as string)) : path.join(dataDir, 'horon.db'),
    envFile: text(c.envFile) ? path.resolve(expandHome(text(c.envFile) as string)) : path.join(dataDir, '.env'),
    localDir: path.join(dataDir, 'local'),
    tagPluginsDir: path.join(dataDir, 'tag_plugins'),
    lockPath,
    proxy: proxyOf(c),
    commit: lock?.horon?.commit ?? '',
    version: '',
  }
}

export function lockHash(s: LocalSettings): string {
  return sha256(readFileSync(s.lockPath))
}

export function managedReady(s: LocalSettings): boolean {
  try {
    return (
      existsSync(s.venvPython) &&
      readFileSync(path.join(s.venvDir, HASH_FILE), 'utf8').trim() === lockHash(s)
    )
  } catch {
    return false
  }
}

export function sourceStamp(s: LocalSettings): string {
  return `${sha256(JSON.stringify({ commit: s.commit, version: s.version, dir: s.sourceDir }))}`
}

export function sourceReady(s: LocalSettings): boolean {
  if (!s.sourceBundled) return hasCli(s.srcDir)
  try {
    const stamp = JSON.parse(readFileSync(path.join(s.srcDir, STAMP_FILE), 'utf8'))
    return hasCli(s.srcDir) && stamp.hash === sourceStamp(s)
  } catch {
    return false
  }
}

export function skipSource(source: string): boolean {
  const base = path.basename(source)
  if (['__pycache__', 'node_modules', '.git', '.env', '.horon-local', '.venv', 'vendor', 'dist', 'web'].includes(base))
    return false
  if (/^\.env\.(?:bak|tmp|migrating)(?:\.|$)/.test(base)) return false
  if (/\.(?:pyc|pyo|db|db-wal|db-shm|db-journal)$/.test(base)) return false
  return true
}

export async function copySource(s: LocalSettings, log: (message: string) => void): Promise<void> {
  if (!s.sourceAvailable) {
    throw new Error(
      `Horon runtime source is not available (looked for ${s.sourceDir}); ` +
        'install the published dsh-harness package with horon-src or set `root` to a Horon checkout',
    )
  }
  if (!s.sourceBundled || sourceReady(s)) return
  log(`copying Horon runtime source to ${s.srcDir}`)
  await fs.rm(s.srcDir, { recursive: true, force: true })
  await fs.mkdir(s.srcDir, { recursive: true })
  await fs.cp(s.sourceDir, s.srcDir, { recursive: true, filter: skipSource })
  if (!hasCli(s.srcDir)) throw new Error(`${s.srcDir} has no frontend/cli.py after copying`)
  await fs.writeFile(
    path.join(s.srcDir, STAMP_FILE),
    `${JSON.stringify({ hash: sourceStamp(s), commit: s.commit, version: s.version }, null, 2)}\n`,
    'utf8',
  )
}

export async function ensureEnvFile(s: LocalSettings, log: (message: string) => void): Promise<void> {
  const ENV_EXAMPLE = moduleFile('env.example')
  if (!existsSync(s.envFile) && existsSync(ENV_EXAMPLE)) {
    await fs.mkdir(path.dirname(s.envFile), { recursive: true })
    await fs.copyFile(ENV_EXAMPLE, s.envFile)
    log(`created ${s.envFile} from env.example`)
  }
  if (s.sourceBundled) {
    await writeRuntimeEnv({ appDir: s.srcDir, envFile: s.envFile, dbFile: s.dbFile, log })
  } else if (!existsSync(path.join(s.srcDir, '.env')) && existsSync(s.envFile)) {
    await writeRuntimeEnv({ appDir: s.srcDir, envFile: s.envFile, dbFile: s.dbFile, log })
  }
}
