/**
 * 「技能预设」页的编辑卡片（搬自旧包 `client.js` 的 `editor` + `pickRow`）。
 *
 * 新建 / 编辑共用：名称、可选说明、以及「要保留的 skill」勾选清单（按「标准会话可见」与
 * 「只在特定会话 preset 可见」两组分开，非标准的那组带一句解释）。勾选即保留，未勾选的
 * 用户 / 插件 / 预设 / 项目级 skill 全遮（软隐藏，文件不动）。
 *
 * 全受控组件：状态都在 `SkillPresetManagerPage.tsx`（draft / busy / query），这里只出 JSX，
 * 所以能单独测「勾选写回 / 筛选只影响列表 / 保存中置灰」。
 *
 * 迁移（DSG6 阶段 4）：卡片 / 字段 / 输入 / 勾选 / 徽标 / 按钮改用 `@dsh-harness/ui-react` 的
 * `Card` / `Field` / `Input` / `Checkbox` / `Badge` / `Button`；`cdx-*` 只留布局
 *（`.cdx-panel` / `.cdx-pick-list` / `.cdx-check-row` / `.cdx-panel-foot` …）。
 * 错误关联：页面级错误条的 id 经 `errorId` 传进来，名称输入框用 `aria-invalid` +
 * `aria-describedby` 指过去（读屏从输入框就能读到错误，不必只靠顶部红条）。
 */

import { Badge, Button, Card, Checkbox, Field, Input } from '@dsh-harness/ui-react'
import type { ReactElement } from 'react'
import type { SkillEntry as PresetSkill } from './kit/types.ts'
import { presetKit } from './preset-kit.ts'

/** 正在编辑的草稿（`id` 为空 = 新建）。 */
export interface PresetDraft {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly keep: readonly string[]
}

/** 编辑卡片的 props（全受控）。 */
export interface PresetEditorProps {
  readonly draft: PresetDraft
  readonly busy: boolean
  readonly skills: readonly PresetSkill[]
  readonly query: string
  readonly standardCount: number
  readonly onName: (name: string) => void
  readonly onDescription: (description: string) => void
  readonly onQuery: (query: string) => void
  readonly onToggleKeep: (name: string) => void
  readonly onCancel: () => void
  readonly onSave: () => void
  /** 页面级错误条的 id；有错误时名称输入框用 `aria-describedby` 指过去。 */
  readonly errorId?: string | undefined
  /** 名称字段是否处于校验错误（空名）状态（`aria-invalid`）。 */
  readonly nameInvalid?: boolean | undefined
}

/** 一个可勾选的 skill 行。 */
function PickRow({
  skill,
  checked,
  onToggle,
}: {
  readonly skill: PresetSkill
  readonly checked: boolean
  readonly onToggle: (name: string) => void
}): ReactElement {
  const kit = presetKit()
  const badge = (kit.LEVEL_LABELS as Readonly<Record<string, string>>)[skill.level] ?? '其他'
  const scopesHint =
    Array.isArray(skill.scopes) && skill.scopes.length > 0 ? ` · scopes: ${skill.scopes.join(', ')}` : ''
  return (
    <Checkbox
      className="cdx-check-row"
      checked={checked}
      title={`${skill.path ?? skill.name}${scopesHint}`}
      onChange={() => onToggle(skill.name)}
      label={
        <span className="cdx-pick-label">
          <span className="cdx-name">{skill.name}</span>
          <Badge>{badge}</Badge>
          {kit.isStandardVisible(skill) ? null : <Badge tone="warn">非标准</Badge>}
        </span>
      }
    />
  )
}

/** 编辑卡片。 */
export function PresetEditor({
  draft,
  busy,
  skills,
  query,
  standardCount,
  onName,
  onDescription,
  onQuery,
  onToggleKeep,
  onCancel,
  onSave,
  errorId,
  nameInvalid,
}: PresetEditorProps): ReactElement {
  const kit = presetKit()
  const keywords = query.trim().toLowerCase()
  const pickable = skills.filter(
    (skill) => keywords === '' || skill.name.toLowerCase().includes(keywords),
  )
  const pickableStandard = pickable.filter((skill) => kit.isStandardVisible(skill))
  const pickableScoped = pickable.filter((skill) => !kit.isStandardVisible(skill))
  const picked = new Set(draft.keep)
  const describedBy = errorId === undefined || errorId === '' ? undefined : errorId

  return (
    <Card className="cdx-panel">
      <Field label="名称">
        <Input
          type="text"
          value={draft.name}
          maxLength={120}
          placeholder="例如：精简模式 / 研究模式"
          invalid={nameInvalid === true}
          aria-describedby={describedBy}
          onChange={(event) => onName(event.target.value)}
        />
      </Field>
      <Field label="说明（可选）">
        <Input
          type="text"
          value={draft.description}
          maxLength={500}
          placeholder="这个预设给什么场景用"
          onChange={(event) => onDescription(event.target.value)}
        />
      </Field>
      <Field
        label={`要保留的 skill（已选 ${String(draft.keep.length)} 条 · 标准会话可见 ${String(standardCount)} 条）`}
        hint="勾选的名字会被保留；没有勾选的（用户级 / 插件级 / 预设级 / 项目级）都会从该会话 agent 的目录和 skill 工具里隐藏（软隐藏，文件不动）。标了「非标准」的 skill 在标准模式会话里本来就看不到。"
      >
        <Input
          size="sm"
          type="search"
          value={query}
          placeholder="筛选 skill…"
          aria-label="筛选 skill"
          onChange={(event) => onQuery(event.target.value)}
        />
      </Field>
      <div className="cdx-pick-list">
        {pickable.length === 0 ? (
          <p className="cdx-note">没有匹配的 skill</p>
        ) : (
          <>
            {pickableStandard.length === 0 ? null : (
              <div className="cdx-pick-group">
                <span className="cdx-pick-hd">{`标准会话可见 · ${String(pickableStandard.length)}`}</span>
                {pickableStandard.map((skill) => (
                  <PickRow
                    key={skill.name}
                    skill={skill}
                    checked={picked.has(skill.name)}
                    onToggle={onToggleKeep}
                  />
                ))}
              </div>
            )}
            {pickableScoped.length === 0 ? null : (
              <div className="cdx-pick-group">
                <span className="cdx-pick-hd">{`只在特定会话 preset 可见 · ${String(pickableScoped.length)}`}</span>
                <p className="cdx-pick-note">
                  这些 skill 在标准模式会话里本来就看不到；勾选它们只会在能看到这些 skill 的会话（例如 archify-projects）里保留它们。
                </p>
                {pickableScoped.map((skill) => (
                  <PickRow
                    key={skill.name}
                    skill={skill}
                    checked={picked.has(skill.name)}
                    onToggle={onToggleKeep}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </div>
      <div className="cdx-panel-foot">
        <Button variant="ghost" size="sm" disabled={busy} onClick={onCancel}>
          取消
        </Button>
        <Button variant="primary" size="sm" loading={busy} onClick={onSave}>
          {busy ? '保存中…' : '保存'}
        </Button>
      </div>
    </Card>
  )
}
