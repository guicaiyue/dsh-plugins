/**
 * 「技能预设」页的编辑卡片（搬自旧包 `client.js` 的 `editor` + `pickRow`）。
 *
 * 新建 / 编辑共用：名称、可选说明、以及「要保留的 skill」勾选清单（按「标准会话可见」与
 * 「只在特定会话 preset 可见」两组分开，非标准的那组带一句解释）。勾选即保留，未勾选的
 * 用户 / 插件 / 预设 / 项目级 skill 全遮（软隐藏，文件不动）。
 *
 * 全受控组件：状态都在 `SkillPresetManagerPage.tsx`（draft / busy / query），这里只出 JSX，
 * 所以能单独测「勾选写回 / 筛选只影响列表 / 保存中置灰」。
 */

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
    <label className="ds-checkbox cdx-check-row" title={`${skill.path ?? skill.name}${scopesHint}`}>
      <input
        type="checkbox"
        className="ds-checkbox__input"
        checked={checked}
        onChange={() => onToggle(skill.name)}
      />
      <span className="ds-checkbox__box" aria-hidden="true" />
      <span className="cdx-name">{skill.name}</span>
      <span className="ds-badge">{badge}</span>
      {kit.isStandardVisible(skill) ? null : <span className="ds-badge ds-badge--warn">非标准</span>}
    </label>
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
}: PresetEditorProps): ReactElement {
  const kit = presetKit()
  const keywords = query.trim().toLowerCase()
  const pickable = skills.filter(
    (skill) => keywords === '' || skill.name.toLowerCase().includes(keywords),
  )
  const pickableStandard = pickable.filter((skill) => kit.isStandardVisible(skill))
  const pickableScoped = pickable.filter((skill) => !kit.isStandardVisible(skill))
  const picked = new Set(draft.keep)

  return (
    <div className="ds-card cdx-panel">
      <label className="ds-field cdx-field">
        <span className="ds-field__label">名称</span>
        <input
          className="ds-input"
          type="text"
          value={draft.name}
          maxLength={120}
          placeholder="例如：精简模式 / 研究模式"
          onChange={(event) => onName(event.target.value)}
        />
      </label>
      <label className="ds-field cdx-field">
        <span className="ds-field__label">说明（可选）</span>
        <input
          className="ds-input"
          type="text"
          value={draft.description}
          maxLength={500}
          placeholder="这个预设给什么场景用"
          onChange={(event) => onDescription(event.target.value)}
        />
      </label>
      <div className="ds-field cdx-field">
        <span className="ds-field__label">
          {`要保留的 skill（已选 ${String(draft.keep.length)} 条 · 标准会话可见 ${String(standardCount)} 条）`}
        </span>
        <span className="ds-field__hint">
          勾选的名字会被保留；没有勾选的（用户级 / 插件级 / 预设级 / 项目级）都会从该会话 agent 的目录和 skill 工具里隐藏（软隐藏，文件不动）。标了「非标准」的 skill 在标准模式会话里本来就看不到。
        </span>
        <input
          className="ds-input ds-input--sm"
          type="search"
          value={query}
          placeholder="筛选 skill…"
          aria-label="筛选 skill"
          onChange={(event) => onQuery(event.target.value)}
        />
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
      </div>
      <div className="cdx-panel-foot">
        <button className="ds-btn ds-btn--sm ds-btn--ghost" type="button" disabled={busy} onClick={onCancel}>
          取消
        </button>
        <button className="ds-btn ds-btn--sm ds-btn--primary" type="button" disabled={busy} onClick={onSave}>
          {busy ? '保存中…' : '保存'}
        </button>
      </div>
    </div>
  )
}
