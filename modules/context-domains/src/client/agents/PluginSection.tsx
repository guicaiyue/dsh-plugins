import { Badge, Button, Checkbox, EmptyState, Field, Input, SettingsGroup, StatusAlert } from '@dsh-harness/ui-react'
import { useState } from 'react'
import { pluginSkillEntry, pluginToolEntry, selectablePluginSkill, selectablePluginTool } from '../../shared/agents/plugin-sources.ts'
import type { AgentPluginOption } from '../../shared/agents/types.ts'
import { TechnicalDetails } from './AgentEvidence.tsx'
import { isSessionBasicPlugin, matchesSessionBasics, SessionBasics } from './SessionBasics.tsx'
import type { EditingProps } from './IdentitySections.tsx'
import { fieldId } from './model.ts'
import { togglePlugin } from './plugin-selection.ts'
import { matchesInventoryQuery, matchesTool } from './tool-inventory.ts'

const STATUS = { enabled: 'Profile 已启用', disabled: 'Profile 已停用', unknown: 'Profile 状态未知' }

export function PluginSection({ definition, catalog, change, openSkills, openTools, openContext }: EditingProps & {
  openSkills: () => void
  openTools: () => void
  openContext: () => void
}) {
  const [query, setQuery] = useState('')
  const selections = definition.plugins ?? []
  const inventory = catalog?.plugins ?? []
  const followsDirectory = definition.skills.mode === 'all'
  const searching = query.trim() !== ''
  const rows = [...inventory, ...selections.flatMap(({ entryId }): AgentPluginOption[] =>
    inventory.some((row) => row.entryId === entryId) ? [] : [{
      entryId, moduleName: entryId, status: 'unknown', selectable: false, reason: '当前目录未找到此插件行。',
    }])].flatMap((row) => {
      const selected = selections.find((source) => source.entryId === row.entryId)
      if (!selected && !row.selectable && row.status === 'enabled' && isSessionBasicPlugin(row.entryId, row.moduleName)) return []
      const skills = catalog?.skills.filter((skill) => pluginSkillEntry(skill) === row.entryId) ?? []
      const tools = catalog?.tools.filter((tool) => pluginToolEntry(tool) === row.entryId) ?? []
      if (!matchesInventoryQuery(query, [row.entryId, row.moduleName, STATUS[row.status], row.reason, ...skills.map((skill) => skill.name)]) &&
        !tools.some((tool) => matchesTool(tool, query))) return []
      return [{ row, selected, skills, tools }]
    })
  const actionable = rows.filter(({ row, selected }) => row.selectable || selected?.enabled)
  const observed = rows.filter(({ row, selected }) => !row.selectable && !selected?.enabled)
  const inactive = observed.filter(({ row }) => row.status !== 'enabled').length
  const renderRows = (items: typeof rows) => <ul className="cdx-agent-entries">
    {items.map(({ row, selected, skills, tools }) => {
      const selectableSkills = catalog?.capabilities.skillPick && row.selectable ? skills.filter(selectablePluginSkill) : []
      const selectableTools = row.selectable ? tools.filter(selectablePluginTool) : []
      const includedSkills = selected ? selectableSkills.filter((skill) => selected.skills.includes(skill.name)) : selectableSkills
      const includedTools = selected ? selectableTools.filter((tool) => selected.tools.includes(tool.name)) : selectableTools
      const observedTools = tools.filter((tool) => !selectableTools.includes(tool))
      const observedSkills = skills.length - selectableSkills.length
      return <li key={row.entryId} className="cdx-agent-stack">
        <div className="cdx-agent-line">
          {row.selectable || selected?.enabled
            ? <Checkbox label={row.moduleName} checked={selected?.enabled === true}
              disabled={!selected?.enabled && followsDirectory}
              onChange={(enabled) => change(togglePlugin(definition, catalog, row.entryId, enabled))} />
            : <code className="cdx-agent-code">{row.moduleName}</code>}
          {row.status !== 'enabled' && <Badge tone="warn">{STATUS[row.status]}</Badge>}
          {selected?.enabled && !row.selectable && <Badge tone="warn">来源当前不可用</Badge>}
        </div>
        {(includedTools.length > 0 || includedSkills.length > 0) && <div className="cdx-agent-actions">
          {includedTools.map((tool) => <span key={tool.name} className="cdx-agent-muted">
            <code className="cdx-agent-code">{tool.name}</code>{tool.writes && ' · 可写入'}
          </span>)}
          {includedSkills.length > 0 && <span className="cdx-agent-muted">技能 {includedSkills.map((skill) => skill.name).join('、')}</span>}
        </div>}
        {(searching || row.status !== 'enabled' || selected?.enabled && !row.selectable) && <>
          <p className="cdx-agent-muted"><code className="cdx-agent-code">{row.entryId}</code>{row.reason && ` · ${row.reason}`}</p>
          {searching && selectableTools.filter((tool) => tool.reason && matchesTool(tool, query))
            .map((tool) => <p key={tool.name} className="cdx-agent-muted"><code className="cdx-agent-code">{tool.name}</code> · {tool.reason}</p>)}
        </>}
        {observedSkills > 0 && <p className="cdx-agent-muted">仅供查看的技能 {searching
          ? skills.filter((skill) => !selectableSkills.includes(skill)).map((skill) => skill.name).join('、')
          : `${observedSkills} 项`}</p>}
        {observedTools.length > 0 && <>
          {searching
            ? observedTools.filter((tool) => matchesTool(tool, query)).map((tool) => <p key={tool.name} className="cdx-agent-muted"><code className="cdx-agent-code">{tool.name}</code> · {tool.reason ?? '当前来源无法加入此工具。'}</p>)
            : <TechnicalDetails title={`仅观察 ${observedTools.length} 项工具`}>
              {observedTools.map((tool) => <p key={tool.name} className="cdx-agent-muted"><code className="cdx-agent-code">{tool.name}</code> · {tool.reason ?? '当前来源无法加入此工具。'}</p>)}
            </TechnicalDetails>}
        </>}
      </li>
    })}
  </ul>
  return (
    <div className="cdx-agent-flow">
      <Field label="搜索插件来源"><Input id={fieldId('plugins')} type="search" placeholder="插件、工具、技能或说明" value={query} onChange={(event) => setQuery(String(event.currentTarget.value ?? ''))} /></Field>
      <SessionBasics definition={definition} catalog={catalog} change={change} query={query} openContext={openContext} />
      {!searching && <div className="cdx-agent-actions">
        <Button size="sm" onClick={openSkills}>选择技能</Button>
        <Button size="sm" onClick={openTools}>选择宿主与 MCP 工具</Button>
      </div>}
      {!catalog?.plugins && <StatusAlert tone="warn">插件来源目录暂不可读。已有选择保留。</StatusAlert>}
      {actionable.length > 0 && <SettingsGroup title="可配置的 Profile 插件来源" description="勾选来源会加入该行列出的技能与工具。执行权限由宿主管理。">
        {followsDirectory && <StatusAlert tone="warn">当前技能模式跟随整个目录。改用技能名单或关闭技能后，可以选择插件来源。</StatusAlert>}
        {renderRows(actionable)}
      </SettingsGroup>}
      {observed.length > 0 && (searching
        ? <SettingsGroup title="仅供查看的 Profile 插件">{renderRows(observed)}</SettingsGroup>
        : <TechnicalDetails title={`仅供查看的 Profile 插件 · ${observed.length} 项${inactive > 0 ? ` · ${inactive} 项停用或待确认` : ''}`}>{renderRows(observed)}</TechnicalDetails>)}
      {searching && !rows.length && !matchesSessionBasics(query, catalog) && <EmptyState title="没有匹配的插件来源" />}
      {!searching && catalog?.plugins && !rows.length && <EmptyState title="当前 Profile 无其他插件来源" />}
    </div>
  )
}
