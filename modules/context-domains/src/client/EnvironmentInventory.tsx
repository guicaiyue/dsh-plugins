import { Badge, EmptyState, SettingsGroup } from '@dsh-harness/ui-react'
import type { AgentCatalog } from '../shared/agents/types.ts'
import { ToolInventory } from './agents/ToolInventory.tsx'
import { agentRequest } from './agents/api.ts'

export const ENVIRONMENT_TABS = [
  { value: 'profile', label: 'DSH Profile' },
  { value: 'skills', label: '技能来源' },
  { value: 'plugins', label: '插件' },
  { value: 'tools', label: '工具' },
  { value: 'mcp', label: 'MCP' },
  { value: 'models', label: '模型与提供者' },
  { value: 'context', label: '上下文注入' },
  { value: 'workspaces', label: '工作区 Preset' },
  { value: 'budget', label: '压缩预算' },
] as const

export const readProfileInventory = () => agentRequest<AgentCatalog>('catalog')

export function EnvironmentInventory({ catalog, section }: {
  catalog: AgentCatalog
  section: string
}) {
  if (section === 'tools' || section === 'mcp' || section === 'context') return <>
    {section === 'mcp' && <p className="cdx-agent-muted">MCP 服务由当前 DSH Profile 配置，可在 DSH 的 MCP 设置中调整。Preset 按工具名选择可继承的项目。</p>}
    <ToolInventory catalog={catalog} section={section} />
  </>
  if (section !== 'models') return null
  const providers = [...new Set(catalog.models.map(({ provider }) => provider))]
  return <SettingsGroup title="当前 Profile 的模型路由" description="前往 DSH 的提供者设置管理连接和凭证。">
    <p>默认模型：{catalog.defaultModel ? `${catalog.defaultModel.provider} / ${catalog.defaultModel.model}` : '宿主未返回默认模型'}</p>
    {providers.length === 0 && <EmptyState title="尚未发现模型提供者" />}
    {providers.map((provider) => <SettingsGroup key={provider} title={provider}>
      <ul className="cdx-agent-entries">{catalog.models.filter((row) => row.provider === provider).map((row) => (
        <li className="cdx-agent-line" key={row.model}>
          <code className="cdx-agent-code">{row.model}</code>
          <Badge tone={row.primary ? 'ok' : 'neutral'}>{row.primary ? '可用' : '未确认可用'}</Badge>
        </li>
      ))}</ul>
    </SettingsGroup>)}
  </SettingsGroup>
}
