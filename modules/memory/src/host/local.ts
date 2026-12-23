/**
 * 无服务本地运行时（旧包 `local.js` 的公开面）。
 *
 * `horon` 工具与生命周期钩子直接 spawn 已准备好的 `frontend/cli.py` / `run_gateway.py`：
 * 没有常驻 HTTP 服务、容器或远端 URL。发布包里的源码在 `<dataDir>/runtime/local/src` 复制一份，
 * venv 由 uv 管理的 Python 3.12 建好；之后每次都是直接 spawn。
 */
import {
  bundledSourceAvailable,
  localSettings,
  managedReady,
  sourceReady,
} from './local-files.ts'
import { init, runtimeKey } from './local-state.ts'
import { localEnv } from './local-exec.ts'
import { prepareLocalRuntime } from './local-uv.ts'
import type { LocalStatus, RuntimeState } from './local-types.ts'

export { localEnv, runLocalCli, runLocalScript } from './local-exec.ts'
export { bundledSourceAvailable, localSettings }
export type { LocalSettings } from './local-types.ts'

function currentState(s: ReturnType<typeof localSettings>): { ready: boolean; sourceOk: boolean; pythonOk: boolean } {
  if (init.key !== runtimeKey(s)) {
    init.key = runtimeKey(s)
    init.state = 'idle'
    init.step = 0
    init.label = ''
    init.startedAt = 0
    init.error = ''
    init.promise = null
  }
  const sourceOk = sourceReady(s)
  const pythonOk = s.managed ? managedReady(s) : true
  // "ready" means prepared in this process: on every start we still run the idempotent patch,
  // env write and tag seed, which are cheap once the source and venv exist.
  const ready = sourceOk && pythonOk && init.state === 'ready'
  return { ready, sourceOk, pythonOk }
}

export function localStatus(s: ReturnType<typeof localSettings>): LocalStatus {
  const { ready, sourceOk, pythonOk } = currentState(s)
  return {
    mode: 'local',
    available: s.sourceAvailable,
    ready,
    sourceReady: sourceOk,
    pythonReady: pythonOk,
    state: init.state,
    step: init.step,
    label: init.label,
    startedAt: init.startedAt || undefined,
    error: init.error || undefined,
    managed: s.managed,
    python: s.python,
    root: s.srcDir,
    dataDir: s.dataDir,
    dbFile: s.dbFile,
    envFile: s.envFile,
    sourceDir: s.sourceDir,
    commit: s.commit,
  }
}

function notReadyMessage(s: ReturnType<typeof localSettings>): string {
  if (!s.sourceAvailable)
    return `Horon 运行时源码不存在（${s.sourceDir}）；请安装带 horon-src 的发布包，或在配置里把 root 指向 Horon 仓库。`
  if (init.state === 'failed') return `Horon 运行时初始化失败：${init.error}\n修复后可在设置页点「准备运行时」重试。`
  const seconds = Math.round((Date.now() - (init.startedAt || Date.now())) / 1000)
  return `Horon 正在初始化（第 ${init.step || 1}/3 步：${init.label || '准备'}，已用 ${seconds} 秒），请稍后再试。`
}

/**
 * Start (once per process / settings key) the background preparation. Never rejects: callers get
 * the current state and a `notReady` sentence while it runs.
 */
export function ensureLocalRuntime(
  s: ReturnType<typeof localSettings>,
  models: Readonly<Record<string, unknown>> | undefined,
  log: (message: string) => void = () => {},
  { retry = false, wait = false }: { retry?: boolean; wait?: boolean } = {},
): Promise<RuntimeState> {
  const { ready } = currentState(s)
  if (ready) {
    return Promise.resolve({
      ready: true,
      root: s.srcDir,
      python: s.python,
      env: localEnv(s, models),
      status: localStatus(s),
    })
  }
  if (init.state === 'failed' && retry) {
    init.state = 'idle'
    init.error = ''
    init.promise = null
  }
  if (init.promise) {
    if (wait) {
      return init.promise.then((state) => {
        if (state?.ready) return state
        return {
          ready: false,
          notReady: state?.notReady ?? notReadyMessage(s),
          status: localStatus(s),
        }
      })
    }
    return Promise.resolve({
      ready: false,
      notReady: notReadyMessage(s),
      status: localStatus(s),
    })
  }
  if (!s.sourceAvailable) {
    init.state = 'failed'
    init.error = `Horon runtime source not found: ${s.sourceDir}`
    return Promise.resolve({
      ready: false,
      notReady: notReadyMessage(s),
      status: localStatus(s),
    })
  }
  init.state = 'running'
  init.step = 1
  init.label = s.sourceBundled ? '复制 Horon 运行时源码' : '检查 Horon 源码'
  init.startedAt = Date.now()
  init.error = ''
  init.root = s.srcDir
  init.python = s.python
  init.promise = prepareLocalRuntime(s, models, log)
    .then(() => {
      init.state = 'ready'
      init.step = 3
      init.label = '就绪'
      init.root = s.srcDir
      init.python = s.python
      return {
        ready: true,
        root: s.srcDir,
        python: s.python,
        env: localEnv(s, models),
        status: localStatus(s),
      }
    })
    .catch((error: unknown) => {
      init.state = 'failed'
      init.error = error instanceof Error ? error.message : String(error)
      log(`local runtime preparation failed: ${init.error}`)
      return {
        ready: false,
        notReady: notReadyMessage(s),
        status: localStatus(s),
      }
    })
  return init.promise
}
