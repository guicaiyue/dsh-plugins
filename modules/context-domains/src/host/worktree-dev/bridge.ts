/**
 * worktree 独立 DSH 开发容器的宿主桥接（挂在 context-domains 环境调控行）。
 *
 * 行为：
 *   - 监听 `session/event` 里的 `plugin:worktree/created` 与 `plugin:worktree/entered`：
 *     给本仓库（含 `packages/dsh-harness/package.json` 且 `.git` 是文件的链接 worktree）后台拉起/唤醒独立 DSH 容器；
 *   - 监听 `worktree/cleanup`：只在 `cleanup.status === 'removed'`（DSH 真把 worktree 目录删了）时发起 `down`；
 *     `exit_worktree` 不删目录、`retained`/`scheduled`/`failed` 都不删容器，manager 还会二次检查目录是否存在；
 *   - 每 `reconcileIntervalMinutes`（默认 5）分钟跑一次 `reconcile`：闲置 60 分钟的容器自动 `docker stop`
 *     （保留容器与数据），已不在磁盘的 worktree 容器回收 `docker rm -f` 并删除其独立 `DSH_HOME`。
 *
 * 安全约束：
 *   - 只在宿主（非容器）运行：检测到 `/.dockerenv` 直接不启用，防止 worktree 容器里的 harness 再拉兄弟容器；
 *   - 所有外部操作都由 detached 子进程跑资产里的 `container-manager.mjs`（绝不 import 进宿主进程阻塞 event loop），
 *     监听器内全程 try/catch 不向外抛错（绝不影响会话创建与事件流）；
 *   - 所有副作用与定时器都包在 `ctx.effect` 里，模块卸载/热更时清理。
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { dataDir } from '../paths.ts'
import type { HostCtx } from '../types.ts'

export interface WorktreeDevOptions {
  readonly enabled: boolean
  readonly idleStopMinutes: number
  readonly reconcileIntervalMinutes: number
  readonly image?: string | undefined
  readonly scriptPath?: string | undefined
}

export interface BridgeDeps {
  readonly existsSync?: (p: string) => boolean
  readonly statSync?: (p: string) => { isFile(): boolean }
  readonly spawnDetached?: (args: string[], stateRoot: string) => void
  readonly setIntervalFn?: typeof setInterval
  readonly clearIntervalFn?: typeof clearInterval
  readonly setTimeoutFn?: typeof setTimeout
  readonly clearTimeoutFn?: typeof clearTimeout
}

export interface WorktreeDevBridgeHandle {
  readonly enabled: boolean
  readonly reason?: string
  readonly stateRoot?: string
}

/** 从 `session/event` 提取需要 up 的 worktree 路径（创建或进入链接 worktree）。 */
export function upPathFromSessionEvent(event: unknown): string | null {
  if (event === null || typeof event !== 'object') return null
  const e = event as { type?: unknown; data?: unknown }
  if (e.type !== 'plugin:worktree/created' && e.type !== 'plugin:worktree/entered') return null
  if (e.data === null || typeof e.data !== 'object') return null
  const p = (e.data as { path?: unknown }).path
  return typeof p === 'string' && p.startsWith('/') ? p : null
}

/** 只有 worktree 被真正移除（status === 'removed'）才需要 down。 */
export function downPathFromCleanup(payload: unknown): string | null {
  if (payload === null || typeof payload !== 'object') return null
  const p = payload as { path?: unknown; cleanup?: unknown }
  if (typeof p.path !== 'string' || p.path === '' || p.cleanup === null || typeof p.cleanup !== 'object') return null
  const status = (p.cleanup as { status?: unknown }).status
  return status === 'removed' ? p.path : null
}

/** 默认白名单判断：目录存在、含本仓 harness 清单、`.git` 是文件（排除主检出）。 */
export function isDevWorktree(
  wtPath: string,
  existsSync: (p: string) => boolean = fs.existsSync,
  statSync: (p: string) => { isFile(): boolean } = fs.statSync,
): boolean {
  try {
    if (!wtPath.startsWith('/') || !existsSync(wtPath)) return false
    if (!existsSync(path.join(wtPath, 'packages/dsh-harness/package.json'))) return false
    return statSync(path.join(wtPath, '.git')).isFile()
  } catch {
    return false
  }
}

export function resolveBridgeOptions(rawConfig: unknown): WorktreeDevOptions {
  const envEnabled = process.env.DSH_WORKTREE_DEV_ENABLED
  const cfg = (rawConfig !== null && typeof rawConfig === 'object' ? (rawConfig as Record<string, unknown>).worktreeDev : undefined) ?? {}
  const c = cfg as Record<string, unknown>
  const idleStopMinutes =
    typeof c.idleStopMinutes === 'number' && Number.isFinite(c.idleStopMinutes) && c.idleStopMinutes > 0
      ? c.idleStopMinutes
      : 60
  const reconcileIntervalMinutes =
    typeof c.reconcileIntervalMinutes === 'number' && Number.isFinite(c.reconcileIntervalMinutes) && c.reconcileIntervalMinutes > 0
      ? c.reconcileIntervalMinutes
      : 5
  return {
    enabled: envEnabled === '0' || c.enabled === false ? false : true,
    idleStopMinutes,
    reconcileIntervalMinutes,
    image: typeof c.image === 'string' && c.image !== '' ? c.image : undefined,
    scriptPath: typeof c.scriptPath === 'string' && c.scriptPath !== '' ? c.scriptPath : undefined,
  }
}

/** 解析随包分发的管理脚本位置（构建产物 assets 优先，源码目录兜底）。 */
export function resolveManagerScript(
  currentDir: string = path.dirname(fileURLToPath(import.meta.url)),
  existsSync: (p: string) => boolean = fs.existsSync,
): string {
  const candidates = [
    path.join(currentDir, 'assets', 'worktree-dev', 'container-manager.mjs'),
    path.join(currentDir, '..', 'assets', 'worktree-dev', 'container-manager.mjs'),
    path.resolve(currentDir, '..', '..', '..', 'worktree-dev', 'container-manager.mjs'),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return candidates[0]!
}

function defaultSpawnDetached(scriptPath: string, args: string[], stateRoot: string, onError: (msg: string) => void): void {
  const env = { ...process.env }
  for (const k of ['http_proxy', 'https_proxy', 'HTTP_PROXY', 'HTTPS_PROXY', 'all_proxy', 'ALL_PROXY', 'NODE_USE_ENV_PROXY']) {
    delete env[k]
  }
  env.PATH = `${path.dirname(process.execPath)}:${env.PATH ?? ''}`
  env.DSH_WT_STATE_ROOT = stateRoot
  const child = spawn(process.execPath, [scriptPath, ...args, '--state-root', stateRoot], {
    detached: true,
    stdio: 'ignore',
    env,
  })
  child.on('error', (error) => onError(String(error)))
  child.unref()
}

export function startWorktreeDevBridge(
  ctx: HostCtx,
  rawConfig?: unknown,
  deps: BridgeDeps = {},
): WorktreeDevBridgeHandle {
  const options = resolveBridgeOptions(rawConfig)
  const existsSync = deps.existsSync ?? fs.existsSync
  if (!options.enabled) return { enabled: false, reason: 'disabled-by-config' }
  if (existsSync('/.dockerenv')) return { enabled: false, reason: 'running-in-container' }
  if (typeof ctx.on !== 'function') return { enabled: false, reason: 'ctx.on-unavailable' }

  const scriptPath = options.scriptPath ?? resolveManagerScript(path.dirname(fileURLToPath(import.meta.url)), existsSync)
  const stateRoot = path.join(dataDir(), 'worktree-dev')
  const warn = (msg: string) => {
    try { ctx.logger?.warn?.(`[context-domains] worktree-dev: ${msg}`) } catch { /* logger 异常忽略 */ }
  }
  const log = (msg: string) => {
    try { ctx.logger?.info?.(`[context-domains] worktree-dev: ${msg}`) } catch { /* ignore */ }
  }

  const spawnDetached = deps.spawnDetached
    ? (args: string[]) => {
        try { deps.spawnDetached!(args, stateRoot) } catch (error) { warn(`启动子进程异常：${String(error)}`) }
      }
    : (args: string[]) => {
        try {
          defaultSpawnDetached(scriptPath, args, stateRoot, (msg) => warn(`子进程 error：${msg}`))
        } catch (error) {
          warn(`spawn 失败：${String(error)}`)
        }
      }

  const lastUpAt = new Map<string, number>()
  const runUp = (wtPath: string) => {
    if (!isDevWorktree(wtPath, existsSync, deps.statSync ?? fs.statSync)) return
    const now = Date.now()
    const prev = lastUpAt.get(wtPath) ?? 0
    if (now - prev < 60_000) return
    lastUpAt.set(wtPath, now)
    const extra = options.image ? ['--image', options.image] : []
    spawnDetached(['up', wtPath, ...extra])
  }
  const runDown = (wtPath: string) => {
    lastUpAt.delete(wtPath)
    spawnDetached(['down', wtPath])
  }

  const offSession = ctx.on('session/event', (...args: unknown[]) => {
    try {
      const event = args[1]
      const wtPath = upPathFromSessionEvent(event)
      if (wtPath !== null) runUp(wtPath)
    } catch (error) {
      warn(`session/event 处理失败：${String(error)}`)
    }
  }) as (() => void) | undefined

  const offCleanup = ctx.on('worktree/cleanup', (...args: unknown[]) => {
    try {
      const wtPath = downPathFromCleanup(args[0])
      if (wtPath !== null) runDown(wtPath)
    } catch (error) {
      warn(`worktree/cleanup 处理失败：${String(error)}`)
    }
  }) as (() => void) | undefined

  const setIntervalFn = deps.setIntervalFn ?? setInterval
  const clearIntervalFn = deps.clearIntervalFn ?? clearInterval
  const setTimeoutFn = deps.setTimeoutFn ?? setTimeout
  const clearTimeoutFn = deps.clearTimeoutFn ?? clearTimeout

  const timer = setIntervalFn(() => {
    spawnDetached(['reconcile', '--idle-minutes', String(options.idleStopMinutes)])
  }, options.reconcileIntervalMinutes * 60_000)
  timer.unref?.()

  const initialTimer = setTimeoutFn(() => {
    spawnDetached(['reconcile', '--idle-minutes', String(options.idleStopMinutes)])
  }, 30_000)
  initialTimer.unref?.()

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => {
      try { offSession?.() } catch { /* ignore */ }
      try { offCleanup?.() } catch { /* ignore */ }
      clearIntervalFn(timer)
      clearTimeoutFn(initialTimer)
    }, 'context-domains: worktree-dev bridge')
  }

  log(`已启用（stateRoot=${stateRoot}，闲置 ${String(options.idleStopMinutes)} 分钟自动 stop，worktree 删除联动 rm）`)
  return { enabled: true, stateRoot }
}
