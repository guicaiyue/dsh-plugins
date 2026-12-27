/**
 * 「技能」页页头的两个控件（搬自旧包 `client.js` 的 `counter` 与 `chips`）：
 * 压缩阈值计数器（±10 万，写 `POST /compaction`）与级别筛选 chips。
 *
 * 迁移（DSG6 阶段 4）：计数器按钮改用 `@dsh-harness/ui-react` 的 `IconButton`，级别筛选改用
 * `Chip`（可点击 chip 的选中态是 `aria-pressed`，旧实现写的是 `aria-selected`；`data-on` /
 * 计数 `cdx-chip-n` 与文案保持不变）。`cdx-counter` / `cdx-chips` 只留布局。
 *
 * 文案与 `aria-*` 与旧包一致（`压缩阈值` / `下调压缩阈值` / `上调压缩阈值` / `技能级别`）；
 * 阈值单位是 10 万 token（`tokens`），`title` 里显示绝对 token 数。
 */

import { Chip, IconButton } from '@dsh-harness/ui-react'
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
      <IconButton
        label="下调压缩阈值"
        icon="−"
        size="sm"
        tooltip={false}
        disabled={busy || atMin}
        onClick={() => onStep(compaction.tokens - 1)}
      />
      <span className="cdx-counter-val" title={`阈值 ${compaction.budgetTokens.toLocaleString()} token`}>
        {String(compaction.tokens)}
        <span className="cdx-counter-unit">×10万</span>
      </span>
      <IconButton
        label="上调压缩阈值"
        icon="+"
        size="sm"
        tooltip={false}
        disabled={busy || atMax}
        onClick={() => onStep(compaction.tokens + 1)}
      />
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
        <Chip
          key={id}
          size="sm"
          selected={level === id}
          onClick={() => onLevel(id)}
          label={
            <>
              {text}
              <span className="cdx-chip-n">{String(view.chipCount(id))}</span>
            </>
          }
        />
      ))}
    </div>
  )
}
