import { Badge, Button, Checkbox, EmptyState, Field, Input, SettingsGroup, StatusAlert } from '@dsh-harness/ui-react'
import { useState } from 'react'
import { pluginSkillEntry, pluginToolEntry, selectablePluginSkill, selectablePluginTool } from '../../shared/agents/plugin-sources.ts'
import type { AgentPluginOption } from '../../shared/agents/types.ts'
import type { EditingProps } from './IdentitySections.tsx'
import { fieldId } from './model.ts'
import { togglePlugin } from './plugin-selection.ts'
import { matchesInventoryQuery } from './tool-inventory.ts'

const STATUS = { enabled: 'Profile 已启用', disabled: 'Profile 已停用', unknown: 'Profile 状态未知' }

export function PluginSection({ definition, catalog, change, openSkills, openTools }: EditingProps & {
  openSkills: () => void
  openTools: () => void
}) {
  const [query, setQuery] = useState('')
  const selections = definition.plugins ?? []
  const inventory = catalog?.plugins ?? []
  const rows = [...inventory, ...selections.flatMap(({ entryId }): AgentPluginOption[] =>
    inventory.some((row) => row.entryId === entryId) ? [] : [{
      entryId, moduleName: entryId, status: 'unknown', selectable: false, reason: '当前目录未找到此插件行。',
    }])].filter((row) => matchesInventoryQuery(query, [row.entryId, row.moduleName, STATUS[row.status]]))
    .sort((a, b) => Number(b.selectable) - Number(a.selectable))
  const followsDirectory = definition.skills.mode === 'all'
  return (
    <div className="cdx-agent-flow">
      <StatusAlert tone="info">选择当前 Profile 已加载的来源，先加入可用技能和已审核的工具，再逐项调整。此处设置适用于这个 Preset 的新版本。宿主决定插件生命周期、全局钩子与执行审批。</StatusAlert>
      {followsDirectory && <StatusAlert tone="warn">当前技能模式跟随整个目录。改用技能名单或关闭技能后，可以为此 Preset 选择插件来源。</StatusAlert>}
      <SettingsGroup title="独立能力来源">
        <div className="cdx-agent-actions">
          <Button size="sm" onClick={openSkills}>选择技能</Button>
          <Button size="sm" onClick={openTools}>选择宿主与 MCP 工具</Button>
        </div>
        <p className="cdx-agent-muted">可按用户目录、项目目录、文件系统预设来源选择技能，也可按 MCP 服务挑选已审核可继承的工具。</p>
      </SettingsGroup>
      <Field label="搜索插件来源"><Input id={fieldId('plugins')} type="search" value={query} onChange={(event) => setQuery(String(event.currentTarget.value ?? ''))} /></Field>
      {!catalog?.plugins && <StatusAlert tone="warn">插件来源目录暂不可读。已有选择保留。</StatusAlert>}
      {rows.length > 0 ? <SettingsGroup title="Profile 插件来源">
        <ul className="cdx-agent-entries">
          {rows.map((row) => {
            const selected = selections.find((source) => source.entryId === row.entryId)
            const skills = catalog?.skills.filter((skill) => pluginSkillEntry(skill) === row.entryId) ?? []
            const tools = catalog?.tools.filter((tool) => pluginToolEntry(tool) === row.entryId) ?? []
            const selectableSkills = catalog?.capabilities.skillPick && row.selectable ? skills.filter(selectablePluginSkill) : []
            const selectableTools = row.selectable ? tools.filter(selectablePluginTool) : []
            const includedSkills = selected ? selectableSkills.filter((skill) => selected.skills.includes(skill.name)) : selectableSkills
            const includedTools = selected ? selectableTools.filter((tool) => selected.tools.includes(tool.name)) : selectableTools
            const observedTools = tools.filter((tool) => !selectableTools.includes(tool))
            const observedSkills = skills.length - selectableSkills.length
            return <li key={row.entryId} className="cdx-agent-stack">
              <div className="cdx-agent-line">
                <Checkbox label={row.moduleName} checked={selected?.enabled === true}
                  disabled={!selected?.enabled && (!row.selectable || followsDirectory)}
                  onChange={(enabled) => change(togglePlugin(definition, catalog, row.entryId, enabled))} />
                <Badge tone={row.status === 'enabled' ? 'ok' : 'neutral'}>{STATUS[row.status]}</Badge>
              </div>
              <p className="cdx-agent-muted"><code className="cdx-agent-code">{row.entryId}</code>
                {row.selectable && ` · 可选 ${selectableSkills.length} 项技能、${selectableTools.length} 项工具`}
              </p>
              {row.reason && <p className="cdx-agent-muted">{row.reason}</p>}
              {row.selectable && <div className="cdx-agent-stack">
                <p className="cdx-agent-muted">{selected?.enabled ? '已加入' : selected ? '重新勾选时加入' : '首次勾选时加入'}的技能 · {includedSkills.map((skill) => skill.name).join('、') || '无'}</p>
                {includedTools.map((tool) => <p key={tool.name} className="cdx-agent-muted">
                  <code className="cdx-agent-code">{tool.name}</code> · {tool.writes ? '可写入' : '只读'}{tool.reason && ` · ${tool.reason}`}
                </p>)}
                {includedTools.length === 0 && <p className="cdx-agent-muted">加入的工具 · 无</p>}
              </div>}
              {observedSkills > 0 && <p className="cdx-agent-muted">仅观察 {observedSkills} 项技能 · 当前技能能力、作用域或来源状态未确认可加入。</p>}
              {observedTools.length > 0 && <div className="cdx-agent-stack">
                <p className="cdx-agent-muted">仅观察 {observedTools.length} 项工具</p>
                {observedTools.map((tool) => <p key={tool.name} className="cdx-agent-muted"><code className="cdx-agent-code">{tool.name}</code> · {tool.reason ?? '当前来源无法加入此工具。'}</p>)}
              </div>}
            </li>
          })}
        </ul>
      </SettingsGroup> : catalog?.plugins && <EmptyState title="没有匹配的插件来源" />}
    </div>
  )
}
