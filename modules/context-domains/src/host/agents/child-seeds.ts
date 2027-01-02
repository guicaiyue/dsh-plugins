/**
 * 外部模块通过 kernel `child-presets` 桥贡献的内置子 Preset 播种。
 *
 * 策略：
 * - 只补缺：`agents.json` 里还没有该业务 id 时才走正式 `save()`（走完整编译、原生 allow 校验、
 *   注册 `hc-<id>` 与持久化链路），绝不覆盖用户已改过的配置；
 * - 用户删除后不立即回塞：本进程内成功播种过的 id 记入 `seeded`（用户手动删掉条目也不会在同一进程
 *   内被反复加回来；重启后若仍缺失才补种）；
 * - 暂时性条件不满足（如贡献方工具尚未挂到 Profile）时不记 `seeded`，后续贡献变化或重新 recover 时可重试。
 */
import type { ChildPresetContribution } from '@dsh-harness/kernel/host'
import type { AgentSource } from '../../shared/agents/types.ts'

export interface ChildPresetSeederDeps {
  readonly view: () => Promise<{ entries: ReadonlyArray<{ id: string }> }>
  readonly save: (definition: unknown, expectedRevision: number, source: AgentSource) => Promise<unknown>
  readonly listContributions: () => readonly ChildPresetContribution[]
  readonly warn?: (message: string) => void
}

export function createChildPresetSeeder(deps: ChildPresetSeederDeps) {
  const seeded = new Set<string>()
  const lastFailure = new Map<string, string>()
  let queue: Promise<void> = Promise.resolve()

  async function doRun(): Promise<void> {
    const contributions = deps.listContributions()
    if (contributions.length === 0) return
    const data = await deps.view()
    const existing = new Set(data.entries.map((entry) => entry.id))
    for (const contribution of contributions) {
      const { id } = contribution
      if (seeded.has(id)) continue
      if (existing.has(id)) {
        seeded.add(id)
        continue
      }
      try {
        await deps.save(contribution.definition, 0, 'human')
        seeded.add(id)
        lastFailure.delete(id)
        existing.add(id)
      } catch (error) {
        // 工具暂缺或并发保存失败时不记 seeded，等下一轮触发重试；同一错误消息只 warn 一次。
        const message = error instanceof Error ? error.message : String(error)
        if (lastFailure.get(id) !== message) {
          deps.warn?.(`[context-domains] 播种子 Preset ${id} 暂未成功：${message}`)
          lastFailure.set(id, message)
        }
      }
    }
  }

  function run(): Promise<void> {
    const next = queue.then(doRun, doRun).catch((error: unknown) => {
      deps.warn?.(`[context-domains] 读取子 Preset 播种清单失败：${error instanceof Error ? error.message : String(error)}`)
    })
    queue = next
    return next
  }

  return { run }
}
