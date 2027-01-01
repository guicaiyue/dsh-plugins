/**
 * Archify 内部执行组合的按需挂载（不进全局 `agentPresets` 花名册）。
 *
 * 与上游 `AgentPresetRegistry` 完全同构的两步，但绕开它的 `definitions` 花名册：
 *   1. 为每份内部组合建立一个**常驻作用域**（`dsh-scope` 的 `createScope`），把插件行
 *      用宿主 `EntryTree` 挂在这个作用域的 context 上（独立 skill realm、工具与 persona 都在这一层）；
 *   2. 在会话 `setup(agentCtx)` 里用 `bindScopeParent(scopeOf(agentCtx), generationKey)` 把会话的
 *      作用域链到该常驻作用域下面——这样 `tools.restrict` 才能把父层继承来的工具收进白名单。
 *
 * `dsh-scope` 通过宿主 `loader.internal.import`（与 `EntryTree.import` 同一通道）加载，
 * 保证 `kScope` / `scopeParents` 与宿主运行时是同一份模块实例。
 */
import { serviceOf, type HostContext } from './context.js'
import type { PresetDefinition } from './preset-types.js'

interface DshScopeApi {
  createScope: (ctx: unknown, key: object) => { ctx: unknown; dispose: () => Promise<void> }
  bindScopeParent: (key: object, parent: object) => unknown
  scopeOf: (ctx: unknown) => object | undefined
  scopeChainOf: (key: object | undefined) => object[]
}

interface EntryTreeLike {
  commit: (change: unknown) => void
  root: { update: (rows: unknown[]) => Promise<unknown>; stop: () => void }
  await?: () => Promise<void>
}

type EntryTreeConstructor = new (ctx: unknown) => EntryTreeLike

interface InternalGeneration {
  key: object
  tree: EntryTreeLike
  dispose: () => Promise<void>
}

/** preset id -> 常驻内部组合（宿主卸载时统一释放；挂载失败不缓存坏结果）。 */
const generations = new Map<string, Promise<InternalGeneration>>()
const internalGenerationKeys = new Set<object>()
const internalContexts = new WeakSet<object>()
let scopeApiPromise: Promise<DshScopeApi> | undefined

function readBaseUrl(ctx: HostContext): string | undefined {
  try {
    const value = Reflect.get(ctx as object, 'baseUrl')
    return typeof value === 'string' && value !== '' ? value : undefined
  } catch {
    return undefined
  }
}

/** 从宿主 Loader 实例的原型链找 `EntryTree` 构造器（`Loader` 直接继承 `EntryTree`）。 */
export function resolveEntryTreeConstructor(loader: unknown): EntryTreeConstructor | undefined {
  if (loader === null || (typeof loader !== 'object' && typeof loader !== 'function')) return undefined
  let proto: object | null = Object.getPrototypeOf(loader) as object | null
  for (let hop = 0; proto !== null && hop < 8; hop += 1) {
    const ctor = (proto as { constructor?: unknown }).constructor
    if (typeof ctor === 'function' && ctor.name === 'EntryTree') return ctor as EntryTreeConstructor
    proto = Object.getPrototypeOf(proto) as object | null
  }
  return undefined
}

function readLoader(hostCtx: HostContext): {
  loader: unknown
  EntryTree: EntryTreeConstructor | undefined
  internalImport?: (name: string, parent: string, opts: Record<string, never>) => Promise<unknown>
} {
  let loader: unknown
  try {
    loader = serviceOf<unknown>(hostCtx, 'loader') ?? (hostCtx as { loader?: unknown }).loader
  } catch {
    loader = undefined
  }
  const internal = (loader as { internal?: { import?: unknown } } | undefined)?.internal
  const importFn = internal && typeof internal.import === 'function' ? internal.import.bind(internal) : undefined
  return {
    loader,
    EntryTree: resolveEntryTreeConstructor(loader),
    ...(importFn !== undefined ? { internalImport: importFn as NonNullable<ReturnType<typeof readLoader>['internalImport']> } : {}),
  }
}

async function loadScopeApi(hostCtx: HostContext): Promise<DshScopeApi> {
  if (scopeApiPromise !== undefined) return scopeApiPromise
  const pending = (async (): Promise<DshScopeApi> => {
    const { internalImport } = readLoader(hostCtx)
    if (internalImport === undefined) {
      throw new Error('宿主 Loader.internal.import 不可用，无法加载 dsh-scope 内部组合作用域')
    }
    const mod = (await internalImport('@deepseek-ai/dsh-scope', readBaseUrl(hostCtx) ?? '', {})) as Partial<DshScopeApi>
    if (
      typeof mod?.createScope !== 'function' ||
      typeof mod.bindScopeParent !== 'function' ||
      typeof mod.scopeOf !== 'function' ||
      typeof mod.scopeChainOf !== 'function'
    ) {
      throw new Error('宿主 @deepseek-ai/dsh-scope 导出形状不符，无法挂载内部组合')
    }
    return mod as DshScopeApi
  })()
  scopeApiPromise = pending.catch((err: unknown) => {
    scopeApiPromise = undefined
    throw err
  })
  return scopeApiPromise
}

function buildGeneration(hostCtx: HostContext, definition: PresetDefinition): Promise<InternalGeneration> {
  // EntryGroup 内部直接读 this.ctx.loader（Cordis 要求 inject 授权），
  // 因此在 hostCtx.inject(['loader']) 的子上下文里建常驻作用域，生命周期随宿主行释放。
  return new Promise<InternalGeneration>((resolve, reject) => {
    try {
      hostCtx.inject(["loader"], (scoped) => {
        void (async (): Promise<InternalGeneration> => {
          const scopeApi = await loadScopeApi(hostCtx)
          const { EntryTree } = readLoader(scoped)
          if (EntryTree === undefined) throw new Error("宿主 Loader EntryTree 不可用，无法挂载 Archify 内部组合")
          const baseUrl = readBaseUrl(hostCtx)
          const key = {}
          const scope = scopeApi.createScope(scoped, key)
          const scopeCtx = (scope.ctx as { extend?: (o: Record<string, unknown>) => unknown }).extend !== undefined
            ? (scope.ctx as { extend: (o: Record<string, unknown>) => unknown }).extend(baseUrl !== undefined ? { baseUrl } : {})
            : scope.ctx

          // 与上游 PresetTree 一致：还原 owner entry 的 subtree 与 subgroup，commit 置空不写 Loader 根树。
          let entryOwner: Record<string, unknown> | undefined
          let hadSubtree = false
          let prevSubtree: unknown
          let hadSubgroup = false
          let prevSubgroup: unknown
          try {
            entryOwner = (scopeCtx as { fiber?: { entry?: Record<string, unknown> } }).fiber?.entry
            hadSubtree = entryOwner !== undefined && "subtree" in entryOwner
            prevSubtree = entryOwner?.subtree
            hadSubgroup = entryOwner !== undefined && "subgroup" in entryOwner
            prevSubgroup = entryOwner?.subgroup
          } catch {
            entryOwner = undefined
          }

          let tree: EntryTreeLike
          try {
            tree = new EntryTree(scopeCtx)
          } catch (error) {
            await scope.dispose().catch(() => undefined)
            throw error
          } finally {
            if (entryOwner !== undefined) {
              try {
                if (hadSubtree) entryOwner.subtree = prevSubtree
                else delete entryOwner.subtree
                if (hadSubgroup) entryOwner.subgroup = prevSubgroup
                else delete entryOwner.subgroup
              } catch {
                // 属性不可写时仍由 dispose 清理插件树
              }
            }
          }
          tree.commit = () => {}

          const failures: string[] = []
          // 逐行 create：EntryGroup.update 会把单行的校验失败吞进 logger 并删出 store，逐行 create 才能拿到真错误。
          for (const row of structuredClone(definition.plugins) as { id?: string; name?: string }[]) {
            try {
              await (tree.root as unknown as { create: (row: unknown) => Promise<unknown> }).create(row)
            } catch (error) {
              failures.push(`${row.id ?? row.name ?? "row"}: ${error instanceof Error ? error.message : String(error)}`)
            }
          }
          if (typeof tree.await === "function") await tree.await()
          // 与上游 auditRows 同口径：检查已建 entry 的 fiber 激活失败与等待缺失服务。
          const entries = tree as unknown as { entries?: () => Iterable<{ options: { id?: string; name?: string }; disabled?: boolean; fiber?: { await: () => Promise<unknown>; inject?: Record<string, unknown>; ctx: { get: (n: string) => unknown } } }> }
          for (const entry of entries.entries?.() ?? []) {
            if (entry.disabled === true) continue
            const label = `${entry.options.id ?? ""} (${entry.options.name ?? ""})`
            if (entry.fiber === undefined) { failures.push(`${label}: never started`); continue }
            try { await entry.fiber.await() } catch (error) { failures.push(`${label}: ${error instanceof Error ? error.message : String(error)}`); continue }
            const missing = Object.keys(entry.fiber.inject ?? {}).filter((name) => entry.fiber!.ctx.get(name) === undefined)
            if (missing.length > 0) failures.push(`${label}: waiting for ${missing.join(", ")}`)
          }

          if (failures.length > 0) {
            try { tree.root.stop() } catch { /* ignore */ }
            await scope.dispose().catch(() => undefined)
            throw new Error(`内部组合 ${definition.id} 插件行挂载失败：\n${failures.join("\n")}`)
          }

          internalGenerationKeys.add(key)
          return {
            key,
            tree,
            dispose: async () => {
              internalGenerationKeys.delete(key)
              try { tree.root.stop() } catch { /* ignore */ }
              await scope.dispose().catch(() => undefined)
            },
          }
        })().then(resolve, reject)
      })
    } catch (error) {
      reject(error)
    }
  })
}

function ensureGeneration(hostCtx: HostContext, definition: PresetDefinition): Promise<InternalGeneration> {
  const cacheKey = `${definition.id}\u0000${definition.order}`
  const cached = generations.get(cacheKey)
  if (cached !== undefined) return cached
  const created = buildGeneration(hostCtx, definition)
  generations.set(cacheKey, created)
  void created.catch(() => {
    if (generations.get(cacheKey) === created) generations.delete(cacheKey)
  })
  return created
}

/** 宿主行卸载时释放全部内部常驻组合（供 `presets.ts` 挂在 effect 清理里）。 */
export async function disposeInternalGenerations(): Promise<void> {
  const all = [...generations.values()]
  generations.clear()
  scopeApiPromise = undefined
  activeScopeApi = undefined
  const settled = await Promise.all(all.map((item) => item.catch(() => undefined)))
  for (const generation of settled) {
    if (generation !== undefined) await generation.dispose()
  }
}

/** 标记一个上下文属于 Archify 内部组合（测试或附加标记用；正常路径按作用域链识别）。 */
export function markInternalArchifyContext(ctx: unknown): void {
  if (ctx !== null && (typeof ctx === 'object' || typeof ctx === 'function')) {
    internalContexts.add(ctx as object)
  }
}

/** 判断 `agent.ctx` 是否挂在 Archify 内部组合下：先看标记，再沿 `dsh-scope` 父作用域链查 generation。 */
export function isInternalArchifyContext(ctx: unknown, scopeApi?: DshScopeApi): boolean {
  let current: unknown = ctx
  for (let hop = 0; current !== null && current !== undefined && hop < 5; hop += 1) {
    if ((typeof current === 'object' || typeof current === 'function') && internalContexts.has(current as object)) {
      return true
    }
    try {
      current = Object.getPrototypeOf(current)
    } catch {
      break
    }
  }
  if (scopeApi !== undefined && ctx !== null && ctx !== undefined) {
    try {
      const chain = scopeApi.scopeChainOf(scopeApi.scopeOf(ctx))
      return chain.some((key) => internalGenerationKeys.has(key))
    } catch {
      return false
    }
  }
  return false
}

/**
 * 在会话 `setup` 中把 `agentCtx` 的作用域绑定到 `definition` 的常驻内部组合下。
 * 失败向上抛（Runner fail-closed，绝不投 prompt 给无组合/未收紧的会话）。
 */
export async function mountInternalComposition(
  hostCtx: HostContext,
  agentCtx: unknown,
  definition: PresetDefinition,
): Promise<void> {
  if (agentCtx === undefined || agentCtx === null) {
    throw new Error(`内部组合 ${definition.id} 挂载失败：会话上下文为空`)
  }
  const scopeApi = await loadScopeApi(hostCtx)
  const generation = await ensureGeneration(hostCtx, definition)
  const scopeKey = scopeApi.scopeOf(agentCtx)
  if (scopeKey === undefined) {
    throw new Error(`内部组合 ${definition.id} 挂载失败：会话上下文没有作用域键`)
  }
  scopeApi.bindScopeParent(scopeKey, generation.key)
  markInternalArchifyContext(agentCtx)
  // 上下文过滤回调在运行期用同一个 scopeApi 查作用域链，确保 extend/包装后的 agent.ctx 也能命中。
  bindScopeApiForLimits(scopeApi)
}

let activeScopeApi: DshScopeApi | undefined
function bindScopeApiForLimits(api: DshScopeApi): void {
  activeScopeApi = api
}

/** `presets.ts` 的上下文过滤回调用：无需重新 import 即可按作用域链判定。 */
export function internalContextLimitsMatch(ctx: unknown): boolean {
  return isInternalArchifyContext(ctx, activeScopeApi)
}
