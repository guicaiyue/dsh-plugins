/**
 * 凭证页的 Host 侧「页面 API」（CR2 从旧包 `lib/http.js` 的 `core` 搬来的那一层）。
 *
 * 为什么需要这一层：`lib/http.ts` 的 8 条路由调用的是页面 API（`status` / `refresh` /
 * `setReadOnly` / `listCredentials` / `revealCredential` / `createCredential` /
 * `updateCredential` / `deleteCredential` / `listPrivateRecords` / `getPrivateRecord`），
 * 这些方法只有 **vaultwarden 后端**（旧 `provider.js` 的 provider 对象）实现；门面
 * （`facade.ts`）只转发 DSH `credentials` 服务的 9 个接口方法，`local` 后端是 DSH 内置
 * `LocalCredentialProvider`，它没有页面方法。
 *
 * 所以这里按「当前生效的后端」分流，口径与 V6 门面一致：
 *   - 后端是 `vaultwarden` → 原样转发给后端的页面方法；
 *   - 后端是 `local`（**默认**；不配 backend 就是它）→ 页面拿到「Vaultwarden 后端未启用」的
 *     状态：列表空、`writable=false`、写操作直接拒绝。这就是「Vaultwarden 默认关」在页面上
 *     的落地形状，页面据此显示 `backendOffTitle` 提示，而不是假装连上了；
 *   - 没有可用后端（`backend: vaultwarden` 但配置不全/启动失败）→ 状态 `error`，
 *     读列表仍是空、写操作按 503 `vaultwarden-unavailable` 报错（错误码由 `http.ts` 统一映射）。
 *
 * 页面方法只走门面暴露的 `pageDelegate()` 指针，所以后端切换（volatile 配置改动）之后，
 * 页面立刻按新后端作答，不需要重启这一行。
 */
import type { CredentialFacade } from './facade.ts'

/** 页面看到的后端 id（`local` / `vaultwarden`；没有可用后端时 null）。 */
export type PageBackendId = 'local' | 'vaultwarden' | null

/** `GET /api/credentials-vaultwarden/state` 的返回形状（旧页面读的字段一个不少）。 */
export interface PageState {
  readonly state: 'unconfigured' | 'connecting' | 'ready' | 'degraded' | 'error'
  /**
   * 当前生效的后端（页面据此区分「未启用 Vaultwarden」/「vaultwarden」/「没有后端」）。
   * **每一条 `/state` 响应都带它**（CR2 L2 修正）：vaultwarden 后端自己的 `status()` 只有旧包的字段，
   * 由本文件统一补 `backend: 'vaultwarden'`；local 与无后端分别给 `'local'` / `null`。
   * 页面不再靠「字段缺失 = 不是 local」兜底。
   */
  readonly backend: PageBackendId
  readonly configured: boolean
  readonly serverUrl: string
  readonly account: string
  readonly writable: boolean
  readonly readOnly: boolean
  readonly lastSyncAt: string | null
  readonly lastError: { readonly code: string; readonly message?: string } | null
  readonly counts: { readonly refs: number; readonly credentials: number; readonly records: number }
  readonly legacy: { readonly available: boolean; readonly imported: boolean; readonly importedAt: string | null }
}

/** 页面 API 的 10 个方法（`http.ts` 的 8 条路由 + 状态里的 refresh/setReadOnly 动作）。 */
export interface PageCore {
  status(): Promise<unknown>
  refresh(): Promise<unknown>
  setReadOnly(value: unknown): Promise<unknown>
  listCredentials(): Promise<unknown>
  revealCredential(key: unknown): Promise<unknown>
  createCredential(input: unknown): Promise<unknown>
  updateCredential(input: unknown): Promise<unknown>
  deleteCredential(key: unknown): Promise<unknown>
  listPrivateRecords(): Promise<unknown>
  getPrivateRecord(key: unknown): Promise<unknown>
}

export interface PageCoreOptions {
  readonly facade: CredentialFacade
}

/** 空的后端状态（local 后端在用时就是这个）。 */
function backendOffState(backend: PageBackendId): PageState {
  return {
    state: 'unconfigured',
    backend,
    configured: false,
    serverUrl: '',
    account: '',
    writable: false,
    readOnly: false,
    lastSyncAt: null,
    lastError: null,
    counts: { refs: 0, credentials: 0, records: 0 },
    legacy: { available: false, imported: false, importedAt: null },
  }
}

/** 一个后端都没有时（vaultwarden 建不起来）：页面看到明确的 error，而不是空列表冒充「没有凭证」。 */
function noBackendState(): PageState {
  return {
    ...backendOffState(null),
    state: 'error',
    lastError: { code: 'vaultwarden-unavailable', message: 'no credentials backend is active' },
  }
}

/** 写/明文读在非 vaultwarden 后端上的拒绝理由（`http.ts` 会映射成 503 vaultwarden-unavailable）。 */
function needsVaultwarden(method: string, backend: PageBackendId): Error {
  return new Error(
    `credentials page: ${method} needs the "vaultwarden" backend (active backend: ${backend ?? 'none'})`,
  )
}

/** 状态类方法：它们的返回值是 `PageState`，必须补上 `backend` 字段（见 `PageState.backend` 注释）。 */
const STATE_METHODS: readonly string[] = ['status', 'refresh', 'setReadOnly']

/** 给状态对象补 `backend`（vaultwarden 后端的 `status()` 原样只有旧包的字段）。 */
function withBackend(value: unknown, backend: PageBackendId): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value
  return { ...(value as Record<string, unknown>), backend }
}

/** 转发给当前后端的方法；没有就返回 undefined（由调用方决定降级形状）。 */
function delegateMethod(facade: CredentialFacade, name: string): ((...args: unknown[]) => unknown) | undefined {
  const current = facade.pageDelegate()
  if (current === null || current.id !== 'vaultwarden') return undefined
  const fn = (current.backend as unknown as Record<string, unknown> | null | undefined)?.[name]
  return typeof fn === 'function' ? (fn as (...args: unknown[]) => unknown).bind(current.backend) : undefined
}

/** 造页面 API：所有方法都先看「当前后端是谁」，再决定转发还是给降级答案。 */
export function createPageCore(options: PageCoreOptions): PageCore {
  const facade = options.facade
  const activeBackend = (): PageBackendId => {
    const current = facade.pageDelegate()
    if (current === null) return null
    return current.id === 'vaultwarden' ? 'vaultwarden' : 'local'
  }
  const offState = (): PageState => {
    const backend = activeBackend()
    return backend === null ? noBackendState() : backendOffState(backend)
  }

  async function call(name: string, args: unknown[], fallback: () => unknown): Promise<unknown> {
    const fn = delegateMethod(facade, name)
    if (fn === undefined) return fallback()
    const value = await fn(...args)
    // 状态类响应统一带 `backend`：vaultwarden 后端的 status() 是旧包原样（没有这个字段）。
    return STATE_METHODS.includes(name) ? withBackend(value, activeBackend()) : value
  }

  function reject(name: string): never {
    throw needsVaultwarden(name, activeBackend())
  }

  return {
    async status() {
      return await call('status', [], offState)
    },
    async refresh() {
      return await call('refresh', [], offState)
    },
    async setReadOnly(value: unknown) {
      return await call('setReadOnly', [value], offState)
    },
    async listCredentials() {
      return await call('listCredentials', [], () => [])
    },
    async revealCredential(key: unknown) {
      const fn = delegateMethod(facade, 'revealCredential')
      if (fn === undefined) reject('revealCredential')
      return await fn(key)
    },
    async createCredential(input: unknown) {
      const fn = delegateMethod(facade, 'createCredential')
      if (fn === undefined) reject('createCredential')
      return await fn(input)
    },
    async updateCredential(input: unknown) {
      const fn = delegateMethod(facade, 'updateCredential')
      if (fn === undefined) reject('updateCredential')
      return await fn(input)
    },
    async deleteCredential(key: unknown) {
      const fn = delegateMethod(facade, 'deleteCredential')
      if (fn === undefined) reject('deleteCredential')
      return await fn(key)
    },
    async listPrivateRecords() {
      return await call('listPrivateRecords', [], () => [])
    },
    async getPrivateRecord(key: unknown) {
      const fn = delegateMethod(facade, 'getPrivateRecord')
      if (fn === undefined) reject('getPrivateRecord')
      return await fn(key)
    },
  }
}
