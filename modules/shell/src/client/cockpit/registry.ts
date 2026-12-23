/**
 * 读根行的匿名模块注册表（`GET /api/harness/registry`，`Cache-Control: no-store`）。
 *
 * 注册表载荷来自 `packages/dsh-harness/src/kernel.ts` 的 `getRegistry()`：
 *   `{ activeModules, rows, modules, … }`
 * 其中 `modules` 就是生成的 `MODULES`（模块清单的运行时形态），`rows` 里
 * `moduleId === null` 的那条是根行（`dsh-harness`）。
 *
 * 语义对齐 `libs/kernel` 的 `getActiveModules`：模块的行被 `disabled` 或 fiber 非 ACTIVE
 * 就不在 `activeModules` 里；**根行关掉时模块仍算活跃，但根行自己不活跃**——
 * 根行是浏览器侧总开关，它不活跃时页面一律不显示（调用方看 `rootActive`）。
 */
import { REGISTRY_PATH } from './constants.ts'

/** 注册表载荷里本文件用到的字段（其它字段忽略）。 */
export interface RegistryPayload {
  readonly modules?: unknown
  readonly activeModules?: unknown
  readonly rows?: unknown
  readonly [key: string]: unknown
}

interface RowLike {
  readonly moduleId?: unknown
  readonly active?: unknown
}

/** `activeModules` 里所有非空字符串（顺序保持载荷里的顺序）。 */
export function readActiveModules(payload: unknown): string[] {
  const raw = (payload as { activeModules?: unknown } | null | undefined)?.activeModules
  if (!Array.isArray(raw)) return []
  return raw.filter((item): item is string => typeof item === 'string' && item !== '')
}

/**
 * 根行是否活跃。载荷里没有 `rows`（或没有根行那一条）时按活跃处理——
 * 读不到行状态不应该让页面全空。
 */
export function readRootActive(payload: unknown): boolean {
  const rows = (payload as { rows?: unknown } | null | undefined)?.rows
  if (!Array.isArray(rows)) return true
  const root = rows.find((row): row is RowLike => (row as RowLike | null)?.moduleId === null)
  if (root === undefined) return true
  return root.active === true
}

/** 取载荷里的模块清单（生成的 `MODULES`）。形状不对时返回空数组。 */
export function readModules(payload: unknown): readonly unknown[] {
  const modules = (payload as { modules?: unknown } | null | undefined)?.modules
  return Array.isArray(modules) ? modules : []
}

export interface FetchRegistryOptions {
  readonly path?: string | undefined
  readonly signal?: AbortSignal | undefined
  /** 测试注入用；默认用全局 `fetch`。 */
  readonly fetchImpl?: typeof fetch | undefined
}

/** 读注册表；非 2xx 或非 JSON 一律抛错（调用方转成 `error` 状态）。 */
export async function fetchRegistry(options: FetchRegistryOptions = {}): Promise<RegistryPayload> {
  const path = options.path ?? REGISTRY_PATH
  const doFetch = options.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined)
  if (doFetch === undefined) throw new Error('fetch 不可用')
  const response = await doFetch(path, {
    headers: { accept: 'application/json' },
    cache: 'no-store',
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  })
  if (!response.ok) throw new Error(`registry HTTP ${String(response.status)}`)
  return (await response.json()) as RegistryPayload
}
