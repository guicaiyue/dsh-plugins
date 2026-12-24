/**
 * dsh-harness 的最小内核（M1 骨架）。
 *
 * 根行在 `src/index.ts` 里创建它，并用 `ctx.provide('harness', kernel)` 提供给
 * 各模块行（`ctx.get('harness')`）。现在只做两件事：
 *   1. 读 DSH Loader 的行状态，算出「哪些模块的行还开着」（M0 V1 结论：
 *      `ctx.get('loader').entries()` 的 `disabled` 与 `fiber.state`）；
 *   2. 把这个注册表打包成给浏览器读的快照。
 *
 * 数据目录、原子写、鉴权闸等共享能力由后续的 libs/kernel（K4）补上，本文件是
 * 「装配链能跑通」的最小实现。
 */
import {
  HOST_ROWS,
  MODULES,
  PACKAGE_NAME,
  REGISTRY_PATH,
  ROOT_ROW,
  type HarnessModule,
} from './generated/modules'
import {
  createTracingSelfCheck,
  failItem,
  okItem,
  selfCheckOf,
  skipItem,
  type SelfCheckContributor,
  type SelfCheckRegistry,
  type SelfCheckResult,
  type TracerService,
} from '@dsh-harness/kernel'
import { createHarnessSelfChecks } from './self-checks'

/** 读 Loader 行状态所需的最小形状（与 M0 V1 实测字段一致）。 */
export interface LoaderEntryLike {
  readonly options?: { readonly id?: unknown; readonly name?: unknown }
  readonly disabled?: unknown
  readonly fiber?: { readonly state?: unknown }
}

export interface LoaderLike {
  entries: () => Iterable<LoaderEntryLike>
}

export interface KernelCtxLike {
  get: (name: string) => unknown
  readonly logger?: { info?: (...args: unknown[]) => void; warn?: (...args: unknown[]) => void }
}

export interface HarnessRowState {
  readonly id: string
  readonly name: string
  readonly moduleId: string | null
  readonly present: boolean
  readonly disabled: boolean
  readonly fiberState: string
  readonly active: boolean
}

export interface HarnessRegistry {
  readonly package: string
  readonly rootRow: { readonly id: string; readonly name: string }
  readonly registryPath: string
  readonly loaderAvailable: boolean
  readonly rows: readonly HarnessRowState[]
  readonly activeRowNames: readonly string[]
  readonly activeModules: readonly string[]
  readonly missingRowNames: readonly string[]
  readonly modules: readonly HarnessModule[]
}

export interface SelfCheckItem {
  readonly name: string
  readonly ok: boolean
  readonly detail: string
}

export interface SelfCheck {
  readonly ok: boolean
  readonly items: readonly SelfCheckItem[]
}

export interface HarnessKernel {
  readonly package: string
  readonly registryPath: string
  readonly rows: readonly { readonly id: string; readonly name: string; readonly moduleId: string | null }[]
  readonly modules: readonly HarnessModule[]
  getRegistry: () => HarnessRegistry
  getActiveModules: () => readonly string[]
  /** 根行 tracer 服务（没接上时为 `undefined`；模块行按 `ctx.get('harness').tracer` 取）。 */
  readonly tracer: TracerService | undefined
  /**
   * 自检注册表：内核自检 + 各模块登记的自检 + 未登记模块的 skipped 占位。
   * 匿名诊断路由与 `harness_diagnostics` 工具都用它。
   */
  readonly selfChecks: SelfCheckRegistry
  /** 模块行登记自己的自检；返回注销函数（行里交给 `ctx.effect`）。 */
  registerSelfCheck: (contributor: SelfCheckContributor) => () => void
  /** 内核三条同步自检（M1 兼容面，保留原形状）。 */
  selfCheck: () => SelfCheck
}

export interface CreateKernelOptions {
  /** 根行租来的 tracer 服务（`acquireTracer().service`）；不给就是没埋点。 */
  readonly tracer?: TracerService | undefined
}

/** Cordis FiberState 的数值 → 名字（@deepseek-ai/cordis：ACTIVE = 2）。 */
const FIBER_STATE_NAMES = ['PENDING', 'LOADING', 'ACTIVE', 'FAILED', 'DISPOSED', 'UNLOADING'] as const

function fiberStateLabel(state: unknown): string {
  if (typeof state !== 'number' || !Number.isInteger(state)) return 'NO_FIBER'
  return FIBER_STATE_NAMES[state] ?? `STATE_${String(state)}`
}

function readLoaderEntries(loader: unknown): LoaderEntryLike[] | null {
  if (loader === null || loader === undefined) return null
  if (typeof (loader as LoaderLike).entries !== 'function') return null
  try {
    return Array.from((loader as LoaderLike).entries())
  } catch {
    return null
  }
}

const ROWS = [
  { id: ROOT_ROW.id, name: ROOT_ROW.name, moduleId: null },
  ...HOST_ROWS.map((row) => ({ id: row.rowId, name: row.rowName, moduleId: row.moduleId })),
] as const

/** 创建最小内核。传入 ctx 只用来读 loader；不缓存结果，每次请求都读实时状态。 */
export function createKernel(ctx: KernelCtxLike, options: CreateKernelOptions = {}): HarnessKernel {
  const tracer = options.tracer
  function getRegistry(): HarnessRegistry {
    const entries = readLoaderEntries(ctx.get('loader'))
    const loaderAvailable = entries !== null
    const byName = new Map<string, LoaderEntryLike>()
    for (const entry of entries ?? []) {
      const name = entry?.options?.name
      if (typeof name === 'string') byName.set(name, entry)
    }

    const rows: HarnessRowState[] = ROWS.map((row) => {
      const entry = byName.get(row.name)
      const present = entry !== undefined
      const disabled = entry?.disabled === true
      const fiberState = fiberStateLabel(entry?.fiber?.state)
      return {
        id: row.id,
        name: row.name,
        moduleId: row.moduleId,
        present,
        disabled,
        fiberState,
        active: present && !disabled && fiberState === 'ACTIVE',
      }
    })

    const activeRowNames = rows.filter((row) => row.active).map((row) => row.name)
    const activeSet = new Set(activeRowNames)
    // 模块的**第一行（根行）**是模块级开关（与 libs/kernel 的 getActiveModules 口径一致）：
    // 关掉 harness-shell 整个 shell 模块不活跃（设计系统页消失）；关掉 harness-leftpanel
    // 只是左侧面板那部分不生效，模块仍活跃。
    const activeModules = MODULES.filter((module) => activeSet.has(module.rowNames[0] ?? '')).map(
      (module) => module.id,
    )
    const missingRowNames = rows.filter((row) => !row.present).map((row) => row.name)

    return {
      package: PACKAGE_NAME,
      rootRow: { id: ROOT_ROW.id, name: ROOT_ROW.name },
      registryPath: REGISTRY_PATH,
      loaderAvailable,
      rows,
      activeRowNames,
      activeModules,
      missingRowNames,
      modules: MODULES,
    }
  }

  /** 内核三条同步自检（loader / 根行 / 模块清单）。 */
  function kernelItems(): SelfCheckResult {
    const registry = getRegistry()
    return selfCheckOf([
      registry.loaderAvailable
        ? okItem('loader', 'loader.entries() 可读')
        : failItem('loader', '读不到 loader 服务'),
      registry.activeRowNames.includes(ROOT_ROW.name)
        ? okItem('root-row', '根行 ACTIVE')
        : failItem('root-row', '根行不在活跃行里'),
      okItem(
        'modules',
        `共 ${String(MODULES.length)} 个模块；活跃 ${String(registry.activeModules.length)} 个（${registry.activeModules.join(', ') || '无'}）`,
      ),
    ])
  }

  const kernelChecks: SelfCheckContributor[] = [
    { id: 'kernel', name: '内核', check: kernelItems },
    tracer === undefined
      ? {
          id: 'tracing',
          name: '埋点',
          check: () => selfCheckOf([skipItem('tracer', 'skipped：根行没有 tracer 服务（埋点没接上）')]),
        }
      : { id: 'tracing', name: '埋点', check: createTracingSelfCheck(tracer) },
  ]
  const selfChecks = createHarnessSelfChecks({
    kernelChecks,
    modules: MODULES.map((module) => ({
      id: module.id,
      name: module.name,
      rowName: module.rowNames[0] ?? `dsh-harness/${module.id}`,
    })),
  })

  return {
    package: PACKAGE_NAME,
    registryPath: REGISTRY_PATH,
    rows: ROWS,
    modules: MODULES,
    getRegistry,
    getActiveModules: () => getRegistry().activeModules,
    tracer,
    selfChecks,
    registerSelfCheck: (contributor: SelfCheckContributor) => selfChecks.register(contributor),
    selfCheck: (): SelfCheck => {
      const result = kernelItems()
      return { ok: result.items.every((item) => item.ok), items: result.items }
    },
  }
}
