/**
 * 根行的自检注册表：内核自检 + 各模块登记的自检 + **未登记模块的 skipped 占位**。
 *
 * 为什么要占位：模块行没启用（或被关掉）时，它的 `apply()` 根本不跑，自检条目也就
 * 不会登记；诊断摘要里如果连模块名都不出现，看的人会以为「这个模块不存在」。所以
 * 缺的模块补一条 `skipped` 条目（`ok: true` + `skipped: true`，**不是**假装查过）。
 *
 * 排序固定：内核自检在前（按传入顺序），模块按清单顺序，未知 id 排最后。
 */
import {
  createSelfCheckRegistry,
  skipItem,
  type SelfCheckContributor,
  type SelfCheckRegistry,
  type SelfCheckReport,
  type SelfCheckModuleResult,
} from '@dsh-harness/kernel'

/** 一个模块在诊断摘要里的标识（id / 显示名 / 它的根行名）。 */
export interface SelfCheckModuleEntry {
  readonly id: string
  readonly name: string
  readonly rowName: string
}

export interface HarnessSelfChecksOptions {
  /** 根行自己的自检（内核 loader / root-row / modules、埋点）。 */
  readonly kernelChecks: readonly SelfCheckContributor[]
  /** 模块清单（未登记自检的补 skipped 占位）。 */
  readonly modules: readonly SelfCheckModuleEntry[]
}

/**
 * 建根行的自检注册表。模块行通过 `harness.registerSelfCheck({ id, name, check })`
 * 登记；`run()` 永远把清单里的每个模块都报出来。
 */
export function createHarnessSelfChecks(options: HarnessSelfChecksOptions): SelfCheckRegistry {
  const inner = createSelfCheckRegistry(options.kernelChecks)
  const order = new Map<string, number>()
  options.kernelChecks.forEach((contributor, index) => order.set(contributor.id, index))
  options.modules.forEach((module, index) =>
    order.set(module.id, options.kernelChecks.length + index),
  )

  return {
    register: (contributor: SelfCheckContributor): (() => void) => inner.register(contributor),
    ids: (): readonly string[] => inner.ids(),
    run: async (runOptions?: { readonly timeoutMillis?: number | undefined }): Promise<SelfCheckReport> => {
      const report = await inner.run(runOptions)
      const seen = new Set(report.modules.map((module) => module.id))
      const placeholders: SelfCheckModuleResult[] = options.modules
        .filter((module) => !seen.has(module.id))
        .map((module) => ({
          id: module.id,
          name: module.name,
          ok: true,
          items: [skipItem('module-row', `skipped：行 ${module.rowName} 未启用，或模块没有登记自检`)],
        }))
      const modules = [...report.modules, ...placeholders].sort(
        (left, right) => (order.get(left.id) ?? Number.MAX_SAFE_INTEGER) - (order.get(right.id) ?? Number.MAX_SAFE_INTEGER),
      )
      return {
        ok: report.failures.length === 0 && modules.length > 0,
        generatedAt: report.generatedAt,
        modules,
        failures: report.failures,
      }
    },
  }
}
