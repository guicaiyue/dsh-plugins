/**
 * 根行匿名注册表载荷（`GET /api/harness/registry`）的**唯一解析实现**（F1b 收敛）。
 *
 * 载荷形状来自 `packages/dsh-harness/src/kernel.ts` 的 `getRegistry()`：
 *   `{ activeModules, rows, modules, rootRow, registryPath, loaderAvailable, … }`
 * 浏览器侧原本有两个消费者（`packages/dsh-harness` 唯一入口的页面登记、
 * `modules/shell` 的驾驶舱），各自抄了一份 `readActiveModules` / `readRootActive` /
 * `readModules` 与一次 `fetch`；现在两处都 import 这里，各自不再有第二份实现。
 *
 * 活跃判定复用 `loader-state.ts` 的**唯一实现**：载荷行带了 loader 的原始状态字段
 * （`fiberState` 归一化状态名，或 `fiber` 对象）时用 `isRowActive` 判；只有旧形状 /
 * 序列化快照的布尔 `active` 时才读它。这样同一行喂给 `isRowActive` 与这里的
 * `readRowActive` 结论一致。
 *
 * 页面清单的「哪些页在」也收在这里（`activePagesOf`）：entry 与 shell 都从同一份
 * 「活跃模块 → 页面」结果出发，只是各自的产物形状不同（entry 要按需块 `export`，
 * shell 要标签栏的 `CockpitPage`）。
 *
 * 本文件不引 node 内置模块，浏览器侧可用（`@dsh-harness/kernel/browser`）。
 */
import { isRowActive, type LoaderRow } from './loader-state.ts'

/** 注册表载荷里本文件用到的字段（其它字段忽略）。 */
export interface RegistryPayloadLike {
  readonly modules?: unknown
  readonly activeModules?: unknown
  readonly rows?: unknown
  readonly [key: string]: unknown
}

/** `activeModules` 里所有非空字符串（顺序保持载荷里的顺序；形状不对 → 空）。 */
export function readActiveModules(payload: unknown): string[] {
  const raw = (payload as { activeModules?: unknown } | null | undefined)?.activeModules
  if (!Array.isArray(raw)) return []
  return raw.filter((item): item is string => typeof item === 'string' && item !== '')
}

/**
 * 载荷里的一行是否活跃。
 *
 * - 行带了 loader 的原始状态字段（`fiberState` 字符串，或 `fiber` 对象）→ 交给
 *   `loader-state.ts` 的 `isRowActive` 判（与宿主侧 `getRegistry()` 的 `active` 同源）；
 * - 只有布尔 `active`（序列化快照 / 测试夹具）→ 读它，`true` 才算活跃。
 */
export function readRowActive(row: unknown): boolean {
  if (row === null || typeof row !== 'object') return false
  const candidate = row as {
    active?: unknown
    disabled?: unknown
    fiberState?: unknown
    fiber?: unknown
    options?: unknown
  }
  const hasRawState =
    candidate.fiber !== undefined
    || (typeof candidate.fiberState === 'string' && candidate.fiberState.trim() !== '')
  if (!hasRawState) return candidate.active === true
  const disabled =
    typeof candidate.disabled === 'boolean' || candidate.disabled === null ? candidate.disabled : undefined
  const fiber =
    candidate.fiber !== undefined && candidate.fiber !== null
      ? (candidate.fiber as LoaderRow['fiber'])
      : { state: candidate.fiberState as string }
  return isRowActive({ disabled, fiber, options: candidate.options as LoaderRow['options'] })
}

/**
 * 根行是否活跃。载荷里没有 `rows`（或没有根行那条）时按活跃处理——
 * 读不到行状态不应该让页面全空。根行那条 = `rows` 里 `moduleId === null` 的那行。
 */
export function readRootActive(payload: unknown): boolean {
  const rows = (payload as { rows?: unknown } | null | undefined)?.rows
  if (!Array.isArray(rows)) return true
  const root = rows.find(
    (row) => (row as { moduleId?: unknown } | null | undefined)?.moduleId === null,
  )
  if (root === undefined) return true
  return readRowActive(root)
}

/** 取载荷里的模块清单（生成的 `MODULES`）。形状不对时返回空数组。 */
export function readModules<T = unknown>(payload: unknown): readonly T[] {
  const modules = (payload as { modules?: unknown } | null | undefined)?.modules
  return Array.isArray(modules) ? (modules as readonly T[]) : []
}

/** 清单里一页的最小结构子集（生成的 `MODULES[*].pages[*]`）。 */
export interface ManifestPageLike {
  readonly key?: unknown
  readonly label?: unknown
  readonly order?: unknown
  readonly slot?: unknown
  readonly export?: unknown
}

/** 清单里一个模块的最小结构子集（生成的 `MODULES[*]`）。 */
export interface ManifestModuleLike {
  readonly id?: unknown
  readonly pages?: readonly ManifestPageLike[] | undefined
}

/** 一个活跃模块声明的一页（清单原值，未做默认值 / 标签兜底）。 */
export interface ActiveManifestPage<T extends ManifestPageLike = ManifestPageLike> {
  readonly moduleId: string
  readonly page: T
}

/**
 * 活跃模块声明的页面（**唯一**的「活跃模块 → 页面」遍历）：
 *
 * - 只留 `activeModules` 里的模块；`activeModules` 里的非字符串 / 空串忽略；
 * - 页面 `key` 必须是非空字符串；**同 key 只留第一条**（注册表按 key 唯一；
 *   清单生成器已经拒绝重复 key，这里再兜一层）；
 * - 保持清单里的模块顺序与页面顺序，不排序（排序是标签栏的事）。
 *
 * 调用方各自把自己的产物形状叠上去：entry 取 `slot/key/label/order/export` 登记按需块，
 * shell 把 `label` 做 thunk 兜底、`order` 缺省 0、`slot` 缺省 `cockpit.page` 后排序。
 */
export function activePagesOf<T extends ManifestPageLike>(
  modules: readonly { readonly id?: unknown; readonly pages?: readonly T[] | undefined }[] | null | undefined,
  activeModules: Iterable<string>,
): ActiveManifestPage<T>[] {
  const active = new Set<string>()
  for (const id of activeModules ?? []) {
    if (typeof id === 'string' && id !== '') active.add(id)
  }
  const seen = new Set<string>()
  const pages: ActiveManifestPage<T>[] = []
  for (const module of modules ?? []) {
    const moduleId = typeof module?.id === 'string' ? module.id : ''
    if (moduleId === '' || !active.has(moduleId)) continue
    const list = Array.isArray(module.pages) ? module.pages : []
    for (const page of list) {
      const key = typeof page?.key === 'string' ? page.key : ''
      if (key === '' || seen.has(key)) continue
      seen.add(key)
      pages.push({ moduleId, page })
    }
  }
  return pages
}

/** 读注册表载荷的选项。 */
export interface FetchRegistryPayloadOptions {
  readonly path: string
  /** 第一个调用方的信号生效（同一页面上的两个消费者一起卸载）。 */
  readonly signal?: AbortSignal | undefined
  /** 测试注入用；默认用全局 `fetch`。 */
  readonly fetchImpl?: typeof fetch | undefined
}

interface InflightRegistry {
  readonly path: string
  readonly promise: Promise<unknown>
}

/** 同一路径的并发读取只发一次（请求结束即清，不缓存结果）。 */
let inflight: InflightRegistry | null = null

/**
 * 读注册表载荷（`no-store`）：非 2xx 或非 JSON 一律抛错（调用方转成可读失败状态）。
 *
 * 入口与驾驶舱在同一页面上都要这份载荷；F1b 前是两次 `no-store` 请求，现在同一路径的
 * **并发**读取共用一次请求（`inflight`）。请求一结束（成功或失败）就清掉记录：
 * 注册表是实时行状态，重新 apply / 重进页面必须重新读，不能吃旧快照。
 * 第一个调用方的 `signal` 挂在这次请求上；两个消费者都挂在同一个客户端卸载上。
 */
export function fetchRegistryPayload(options: FetchRegistryPayloadOptions): Promise<unknown> {
  const existing = inflight
  if (existing !== null && existing.path === options.path) return existing.promise
  const doFetch = options.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined)
  if (doFetch === undefined) return Promise.reject(new Error('fetch 不可用'))
  const promise = doFetch(options.path, {
    headers: { accept: 'application/json' },
    cache: 'no-store',
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  }).then(async (response) => {
    if (!response.ok) throw new Error(`registry HTTP ${String(response.status)}`)
    return (await response.json()) as unknown
  })
  const entry: InflightRegistry = { path: options.path, promise }
  inflight = entry
  const clear = (): void => {
    if (inflight === entry) inflight = null
  }
  void promise.then(clear, clear)
  return promise
}
