/**
 * 「技能」页页头的两个控件（搬自旧包 `client.js` 的 `counter` 与 `chips`）：
 * 压缩阈值计数器（±10 万，写 `POST /compaction`）与级别筛选 chips。
 *
 * 为什么单独一个文件：两者都是「值 + 回调」的纯控件，放页面里会把 `SkillsPage.tsx`
 * 撑过 400 行；而且计数器只关心 `CompactionStatus`，适合单独测「到边界时按钮禁用」。
 *
 * 文案与 `aria-*` 与旧包一致（`压缩阈值` / `下调压缩阈值` / `上调压缩阈值` / `技能级别`）；
 * 阈值单位是 10 万 token（`tokens`），`title` 里显示绝对 token 数。
 */

import type { ReactElement } from 'react'
import type { CompactionStatus, LevelFilter } from './kit/types.ts'
import { skillsKit } from './skills-kit.ts'
import type { SkillsView } from './skills-view.ts'

/** 压缩阈值计数器：`tokens` 以 10 万为单位，边界按 min/max ÷ step 算。 */
export function CompactionCounter({
  compaction,
  busy,
  onStep,
}: {
  readonly compaction: CompactionStatus
  readonly busy: boolean
  readonly onStep: (next: number) => void
}): ReactElement {
  const atMin = compaction.tokens <= Math.ceil(compaction.minTokens / compaction.stepTokens)
  const atMax = compaction.tokens >= Math.floor(compaction.maxTokens / compaction.stepTokens)
  return (
    <div className="cdx-counter" role="group" aria-label="压缩阈值">
      <button type="button" aria-label="下调压缩阈值" disabled={busy || atMin} onClick={() => onStep(compaction.tokens - 1)}>
        −
      </button>
      <span className="cdx-counter-val" title={`阈值 ${compaction.budgetTokens.toLocaleString()} token`}>
        {String(compaction.tokens)}
        <span className="cdx-counter-unit">×10万</span>
      </span>
      <button type="button" aria-label="上调压缩阈值" disabled={busy || atMax} onClick={() => onStep(compaction.tokens + 1)}>
        +
      </button>
    </div>
  )
}

/** 级别筛选 chips（全部 / 用户 / 插件 / 预设 / 项目），每片带条数。 */
export function LevelChips({
  view,
  level,
  onLevel,
}: {
  readonly view: SkillsView
  readonly level: LevelFilter
  readonly onLevel: (level: LevelFilter) => void
}): ReactElement {
  const { LEVEL_FILTERS } = skillsKit()
  return (
    <div className="cdx-chips" role="group" aria-label="技能级别">
      {LEVEL_FILTERS.map(([id, text]) => (
        <button
          key={id}
          type="button"
          className="ds-chip ds-chip--sm"
          aria-selected={level === id ? 'true' : 'false'}
          onClick={() => onLevel(id)}
        >
          {text}
          <span className="cdx-chip-n">{String(view.chipCount(id))}</span>
        </button>
      ))}
    </div>
  )
}
