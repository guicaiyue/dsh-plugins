import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { access, mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { resolveDshHome } from '@dsh-harness/kernel'
import { DEFAULT_GITNEXUS_BIN } from './constants.ts'
import { GitNexusWatchError } from './errors.ts'

const execute = promisify(execFile)
const VERSION = '1.6.12'
const PROBE_BYTES = 2_000_000
const PROBE_TIMEOUT_MS = 8000

/** npm 源候选：官方与国内镜像；安装前并发测速，选更快的那个。 */
const REGISTRIES: readonly { url: string; label: string }[] = [
  { url: 'https://registry.npmmirror.com', label: '淘宝镜像' },
  { url: 'https://registry.npmjs.org', label: 'npm 官方' },
]

/** 私有安装的阶段；只用于安装进行中向页面报送进度。 */
export type GitNexusInstallPhase = 'preparing' | 'installing' | 'verifying'

/** 实际使用的 npm 源；只用于页面展示与排障。 */
export interface GitNexusRegistry {
  url: string
  label: string
}

export interface EnvironmentOptions {
  dshHome?: string | undefined
  searchPath?: string | undefined
  onInstalled?: ((bin: string) => void | Promise<void>) | undefined
  integrations?: ((bin: string) => Promise<{ tools: string[]; skills: string[] }>) | undefined
  signal?: AbortSignal | undefined
  /** 显式指定 npm 源（测试/嵌入式）；默认取环境变量或自动测速。 */
  registry?: string | undefined
  /** 测速函数可注入，便于测试；返回字节/毫秒，undefined 表示不可达。 */
  probeSpeed?: ((url: string, signal?: AbortSignal | undefined) => Promise<number | undefined>) | undefined
}

interface Installation {
  path: string
  source: 'managed' | 'path'
  version: string
}

function privatePrefix(options: EnvironmentOptions): string {
  return resolve(options.dshHome ?? resolveDshHome(), 'gitnexus-cli', 'current')
}

function privateBin(prefix: string): string {
  return join(prefix, 'node_modules', '.bin', DEFAULT_GITNEXUS_BIN)
}

// 忽略空项和相对目录，避免随宿主或仓库 cwd 执行不同的程序。
function candidates(name: string, options: EnvironmentOptions): string[] {
  return [...new Set((options.searchPath ?? process.env.PATH ?? '').split(delimiter)
    .filter(isAbsolute).map(dir => join(dir, name)))]
}

async function versionOf(path: string, env = process.env): Promise<string | undefined> {
  try {
    await access(path, constants.X_OK)
    const { stdout } = await execute(path, ['--version'], {
      env, timeout: 5000, maxBuffer: 65536, windowsHide: true, shell: false,
    })
    return /^v?(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)$/m.exec(stdout.trim())?.[1]
  } catch {
    return undefined
  }
}

async function detect(options: EnvironmentOptions): Promise<Installation | undefined> {
  const managed = privateBin(privatePrefix(options))
  for (const path of [managed, ...candidates(DEFAULT_GITNEXUS_BIN, options)]) {
    const version = await versionOf(path)
    if (version) return { path, version, source: path === managed ? 'managed' : 'path' }
  }
  return undefined
}

export async function resolveGitNexus(options: EnvironmentOptions = {}): Promise<string | undefined> {
  return (await detect(options))?.path
}

async function resolveNpm(options: EnvironmentOptions): Promise<string | undefined> {
  // 版本管理器的 shim 可能依赖用户 HOME；优先用 DSH 所运行的 Node 配套的 npm。
  const paths = candidates('npm', options)
  if (options.searchPath === undefined) paths.unshift(join(dirname(process.execPath), 'npm'))
  const env = installEnv(join(dirname(privatePrefix(options)), '.probe'))
  for (const path of new Set(paths)) {
    if (await versionOf(path, env)) return path
  }
  return undefined
}

function ensureActive(options: EnvironmentOptions): void {
  if (options.signal?.aborted) throw new GitNexusWatchError(503, 'disposed', 'GitNexus 服务已停止。')
}

function registryLabel(url: string): string {
  try {
    const host = new URL(url).host
    if (host.endsWith('npmmirror.com')) return '淘宝镜像'
    if (host.endsWith('npmjs.org')) return 'npm 官方'
    return host
  } catch {
    return url
  }
}

function asRegistry(url: string): GitNexusRegistry {
  return { url, label: registryLabel(url) }
}

/** 小范围下载测速：包含 DNS/TLS/TTFB，避免只测带宽而忽略跨境延迟。 */
async function measureRegistry(url: string, signal?: AbortSignal): Promise<number | undefined> {
  const timeout = AbortSignal.timeout(PROBE_TIMEOUT_MS)
  const combined = signal === undefined ? timeout : AbortSignal.any([signal, timeout])
  try {
    const started = Date.now()
    const response = await fetch(`${url}/gitnexus/-/gitnexus-${VERSION}.tgz`, {
      headers: { range: `bytes=0-${String(PROBE_BYTES - 1)}` },
      signal: combined,
    })
    if (response.status !== 206) {
      await response.body?.cancel().catch(() => {})
      return undefined
    }
    const body = await response.arrayBuffer()
    const elapsed = Math.max(1, Date.now() - started)
    return body.byteLength === 0 ? undefined : body.byteLength / elapsed
  } catch {
    return undefined
  }
}

// 显式配置 > 用户 npm 源 > 自动测速。测速只在真正安装时发生，检测不会联网。
async function selectRegistry(options: EnvironmentOptions): Promise<GitNexusRegistry | undefined> {
  const explicit = options.registry ?? process.env.GITNEXUS_NPM_REGISTRY
  if (explicit) return asRegistry(explicit)
  const configured = process.env.npm_config_registry ?? process.env.NPM_CONFIG_REGISTRY
  if (configured) return asRegistry(configured)
  const probe = options.probeSpeed ?? measureRegistry
  const measured = await Promise.all(REGISTRIES.map(async candidate => ({
    candidate,
    speed: await probe(candidate.url, options.signal),
  })))
  const reachable = measured.filter(({ speed }) => speed !== undefined)
  if (reachable.length === 0) return undefined
  const best = reachable.reduce((a, b) => ((b.speed ?? 0) > (a.speed ?? 0) ? b : a))
  return best.candidate
}

// 原生依赖需要 npm 生命周期脚本。隔离其用户目录、npm 配置与缓存，不继承宿主凭证。
function installEnv(home: string, registry?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, '.config'),
    XDG_CACHE_HOME: join(home, '.cache'), XDG_DATA_HOME: join(home, '.local/share'),
    npm_config_userconfig: join(home, '.npmrc'), npm_config_cache: join(home, '.npm'),
  }
  for (const name of ['PATH', 'LANG', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy', 'NODE_EXTRA_CA_CERTS', 'npm_config_registry', 'NPM_CONFIG_REGISTRY']) {
    if (process.env[name]) env[name] = process.env[name]
  }
  if (registry !== undefined) env.npm_config_registry = registry
  env.PATH = [dirname(process.execPath), ...(env.PATH ?? '').split(delimiter).filter(isAbsolute)].join(delimiter)
  return env
}

async function installPrivate(
  options: EnvironmentOptions,
  onPhase: (phase: GitNexusInstallPhase) => void,
  registry?: GitNexusRegistry,
): Promise<Installation> {
  onPhase('preparing')
  const npm = await resolveNpm(options)
  ensureActive(options)
  if (!npm) throw new GitNexusWatchError(503, 'npm-unavailable', '宿主未找到可用的 npm。')
  const prefix = privatePrefix(options)
  const parent = dirname(prefix)
  await mkdir(parent, { recursive: true, mode: 0o700 })
  const stage = await mkdtemp(join(parent, 'install-'))
  const home = join(stage, '.install-home')
  try {
    await mkdir(home, { mode: 0o700 })
    ensureActive(options)
    onPhase('installing')
    // 固定包名、版本和私有前缀；不要读取当前工作区的 .npmrc 或改写宿主依赖。
    await execute(npm, [
      'install', '--prefix', stage, '--global=false', '--no-save', '--no-package-lock',
      '--no-audit', '--no-fund', `gitnexus@${VERSION}`,
    ], {
      cwd: stage, timeout: 600_000, shell: false, windowsHide: true,
      env: installEnv(home, registry?.url), signal: options.signal,
    })
    onPhase('verifying')
    await rm(home, { recursive: true, force: true })
    ensureActive(options)
    if (await versionOf(privateBin(stage)) !== VERSION) {
      throw new GitNexusWatchError(502, 'install-failed', '安装后 GitNexus 版本验证失败。')
    }
    // 并发宿主已完成时复用；损坏的旧目录保留供排查。
    const existing = await detect(options)
    ensureActive(options)
    if (existing) return existing
    try {
      await rename(prefix, `${stage}-broken`)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    await rename(stage, prefix)
    const result = await detect(options)
    if (!result) throw new GitNexusWatchError(502, 'install-failed', '安装后无法运行 GitNexus。')
    return result
  } catch (error) {
    ensureActive(options)
    if (error instanceof GitNexusWatchError) throw error
    // npm 的 stderr 可能含私有源地址和凭证，不透传。
    throw new GitNexusWatchError(502, 'install-failed', 'GitNexus 安装失败，请检查 npm 源、网络和目录权限。')
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}

export function createEnvironment(options: EnvironmentOptions) {
  let pending: Promise<Installation> | undefined
  let phase: GitNexusInstallPhase | undefined
  let startedAt: string | undefined
  let registry: GitNexusRegistry | undefined

  const report = (next: GitNexusInstallPhase): void => {
    phase = next
  }

  async function install() {
    registry = undefined
    const existing = await detect(options)
    if (existing) return existing
    registry = await selectRegistry(options)
    ensureActive(options)
    const installed = await installPrivate(options, report, registry)
    await options.onInstalled?.(installed.path)
    return installed
  }
  return async (requestInstall: boolean) => {
    ensureActive(options)
    if (requestInstall && pending === undefined) {
      phase = 'preparing'
      startedAt = new Date().toISOString()
      pending = install().finally(() => {
        pending = undefined
        phase = undefined
        startedAt = undefined
      })
    }
    const result = requestInstall ? await pending : await detect(options)
    const installing = pending !== undefined
    ensureActive(options)
    if (result) return {
      ...result, installed: true, installing, canInstall: false,
      ...(registry === undefined ? {} : { registry }),
      ...(await options.integrations?.(result.path)),
    }
    const canInstall = !installing && !!await resolveNpm(options)
    return {
      installed: false, installing, canInstall,
      detail: installing ? '正在安装 GitNexus。' : canInstall ? '未检测到可用的 GitNexus。' : '宿主未找到可用的 npm。',
      ...(installing && phase !== undefined ? { phase, startedAt } : {}),
      ...(installing && registry !== undefined ? { registry } : {}),
    }
  }
}
