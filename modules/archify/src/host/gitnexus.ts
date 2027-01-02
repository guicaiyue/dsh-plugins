/**
 * 按项目代码库目录自动更新 GitNexus 索引。
 *
 * 每个开启 `gitnexusAutoUpdate` 的项目，宿主用受管子进程运行
 * `gitnexus analyze <repoPath> --watch`：文件变更后由 GitNexus 自己增量刷新索引。
 * 为什么命令里没有 `--index-only`：GitNexus 1.6.12 的 `analyze --watch` 明确拒绝
 * `--index-only`（`analyze --watch does not support --index-only`）；watch 模式内部
 * 强制跳过 AGENTS.md / skills 注入，本来就不会往用户仓库里写文件。
 *
 * 子进程只由本模块创建、也只由本模块停止（`child.kill`，绝不按名字 pkill）；关闭开关、
 * 删除项目或宿主行卸载只停自己拥有的 child。状态只反映「监听进程是否就绪」：只有识别到
 * GitNexus 的 `Watching ...` 就绪输出后才把状态设为 `watching`，不把任何状态标成
 * 「查询新鲜」。已有索引不会被本模块删除。
 */
import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { resolveDshHome } from '@dsh-harness/kernel/host'
import type { GitNexusWatchState, GitNexusWatchStatus } from '../shared/protocol.js'
import type { Project } from '../shared/types.js'

/** 与 shell 的 GitNexus 私有安装目录保持一致：`$DSH_HOME/gitnexus-cli/current`。 */
const DEFAULT_GITNEXUS_BIN = 'gitnexus'
const DEFAULT_STOP_TIMEOUT_MS = 5000
const MAX_DETAIL_LENGTH = 240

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

/** 子进程的最小面（测试用替身按它实现）。 */
export interface GitNexusWatchStream {
  on(event: 'data', listener: (chunk: string | Uint8Array) => void): unknown
}

export interface GitNexusWatchChild {
  readonly stdout: GitNexusWatchStream | null
  readonly stderr: GitNexusWatchStream | null
  on(event: 'error', listener: (error: Error) => void): unknown
  on(
    event: 'exit',
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): unknown
  kill(signal?: NodeJS.Signals): boolean
}

export type GitNexusWatchSpawn = (
  bin: string,
  args: readonly string[],
  options: {
    readonly cwd: string
    readonly env: NodeJS.ProcessEnv
    readonly stdio: ['ignore', 'pipe', 'pipe']
    readonly shell: false
    readonly windowsHide: boolean
  },
) => GitNexusWatchChild

export interface GitNexusAutoUpdaterOptions {
  /** 宿主 DSH_HOME；私有 GitNexus 安装从 `$DSH_HOME/gitnexus-cli/current` 解析。 */
  readonly dshHome?: string
  readonly gitnexusHome?: string
  readonly gitnexusBin?: string
  readonly spawnProcess?: GitNexusWatchSpawn
  readonly stopTimeoutMs?: number
  readonly logger?: { warn(message: string): void }
  /** 测试注入的二进制解析；默认查私有安装再查 PATH。 */
  readonly resolveBin?: () => Promise<string | undefined>
}

interface WatchEntry {
  readonly projectId: string
  repoPath: string
  status: GitNexusWatchStatus
  detail: string | null
  child: GitNexusWatchChild | undefined
  stopping: boolean
  exited: Promise<void> | undefined
  resolveExit: (() => void) | undefined
  buffers: { stdout: string; stderr: string }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function truncateDetail(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length <= MAX_DETAIL_LENGTH) return trimmed
  return `${trimmed.slice(0, MAX_DETAIL_LENGTH - 3)}...`
}

function chunkText(chunk: string | Uint8Array): string {
  return typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function resolveGitNexusHome(): string {
  const raw = process.env.GITNEXUS_HOME?.trim()
  if (raw !== undefined && raw.length > 0) return path.resolve(raw)
  return path.join(homedir(), '.gitnexus')
}

async function isExecutable(target: string): Promise<boolean> {
  try {
    await access(target, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/** 私有安装优先（与 shell 的 GitNexus 页一致），其次 PATH 里的 gitnexus。 */
async function resolveDefaultBin(dshHome: string): Promise<string | undefined> {
  const managed = path.join(
    dshHome,
    'gitnexus-cli',
    'current',
    'node_modules',
    '.bin',
    DEFAULT_GITNEXUS_BIN,
  )
  if (await isExecutable(managed)) return managed
  const names = process.platform === 'win32' ? ['gitnexus.cmd', 'gitnexus'] : [DEFAULT_GITNEXUS_BIN]
  const dirs = (process.env.PATH ?? '')
    .split(path.delimiter)
    .filter((dir) => dir.length > 0 && path.isAbsolute(dir))
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = path.join(dir, name)
      if (await isExecutable(candidate)) return candidate
    }
  }
  return undefined
}

const defaultSpawn: GitNexusWatchSpawn = (bin, args, options) => {
  const child = spawn(bin, [...args], options)
  return child as unknown as GitNexusWatchChild
}

/** 每个项目一条 `gitnexus analyze --watch` 子进程；所有变更串行化。 */
export class GitNexusAutoUpdater {
  private readonly dshHome: string
  private readonly gitnexusHome: string
  private readonly resolveBin: () => Promise<string | undefined>
  private readonly spawnProcess: GitNexusWatchSpawn
  private readonly stopTimeoutMs: number
  private readonly logger: { warn(message: string): void } | undefined
  private readonly entries = new Map<string, WatchEntry>()
  private chain: Promise<unknown> = Promise.resolve()
  private disposed = false

  constructor(options: GitNexusAutoUpdaterOptions = {}) {
    this.dshHome = path.resolve(options.dshHome ?? resolveDshHome())
    this.gitnexusHome = path.resolve(options.gitnexusHome ?? resolveGitNexusHome())
    this.resolveBin =
      options.resolveBin ??
      (options.gitnexusBin !== undefined
        ? async () => options.gitnexusBin
        : () => resolveDefaultBin(this.dshHome))
    this.spawnProcess = options.spawnProcess ?? defaultSpawn
    this.stopTimeoutMs = Math.max(1, options.stopTimeoutMs ?? DEFAULT_STOP_TIMEOUT_MS)
    this.logger = options.logger
  }

  /** 各项目当前的监听状态；只含已开启（或启动失败仍保留）的项目。 */
  states(): readonly GitNexusWatchState[] {
    return [...this.entries.values()].map((entry) => ({
      projectId: entry.projectId,
      status: entry.status,
      detail: entry.detail,
    }))
  }

  /** 宿主启动后按台账恢复：开启的启动、其余停掉。 */
  async restore(projects: readonly Project[]): Promise<void> {
    if (this.disposed) return
    await this.serialized(async () => {
      const enabled = new Map<string, Project>()
      for (const project of projects) {
        if (project.gitnexusAutoUpdate === true) enabled.set(project.id, project)
      }
      for (const id of [...this.entries.keys()]) {
        if (!enabled.has(id)) await this.removeEntry(id)
      }
      for (const project of enabled.values()) await this.ensureEntry(project)
    })
  }

  /** 项目台账变化后对齐监听：关闭即停，代码库目录变了就重启。 */
  async set(project: Project): Promise<void> {
    if (this.disposed) return
    await this.serialized(async () => {
      if (project.gitnexusAutoUpdate !== true) {
        await this.removeEntry(project.id)
        return
      }
      const existing = this.entries.get(project.id)
      if (
        existing !== undefined &&
        existing.repoPath === project.repoPath &&
        existing.child !== undefined
      ) {
        return
      }
      await this.removeEntry(project.id)
      await this.ensureEntry(project)
    })
  }

  /** 项目被删除：停掉它自己的监听。 */
  async remove(projectId: string): Promise<void> {
    if (this.disposed) return
    await this.serialized(() => this.removeEntry(projectId))
  }

  /** 宿主行卸载：停掉本模块拥有的全部子进程（幂等）。 */
  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    await this.serialized(async () => {
      for (const id of [...this.entries.keys()]) await this.removeEntry(id)
    })
  }

  // ---------------------------------------------------------------- 内部

  private serialized<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn)
    this.chain = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  private freshEntry(project: Project): WatchEntry {
    return {
      projectId: project.id,
      repoPath: project.repoPath,
      status: 'starting',
      detail: null,
      child: undefined,
      stopping: false,
      exited: undefined,
      resolveExit: undefined,
      buffers: { stdout: '', stderr: '' },
    }
  }

  private async ensureEntry(project: Project): Promise<void> {
    const entry = this.freshEntry(project)
    this.entries.set(project.id, entry)
    await this.start(entry)
  }

  private async removeEntry(projectId: string): Promise<void> {
    const entry = this.entries.get(projectId)
    if (entry === undefined) return
    await this.stopEntry(entry)
    this.entries.delete(projectId)
  }

  private fail(entry: WatchEntry, detail: string): void {
    entry.status = 'error'
    entry.detail = truncateDetail(detail)
    entry.child = undefined
    this.warn(`${entry.projectId}: ${detail}`)
  }

  private warn(message: string): void {
    try {
      this.logger?.warn(message)
    } catch {
      // 日志失败不能影响监听状态。
    }
  }

  private async start(entry: WatchEntry): Promise<void> {
    if (this.disposed) return
    entry.status = 'starting'
    entry.detail = null
    let bin: string | undefined
    try {
      bin = await this.resolveBin()
    } catch (error) {
      this.fail(entry, `无法解析 GitNexus CLI：${messageOf(error)}`)
      return
    }
    if (bin === undefined) {
      this.fail(
        entry,
        '找不到 GitNexus CLI：请先在「GitNexus 索引」页安装，或把 gitnexus 加入 PATH',
      )
      return
    }
    if (this.disposed) return
    let child: GitNexusWatchChild
    try {
      child = this.spawnProcess(bin, ['analyze', entry.repoPath, '--watch'], {
        cwd: entry.repoPath,
        env: { ...process.env, GITNEXUS_HOME: this.gitnexusHome },
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: false,
        windowsHide: true,
      })
    } catch (error) {
      this.fail(entry, `无法启动 gitnexus analyze --watch：${messageOf(error)}`)
      return
    }
    this.attach(entry, child)
  }

  private attach(entry: WatchEntry, child: GitNexusWatchChild): void {
    entry.child = child
    entry.stopping = false
    let finished = false
    const finish = (): void => {
      if (finished) return
      finished = true
      const resolve = entry.resolveExit
      entry.resolveExit = undefined
      resolve?.()
    }
    entry.exited = new Promise<void>((resolve) => {
      entry.resolveExit = resolve
    })
    const wire = (
      stream: GitNexusWatchStream | null,
      name: 'stdout' | 'stderr',
    ): void => {
      if (stream === null) return
      stream.on('data', (chunk) => {
        if (entry.child !== child) return
        this.consumeChunk(entry, child, name, chunk)
      })
    }
    wire(child.stdout, 'stdout')
    wire(child.stderr, 'stderr')
    child.on('error', (error: Error) => {
      if (entry.child !== child) {
        finish()
        return
      }
      this.flushBuffers(entry, child)
      entry.child = undefined
      if (entry.stopping) {
        entry.status = 'stopped'
        entry.detail = null
        entry.stopping = false
        finish()
        return
      }
      this.fail(entry, `gitnexus 启动失败：${messageOf(error)}`)
      finish()
    })
    child.on('exit', (code: number | null, signal: NodeJS.Signals | null) => {
      if (entry.child !== child) {
        finish()
        return
      }
      this.flushBuffers(entry, child)
      entry.child = undefined
      if (entry.stopping) {
        entry.status = 'stopped'
        entry.detail = null
        entry.stopping = false
        finish()
        return
      }
      if (entry.status !== 'error') {
        const how = code !== null ? `退出码 ${String(code)}` : `信号 ${signal ?? '未知'}`
        entry.status = 'error'
        entry.detail = truncateDetail(`gitnexus analyze --watch 已退出（${how}）`)
      }
      finish()
    })
  }

  private async stopEntry(entry: WatchEntry): Promise<void> {
    const child = entry.child
    if (child === undefined) {
      entry.status = 'stopped'
      entry.detail = null
      return
    }
    entry.stopping = true
    try {
      child.kill('SIGTERM')
    } catch {
      // 进程可能已经退出；退出回调会收尾。
    }
    const exited = entry.exited ?? Promise.resolve()
    await this.waitWithTimeout(exited)
    if (entry.child === child) {
      // 超时还没退出：强制结束并清引用，避免阻塞调用方；遗留进程不会再被本模块管理。
      try {
        child.kill('SIGKILL')
      } catch {
        // 忽略：进程已不在。
      }
      entry.child = undefined
      entry.status = 'stopped'
      entry.detail = null
      entry.stopping = false
      const resolve = entry.resolveExit
      entry.resolveExit = undefined
      resolve?.()
    }
  }

  private waitWithTimeout(promise: Promise<void>): Promise<void> {
    return new Promise<void>((resolve) => {
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        resolve()
      }, this.stopTimeoutMs)
      void promise.then(() => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve()
      })
    })
  }

  private consumeChunk(
    entry: WatchEntry,
    child: GitNexusWatchChild,
    stream: 'stdout' | 'stderr',
    chunk: string | Uint8Array,
  ): void {
    entry.buffers[stream] += chunkText(chunk)
    let index = entry.buffers[stream].indexOf('\n')
    while (index !== -1) {
      const line = entry.buffers[stream].slice(0, index).replace(/\r$/, '')
      entry.buffers[stream] = entry.buffers[stream].slice(index + 1)
      this.handleLine(entry, child, line)
      index = entry.buffers[stream].indexOf('\n')
    }
    if (entry.buffers[stream].length > 64 * 1024) {
      const rest = entry.buffers[stream]
      entry.buffers[stream] = ''
      this.handleLine(entry, child, rest)
    }
  }

  private flushBuffers(entry: WatchEntry, child: GitNexusWatchChild): void {
    for (const stream of ['stdout', 'stderr'] as const) {
      const rest = entry.buffers[stream]
      entry.buffers[stream] = ''
      if (rest.trim() !== '') this.handleLine(entry, child, rest)
    }
  }

  private handleLine(entry: WatchEntry, child: GitNexusWatchChild, rawLine: string): void {
    if (entry.child !== child || entry.stopping) return
    let line = rawLine.trim()
    if (line === '') return
    if (line.startsWith('{')) {
      try {
        const parsed: unknown = JSON.parse(line)
        if (isRecord(parsed)) {
          if (typeof parsed.msg === 'string') line = parsed.msg.trim()
          else return
        }
      } catch {
        // 不是 JSON 行，按原文继续匹配。
      }
    }
    if (line === '' || line.startsWith('GitNexus Analyzer')) return

    if (READY_RE.test(line)) {
      entry.status = 'watching'
      entry.detail =
        INITIAL_READY_RE.exec(line) === null
          ? '监听中（初始检查无变化）'
          : '监听中（初始索引已就绪）'
      return
    }
    if (REFRESH_COMPLETE_RE.test(line)) {
      const lastSuccess = LAST_SUCCESS_RE.exec(line)
      entry.status = 'watching'
      entry.detail = truncateDetail(
        lastSuccess === null
          ? '索引已刷新'
          : `索引已刷新（上次成功 ${lastSuccess[1] ?? ''}）`,
      )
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
      entry.status = 'error'
      entry.detail = truncateDetail(line)
      return
    }
    if (LOCK_WAIT_RE.test(line)) {
      if (entry.status === 'starting') entry.detail = '等待另一个 GitNexus 进程释放索引锁'
    }
  }
}

export { resolveDefaultBin, resolveGitNexusHome }
