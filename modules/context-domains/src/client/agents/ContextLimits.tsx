import { Checkbox, Field, Select, SettingsGroup, SettingsRow } from '@dsh-harness/ui-react'
import type { AgentCatalog, AgentContextLimits, AgentContextRule, AgentDefinition, AgentDiagnostic } from '../../shared/agents/types.ts'
import { fieldError, fieldId } from './model.ts'

const GROUPS = [
  { key: 'sections', title: '提示词段落与运行时上下文', hint: '按宿主登记名过滤。标为必需的执行策略由宿主补回。' },
  { key: 'messages', title: '自动注入消息', hint: '请求前插入的提醒与目录。用户消息和任务回执不受影响。' },
  { key: 'mcp', title: 'MCP 服务器说明', hint: '过滤服务器附带的提示词。MCP 工具仍在「工具」中逐项选择。' },
] as const

const MODES = [
  { value: '', label: '不限制' },
  { value: 'exclude', label: '排除选中项' },
  { value: 'only', label: '只保留选中项' },
]

interface LimitsProps {
  definition: AgentDefinition
  change: (patch: Partial<AgentDefinition>) => void
  diagnostics: readonly AgentDiagnostic[]
  catalog: AgentCatalog | null
}

export function ContextLimitsEditor({ definition, change, catalog, diagnostics }: LimitsProps) {
  const limits = definition.limits ?? {}
  const set = (key: keyof AgentContextLimits, rule: AgentContextRule | undefined): void => {
    const next: AgentContextLimits = { ...limits, [key]: rule }
    if (!rule) delete next[key]
    change({ limits: Object.keys(next).length ? next : undefined })
  }
  return <>
    {GROUPS.map((group) => {
      const rule = limits[group.key]
      // 已选但当前宿主没有登记的名字也要列出，才能取消。
      const names = [...new Set([...(catalog?.contextSources?.[group.key] ?? []), ...(rule?.names ?? [])])].sort()
      return (
        <SettingsGroup key={group.key} title={group.title}>
          <Field id={fieldId(`limits.${group.key}`)} label={`${group.title}的限制方式`} hint={group.hint} error={fieldError(diagnostics, `limits.${group.key}`)}>
            <Select value={rule?.mode ?? ''} options={MODES} onChange={(event) => {
              const mode = event.currentTarget.value
              set(group.key, mode === 'only' || mode === 'exclude' ? { mode, names: [] } : undefined)
            }} />
          </Field>
          {rule && names.length === 0 && <p className="cdx-agent-muted">当前宿主没有读到可选项。</p>}
          {rule && names.map((name) => (
            <SettingsRow key={name} label={name}>
              <Checkbox label={rule.names.includes(name) ? (rule.mode === 'only' ? '保留' : '排除') : '未选'} title={name}
                checked={rule.names.includes(name)} onChange={(next) => set(group.key, {
                  mode: rule.mode, names: next ? [...rule.names, name].sort() : rule.names.filter((item) => item !== name),
                })} />
            </SettingsRow>
          ))}
        </SettingsGroup>
      )
    })}
  </>
}
