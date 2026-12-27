import { Badge, Button, Checkbox, EmptyState, Filter, Input, Popover, SettingsGroup, StatusAlert } from '@dsh-harness/ui-react'
import { useState } from 'react'
import type { AgentToolOption } from '../../shared/agents/types.ts'
import type { EditingProps } from './IdentitySections.tsx'
import { fieldId } from './model.ts'

const TOOL_LABELS: Record<string, string> = {
  read: '读取文件', read_image: '读取图片', write: '覆盖文件', edit: '修改文件',
  apply_patch: '应用补丁', glob: '按名称搜索文件', grep: '搜索文本内容', bash: '运行 Bash', pwsh: '运行 PowerShell',
  shell: '运行终端命令', skill: '调用技能', subagent: '委派给子代理', run_code: '运行 PTC 代码',
}
const TOOL_GROUPS = [
  { key: 'files', label: '文件系统' }, { key: 'search', label: '搜索' },
  { key: 'terminal', label: '终端' }, { key: 'derived', label: '派生入口' },
] as const

export function toolLabel(name: string): string {
  return TOOL_LABELS[name] ?? name
}

export function ToolSection({ definition, catalog, change, activeTools, onOpenSkills, onOpenDelegation, derivedTools }: EditingProps & {
  activeTools: readonly string[]
  onOpenSkills: () => void
  onOpenDelegation: () => void
  derivedTools: readonly string[]
}) {
  const [query, setQuery] = useState('')
  const [onlyChanged, setOnlyChanged] = useState(false)
  const [onlySelected, setOnlySelected] = useState(false)
  const tools = catalog?.tools ?? []
  const selected = new Set(definition.tools)
  const changeSet = new Set([...activeTools, ...definition.tools].filter((name) => selected.has(name) !== activeTools.includes(name)))
  const match = (tool: AgentToolOption): boolean => {
    const enabled = selected.has(tool.name) || derivedTools.includes(tool.name)
    return (!onlyChanged || changeSet.has(tool.name))
      && (!onlySelected || enabled)
      && `${toolLabel(tool.name)} ${tool.name} ${tool.source}`.toLocaleLowerCase().includes(String(query).trim().toLocaleLowerCase())
  }
  const unresolved = definition.tools.filter((name) => !tools.some((option) => option.name === name))
  const visible = tools.filter(match)
  const shell = definition.tools.some((name) => ['shell', 'bash', 'pwsh'].includes(name))
  const setTools = (names: readonly string[], state: boolean): void => {
    const next = new Set(definition.tools)
    for (const name of names) {
      if (state) next.add(name)
      else next.delete(name)
    }
    change({ tools: [...next].sort() })
  }

  return (
    <div className="cdx-agent-flow">
      <Filter label="筛选工具" actions={<Button variant="ghost" size="sm" onClick={() => change({ tools: [] })}>恢复默认</Button>}>
        <Input id={fieldId('tools')} type="search" value={query} onChange={(event) => setQuery(String(event.currentTarget.value ?? ''))} aria-label="搜索工具" placeholder="搜索工具名称或用途" className="cdx-agent-filter-text" />
        <Checkbox label="只看改动" checked={onlyChanged} onChange={setOnlyChanged} />
        <Checkbox label="仅看已选" checked={onlySelected} onChange={setOnlySelected} />
      </Filter>
      <div className="cdx-agent-line">
        <span className="cdx-agent-muted" role="status">已选 {selected.size} 项 · 命中 {visible.length} 项</span>
        {selected.size === 0 && <Badge>零手动工具</Badge>}
      </div>
      {shell && <StatusAlert tone="warn">终端也能写入文件，取消编辑工具不会阻止终端写入。</StatusAlert>}
      {catalog === null && <StatusAlert tone="warn">工具目录尚未读取。草稿中的选择会保留。</StatusAlert>}
      {TOOL_GROUPS.map((group) => {
        const rows = visible.filter((tool) => tool.category === group.key)
        if (rows.length === 0) return null
        const eligible = rows.filter((tool) => tool.available && tool.category !== 'derived').map((tool) => tool.name)
        const checked = eligible.filter((name) => selected.has(name)).length
        return (
          <SettingsGroup key={group.key} title={group.label} description={group.key === 'derived' ? '由技能与子代理配置生成。' : `已选 ${rows.filter((tool) => selected.has(tool.name)).length} / ${rows.length}`}>
            {eligible.length > 0 && <Checkbox checked={eligible.length === checked} indeterminate={checked > 0 && checked < eligible.length} label={`${group.label}：选中当前筛选的 ${eligible.length} 项`} onChange={(next) => setTools(eligible, next)} />}
            <ul className="cdx-agent-entries">
              {rows.map((tool) => (
                <li key={tool.name} className="cdx-agent-stack">
                  <div className="cdx-agent-line">
                    {tool.category === 'derived' ? (
                      <Button size="sm" variant="ghost" onClick={tool.name === 'skill' ? onOpenSkills : onOpenDelegation}>{toolLabel(tool.name)}</Button>
                    ) : (
                      <Checkbox label={toolLabel(tool.name)} checked={selected.has(tool.name)} disabled={!tool.available && !selected.has(tool.name)} onChange={(next) => setTools([tool.name], next)} />
                    )}
                    <div className="cdx-agent-row">
                      <code className="cdx-agent-code">{tool.name}</code>
                      {tool.writes && <Badge tone="warn">可写入</Badge>}
                      {!tool.available ? <Badge tone="warn">不可用</Badge> : tool.category === 'derived' ? <Badge>{derivedTools.includes(tool.name) ? '已派生' : '未派生'}</Badge> : null}
                      <Popover variant="ghost" size="sm" align="end" label={`${toolLabel(tool.name)}的来源与限制`} trigger="详情">
                        <div className="cdx-agent-stack">
                          <strong>{toolLabel(tool.name)}</strong>
                          <p className="cdx-agent-muted">提供者 <code className="cdx-agent-code">{tool.source}</code></p>
                          <p className="cdx-agent-muted">工具能否执行由宿主在调用时裁决。</p>
                        </div>
                      </Popover>
                    </div>
                  </div>
                  {tool.reason && <p className="cdx-agent-muted">{tool.reason}</p>}
                </li>
              ))}
            </ul>
          </SettingsGroup>
        )
      })}
      {visible.length === 0 && catalog && <EmptyState title="没有匹配的工具" description="修改搜索或筛选条件查看其他工具。" />}
      {unresolved.length > 0 && <SettingsGroup title="未解析的工具" description="草稿值已保留。可移除后从目录选择替代工具。">
        {unresolved.map((name) => <div key={name} className="cdx-agent-line"><code className="cdx-agent-code">{name}</code><Button size="sm" onClick={() => setTools([name], false)}>移除 {name}</Button></div>)}
      </SettingsGroup>}
    </div>
  )
}
