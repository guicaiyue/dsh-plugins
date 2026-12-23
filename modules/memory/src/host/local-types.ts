/** 本地运行时（无服务）的公共类型：设置、子进程结果、状态与准备结果。 */

export interface LocalSettings {
  readonly dataDir: string
  readonly runtimeDir: string
  readonly venvDir: string
  readonly venvPython: string
  readonly managed: boolean
  readonly python: string
  readonly sourceDir: string
  readonly sourceBundled: boolean
  readonly sourceAvailable: boolean
  /** The tree the tool and hooks actually run: a writable copy for the bundled source, or the
   *  user's own checkout when `root` is set. */
  readonly root: string
  readonly srcDir: string
  readonly dbFile: string
  readonly envFile: string
  readonly localDir: string
  readonly tagPluginsDir: string
  readonly lockPath: string
  readonly proxy: string
  readonly commit: string
  readonly version: string
}

export interface RunResult {
  readonly code: number | null
  readonly out: string
  readonly err: string
  readonly timedOut?: boolean | undefined
}

export interface RunOptions {
  readonly stdin?: string | undefined
  readonly signal?: AbortSignal | undefined
  readonly timeoutMs?: number | undefined
  readonly env?: Record<string, string> | undefined
}

export interface LocalStatus {
  readonly mode: 'local'
  readonly available: boolean
  readonly ready: boolean
  readonly sourceReady: boolean
  readonly pythonReady: boolean
  readonly state: string
  readonly step: number
  readonly label: string
  readonly startedAt?: number | undefined
  readonly error?: string | undefined
  readonly managed: boolean
  readonly python: string
  readonly root: string
  readonly dataDir: string
  readonly dbFile: string
  readonly envFile: string
  readonly sourceDir: string
  readonly commit: string
}

export interface RuntimeState {
  readonly ready: boolean
  readonly notReady?: string | undefined
  readonly root?: string | undefined
  readonly python?: string | undefined
  readonly env?: Record<string, string> | undefined
  readonly status: LocalStatus
}
