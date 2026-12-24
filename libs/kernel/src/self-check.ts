/**
 * 自检接口：每个模块实现一个 `selfCheck()`，kernel 汇总成一个诊断入口
 * （`diagnostics.ts` 的 `GET /api/harness/diagnostics`，宿主路由 + 浏览器可读）。
 *
 * 形状是任务书定死的：`{ ok, items: [{ name, ok, detail }] }`。这里只做三件事：
 * 校验形状（模块写的自检不能把诊断入口带崩）、按模块汇总、给单条结果两个小构造器。
 *
 * 一个自检抛错 / 卡住不算「诊断入口坏了」：那个模块记 `ok: false` 并带上错误文本，
 * 其它模块照常汇总（诊断最怕的就是「一坏全瞎」）。
 */
import { messageOf } from './http-types.ts'

/**
 * 单条自检结果。`name` 是条目名（不带模块前缀），`detail` 给人看的一句话。
 *
 * `skipped` 是「这一项这次不适用」（行没启用 / 模块没接线），**既不算过也不算失败**：
 * 诊断里明说 skipped，而不是混进 `ok: true` 里冒充「查过了」。
 */
export interface SelfCheckItem {
  readonly name: string
  readonly ok: boolean
  readonly detail: string
  readonly skipped?: boolean | undefined
}

/** 一个模块的自检返回值（任务书形状）。 */
export interface SelfCheckResult {
  readonly ok: boolean
  readonly items: readonly SelfCheckItem[]
}

/** 自检函数：可以同步也可以异步。 */
export type SelfCheck = () => SelfCheckResult | Promise<SelfCheckResult>

/** 一个模块登记进来的自检。`id` 是模块 id（与注册表里的模块 id 一致）。 */
export interface SelfCheckContributor {
  readonly id: string
  readonly name?: string | undefined
  readonly check: SelfCheck
}

export interface SelfCheckModuleResult {
  readonly id: string
  readonly name: string
  readonly ok: boolean
  readonly items: readonly SelfCheckItem[]
  /** 自检本身抛错 / 超时 / 形状不合法时的说明（此时 `items` 是空数组）。 */
  readonly error?: string | undefined
}

export interface SelfCheckFailure {
  readonly module: string
  readonly name: string
  readonly detail: string
}

export interface SelfCheckReport {
  readonly ok: boolean
  readonly generatedAt: string
  readonly modules: readonly SelfCheckModuleResult[]
  /** 所有失败条目的扁平列表（`ok === false` 时非空）。 */
  readonly failures: readonly SelfCheckFailure[]
}

export interface SelfCheckRegistry {
  /** 登记一个模块自检；返回注销函数（幂等）。同一 id 重复登记会覆盖。 */
  register(contributor: SelfCheckContributor): () => void
  ids(): readonly string[]
  /** 跑全部自检并汇总。`timeoutMillis` 是单个模块的超时（默认 2000ms）。 */
  run(options?: { readonly timeoutMillis?: number | undefined }): Promise<SelfCheckReport>
}

/** 单条通过。 */
export function okItem(name: string, detail: string): SelfCheckItem {
  return { name, ok: true, detail }
}

/** 单条失败。 */
export function failItem(name: string, detail: string): SelfCheckItem {
  return { name, ok: false, detail }
}

/** 单条跳过（这次不适用：行未启用 / 模块没接线）。 */
export function skipItem(name: string, detail: string): SelfCheckItem {
  return { name, ok: true, detail, skipped: true }
}

/** 按布尔值造一条。 */
export function item(name: string, ok: boolean, detail: string): SelfCheckItem {
  return { name, ok, detail }
}

/**
 * 一个自检结果的 ok：至少有一条条目，且**所有非 skipped 条目**都 ok。
 * 空条目仍算失败（避免「什么都没查也算过」）；全 skipped 算通过（没有适用项 = 没有失败）。
 */
function resultOk(items: readonly SelfCheckItem[]): boolean {
  if (items.length === 0) return false
  return items.every((entry) => entry.skipped === true || entry.ok === true)
}

/** 由若干条目组成一个自检（`ok` = 全部条目都 ok；空条目视为失败，避免「什么都没查也算过」）。 */
export function selfCheckOf(items: readonly SelfCheckItem[]): SelfCheckResult {
  return { ok: resultOk(items), items: items.map(normalizeItem) }
}

function normalizeItem(raw: unknown, index: number): SelfCheckItem {
  if (raw === null || typeof raw !== 'object') {
    return failItem(`item-${String(index)}`, `自检条目形状不合法：${String(raw)}`)
  }
  const entry = raw as Partial<SelfCheckItem>
  const name = typeof entry.name === 'string' && entry.name.trim() !== '' ? entry.name : `item-${String(index)}`
  const detail = typeof entry.detail === 'string' ? entry.detail : String(entry.detail ?? '')
  return { name, ok: entry.ok === true, detail, ...(entry.skipped === true ? { skipped: true } : {}) }
}

/** 校验一个自检返回值；形状不对就抛错（由 `run()` 记成该模块的 `error`）。 */
export function normalizeSelfCheckResult(raw: unknown): SelfCheckResult {
  if (raw === null || typeof raw !== 'object') {
    throw new TypeError(`kernel: selfCheck() must return an object, got ${String(raw)}`)
  }
  const result = raw as Partial<SelfCheckResult>
  if (!Array.isArray(result.items)) {
    throw new TypeError('kernel: selfCheck() result must have an items array')
  }
  const items = result.items.map((entry, index) => normalizeItem(entry, index))
  const ok = resultOk(items)
  return { ok, items }
}

function withTimeout<T>(promise: Promise<T>, timeoutMillis: number, label: string): Promise<T> {
  if (!(timeoutMillis > 0)) return promise
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`kernel: ${label} 超过 ${String(timeoutMillis)}ms 没有返回`))
    }, timeoutMillis)
    // 刻意**不** `unref()`：独立检查 F10 实测，纯脚本里只有一条卡住的自检时，unref 的定时器
    // 不拖住事件循环，Node 会以 13 直接退出，拿不到「超时」这个结果。定时器在 settle 时会被
    // clearTimeout，所以它最多多活 `timeoutMillis`（默认 2s）。
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error instanceof Error ? error : new Error(String(error)))
      },
    )
  })
}

/**
 * 建自检注册表。模块在各自的 `apply()` 里 `register({ id, name, check })`，
 * 注销函数交给 `ctx.effect`（行停掉时自检条目跟着消失，诊断里不留幽灵模块）。
 */
export function createSelfCheckRegistry(initial: readonly SelfCheckContributor[] = []): SelfCheckRegistry {
  const contributors = new Map<string, SelfCheckContributor>()
  for (const contributor of initial) {
    const valid = assertContributor(contributor)
    contributors.set(valid.id, valid)
  }

  function register(contributor: SelfCheckContributor): () => void {
    const valid = assertContributor(contributor)
    contributors.set(valid.id, valid)
    return (): void => {
      if (contributors.get(valid.id) === valid) contributors.delete(valid.id)
    }
  }

  return {
    register,
    ids: (): readonly string[] => Array.from(contributors.keys()),
    run: async (options: { readonly timeoutMillis?: number | undefined } = {}): Promise<SelfCheckReport> => {
      const timeoutMillis = options.timeoutMillis ?? 2000
      const modules: SelfCheckModuleResult[] = []
      const failures: SelfCheckFailure[] = []
      const entries = Array.from(contributors.values())
      const results = await Promise.all(
        entries.map(async (contributor): Promise<SelfCheckModuleResult> => {
          const name = contributor.name ?? contributor.id
          try {
            const raw = await withTimeout(
              Promise.resolve().then(() => contributor.check()),
              timeoutMillis,
              `自检 ${contributor.id}`,
            )
            const result = normalizeSelfCheckResult(raw)
            return { id: contributor.id, name, ok: result.ok, items: result.items }
          } catch (error) {
            return { id: contributor.id, name, ok: false, items: [], error: messageOf(error) }
          }
        }),
      )
      for (const result of results) {
        modules.push(result)
        if (result.ok) continue
        if (result.error !== undefined) {
          failures.push({ module: result.id, name: 'selfCheck', detail: result.error })
          continue
        }
        const failing = result.items.filter((entry) => entry.skipped !== true && !entry.ok)
        for (const entry of failing) {
          if (entry.ok) continue
          failures.push({ module: result.id, name: entry.name, detail: entry.detail })
        }
        // 没过但一条失败条目都没有（例如空 items）：也得说清楚是谁的问题，
        // 否则 `ok: false` 配一个空 failures 会让人以为「什么都没查」= 通过。
        if (failing.length === 0) {
          failures.push({ module: result.id, name: 'selfCheck', detail: '自检没有给出任何条目（空自检不算通过）' })
        }
      }
      return {
        ok: failures.length === 0 && modules.length > 0,
        generatedAt: new Date().toISOString(),
        modules,
        failures,
      }
    },
  }
}

function assertContributor(contributor: SelfCheckContributor): SelfCheckContributor {
  if (contributor === null || typeof contributor !== 'object') {
    throw new TypeError('kernel: selfCheck contributor must be an object')
  }
  const id = String(contributor.id ?? '').trim()
  if (id === '') throw new TypeError('kernel: selfCheck contributor needs a non-empty id')
  if (typeof contributor.check !== 'function') {
    throw new TypeError(`kernel: selfCheck contributor "${id}" needs a check() function`)
  }
  return contributor
}

/** 根行 `harness` 服务上「登记模块自检」的最小面（`HarnessKernel.registerSelfCheck`）。 */
export interface SelfCheckHostService {
  readonly registerSelfCheck?: ((contributor: SelfCheckContributor) => () => void) | undefined
}

/** 模块行拿得到的 ctx 最小面（cordis ctx 或测试桩）。 */
export interface SelfCheckHostCtx {
  get?(name: string): unknown
  inject?(dependencies: readonly string[], run: (scope: SelfCheckHostCtx) => unknown): unknown
}

function registerOnHost(
  host: SelfCheckHostCtx | undefined,
  contributor: SelfCheckContributor,
): (() => void) | undefined {
  let service: SelfCheckHostService | undefined
  try {
    service = host?.get?.('harness') as SelfCheckHostService | undefined
  } catch {
    return undefined
  }
  if (service === undefined || service === null || typeof service.registerSelfCheck !== 'function') return undefined
  try {
    const dispose = service.registerSelfCheck(contributor)
    return typeof dispose === 'function' ? dispose : () => {}
  } catch {
    return undefined
  }
}

/**
 * 模块行把自己的自检登记进根行 kernel 服务（`ctx.get('harness').registerSelfCheck`），
 * 返回注销函数（交给 `ctx.effect`，行停掉时自检条目跟着消失）。
 *
 * 根行还没提供 `harness` 时：ctx 有 `inject` 就等 `harness` 服务就绪再登记；
 * 没有（测试桩 / 老宿主）就静默跳过——**自检登记失败不许把模块本身带崩**。
 */
export function registerHarnessSelfCheck(
  ctx: SelfCheckHostCtx | undefined,
  contributor: SelfCheckContributor,
): () => void {
  const valid = assertContributor(contributor)
  const direct = registerOnHost(ctx, valid)
  if (direct !== undefined) return direct
  let dispose: (() => void) | undefined
  if (typeof ctx?.inject === 'function') {
    try {
      ctx.inject(['harness'], (scope) => {
        const found = registerOnHost(scope ?? ctx, valid)
        if (found !== undefined) dispose = found
      })
    } catch {
      /* 宿主不认 harness 服务：跳过自检登记，模块本身照常工作 */
    }
  }
  return () => {
    if (dispose !== undefined) {
      dispose()
      dispose = undefined
    }
  }
}
