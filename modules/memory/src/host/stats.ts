/** 进程级的 Horon harness 统计（index.ts 的 `/status` 与钩子共用同一份）。 */
import type { HarnessStats } from './types.ts'

export const harnessStats: HarnessStats = { calls: 0, denied: 0, failed: 0, lastError: null, degraded: false }

export function resetHarnessStats(): void {
  Object.assign(harnessStats, { calls: 0, denied: 0, failed: 0, lastError: null, degraded: false })
}
