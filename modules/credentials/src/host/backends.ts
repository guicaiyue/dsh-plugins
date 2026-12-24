/**
 * 门面行的两个后端。
 *
 * - `local`：DSH 内置的 `LocalCredentialProvider`（`@deepseek-ai/dsh-credentials-local`），
 *   挂在 `ctx.isolate('credentials')` 的隔离子 fiber 上 —— 它自己的 `super(ctx, 'credentials')`
 *   因此不会和门面抢同一个服务名。读写的仍是 `$DSH_HOME/.credentials.yaml`，与内置行完全一致。
 * - `vaultwarden`：旧包 `lib/provider.js` 的 `createProvider()`，用私有 Vaultwarden 账号做存储。
 *   它返回的是纯委托对象（不是 Cordis Service），事件通过 notifier 回调接到门上。
 */
import { launchEnvironmentOf } from '@deepseek-ai/dsh-launch-environment'
import { resolveDshHome } from '@dsh-harness/kernel'
import { normalizeConfig, resolveLegacyPath, resolveStateDir } from './lib/config.ts'
import { createProvider } from './lib/provider.ts'
import { importDshModule } from './dsh-modules.ts'
import type { BackendHandle, CredentialBackend, CredentialKey, CredentialRef, LoggerLike } from './types.ts'
import type { CredentialNotifier } from './notifier.ts'

/** 内置本地凭证 provider 的包名（运行时按 DSH 安装位置解析，见 dsh-modules.ts）。 */
export const LOCAL_CREDENTIALS_MODULE = '@deepseek-ai/dsh-credentials-local'

/** 两个后端 id（也是行配置 `backend` 的合法值）。 */
export const BACKEND_IDS = Object.freeze(['local', 'vaultwarden'])

export interface BackendDeps {
  readonly ctx: any
  readonly logger: LoggerLike
  readonly notifier: CredentialNotifier
  /** DSH 主目录（默认 `$DSH_HOME`，测试注入临时目录）。 */
  readonly dshHome?: string | undefined
  /** 行配置里的三个 Vaultwarden 字段（已解 volatile）。 */
  readonly credentialsConfig?: VaultwardenConfigInput | undefined
  /** 本地后端要导入的模块名（默认 `@deepseek-ai/dsh-credentials-local`；测试注入假模块）。 */
  readonly localModule?: string | undefined
}

export interface VaultwardenConfigInput {
  readonly serverUrl: string
  readonly account: string
  readonly password: string
}

function homeOf(deps: BackendDeps): string {
  return deps.dshHome ?? resolveDshHome()
}

/** `ctx.isolate(name)` 返回的隔离子作用域（只声明本地后端用到的那两个方法）。 */
interface IsolateScopeLike {
  plugin(provider: unknown, config?: unknown): FiberLike
  get(name: string, strict?: boolean): unknown
}

/** 隔离子作用域里的插件 fiber：可 await（启动完成），也能单独 dispose。 */
interface FiberLike extends PromiseLike<unknown> {
  dispose?: (() => PromiseLike<unknown> | void) | undefined
}

/**
 * 取 `credentials` 隔离子作用域。
 *
 * 假 `ctx`（单测里的普通对象）没有 `isolate()`：**在导入模块之后**才检查，这样「依赖缺失」
 * 仍然先报模名，而不是被这条能力检查盖掉（门面把消息记进 `backendError`，用例按模名断言）。
 * 检查本身是为了把 `TypeError: deps.ctx.isolate is not a function` 换成一句能读懂的话。
 */
function requireIsolate(ctx: unknown, moduleName: string): IsolateScopeLike {
  const isolate = (ctx as { isolate?: unknown } | null | undefined)?.isolate
  if (typeof isolate !== 'function') {
    throw new Error(
      `${moduleName}: ctx.isolate('credentials') is unavailable — the local backend must run on the real Cordis context (a plain object ctx cannot host the built-in provider)`,
    )
  }
  return (isolate as (name: string) => IsolateScopeLike).call(ctx, 'credentials')
}

/** 本地后端：DSH 内置 provider 的实例，注册在 `credentials` 隔离子作用域里。 */
export async function createLocalBackend(deps: BackendDeps): Promise<BackendHandle> {
  const dshHome = homeOf(deps)
  const moduleName = deps.localModule ?? LOCAL_CREDENTIALS_MODULE
  const mod = await importDshModule(moduleName)
  const LocalCredentialProvider = mod?.LocalCredentialProvider ?? mod?.default
  if (typeof LocalCredentialProvider !== 'function') {
    throw new Error(`${moduleName} does not export LocalCredentialProvider`)
  }
  const iso = requireIsolate(deps.ctx, moduleName)
  const fiber = iso.plugin(LocalCredentialProvider, { dshHome })
  try {
    await fiber
  } catch (error) {
    try {
      await fiber.dispose?.()
    } catch {
      // 初始化失败时的清理失败不该盖掉真正的原因。
    }
    throw error
  }
  const instance = iso.get('credentials', false)
  if (instance === undefined || instance === null) {
    try {
      await fiber.dispose?.()
    } catch {
      // 同上：清理失败不改变结论。
    }
    throw new Error('the local credentials backend started but registered no credentials service')
  }
  return {
    id: 'local',
    backend: instance as CredentialBackend,
    dispose: async () => {
      await fiber.dispose?.()
    },
  }
}

/**
 * Vaultwarden 后端：旧包 `createProvider()` 的委托对象。
 *
 * 配置不完整（serverUrl/account/password 有缺失）时**明确报错**，而不是启一个永远不可用的
 * provider —— 门面会把这条错误记进 `backendError`，并保留上一个还在工作的后端（冷启动时就是
 * 「没有后端」，调用方拿到明确错误而不是静默回退到启动环境）。
 */
export function createVaultwardenBackend(deps: BackendDeps): BackendHandle {
  const input: VaultwardenConfigInput = deps.credentialsConfig ?? { serverUrl: '', account: '', password: '' }
  const config = normalizeConfig({
    serverUrl: input.serverUrl,
    account: input.account,
    password: input.password,
  })
  if (!config.configured) {
    throw new Error('credentials backend "vaultwarden" needs serverUrl, account and password')
  }
  const home = homeOf(deps)
  const core = createProvider({
    config,
    env: launchEnvironmentOf(deps.ctx),
    stateDir: resolveStateDir({ home }),
    legacyPath: resolveLegacyPath({ home }),
    logger: deps.logger,
    emitRef: (ref: CredentialRef) => {
      deps.notifier.notifyUpdated(ref)
    },
    emitRecord: (key: CredentialKey) => {
      deps.notifier.notifyRecordUpdated(key)
    },
  })
  core.start()
  return {
    id: 'vaultwarden',
    backend: core as unknown as CredentialBackend,
    dispose: async () => {
      await core.dispose()
    },
  }
}

/** 按名字建后端；未知名字给明确错误（门面据此保留旧后端并记 backendError）。 */
export async function createBackend(name: string, deps: BackendDeps): Promise<BackendHandle> {
  if (name === 'local') return createLocalBackend(deps)
  if (name === 'vaultwarden') return createVaultwardenBackend(deps)
  throw new Error(`unknown credentials backend ${JSON.stringify(name)} (expected "local" or "vaultwarden")`)
}
