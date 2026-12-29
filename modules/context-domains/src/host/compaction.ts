/**
 * 上下文压缩阈值（compaction-basic 的压力线）的运行期接管。
 *
 * 为什么不是「改配置」：compaction-basic 的 config 在装载时被 deepFreeze，而且它挂在
 * preset（@deepseek-ai/dsh-agent-preset）的 isolate 组里 —— profile 的 cordis.patch.yml
 * 只能按 id 命中顶层/group 节点，够不到 preset 内部子节点。所以静态改阈值只有两条路：
 * 改 preset 文件（要重启）或该脚本（要重启）。
 *
 * 真正决定「压不压」的是 resolveCompactSpec() 算出的 thresholdTokens，两套公式（换算在
 * compaction-policy.ts）：
 *   0.3.0（legacy）：threshold = floor(min(window * ratio, window - reservedOutput - headroomTokens))
 *   0.4.0（modern）：threshold = floor(min(window * ratio, window - headroomTokens))
 * modern 还要求摘要输出空间 fittedOutputCap(maxTokens, window, threshold) >= minSummaryTokens，
 * 否则抛 TargetPressureConfigError；retainTokens 也只在 retainTail: true 时生效。
 * 判定是 `measurement.totalTokens >= thresholdTokens` 就压。于是给每个 (provider, model)
 * 造一条精确的 modelPolicies 覆盖：thresholdRatio = 1，headroomTokens = (window - reservedOutput)
 * - budget（legacy）或 window - budget（modern，另带 retainTail: true 与摘要上限），解出来
 * 就是 min(window, budget) —— 阈值钉死在预算上；预算超过该套公式允许的最大值就钳到最大值
 * （status() 用同一个纯函数报实际阈值并标 clamped）。modelPolicies 在每次 compactPressure
 * 里现查（resolveTargetPolicy），所以运行期重写 engine.config 立刻生效：不重启 dsh、不动
 * preset 文件、不依赖模型。
 *
 * 预算存在自身 state.json（用户数据，不是部署配置），counter 在会话顶栏最右边。
 */
import type { StoreDocument } from './store.ts'
import {
  DEFAULT_SCHEME,
  detectCompactionScheme,
  planCompactionPolicy,
  schemeForVersion,
  type CompactionPlan,
  type CompactionPolicy,
  type CompactionScheme,
} from './compaction-policy.ts'
import { hostPackageVersion } from './host-packages.ts'
import { loggerOf, serviceOf, type HostCtx, type LoggerLike } from './types.ts'

export const MIN_TOKENS = 200_000
export const MAX_TOKENS = 10_000_000
export const STEP_TOKENS = 100_000
export const DEFAULT_TOKENS = 500_000
/** 决定阈值公式的包：形状探测认不出时按它的版本判断。 */
const COMPACTION_PACKAGE = '@deepseek-ai/dsh-compaction-basic'
/** 引擎扫描周期：preset 是懒挂载的，新会话选到新 preset 时才会出现新引擎。 */
const SCAN_INTERVAL_MS = 4000
/** cordis fiber 的「已激活」状态值（与 cordis 内部 _getImpl(strict) 同一判据）。 */
const FIBER_ACTIVE = 2

/** 收进 [20 万, 1000 万]，并按千位取整（UI 只以 10 万为步进）。 */
export function clampBudgetTokens(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_TOKENS
  const rounded = Math.round(value / 1000) * 1000
  return Math.min(MAX_TOKENS, Math.max(MIN_TOKENS, rounded))
}

/** 文档里的预算；没写过就是默认值（不静默关掉接管）。 */
export function budgetOf(doc: StoreDocument | undefined): number {
  const raw = doc?.compaction?.budgetTokens
  return typeof raw === 'number' && Number.isFinite(raw) ? clampBudgetTokens(raw) : DEFAULT_TOKENS
}

function keyOf(provider: string, model: string): string {
  return `${provider}\u0000${model}`
}

/** 引擎的 config：只要几个字段，其余原样透传（deepFrozen 的只读参照）。 */
interface CompactionConfig {
  readonly modelPolicies?: ReadonlyArray<CompactionPolicy>
  readonly [key: string]: unknown
}

/** 一个活着的 compaction 引擎（`compactPressure` 是三处调用的入口）。 */
export interface CompactionEngine {
  config?: unknown
  compactPressure?: (
    agent: unknown,
    header: unknown,
    signal: unknown,
    requireBelowThreshold: unknown,
  ) => Promise<unknown>
}

interface TargetEntry {
  window?: number
  reserved?: number
  error?: string
  at?: number
}

/** 接管前的原生 config 与按它的形状认出的公式套别。 */
interface PatchedEngine {
  readonly base: CompactionConfig
  readonly scheme: CompactionScheme
}

export interface CompactionTargetStatus {
  readonly provider: string
  readonly model: string
  readonly contextWindow: number
  readonly reservedTokens: number
  readonly thresholdTokens: number
  readonly clamped: boolean
}

export interface CompactionDegraded {
  readonly provider?: string | undefined
  readonly model?: string | undefined
  readonly reason: string
}

export interface CompactionStatus {
  readonly budgetTokens: number
  readonly tokens: number
  readonly stepTokens: number
  readonly minTokens: number
  readonly maxTokens: number
  readonly scheme: CompactionScheme
  readonly engines: number
  readonly targets: CompactionTargetStatus[]
  readonly degraded: CompactionDegraded[]
}

export interface CompactionBudget {
  status(): CompactionStatus
  refresh(): CompactionStatus
  /** 会话起来就重扫一次：新 preset 的引擎是随会话挂载的。 */
  kick(): void
  /** 装上定时扫描；返回 disposer（还回原生 config + 清定时器）。 */
  start(): () => void
}

interface LlmServiceLike {
  resolveModelInfo(provider: string, model: string): Promise<{
    context?: { readonly contextWindow?: unknown } | undefined
    defaultMaxTokens?: unknown
  }>
}

export function createCompactionBudget({
  ctx,
  store,
  logger,
}: {
  readonly ctx: HostCtx
  readonly store: { document(): StoreDocument }
  readonly logger?: LoggerLike | undefined
}): CompactionBudget {
  const log = loggerOf(logger)

  /** engine -> 接管前的原生 config（deepFrozen，只读参照）与该用的公式。 */
  const patched = new Map<CompactionEngine, PatchedEngine>()
  /** "provider\0model" -> {window, reserved} | {error} */
  const targets = new Map<string, TargetEntry>()
  /** engine -> 上次写进去的签名（预算 + policy 表没变就不重写，避免每 4s 换一次 config 对象） */
  const signatures = new WeakMap<CompactionEngine, string>()
  /** 最近一次从引擎上认出的公式；引擎都下线后 status() 仍按它报数。 */
  let lastScheme: CompactionScheme | undefined
  let timer: ReturnType<typeof setInterval> | undefined

  const llm = (): LlmServiceLike | undefined => serviceOf<LlmServiceLike>(ctx, 'llm')

  /** 形状认不出时才按宿主装的包版本兜底；都认不出按 modern（见 DEFAULT_SCHEME）。 */
  function schemeFromPackage(): CompactionScheme {
    try {
      return schemeForVersion(hostPackageVersion(ctx, COMPACTION_PACKAGE)) ?? DEFAULT_SCHEME
    } catch {
      return DEFAULT_SCHEME
    }
  }

  /**
   * 选公式：先看引擎解析过的 config 形状（0.4 多了 retainTail/minSummaryTokens，0.3 有
   * compactionRetries），形状认不出才看包版本；不传 base 时沿用最近认出的那个。
   */
  function schemeOf(base?: CompactionConfig): CompactionScheme {
    return (base === undefined ? lastScheme : detectCompactionScheme(base)) ?? schemeFromPackage()
  }

  /** 服务表里所有活着的 compaction 引擎（跨 isolate realm，所以按符号扫 store）。 */
  function liveEngines(): Set<CompactionEngine> {
    const bag = ctx.reflect?.store
    const live = new Set<CompactionEngine>()
    if (bag === undefined || bag === null) return live
    for (const key of Object.getOwnPropertySymbols(bag)) {
      const impl = bag[key] as
        | {
            readonly name?: string
            readonly ctx?: { readonly fiber?: { readonly state?: number } }
            readonly value?: unknown
          }
        | undefined
      if (impl === undefined || impl.name !== 'compaction') continue
      if (impl.ctx?.fiber?.state !== FIBER_ACTIVE) continue
      const value = impl.value
      if (value === undefined || typeof (value as CompactionEngine).compactPressure !== 'function') continue
      live.add(value as CompactionEngine)
    }
    return live
  }

  /** 把预算翻译成该模型的一条精确 policy 与预期阈值（apply 与 status 共用，不各算一遍）。 */
  function planFor(key: string, entry: TargetEntry, budget: number, scheme: CompactionScheme): CompactionPlan | undefined {
    if (entry.error !== undefined) return undefined
    const [provider, model] = key.split('\u0000')
    if (provider === undefined || model === undefined) return undefined
    return planCompactionPolicy({
      provider,
      model,
      window: entry.window ?? 0,
      reserved: entry.reserved ?? 0,
      budget,
      scheme,
    })
  }

  function apply(engine: CompactionEngine): void {
    const entry = patched.get(engine)
    if (entry === undefined) return
    const budget = budgetOf(store.document())
    const policies: CompactionPolicy[] = []
    for (const [key, target] of targets) {
      const plan = planFor(key, target, budget, entry.scheme)
      if (plan?.ok === true) policies.push(plan.policy)
    }
    const signature = `${budget}|${JSON.stringify(policies)}`
    if (signatures.get(engine) === signature) return
    signatures.set(engine, signature)
    const ours = new Set(policies.map((policy) => keyOf(policy.provider, policy.model)))
    const inherited = Array.isArray(entry.base.modelPolicies)
      ? entry.base.modelPolicies.filter((policy) => !ours.has(keyOf(policy.provider, policy.model)))
      : []
    engine.config = { ...entry.base, modelPolicies: [...inherited, ...policies] }
  }

  function applyAll(): void {
    for (const engine of patched.keys()) apply(engine)
  }

  /** 学一条 (provider, model) 的窗口；学不到就记下原因，降级回该模型的原生阈值。 */
  async function learn(target: unknown): Promise<void> {
    if (target === null || typeof target !== 'object') return
    const provider = (target as { provider?: unknown }).provider
    const model = (target as { model?: unknown }).model
    if (typeof provider !== 'string' || provider === '' || typeof model !== 'string' || model === '') return
    const key = keyOf(provider, model)
    const known = targets.get(key)
    // 失败过的目标给 30s 冷却后重试（适配器可能只是暂时没就绪）
    if (known !== undefined) {
      if (known.error === undefined) return
      if (Date.now() - (known.at ?? 0) < 30_000) return
      targets.delete(key)
    }
    const service = llm()
    if (service === undefined) {
      targets.set(key, { error: 'llm 服务不可见，无法解析模型窗口', at: Date.now() })
      return
    }
    try {
      const info = await service.resolveModelInfo(provider, model)
      const window = info?.context?.contextWindow
      if (typeof window !== 'number' || !Number.isInteger(window) || window <= 0) {
        targets.set(key, { error: '模型没有声明 contextWindow', at: Date.now() })
        return
      }
      targets.set(key, {
        window,
        reserved: typeof info.defaultMaxTokens === 'number' && Number.isFinite(info.defaultMaxTokens)
          ? info.defaultMaxTokens
          : 0,
      })
      applyAll()
    } catch (error) {
      targets.set(key, { error: (error as Error)?.message ?? String(error), at: Date.now() })
    }
  }

  /**
   * 装上包装，一次就够。
   *
   * 包 compactPressure 而不是换个引擎实现：它同时被自动压缩（isBeforeStep）、模型切换
   * 和 compactIfNeeded 三处调用，包一层就全覆盖；而且这里是唯一能拿到 header.config
   * 的地方 —— 模型路由只有走到这一步才知道，窗口也因此才能按需解析。
   */
  function patch(engine: CompactionEngine): boolean {
    if (patched.has(engine)) return false
    const original = engine.compactPressure
    if (typeof original !== 'function') return false
    if (engine.config === null || typeof engine.config !== 'object') {
      log('warn', 'compaction budget: engine has no config object; skipping this engine')
      return false
    }
    const base = engine.config as CompactionConfig
    const scheme = schemeOf(base)
    lastScheme = scheme
    patched.set(engine, { base, scheme })
    engine.compactPressure = async function compactPressureWithBudget(
      agent: unknown,
      header: unknown,
      signal: unknown,
      requireBelowThreshold: unknown,
    ): Promise<unknown> {
      try {
        await learn((header as { config?: unknown } | undefined)?.config)
      } catch (error) {
        log('warn', `compaction budget: model info lookup failed: ${(error as Error)?.message ?? String(error)}`)
      }
      return original.call(engine, agent, header, signal, requireBelowThreshold)
    }
    return true
  }

  /** 扫一遍：摘掉死引擎、装上新引擎、按当前预算重写所有引擎的 policy 表。 */
  function refresh(): CompactionStatus {
    const live = liveEngines()
    for (const engine of [...patched.keys()]) if (!live.has(engine)) patched.delete(engine)
    let added = 0
    for (const engine of live) if (patch(engine)) added += 1
    applyAll()
    if (added > 0) log('info', `compaction budget: installed on ${patched.size} engine(s)`)
    return status()
  }

  function status(): CompactionStatus {
    const budget = budgetOf(store.document())
    const scheme = schemeOf()
    const rows: CompactionTargetStatus[] = []
    const degraded: CompactionDegraded[] = []
    for (const [key, entry] of targets) {
      const [provider, model] = key.split('\u0000')
      if (entry.error !== undefined) {
        degraded.push({ provider, model, reason: entry.error })
        continue
      }
      const plan = planFor(key, entry, budget, scheme)
      if (plan === undefined || !plan.ok) {
        degraded.push({ provider, model, reason: plan === undefined ? '模型窗口不可用' : plan.reason })
        continue
      }
      rows.push({
        provider: provider ?? '',
        model: model ?? '',
        contextWindow: entry.window ?? 0,
        reservedTokens: entry.reserved ?? 0,
        thresholdTokens: plan.thresholdTokens,
        clamped: plan.clamped,
      })
    }
    if (patched.size === 0) degraded.push({ reason: '没有在线的 compaction 引擎（preset 还没挂载）' })
    if (llm() === undefined) degraded.push({ reason: 'llm 服务不可见，预算未接管' })
    return {
      budgetTokens: budget,
      tokens: Math.round(budget / STEP_TOKENS),
      stepTokens: STEP_TOKENS,
      minTokens: MIN_TOKENS,
      maxTokens: MAX_TOKENS,
      scheme,
      engines: patched.size,
      targets: rows,
      degraded,
    }
  }

  return {
    status,
    refresh,
    kick() {
      try {
        refresh()
      } catch (error) {
        log('warn', `compaction budget refresh failed: ${(error as Error)?.message ?? String(error)}`)
      }
    },
    start() {
      refresh()
      timer = setInterval(() => {
        try {
          refresh()
        } catch (error) {
          log('warn', `compaction budget scan failed: ${(error as Error)?.message ?? String(error)}`)
        }
      }, SCAN_INTERVAL_MS)
      if (typeof timer?.unref === 'function') timer.unref()
      return () => {
        if (timer !== undefined) clearInterval(timer)
        // 还回原生 config：插件被卸载/热更时不留一个「预算已接管」的假象
        for (const [engine, entry] of patched) {
          try {
            engine.config = entry.base
          } catch {
            /* 引擎可能已经跟着 preset 一起没了 */
          }
        }
        patched.clear()
        lastScheme = undefined
      }
    },
  }
}
