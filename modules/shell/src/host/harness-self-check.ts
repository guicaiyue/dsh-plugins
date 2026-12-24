/**
 * Shell 宿主自检：根行 `harness-shell` ACTIVE + 驾驶舱页面注册数。
 *
 * 两条都从根行 kernel 服务读（`ctx.get('harness')`）：
 *   1. `getRegistry().rows` 里那条 shell 根行（id `harness-shell`；按 `moduleId === 'shell'`
 *      兜底）必须 `active === true` —— 关掉根行整个外壳模块不活跃（设计系统页消失）；
 *   2. `modules` 里所有模块的 `pages` 总数（驾驶舱标签页的来源）必须 > 0 ——
 *      注册数归零时驾驶舱就是空的，这是要报的故障。
 *
 * 「查不到」不等于「坏了」：拿不到 harness 服务、`getRegistry()` 不给 rows、
 * 没有模块清单时给 `skipped`，不算失败。永不抛错。
 */
import {
  failItem,
  okItem,
  selfCheckOf,
  skipItem,
  type SelfCheckContributor,
  type SelfCheckItem,
  type SelfCheckResult,
} from '@dsh-harness/kernel'

/** 贡献者 id（与模块清单 `module.json` 的 `id` 一致）。 */
export const SELF_CHECK_ID = 'shell'

/** 诊断里显示的模块名（`module.json` 的 `name`）。 */
export const SELF_CHECK_NAME = 'Shell'

/** 条目名：shell 根行活跃。 */
export const ROOT_ROW_ITEM = 'root-row'

/** 条目名：驾驶舱页面注册数。 */
export const PAGES_ITEM = 'cockpit-pages'

/** 根行 id（`module.json` hostRows[0].id；用户按它单行开关）。 */
export const ROOT_ROW_ID = 'harness-shell'

/** 自检只用 ctx 的这一面：`get('harness')`。 */
export interface ShellSelfCheckCtx {
  get?(name: string): unknown
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object'
}

/** 取根行 `harness` 服务；取不到（或 `get` 抛）返回 null。 */
function harnessOf(ctx: ShellSelfCheckCtx | undefined): Record<string, unknown> | null {
  let service: unknown
  try {
    service = ctx?.get?.('harness')
  } catch {
    return null
  }
  return isRecord(service) ? service : null
}

/** `getRegistry()` 的整个返回值；不可用返回 null。 */
function registryOf(harness: Record<string, unknown>): Record<string, unknown> | null {
  try {
    const getRegistry = harness.getRegistry
    const registry =
      typeof getRegistry === 'function' ? (getRegistry as () => unknown).call(harness) : undefined
    return isRecord(registry) ? registry : null
  } catch {
    return null
  }
}

/** 行状态列表（`getRegistry().rows`）；拿不到返回 null。 */
function rowsOf(harness: Record<string, unknown>): readonly unknown[] | null {
  const rows = registryOf(harness)?.rows
  return Array.isArray(rows) ? rows : null
}

/** 模块清单：优先 `harness.modules`，退回 `getRegistry().modules`；都没有返回 null。 */
function modulesOf(harness: Record<string, unknown>): readonly unknown[] | null {
  if (Array.isArray(harness.modules)) return harness.modules
  const modules = registryOf(harness)?.modules
  return Array.isArray(modules) ? modules : null
}

/** 一条 shell 根行：先按 id 精确找，再按 `moduleId === 'shell'` 兜底（同模块还有左栏行）。 */
function findRootRow(rows: readonly unknown[]): Record<string, unknown> | undefined {
  const records = rows.filter(isRecord)
  return (
    records.find((entry) => entry.id === ROOT_ROW_ID) ??
    records.find((entry) => entry.moduleId === 'shell')
  )
}

function checkRootRow(ctx: ShellSelfCheckCtx | undefined): SelfCheckItem {
  const harness = harnessOf(ctx)
  if (harness === null) {
    return skipItem(ROOT_ROW_ITEM, 'skipped：拿不到 harness 服务，读不到行状态')
  }
  const rows = rowsOf(harness)
  if (rows === null) {
    return skipItem(ROOT_ROW_ITEM, 'skipped：harness.getRegistry() 没有给出 rows')
  }
  const row = findRootRow(rows)
  if (row === undefined) {
    return failItem(ROOT_ROW_ITEM, `行列表里找不到 ${ROOT_ROW_ID}：外壳模块没有装进 DSH`)
  }
  const id = typeof row.id === 'string' && row.id !== '' ? row.id : ROOT_ROW_ID
  if (row.active === true) {
    return okItem(ROOT_ROW_ITEM, `根行 ${id} ACTIVE`)
  }
  const state = typeof row.fiberState === 'string' && row.fiberState !== '' ? row.fiberState : 'UNKNOWN'
  return failItem(ROOT_ROW_ITEM, `根行 ${id} 未活跃（fiber=${state}）`)
}

function checkPages(ctx: ShellSelfCheckCtx | undefined): SelfCheckItem {
  const harness = harnessOf(ctx)
  if (harness === null) {
    return skipItem(PAGES_ITEM, 'skipped：拿不到 harness 服务，读不到模块清单')
  }
  const modules = modulesOf(harness)
  if (modules === null) {
    return skipItem(PAGES_ITEM, 'skipped：harness 没有给出模块清单（modules）')
  }
  let total = 0
  for (const entry of modules) {
    if (!isRecord(entry) || !Array.isArray(entry.pages)) continue
    total += entry.pages.length
  }
  if (total > 0) {
    return okItem(PAGES_ITEM, `驾驶舱页面注册 ${String(total)} 页`)
  }
  return failItem(PAGES_ITEM, '驾驶舱页面注册数为 0：模块清单里没有任何 pages，驾驶舱会是空的')
}

/**
 * Shell 的自检贡献者（id `shell` / name `Shell`）。
 *
 * 传宿主行的 ctx 即可：两条检查都只读 `ctx.get('harness')`，不碰文件系统。
 */
export function shellSelfCheck(ctx: ShellSelfCheckCtx | undefined): SelfCheckContributor {
  return {
    id: SELF_CHECK_ID,
    name: SELF_CHECK_NAME,
    check: (): SelfCheckResult => {
      try {
        return selfCheckOf([checkRootRow(ctx), checkPages(ctx)])
      } catch (error) {
        return selfCheckOf([failItem('self-check', `自检本身出错：${messageOf(error)}`)])
      }
    },
  }
}
