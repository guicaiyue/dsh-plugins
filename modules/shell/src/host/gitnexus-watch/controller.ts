/**
 * GitNexus 文件监听控制器：把 GitNexus 注册表变成唯一白名单，用受管子进程运行
 * `gitnexus analyze <repo> --watch`，并把 opt-in 选择持久化在 `$DSH_HOME/gitnexus-watch.json`。
 *
 * 为什么命令里没有 `--index-only`：
 *   GitNexus 1.6.12 的 `analyze --watch` 明确拒绝 `--index-only`（`analyze --watch does not
 *   support --index-only`，见上游 `cli/analyze-watch.js` 的 `resolveWatchOptions`）；同时
 *   watch 模式在内部强制 `skipAgentsMd: true`、`skipSkills: true`、`noStats: true`，本来就不会
 *   往仓库里注入 AGENTS.md / skills。因此这里只传 `analyze <canonicalRepo> --watch`，不额外
 *   传 `--index-only`，避免每次启动都失败。
 *
 * 子进程只由本控制器创建、也只由本控制器停止（`child.kill`，绝无按名字 pkill）；禁用/宿主行
 * 卸载只停自己拥有的 child。重启宿主时按持久化的 enabled 集恢复；恢复不了（注册表读不到）时
 * 不会清掉用户选择，等注册表可读后由下一次快照/写入重试。有效注册表确认某个已启用路径被注销
 * 或不再是 Git 根时，会停掉自有 child，但保留 enabled 选择并以 stale 行显示，让 owner 还能关掉；
 * 停止超时也保留 child 引用（不谎报 stopped），后续禁用/卸载可重试。
 *
 * 与外部写入者（systemd timer、其他 analyze）的关系：GitNexus 自身对每个索引目录有跨进程
 * 单写者锁（Linux 优先抽象 socket，否则 pidfile），对全局注册表也有独立锁；第二个 analyze /
 * watch 会等待而不是并发写坏索引。限制：watch 在锁守卫超时或刷新可能已改动 live index 时会
 * 自行停止；宿主崩溃后遗留的 watcher 不属于新宿主，恢复可能再起一个 watcher（它会排在锁后面，
 * 不会破坏索引，但可能短暂重复）。本控制器不碰 `watch/watch.mutex` 或任何全局配置。
 *
 * 状态只反映「进程是否就绪」：只有识别到 GitNexus 的 `Watching ...` 就绪输出后才把状态设为
 * `watching`；不把任何状态标成「查询新鲜」。
 */
import { realpath } from 'node:fs/promises'
import { basename, resolve } from 'node:path'

import { resolveDshHome } from '@dsh-harness/kernel'

import {
  DEFAULT_STOP_TIMEOUT_MS,
  MAX_DETAIL_LENGTH,
} from './constants.ts'
import { GitNexusWatchError, messageOf } from './errors.ts'
import { createEnvironment, resolveGitNexus, type EnvironmentOptions } from './environment.ts'
import {
  spawnWatchChild,
  type WatchChildLike,
  type WatchSpawn,
  type WatchStreamLike,
} from './process.ts'
import {
  readGitNexusRegistry,
  resolveGitNexusHome,
  type GitNexusRegistryEntry,
  type GitNexusRegistryRead,
} from './registry.ts'
import { readWatchState, resolveWatchStateFile, writeWatchState } from './state.ts'
import type { LoggerLike, RepositorySnapshot, WatchSnapshot, WatchStatus } from './types.ts'

export interface GitNexusWatchControllerOptions extends Omit<EnvironmentOptions, 'signal'> {
  readonly gitnexusHome?: string | undefined
  readonly gitnexusBin?: string | undefined
  readonly spawnProcess?: WatchSpawn | undefined
  readonly stopTimeoutMs?: number | undefined
  readonly logger?: LoggerLike | undefined
  readonly now?: (() => Date) | undefined
}

interface RepoState {
  status: WatchStatus
  detail: string | undefined
  updatedAt: string | undefined
  child: WatchChildLike | undefined
  /** 注册表确认该路径缺失或不再是 Git 根；注册表恢复有效后可以重新启动。 */
  registryInvalid: boolean
  stopping: boolean
  stopPromise: Promise<void> | undefined
  stopWaiters: Array<() => void>
  timers: Set<ReturnType<typeof setTimeout>>
  buffers: { stdout: string; stderr: string }
}

const READY_RE = /^Watching (.+); (?:index is up to date\.|initial index ready in \d+ms\.)$/
const INITIAL_READY_RE = /initial index ready in \d+ms/
const REFRESH_COMPLETE_RE = /^Refresh complete:/
const LAST_SUCCESS_RE = /last success ([^\s;]+)/
const REFRESH_FAILED_RE = /^Refresh failed.*?:/
const WATCHER_FAILED_RE = /^Watcher failed:/
const UNABLE_TO_START_RE = /^Unable to start watcher:/
const REQUIRES_GIT_RE = /analyze --watch requires a Git repository/
const UNSUPPORTED_FLAG_RE = /analyze --watch does not support/
const LOCK_WAIT_RE = /Waiting for another (?:GitNexus process|gitnexus analyze)/

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function truncateDetail(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length <= MAX_DETAIL_LENGTH) return trimmed
  return `${trimmed.slice(0, MAX_DETAIL_LENGTH - 3)}...`
}

function chunkText(chunk: string | Uint8Array): string {
  return typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
}

function summarizePaths(paths: readonly string[]): string {
  const shown = paths.slice(0, 3)
  const suffix = paths.length > shown.length ? ` (+${String(paths.length - shown.length)} more)` : ''
  return `${shown.join(', ')}${suffix}`
}

export class GitNexusWatchController {
  readonly dshHome: string
  readonly gitnexusHome: string
  readonly stateFile: string
  /** 恢复（读状态文件 + 注册表并启动已启用监听）的完成信号；永不 reject。 */
  readonly ready: Promise<void>

  readonly environment: ReturnType<typeof createEnvironment>
  private readonly lifetime = new AbortController()
  private readonly resolveBin: () => Promise<string | undefined>
  private readonly spawnProcess: WatchSpawn
  private readonly stopTimeoutMs: number
  private readonly logger: LoggerLike | undefined
  private readonly now: () => Date
  private readonly states = new Map<string, RepoState>()
  private enabled = new Set<string>()
  private stateWarning: string | undefined
  private chain: Promise<unknown> = Promise.resolve()
  private disposed = false
  private disposePromise: Promise<void> | undefined

  constructor(options: GitNexusWatchControllerOptions = {}) {
    // 规范化成绝对路径：子进程的 cwd 是仓库目录，相对的 GITNEXUS_HOME 会让子进程和宿主
    // 读到不同的注册表；显式传给子进程的 GITNEXUS_HOME 必须与宿主读取的是同一个目录。
    this.dshHome = resolve(options.dshHome ?? resolveDshHome())
    this.gitnexusHome = resolve(options.gitnexusHome ?? resolveGitNexusHome())
    this.stateFile = resolveWatchStateFile(this.dshHome)
    this.resolveBin = async () => options.gitnexusBin ?? resolveGitNexus(options)
    this.environment = createEnvironment({
      ...options,
      signal: this.lifetime.signal,
      onInstalled: async bin => {
        if (this.disposed) return
        await this.ready
        await this.serialized(async () => {
          const registry = await readGitNexusRegistry({ gitnexusHome: this.gitnexusHome })
          if (registry.state !== 'ok') return
          for (const repo of registry.repositories) {
            if (repo.isGitRoot && this.enabled.has(repo.path)) await this.startWatcher(repo, bin)
          }
        })
        if (this.disposed) return
        try {
          await options.onInstalled?.(bin)
        } catch (error) {
          // 回调是已完成安装后的通知，不能把已验证的 CLI 误报成安装失败。
          this.warn(`GitNexus 安装后接入失败: ${messageOf(error)}`)
        }
      },
    })
    this.spawnProcess = options.spawnProcess ?? spawnWatchChild
    this.stopTimeoutMs = Math.max(1, options.stopTimeoutMs ?? DEFAULT_STOP_TIMEOUT_MS)
    this.logger = options.logger
    this.now = options.now ?? (() => new Date())
    this.ready = this.restore()
  }

  private isoNow(): string {
    return this.now().toISOString()
  }

  private warn(message: string): void {
    try {
      this.logger?.warn?.(message)
    } catch {
      // 日志失败不能影响控制器状态。
    }
  }

  private freshState(status: WatchStatus, detail?: string): RepoState {
    return {
      status,
      detail: detail === undefined ? undefined : truncateDetail(detail),
      updatedAt: this.isoNow(),
      child: undefined,
      registryInvalid: false,
      stopping: false,
      stopPromise: undefined,
      stopWaiters: [],
      timers: new Set(),
      buffers: { stdout: '', stderr: '' },
    }
  }

  private async restore(): Promise<void> {
    try {
      const state = await readWatchState(this.stateFile)
      this.enabled = new Set(state.enabled)
      this.stateWarning = state.warning
      // 默认全关时不需要在宿主启动时读注册表；注册表只在已认证的快照/写入请求里读。
      if (this.enabled.size === 0) return
      const registry = await readGitNexusRegistry({ gitnexusHome: this.gitnexusHome })
      if (registry.state === 'ok') await this.reconcileWithRegistry(registry)
    } catch (error) {
      this.warn(`restore failed: ${messageOf(error)}`)
    }
  }

  /**
   * 按一份**有效**注册表核对已启用路径：
   *   - 注册表确认路径已不存在或不再是 Git 根：停掉自己拥有的 child，保留 enabled 选择并标错
   *     （快照里仍以 stale 行显示，owner 才能关掉它）；
   *   - 已启用且仍是 Git 根：只在没有状态 / 之前因注册表失效 / 停在 stopped 时启动；spawn 失败
   *     或运行中出错不会自动重试，避免失败后无限拉起。
   */
  private async reconcileWithRegistry(registry: GitNexusRegistryRead): Promise<void> {
    if (this.disposed || registry.state !== 'ok') return
    const byPath = new Map<string, GitNexusRegistryEntry>()
    for (const repo of registry.repositories) byPath.set(repo.path, repo)
    for (const path of [...this.enabled]) {
      if (this.disposed) return
      const repo = byPath.get(path)
      if (repo === undefined) {
        if (this.states.get(path)?.child !== undefined) await this.stopWatcher(path)
        if (this.disposed) return
        if (this.enabled.has(path)) this.markRegistryInvalid(path, 'not in GitNexus registry')
        continue
      }
      if (!repo.isGitRoot) {
        if (this.states.get(path)?.child !== undefined) await this.stopWatcher(path)
        if (this.disposed) return
        if (this.enabled.has(path)) {
          this.markRegistryInvalid(path, repo.detail ?? 'not a Git repository')
        }
        continue
      }
      const state = this.states.get(path)
      if (
        state === undefined ||
        state.registryInvalid ||
        (state.child === undefined && state.status === 'stopped')
      ) {
        await this.startWatcher(repo)
      }
    }
  }

  private markRegistryInvalid(path: string, detail: string): void {
    const existing = this.states.get(path)
    if (existing === undefined) {
      const state = this.freshState('error', detail)
      state.registryInvalid = true
      this.states.set(path, state)
      return
    }
    existing.registryInvalid = true
    this.setStateError(existing, detail)
  }

  private async startWatcher(repo: GitNexusRegistryEntry, installedBin?: string): Promise<void> {
    if (this.disposed) return
    const existing = this.states.get(repo.path)
    if (existing?.child !== undefined) return
    const state = this.freshState('starting')
    this.states.set(repo.path, state)
    const args = ['analyze', repo.path, '--watch']
    let child: WatchChildLike
    try {
      const bin = installedBin ?? await this.resolveBin()
      if (this.disposed) return
      if (!bin) throw new Error('请先在首页安装 GitNexus。')
      child = this.spawnProcess(bin, args, {
        cwd: repo.path,
        env: { ...process.env, GITNEXUS_HOME: this.gitnexusHome },
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: false,
        windowsHide: true,
      })
    } catch (error) {
      this.setStateError(state, `failed to start gitnexus: ${messageOf(error)}`)
      return
    }
    state.child = child
    this.attachChild(repo.path, state, child)
  }

  private attachChild(path: string, state: RepoState, child: WatchChildLike): void {
    const wire = (stream: WatchStreamLike | null | undefined, name: 'stdout' | 'stderr'): void => {
      if (stream === null || stream === undefined) return
      stream.on('data', (chunk: string | Uint8Array) => {
        if (state.child !== child) return
        this.consumeChunk(state, child, name, chunk)
      })
    }
    wire(child.stdout, 'stdout')
    wire(child.stderr, 'stderr')
    child.on('error', (error: Error) => {
      if (state.child !== child) return
      this.flushBuffers(state, child)
      state.child = undefined
      if (state.stopping) {
        this.markStopped(state)
        this.finishStop(state)
        return
      }
      this.setStateError(state, `failed to start gitnexus: ${messageOf(error)}`)
      this.finishStop(state)
    })
    child.on('exit', (code: number | null, signal: NodeJS.Signals | null) => {
      if (state.child !== child) return
      this.flushBuffers(state, child)
      state.child = undefined
      if (state.stopping) {
        this.markStopped(state)
        this.finishStop(state)
        return
      }
      if (state.status !== 'error') {
        const how =
          code !== null
            ? `exited with code ${String(code)}`
            : `exited (${signal ?? 'signal'})`
        this.setStateError(state, `gitnexus analyze --watch ${how}`)
      } else {
        state.updatedAt = this.isoNow()
      }
      this.finishStop(state)
    })
  }

  private markStopped(state: RepoState): void {
    state.status = 'stopped'
    state.detail = undefined
    state.updatedAt = this.isoNow()
  }

  private setStateError(state: RepoState, detail: string): void {
    state.status = 'error'
    state.detail = truncateDetail(detail)
    state.updatedAt = this.isoNow()
  }

  private finishStop(state: RepoState): void {
    for (const timer of state.timers) clearTimeout(timer)
    state.timers.clear()
    state.stopping = false
    const waiters = state.stopWaiters.splice(0)
    for (const resolve of waiters) resolve()
  }

  private consumeChunk(state: RepoState, child: WatchChildLike, stream: 'stdout' | 'stderr', chunk: string | Uint8Array): void {
    state.buffers[stream] += chunkText(chunk)
    let index = state.buffers[stream].indexOf('\n')
    while (index !== -1) {
      const line = state.buffers[stream].slice(0, index).replace(/\r$/, '')
      state.buffers[stream] = state.buffers[stream].slice(index + 1)
      this.handleLine(state, child, line)
      index = state.buffers[stream].indexOf('\n')
    }
    if (state.buffers[stream].length > 64 * 1024) {
      const rest = state.buffers[stream]
      state.buffers[stream] = ''
      this.handleLine(state, child, rest)
    }
  }

  private flushBuffers(state: RepoState, child: WatchChildLike): void {
    for (const stream of ['stdout', 'stderr'] as const) {
      const rest = state.buffers[stream]
      state.buffers[stream] = ''
      if (rest.trim() !== '') this.handleLine(state, child, rest)
    }
  }

  private handleLine(state: RepoState, child: WatchChildLike, rawLine: string): void {
    if (state.child !== child || state.stopping) return
    let line = rawLine.trim()
    if (line === '') return
    let pinoLevel: number | undefined
    if (line.startsWith('{')) {
      try {
        const parsed: unknown = JSON.parse(line)
        if (isRecord(parsed)) {
          if (typeof parsed.level === 'number') pinoLevel = parsed.level
          if (typeof parsed.msg === 'string') line = parsed.msg.trim()
          else return
        }
      } catch {
        // 不是 JSON 行，按原文继续匹配。
      }
    }
    if (line === '' || line.startsWith('GitNexus Analyzer')) return

    if (READY_RE.test(line)) {
      const initial = INITIAL_READY_RE.exec(line)
      // `index is up to date.` 是 GitNexus 自己的就绪输出；这里只陈述「已开始监视」，
      // 不把它翻译成「查询结果新鲜」。
      state.status = 'watching'
      state.detail = initial === null ? 'watching (initial check found no changes)' : initial[0]
      state.updatedAt = this.isoNow()
      return
    }
    if (REFRESH_COMPLETE_RE.test(line)) {
      const lastSuccess = LAST_SUCCESS_RE.exec(line)
      state.status = 'watching'
      state.detail = truncateDetail(
        lastSuccess === null ? 'last refresh complete' : `last refresh complete; last success ${lastSuccess[1] ?? ''}`.trim(),
      )
      state.updatedAt = this.isoNow()
      return
    }
    if (
      REFRESH_FAILED_RE.test(line) ||
      WATCHER_FAILED_RE.test(line) ||
      UNABLE_TO_START_RE.test(line) ||
      REQUIRES_GIT_RE.test(line) ||
      UNSUPPORTED_FLAG_RE.test(line)
    ) {
      // 非致命刷新失败（Retry scheduled）也保留 detail，直到下一次成功刷新覆盖它。
      this.setStateError(state, line)
      return
    }
    if (LOCK_WAIT_RE.test(line)) {
      if (state.status === 'starting') {
        state.detail = 'waiting for another GitNexus process (index/registry lock)'
        state.updatedAt = this.isoNow()
      }
      return
    }
    if (pinoLevel !== undefined && pinoLevel >= 50) {
      this.setStateError(state, line)
    }
  }

  private async canonicalizeInput(inputPath: string): Promise<string> {
    try {
      return await realpath(inputPath)
    } catch {
      return resolve(inputPath)
    }
  }

  private async persist(): Promise<void> {
    try {
      await writeWatchState(this.stateFile, this.enabled)
      this.stateWarning = undefined
    } catch (error) {
      throw new GitNexusWatchError(500, 'persist-failed', `无法保存 GitNexus 监视状态: ${messageOf(error)}`)
    }
  }

  private serialized<T>(task: () => Promise<T>): Promise<T> {
    const run = this.chain.then(task)
    this.chain = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  private buildSnapshot(registry: GitNexusRegistryRead): WatchSnapshot {
    const warnings: string[] = []
    if (registry.warning !== undefined) warnings.push(registry.warning)
    if (this.stateWarning !== undefined) warnings.push(this.stateWarning)
    const repositories: RepositorySnapshot[] = []
    if (registry.state === 'ok') {
      const known = new Set<string>()
      for (const repo of registry.repositories) known.add(repo.path)
      const stale = [...this.enabled].filter((path) => !known.has(path)).sort()
      if (stale.length > 0) {
        warnings.push(`persisted watcher path(s) not in GitNexus registry: ${summarizePaths(stale)}`)
      }
      for (const repo of registry.repositories) {
        const enabled = this.enabled.has(repo.path)
        const state = this.states.get(repo.path)
        let status: WatchStatus = 'stopped'
        let detail: string | undefined
        let updatedAt: string | undefined
        if (!repo.isGitRoot) {
          status = 'error'
          detail = state?.detail ?? repo.detail ?? 'not a Git repository'
          updatedAt = state?.updatedAt
        } else if (state !== undefined) {
          status = state.status
          detail = state.detail
          updatedAt = state.updatedAt
        } else if (enabled) {
          status = 'starting'
        }
        repositories.push({
          name: repo.name,
          path: repo.path,
          enabled,
          status,
          ...(detail === undefined ? {} : { detail }),
          ...(updatedAt === undefined ? {} : { updatedAt }),
        })
      }
      // 已启用但注册表里已没有的路径：保留 enabled=true 的 stale 行，owner 才能关掉它。
      for (const path of stale) {
        const state = this.states.get(path)
        const status: WatchStatus = state?.status ?? 'error'
        const detail = state?.detail ?? 'not in GitNexus registry'
        const updatedAt = state?.updatedAt
        repositories.push({
          name: basename(path) || path,
          path,
          enabled: true,
          status,
          detail,
          ...(updatedAt === undefined ? {} : { updatedAt }),
        })
      }
    }
    return {
      repositories,
      ...(warnings.length > 0 ? { warning: warnings.join('; ') } : {}),
    }
  }

  /** 当前快照（含注册表/状态文件 warning）；会先等待宿主启动恢复完成。 */
  async snapshot(): Promise<WatchSnapshot> {
    await this.ready
    // 与 setEnabled 共用同一条串行链：快照触发的 stale 清理不能和 enable/disable 交错。
    return this.serialized(async () => {
      const registry = await readGitNexusRegistry({ gitnexusHome: this.gitnexusHome })
      if (registry.state === 'ok') await this.reconcileWithRegistry(registry)
      return this.buildSnapshot(registry)
    })
  }

  /**
   * 写入一个仓库的 opt-in 开关。
   *
   * 启用：必须在 GitNexus 注册表里且是 Git 根；先持久化再启动（启动失败会体现在快照的
   * `status: 'error'`）。禁用：只停本控制器拥有的 child，注册表暂时读不到时仍允许关掉
   * 已持久化启用的路径。
   */
  async setEnabled(inputPath: string, enabled: boolean): Promise<WatchSnapshot> {
    await this.ready
    return this.serialized(async () => {
      if (this.disposed) {
        throw new GitNexusWatchError(503, 'disposed', 'GitNexus 监视服务已停止。')
      }
      const canonical = await this.canonicalizeInput(inputPath)
      const registry = await readGitNexusRegistry({ gitnexusHome: this.gitnexusHome })
      if (enabled) {
        if (registry.state === 'missing') {
          throw new GitNexusWatchError(404, 'repo-not-found', '该路径不在 GitNexus 注册表中。')
        }
        if (registry.state !== 'ok') {
          throw new GitNexusWatchError(
            503,
            'registry-unavailable',
            registry.warning ?? 'GitNexus 注册表不可读。',
          )
        }
        const repo = registry.repositories.find((item) => item.path === canonical)
        if (repo === undefined) {
          throw new GitNexusWatchError(404, 'repo-not-found', '该路径不在 GitNexus 注册表中。')
        }
        if (!repo.isGitRoot) {
          throw new GitNexusWatchError(
            422,
            'not-a-git-repository',
            repo.detail ?? '该路径不是 Git 仓库根目录。',
          )
        }
        const wasEnabled = this.enabled.has(canonical)
        this.enabled.add(canonical)
        try {
          await this.persist()
        } catch (error) {
          if (!wasEnabled) this.enabled.delete(canonical)
          throw error
        }
        const state = this.states.get(canonical)
        if (state === undefined || state.child === undefined) {
          await this.startWatcher(repo)
        }
        await this.reconcileWithRegistry(registry)
        return this.buildSnapshot(registry)
      }

      const wasEnabled = this.enabled.has(canonical)
      if (!wasEnabled) {
        if (registry.state === 'ok') {
          const repo = registry.repositories.find((item) => item.path === canonical)
          if (repo === undefined) {
            throw new GitNexusWatchError(404, 'repo-not-found', '该路径不在 GitNexus 注册表中。')
          }
        } else if (registry.state === 'missing') {
          throw new GitNexusWatchError(404, 'repo-not-found', '该路径不在 GitNexus 注册表中。')
        } else {
          throw new GitNexusWatchError(
            503,
            'registry-unavailable',
            registry.warning ?? 'GitNexus 注册表不可读。',
          )
        }
        await this.reconcileWithRegistry(registry)
        return this.buildSnapshot(registry)
      }
      this.enabled.delete(canonical)
      try {
        await this.persist()
      } catch (error) {
        this.enabled.add(canonical)
        throw error
      }
      await this.stopWatcher(canonical)
      await this.reconcileWithRegistry(registry)
      return this.buildSnapshot(registry)
    })
  }

  private async stopWatcher(path: string): Promise<void> {
    const state = this.states.get(path)
    if (state === undefined) {
      this.states.set(path, this.freshState('stopped'))
      return
    }
    if (state.stopPromise !== undefined) return state.stopPromise
    const run = this.performStop(state).finally(() => {
      if (state.stopPromise === run) state.stopPromise = undefined
    })
    state.stopPromise = run
    return run
  }

  private async performStop(state: RepoState): Promise<void> {
    const child = state.child
    if (child === undefined) {
      this.markStopped(state)
      state.stopping = false
      return
    }
    state.stopping = true
    const done = new Promise<void>((resolveDone) => {
      state.stopWaiters.push(resolveDone)
    })
    try {
      child.kill('SIGTERM')
    } catch {
      // kill 失败时仍等 exit 或下面的升级定时器；绝不误报 stopped。
    }
    if (state.child !== child) {
      // 子进程在 SIGTERM 内同步退出：exit handler 已经清理，别再挂定时器。
      await done
      return
    }
    const termTimer = setTimeout(() => {
      if (state.child !== child) return
      try {
        child.kill('SIGKILL')
      } catch {
        // 升级失败由 giveUp 定时器兜底。
      }
    }, this.stopTimeoutMs)
    const giveUpTimer = setTimeout(() => {
      if (state.child !== child) return
      // 保留 child 引用：dispose 还能再试一次；绝不谎报 stopped。
      this.setStateError(state, 'gitnexus watcher did not exit after SIGTERM/SIGKILL')
      this.finishStop(state)
    }, this.stopTimeoutMs * 2 + 100)
    state.timers.add(termTimer)
    state.timers.add(giveUpTimer)
    await done
  }

  /** 停掉本控制器拥有的全部子进程（宿主行卸载/测试收尾）；可重复调用。 */
  async dispose(): Promise<void> {
    if (this.disposePromise !== undefined) return this.disposePromise
    this.disposed = true
    this.lifetime.abort()
    this.disposePromise = (async () => {
      const paths = [...this.states.entries()]
        .filter(([, state]) => state.child !== undefined)
        .map(([path]) => path)
      await Promise.all(paths.map((path) => this.stopWatcher(path)))
    })()
    return this.disposePromise
  }
}

export function createGitNexusWatchController(
  options: GitNexusWatchControllerOptions = {},
): GitNexusWatchController {
  return new GitNexusWatchController(options)
}
