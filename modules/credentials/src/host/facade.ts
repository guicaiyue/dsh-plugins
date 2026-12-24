/**
 * 凭证门面（V6 方案的落地）：一个常开的行自己占据 `credentials` 服务名，内部按行配置
 * `backend` 把 9 个接口方法转发给可切换的后端。
 *
 * 为什么这么绕（见 docs/plan/briefs/V6.md 的结论）：直接「停用内置行 + 插入本插件行」的做法，
 * 每次开关都要重挂 provider，切换期间消费者会静默回退到启动环境里的值。门面的做法是**服务
 * 提供者全程不变**，开关只换委托对象：
 *
 *   - `backend` 在 schema 里是 `.volatile()`：用户层补丁改它时 Loader 原地更新（不重启这一行），
 *     门面收到 `loader/volatile-update` 后重建后端；
 *   - 换后端**先换指针、再拆旧后端**：任何一次调用要么走旧后端、要么走新后端，没有空委托窗口；
 *   - 新后端建不起来时**保留旧后端**并把原因记进 `backendError`（冷启动时就是「没有后端」，
 *     调用方拿到明确错误，而不是静默回退到启动环境）；
 *   - 9 个方法里 4 个写方法走同一条串行队列，切换后端也排在同一条队列里 —— 切换不会撞上
 *     「正在写的旧后端已经被 dispose」；
 *   - 换后端等于整体换一套 record/ref 存储（`local` 是 `$DSH_HOME/.credentials.yaml`，
 *     `vaultwarden` 是 Vaultwarden 账号），所以两边不共享记录空间（页面文案在 CR2 里写明）。
 */
import { createBackend, type BackendDeps } from './backends.ts'
import { createCredentialNotifier, type CredentialNotifier } from './notifier.ts'
import { missingCredentialMethods } from './self-check.ts'
import {
  CREDENTIAL_METHODS,
  CREDENTIAL_WRITE_METHODS,
  type BackendHandle,
  type CredentialBackend,
  type FacadeStatus,
  type LoggerLike,
} from './types.ts'

/** 行配置对象的形状（Loader 给的是 volatile 引用对象；这里是「按名字读字段」的弱类型面）。 */
export type CredentialConfig = Readonly<Record<string, unknown>>

/** 行配置里门面要读的字段（全部 volatile：改它们不重启这一行）。 */
export const FACADE_CONFIG_FIELDS = Object.freeze(['backend', 'serverUrl', 'account', 'password'])

/** 没有可用后端时抛的 code（与 DSH 的错误风格一致：大写蛇形）。 */
export const NO_BACKEND_CODE = 'CREDENTIALS_NO_BACKEND'

/** 门面服务的形状：9 个接口方法 + 事件通知 + 自述状态。 */
export interface CredentialFacadeService extends CredentialBackend {
  notifyUpdated(ref: string): void
  notifyRecordUpdated(key: string): void
  /** CR1 的观测口（CR2 的设置页也读它）：当前后端、代数、最近一次失败。 */
  harnessStatus(): FacadeStatus
}

export interface FacadeOptions {
  readonly ctx: any
  readonly config?: CredentialConfig | undefined
  readonly logger?: LoggerLike
  readonly row?: string
  /** DSH 主目录（默认由后端解析）；测试注入临时目录。 */
  readonly dshHome?: string | undefined
  /** 后端工厂（测试注入假后端）；默认按 `backends.ts` 建。 */
  readonly createBackend?: ((name: string, deps: BackendDeps) => Promise<BackendHandle>) | undefined
  /** 事件扇出（测试注入假 ctx 时可用）。 */
  readonly notifier?: CredentialNotifier | undefined
}

export interface CredentialFacade {
  readonly service: CredentialFacadeService
  /** 当前生效的后端 id（没有后端时为 null）。 */
  readonly backendId: () => string | null
  /**
   * 当前后端实例（CR2 页面 API 用；没有后端时为 null）。
   * 页面方法（status/listCredentials/…）只有 vaultwarden 后端实现，`local` 后端的
   * 内置 provider 没有；`page-api.ts` 按这里的 id 决定转发还是报「后端未启用」。
   */
  readonly pageDelegate: () => { readonly id: string; readonly backend: CredentialBackend } | null
  /** 等启动期那次后端初始化结束（失败也 resolve：服务仍在，调用时给明确错误）。 */
  readonly ready: () => Promise<void>
  /** 配置变了之后重建后端（串行、失败保留旧后端）。 */
  readonly switchBackend: (reason: string) => Promise<void>
  /** 行卸载：排空在途写入后拆掉当前后端。 */
  readonly dispose: () => Promise<void>
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 读一个行配置字段：volatile 字段是带 `.get()` 的引用，普通字段是纯值。 */
export function configFieldValue(config: CredentialConfig | null | undefined, name: string): string {
  const raw = config === null || config === undefined ? undefined : config[name]
  const ref = raw !== null && typeof raw === 'object' ? (raw as { get?: () => unknown }) : undefined
  const value = typeof ref?.get === 'function' ? ref.get() : raw
  return typeof value === 'string' ? value : ''
}

/** 补丁里被改到的路径是否属于本门面的配置字段。 */
export function touchesFacadeConfig(paths: unknown): boolean {
  if (!Array.isArray(paths)) return true
  return paths.some(
    (path) => Array.isArray(path) && path.length === 1 && FACADE_CONFIG_FIELDS.includes(String(path[0])),
  )
}

export function createCredentialFacade(options: FacadeOptions): CredentialFacade {
  const ctx = options.ctx
  const logger: LoggerLike = options.logger ?? {}
  const notifier = options.notifier ?? createCredentialNotifier(ctx, logger)
  const row = options.row ?? 'harness-credentials'
  const buildBackend = options.createBackend ?? createBackend

  const state: {
    delegate: CredentialBackend | null
    delegateId: string | null
    disposeDelegate: (() => Promise<void> | void) | null
    generation: number
    backendError: unknown
    pendingBackend: string | null
    forwarded: number
    noBackend: number
    unsupported: string[]
    fingerprint: string
  } = {
    delegate: null,
    delegateId: null,
    disposeDelegate: null,
    generation: 0,
    backendError: undefined,
    pendingBackend: null,
    forwarded: 0,
    noBackend: 0,
    unsupported: [],
    fingerprint: '',
  }

  // 写方法与后端切换共用一条串行队列：切换前排空，写不会落在已 dispose 的旧后端上。
  let queue: Promise<unknown> = Promise.resolve()
  function enqueue<T>(task: () => T | Promise<T>): Promise<T> {
    const next = queue.then(task, task)
    queue = next.then(noop, noop)
    return next
  }

  function warn(message: string): void {
    try {
      logger.warn?.(message)
    } catch {
      // 日志缺失不改变结论。
    }
  }

  function fingerprint(): string {
    return JSON.stringify(FACADE_CONFIG_FIELDS.map((field) => configFieldValue(options.config, field)))
  }

  function noBackendError(): Error {
    const error = new Error(
      `credentials: no backend is active for row "${row}"${state.backendError === undefined ? '' : `: ${messageOf(state.backendError)}`}`,
    ) as Error & { code?: string }
    error.code = NO_BACKEND_CODE
    return error
  }

  function forward(method: string, args: unknown[]): unknown {
    const delegate = state.delegate
    if (delegate === null) {
      state.noBackend += 1
      throw noBackendError()
    }
    const fn = (delegate as unknown as Record<string, unknown>)[method]
    if (typeof fn !== 'function') {
      throw new Error(`credentials: backend ${JSON.stringify(state.delegateId)} does not implement ${method}()`)
    }
    state.forwarded += 1
    return (fn as (...a: unknown[]) => unknown).apply(delegate, args)
  }

  async function activate(wanted: string, reason: string): Promise<void> {
    return enqueue(async () => {
      state.pendingBackend = wanted
      const previous = { id: state.delegateId, dispose: state.disposeDelegate }
      let next: BackendHandle
      try {
        next = await buildBackend(wanted, {
          ctx,
          logger,
          notifier,
          dshHome: options.dshHome,
          credentialsConfig: {
            serverUrl: configFieldValue(options.config, 'serverUrl'),
            account: configFieldValue(options.config, 'account'),
            password: configFieldValue(options.config, 'password'),
          },
        })
      } catch (error) {
        // 建不起来就不换委托指针：运行中切换失败保留旧后端，冷启动时就是「没有后端」。
        state.backendError = error
        state.pendingBackend = null
        warn(
          `backend ${JSON.stringify(wanted)} failed (${reason}); kept ${JSON.stringify(previous.id)}: ${messageOf(error)}`,
        )
        return
      }
      const unsupported = missingCredentialMethods(next.backend)
      // 先同步换指针（原子），再拆旧后端：读到的要么是旧后端、要么是新后端。
      state.delegate = next.backend
      state.delegateId = next.id
      state.disposeDelegate = next.dispose ?? null
      state.generation += 1
      state.backendError = undefined
      state.pendingBackend = null
      state.unsupported = unsupported
      state.fingerprint = fingerprint()
      if (unsupported.length > 0) {
        warn(`backend ${JSON.stringify(next.id)} is missing interface methods: ${unsupported.join(', ')}`)
      }
      if (previous.dispose !== null && previous.dispose !== undefined) {
        try {
          await previous.dispose()
        } catch (error) {
          warn(`disposing previous backend ${JSON.stringify(previous.id)} failed: ${messageOf(error)}`)
        }
      }
    })
  }

  const service = {
    notifyUpdated(ref: string): void {
      notifier.notifyUpdated(ref)
    },
    notifyRecordUpdated(key: string): void {
      notifier.notifyRecordUpdated(key)
    },
    harnessStatus(): FacadeStatus {
      return {
        row,
        backend: state.delegateId,
        generation: state.generation,
        backendError: state.backendError === undefined ? null : messageOf(state.backendError),
        pendingBackend: state.pendingBackend,
        forwarded: state.forwarded,
        noBackend: state.noBackend,
        unsupportedMethods: [...state.unsupported],
      }
    },
  } as CredentialFacadeService

  for (const method of CREDENTIAL_METHODS) {
    if (CREDENTIAL_WRITE_METHODS.includes(method)) {
      ;(service as any)[method] = (...args: unknown[]) => enqueue(() => forward(method, args))
    } else {
      // 读方法也包一层 async：没有后端时得到的是 rejected promise（DSH 的接口本来就是 Promise），
      // 而不是在消费者栈里同步抛错。
      ;(service as any)[method] = async (...args: unknown[]) => forward(method, args)
    }
  }

  async function switchBackend(reason: string): Promise<void> {
    const wanted = configFieldValue(options.config, 'backend') || 'local'
    if (wanted === state.delegateId && fingerprint() === state.fingerprint) return
    await activate(wanted, reason)
  }

  async function ready(): Promise<void> {
    const wanted = configFieldValue(options.config, 'backend') || 'local'
    await activate(wanted, 'boot')
  }

  async function dispose(): Promise<void> {
    await queue.catch(noop)
    const disposeDelegate = state.disposeDelegate
    state.delegate = null
    state.delegateId = null
    state.disposeDelegate = null
    if (typeof disposeDelegate === 'function') {
      try {
        await disposeDelegate()
      } catch (error) {
        warn(`disposing backend failed: ${messageOf(error)}`)
      }
    }
  }

  return {
    service,
    backendId: () => state.delegateId,
    pageDelegate: () => (state.delegate === null ? null : { id: state.delegateId ?? '', backend: state.delegate }),
    ready,
    switchBackend,
    dispose,
  }
}

function noop(): void {}
