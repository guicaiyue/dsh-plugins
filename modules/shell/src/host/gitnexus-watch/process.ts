import { spawn, type SpawnOptions } from 'node:child_process'

/** 子进程 stdout/stderr 的最小可监听面（真实 Readable 与测试替身都满足）。 */
export interface WatchStreamLike {
  on(event: 'data', listener: (chunk: string | Uint8Array) => void): unknown
  on(event: string, listener: (...args: never[]) => void): unknown
}

/** 受管子进程的最小面（node:child_process 的 ChildProcess 与测试替身都满足）。 */
export interface WatchChildLike {
  readonly pid?: number | undefined
  readonly stdout?: WatchStreamLike | null | undefined
  readonly stderr?: WatchStreamLike | null | undefined
  on(event: 'error', listener: (error: Error) => void): unknown
  on(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown
  on(event: string, listener: (...args: never[]) => void): unknown
  kill(signal?: NodeJS.Signals | number): boolean
}

export interface WatchSpawnOptions {
  readonly cwd: string
  readonly env: Record<string, string | undefined>
  readonly stdio: readonly ['ignore', 'pipe', 'pipe']
  readonly shell: false
  readonly windowsHide: true
}

export type WatchSpawn = (
  command: string,
  args: readonly string[],
  options: WatchSpawnOptions,
) => WatchChildLike

/**
 * 默认子进程启动器：`spawn(command, argv, { shell: false })`，绝不做 shell 插值。
 * 可执行文件名与参数都是调用方给定的常量/已校验路径；仓库路径只作为 argv 元素传入。
 */
export const spawnWatchChild: WatchSpawn = (command, args, options) =>
  spawn(command, [...args], options as unknown as SpawnOptions) as unknown as WatchChildLike
