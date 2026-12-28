import { Badge, EmptyState, Input, Pagination, SettingsGroup, Skeleton } from '@dsh-harness/ui-react'
import { useState } from 'react'
import type { AgentCatalog } from '../shared/agents/types.ts'
import type { Catalog } from './kit/types.ts'
import { PluginSection } from './skills-sections.tsx'
import type { SectionActions } from './skills-sections.tsx'
import { deriveSkillsView } from './skills-view.ts'

const pageSize = 12

export function EnvironmentPlugins({ catalog, inventory, inventoryError, actions }: {
  catalog: Catalog | null
  inventory: AgentCatalog | null
  inventoryError: string
  actions: SectionActions
}) {
  const [query, setQuery] = useState('')
  const [controlsPage, setControlsPage] = useState(1)
  const [registryPage, setRegistryPage] = useState(1)
  const view = deriveSkillsView(catalog, query, 'plugin')
  const groups = view.shownPlugins.length
  const controlCount = groups + view.shownDisabledPlugins.length
  const controlsPages = Math.max(1, Math.ceil(controlCount / pageSize))
  const controlsCurrent = Math.min(controlsPage, controlsPages)
  const start = (controlsCurrent - 1) * pageSize
  const end = start + pageSize
  const controlView = {
    ...view,
    shownPlugins: view.shownPlugins.slice(start, end),
    shownDisabledPlugins: view.shownDisabledPlugins.slice(Math.max(0, start - groups), Math.max(0, end - groups)),
  }
  const matchedEntries = new Set([...view.shownPlugins, ...view.shownDisabledPlugins].map(({ entryId }) => entryId))
  const registration = inventory?.plugins
  const matches = (registration ?? []).filter(({ moduleName, entryId }) =>
    view.matchName(moduleName) || view.matchName(entryId) || matchedEntries.has(entryId))
  const registryPages = Math.max(1, Math.ceil(matches.length / pageSize))
  const registryCurrent = Math.min(registryPage, registryPages)
  return <div className="cdx-agent-flow">
    <p className="cdx-sub">插件开关作用于当前 Profile，可影响关联技能、工具和上下文注入。</p>
    <Input type="search" aria-label="搜索插件" placeholder="模块名、登记 ID、来源或技能名" value={query}
      onChange={(event) => {
        setQuery(event.currentTarget.value)
        setControlsPage(1)
        setRegistryPage(1)
      }} />
    {catalog === null ? <p role="status">尚未读取插件启停目录。</p> : controlCount === 0
      ? <EmptyState title={view.keywords ? '没有匹配的插件来源' : '暂无可管理的插件来源'} />
      : <>
        <p role="status" className="cdx-sub">插件来源 {controlCount} 组</p>
        <PluginSection view={controlView} actions={actions} manage />
        {controlsPages > 1 && <Pagination label="插件来源分页" page={controlsCurrent} pageCount={controlsPages} onChange={setControlsPage} />}
      </>}
    <SettingsGroup title="Profile 插件登记" description="只读。显示当前 Profile 登记的宿主插件行。">
      {inventoryError ? <EmptyState title="插件登记暂不可读" /> : !inventory ? <Skeleton variant="block" /> : !registration ? <EmptyState title="宿主未返回插件登记" /> : <>
        <p role="status" className="cdx-sub">匹配 {matches.length} 项 · 共 {registration.length} 项</p>
        {matches.length === 0 ? <EmptyState title={view.keywords ? '没有匹配的插件登记' : '暂无插件登记'} /> :
          <ul className="cdx-agent-entries">{matches.slice((registryCurrent - 1) * pageSize, registryCurrent * pageSize).map((row) => (
            <li key={row.entryId} className="cdx-agent-line">
              <div className="cdx-agent-lead"><strong>{row.moduleName}</strong><code className="cdx-agent-code">{row.entryId}</code></div>
              <Badge tone={row.status === 'enabled' ? 'ok' : 'neutral'}>{row.status === 'enabled' ? '已启用' : row.status === 'disabled' ? '已停用' : '状态未知'}</Badge>
            </li>
          ))}</ul>}
        {registryPages > 1 && <Pagination label="插件登记分页" page={registryCurrent} pageCount={registryPages} onChange={setRegistryPage} />}
      </>}
    </SettingsGroup>
  </div>
}
