/**
 * 「技能」页的四段列表（搬自旧包 `client.js` 的 `SkillsPage` 里 `userSection` /
 * `pluginSection` / `presetSection` / `projectSection`）。
 *
 * 为什么拆出来：四段各自把「一行一条 skill / 一组插件 / 一个项目」的 DOM 写全，放在
 * 页面组件里会把 `SkillsPage.tsx` 撑过 400 行；这里全是纯展示（数据 + 回调进，JSX 出），
 * 状态与请求都留在页面里。类名、`aria-*`、`data-*` 与旧包一致（`cdx-row` / `cdx-name` /
 * `cdx-provider` / `cdx-flags` / `cdx-flag` / `ds-switch` / `ds-select` / `ds-btn` …）。
 */

import type { ReactElement, ReactNode } from 'react'
import type { PluginGroup, PluginInfo } from './kit/types.ts'
import { skillsKit } from './skills-kit.ts'
import { Switch } from './Switch.tsx'
import { pluginReadOnlyReason } from './skills-view.ts'
import type { SkillsView } from './skills-view.ts'

/** 插件启停要传的三个身份字段（旧包 `/plugins/toggle` 的请求体）。 */
export interface PluginTarget {
  readonly provider: string
  readonly entryId?: string | undefined
  readonly moduleName?: string | undefined
}

/** 页面交给各段列表的回调与忙碌表（`busy[键] === true` 时对应控件置灰）。 */
export interface SectionActions {
  readonly busy: Readonly<Record<string, boolean | undefined>>
  readonly onRead: (name: string, cwd?: string | undefined) => void
  readonly onToggleSkill: (root: string, name: string, enabled: boolean) => void
  readonly onTogglePresetHide: (name: string, visible: boolean) => void
  readonly onTogglePlugin: (group: PluginTarget, enabled: boolean) => void
  readonly onLinkPlugin: (provider: string, entryId: string) => void
}

/** 一段列表的外壳：`role="group"` + 标题 + 「N 条」；没有内容时整段不渲染。 */
function Section({
  label,
  count,
  children,
}: {
  readonly label: string
  readonly count: number
  readonly children: ReactNode
}): ReactElement {
  return (
    <div className="cdx-section" role="group" aria-label={label}>
      <div className="cdx-section-hd">
        <strong>{label}</strong>
        <span className="cdx-section-n">{`${String(count)} 条`}</span>
      </div>
      {children}
    </div>
  )
}

/** 行尾的「阅读」按钮（点它不触发行上的其它行为）。 */
function ReadButton({
  name,
  cwd,
  onRead,
}: {
  readonly name: string
  readonly cwd?: string | undefined
  readonly onRead: (name: string, cwd?: string | undefined) => void
}): ReactElement {
  return (
    <button
      className="ds-btn ds-btn--sm ds-btn--ghost"
      type="button"
      title={`阅读 ${name} 的 SKILL.md`}
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onRead(name, cwd)
      }}
    >
      阅读
    </button>
  )
}

/** 用户级：每个 skill 一个开关（关=目录搬进 disabled、开=搬回）。 */
export function UserSection({
  view,
  actions,
}: {
  readonly view: SkillsView
  readonly actions: SectionActions
}): ReactElement | null {
  if (view.userRows.length === 0) return null
  const { LEVEL_LABELS } = skillsKit()
  return (
    <Section label={LEVEL_LABELS.user} count={view.userRows.length}>
      {view.userRows.map((row) => (
        <div
          key={row.key}
          className="cdx-row"
          data-off={row.enabled ? undefined : 'true'}
          title={row.name}
        >
          <span className="cdx-name">{row.name}</span>
          <span className="cdx-provider">{row.root === 'agents' ? '~/.agents/skills' : '~/.dsh/skills'}</span>
          {row.orphan === true ? <span className="cdx-scope">目录里遗留</span> : null}
          <span className="cdx-flags">
            <ReadButton name={row.name} onRead={actions.onRead} />
            <span className="cdx-flag" data-on={row.enabled ? 'true' : 'false'}>
              {row.enabled ? '已启用' : '已关闭'}
            </span>
            <Switch
              checked={row.enabled}
              busy={actions.busy[`skill:${row.root}:${row.name}`] === true}
              label={row.enabled ? `关闭 ${row.name}` : `启用 ${row.name}`}
              onChange={(next) => actions.onToggleSkill(row.root, row.name, next)}
            />
          </span>
        </div>
      ))}
    </Section>
  )
}

/** 指定插件用：按与 provider 的相似度排序，只给前 40 个，避免 200+ 行的下拉。 */
function pluginOptions(plugins: readonly PluginInfo[], provider: string): readonly PluginInfo[] {
  const tokens = new Set(
    String(provider ?? '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((token) => token.length >= 3),
  )
  const score = (plugin: PluginInfo): number => {
    const name = String(plugin.moduleName ?? '').toLowerCase()
    let hits = 0
    for (const token of tokens) if (name.includes(token)) hits += 1
    return hits
  }
  return [...plugins]
    .filter((plugin) => plugin.entryId !== undefined)
    .sort(
      (a, b) =>
        score(b) - score(a) ||
        String(a.moduleName ?? a.entryId).localeCompare(String(b.moduleName ?? b.entryId)),
    )
    .slice(0, 40)
}

/** 插件级：同一 provider 的 skill 归一组，整组启停（走插件管理器）；未匹配到的组可手工指定。 */
export function PluginSection({
  view,
  actions,
}: {
  readonly view: SkillsView
  readonly actions: SectionActions
}): ReactElement | null {
  const { shownPlugins, shownDisabledPlugins } = view
  if (shownPlugins.length === 0 && shownDisabledPlugins.length === 0) return null
  const { LEVEL_LABELS } = skillsKit()
  const plugins = view.data.plugins ?? []
  return (
    <Section
      label={LEVEL_LABELS.plugin}
      count={shownPlugins.length + shownDisabledPlugins.length}
    >
      {shownPlugins.map((group) => {
        const readOnly = group.entryId === undefined || group.readOnlyReason !== undefined
        const why = pluginReadOnlyReason(group) ?? group.provider
        return (
          <div key={`p:${group.provider}`}>
            <div className="cdx-row" title={why}>
              <span className="cdx-name">{group.provider}</span>
              <span className="cdx-provider">{group.moduleName ?? 'plugin'}</span>
              <span className="cdx-flags">
                <span className="cdx-flag" data-on={group.enabled === false ? 'false' : 'true'}>
                  插件
                </span>
                {group.pendingDisable === true ? (
                  <span className="cdx-flag" data-on="false">
                    待重启
                  </span>
                ) : null}
                {group.entryId === undefined ? (
                  <select
                    className="ds-select ds-select--sm cdx-fit-select"
                    aria-label={`为 ${group.provider} 指定插件`}
                    title={why}
                    value=""
                    onChange={(event) => actions.onLinkPlugin(group.provider, event.target.value)}
                  >
                    <option value="">指定插件…</option>
                    {pluginOptions(plugins, group.provider).map((plugin) => (
                      <option key={plugin.entryId} value={plugin.entryId}>
                        {`${plugin.moduleName ?? plugin.entryId}${plugin.enabled === false ? '（已关）' : ''}`}
                      </option>
                    ))}
                  </select>
                ) : (
                  <Switch
                    checked={group.enabled !== false}
                    disabled={readOnly}
                    busy={actions.busy[`plugin:${group.provider}`] === true}
                    label={readOnly ? why : `关闭插件 ${group.provider}`}
                    onChange={(next) => actions.onTogglePlugin(group, next)}
                  />
                )}
              </span>
            </div>
            {group.skills
              .filter((skill) => view.matchName(skill.name))
              .map((skill) => (
                <div
                  key={`p:${group.provider}:${skill.name}`}
                  className="cdx-row"
                  title={skill.path ?? skill.name}
                >
                  <span className="cdx-name">{`└ ${skill.name}`}</span>
                  <span className="cdx-flags">
                    <ReadButton name={skill.name} onRead={actions.onRead} />
                    <span className="cdx-flag" data-on={skill.modelInvocable ? 'true' : 'false'}>
                      模型
                    </span>
                    <span className="cdx-flag" data-on={skill.userInvocable ? 'true' : 'false'}>
                      用户
                    </span>
                  </span>
                </div>
              ))}
          </div>
        )
      })}
      {shownDisabledPlugins.map((row) => (
        <div
          key={`pd:${row.provider}`}
          className="cdx-row"
          data-off="true"
          title={`已关闭：${row.moduleName ?? row.provider}`}
        >
          <span className="cdx-name">{row.provider}</span>
          <span className="cdx-provider">{row.moduleName ?? 'plugin'}</span>
          <span className="cdx-flags">
            <span className="cdx-flag" data-on="false">
              已关闭
            </span>
            <Switch
              checked={false}
              busy={actions.busy[`plugin:${row.provider}`] === true}
              label={`启用插件 ${row.provider}`}
              onChange={(next) =>
                actions.onTogglePlugin(
                  { provider: row.provider, entryId: row.entryId, moduleName: row.moduleName },
                  next,
                )
              }
            />
          </span>
        </div>
      ))}
    </Section>
  )
}

/** 预设级：软隐藏开关（agent scope 同名 stub，文件不动）；孤儿行还能一键恢复。 */
export function PresetSection({
  view,
  actions,
}: {
  readonly view: SkillsView
  readonly actions: SectionActions
}): ReactElement | null {
  if (view.presetRowCount === 0) return null
  const { LEVEL_LABELS } = skillsKit()
  return (
    <Section label={LEVEL_LABELS.preset} count={view.presetRowCount}>
      {view.shownPresets.map((skill) => {
        const hidden = skill.hidden === true
        return (
          <div
            key={`x:${skill.name}`}
            className="cdx-row"
            data-off={hidden ? 'true' : undefined}
            title={skill.path ?? skill.name}
          >
            <span className="cdx-name">{skill.name}</span>
            <span className="cdx-provider">{skill.provider ?? '未知来源'}</span>
            <span className="cdx-flags">
              <ReadButton name={skill.name} onRead={actions.onRead} />
              {hidden ? (
                <span className="cdx-flag" data-on="false">
                  已隐藏
                </span>
              ) : null}
              <span className="cdx-flag" data-on={hidden || !skill.modelInvocable ? 'false' : 'true'}>
                模型
              </span>
              <span className="cdx-flag" data-on={skill.userInvocable ? 'true' : 'false'}>
                用户
              </span>
              <Switch
                checked={!hidden}
                busy={actions.busy[`preset:${skill.name}`] === true}
                label={hidden ? `让 agent 重新看到 ${skill.name}` : `对 agent 隐藏 ${skill.name}`}
                onChange={(next) => actions.onTogglePresetHide(skill.name, next)}
              />
            </span>
          </div>
        )
      })}
      {view.presetOrphans.map((row) => (
        <div key={`ph:${row.name}`} className="cdx-row" data-off="true" title={`已隐藏：${row.name}`}>
          <span className="cdx-name">{row.name}</span>
          <span className="cdx-provider">预设级 · 已不在目录</span>
          <span className="cdx-flags">
            <span className="cdx-flag" data-on="false">
              已隐藏
            </span>
            <Switch
              checked={false}
              busy={actions.busy[`preset:${row.name}`] === true}
              label={`让 agent 重新看到 ${row.name}`}
              onChange={(next) => actions.onTogglePresetHide(row.name, next)}
            />
          </span>
        </div>
      ))}
    </Section>
  )
}

/** 项目级：只展示与阅读（项目 skill 跟着会话 cwd 走，页面不改它）。 */
export function ProjectSection({
  view,
  actions,
}: {
  readonly view: SkillsView
  readonly actions: SectionActions
}): ReactElement | null {
  if (view.shownProjects.length === 0) return null
  const { LEVEL_LABELS } = skillsKit()
  return (
    <Section label={LEVEL_LABELS.project ?? '项目级'} count={view.projectSkillCount}>
      {view.shownProjects.map((project) => (
        <div key={`pr:${project.root}`}>
          <div className="cdx-row" title={project.cwd ?? project.root}>
            <span className="cdx-name">{project.root}</span>
            <span className="cdx-provider">{`${String(project.skills.length)} 条`}</span>
          </div>
          {project.skills.length === 0 ? (
            <p className="cdx-note">这个项目没有项目 skill（.dsh/skills / .agents/skills）</p>
          ) : (
            project.skills
              .filter((skill) => view.matchName(skill.name))
              .map((skill) => (
                <div
                  key={`pr:${project.root}:${skill.name}`}
                  className="cdx-row"
                  title={skill.path ?? skill.name}
                >
                  <span className="cdx-name">{`└ ${skill.name}`}</span>
                  <span className="cdx-provider">{skill.provider ?? 'filesystem'}</span>
                  <span className="cdx-flags">
                    <ReadButton name={skill.name} cwd={project.cwd} onRead={actions.onRead} />
                  </span>
                </div>
              ))
          )}
        </div>
      ))}
    </Section>
  )
}
