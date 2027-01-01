import type { AgentDefinition, AgentDiagnostic, AgentModel, AgentRef, AgentUsage } from '../../shared/agents/types.ts'

export const PROMPT_PART_LABELS = { prefix: '主要指令', suffix: '补充指令' }

export const SECTIONS = [
  { key: 'plugins', label: '插件', description: '选择来源，再调整随附的技能与工具' },
  { key: 'basic', label: '基本信息', description: '名称、职责与使用入口' },
  { key: 'workspace', label: '工作区', description: '绑定工作区，并针对工作区设置默认 Preset' },
  { key: 'persona', label: '系统提示词', description: '设置模型在此 Preset 下遵循的指令' },
  { key: 'model', label: '模型', description: '会话如何选择模型和推理强度' },
  { key: 'tools', label: '工具', description: '配置模型可请求的工具' },
  { key: 'skills', label: '技能', description: '技能工具与模型可见的目录' },
  { key: 'context', label: '上下文', description: '选择此组合提供的上下文来源' },
  { key: 'delegation', label: '子 Preset', description: '设置子 Preset 的可见范围与主会话可用的委派入口' },
] as const
export type AgentSection = typeof SECTIONS[number]['key']

const BASIC_PATHS = ['id', 'name', 'description', 'usage']
export const SKILL_LABELS = { off: '技能关闭', all: '跟随可见目录', pick: '只保留选中项' }

export function groupOf(path: string): AgentSection | undefined {
  const key = path.split(/[.\[]/, 1)[0]
  if (key === 'childScope') return 'delegation'
  if (key === 'limits') return 'context'
  if (key === 'workspaceIds') return 'workspace'
  if (BASIC_PATHS.some((field) => field === key)) return 'basic'
  return SECTIONS.find((section) => section.key === key)?.key
}

export function fieldError(diagnostics: readonly AgentDiagnostic[], path: string): string | undefined {
  return diagnostics.find((item) => item.severity === 'error' && (item.path === path || item.path.startsWith(`${path}.`)))?.message
}

export function fieldId(path: string): string {
  return `cdx-agent-field-${path.replace(/[^a-zA-Z0-9-]/g, '-')}`
}

export function labelOf(path: string): string {
  const labels: Record<string, string> = {
    id: '稳定 ID', name: '显示名称', description: '职责说明', usage: '用途',
    persona: '系统提示词', 'persona.prefix': PROMPT_PART_LABELS.prefix, 'persona.suffix': PROMPT_PART_LABELS.suffix,
    model: '模型策略', 'model.provider': '提供者', 'model.model': '模型', 'model.effort': '推理强度',
    plugins: '插件来源', tools: '工具', skills: '技能模式', 'skills.keep': '技能保留名单', 'skills.source': '旧技能名单',
    context: '上下文', 'context.instructions': '用户与目录指令', 'context.time': '时间信息',
    'context.optionalRuntime': '可选运行时上下文', 'context.compaction': '会话压缩', delegation: '子 Preset',
    childScope: '子 Preset 可见范围', 'childScope.parents': '允许调用的主 Preset',
    workspaceIds: '绑定工作区',
    'delegation.children': '可调用子 Preset', 'delegation.default': '默认子 Preset',
    compaction: '压缩', limits: '上下文限制', 'limits.sections': '提示词段落限制', 'limits.messages': '自动注入限制', 'limits.mcp': 'MCP 说明限制', policy: '审批与沙箱', memory: '记忆',
  }
  return labels[path] ?? labels[path.split(/[.\[]/, 1)[0] ?? ''] ?? path
}

export function usageLabel(usage: readonly AgentUsage[]): string {
  if (usage.length === 2) return '主会话与子会话'
  if (usage.includes('primary')) return '主会话'
  if (usage.includes('child')) return '子会话'
  return '用途待填写'
}

export function modelLabel(model?: AgentModel | null): string {
  if (model === undefined || model === null) return '未读取'
  if (model.mode === 'inherit') return '跟随默认'
  if (!model.provider || !model.model) return '固定模型待选择'
  return [model.provider, model.model, model.effort].filter(Boolean).join(' / ')
}

export function refValue(ref: AgentRef): string {
  return `${ref.id}@${ref.version}`
}

export function suggestId(name: string): string {
  const value = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return value.slice(0, 48).replace(/-+$/g, '')
}

export function equivalent(first: AgentDefinition | undefined, second: AgentDefinition | undefined): boolean {
  return JSON.stringify(first) === JSON.stringify(second)
}

export function difference(before: AgentDefinition | undefined, after: AgentDefinition): { path: string; previous: unknown; value: unknown }[] {
  const paths: (keyof AgentDefinition)[] = ['id', 'name', 'description', 'usage', 'persona', 'model', 'plugins', 'tools', 'skills', 'context', 'delegation', 'childScope', 'workspaceIds']
  return paths.flatMap((path) => {
    const previous = before?.[path]
    const value = after[path]
    if (JSON.stringify(previous) === JSON.stringify(value)) return []
    if (path === 'persona' || path === 'context') {
      return Object.entries(after[path]).flatMap(([key, next]) => {
        const group = before?.[path] as Record<string, unknown> | undefined
        return group?.[key] === next ? [] : [{ path: `${path}.${key}`, previous: group?.[key], value: next }]
      })
    }
    return [{ path, previous, value }]
  })
}

export function diffValue(value: unknown): string {
  if (value === undefined || value === null) return '—'
  if (typeof value === 'boolean') return value ? '开启' : '关闭'
  if (typeof value === 'string') return value || '空'
  if (typeof value === 'number') return String(value)
  if (Array.isArray(value) && value.every((item) => typeof item === 'string')) return value.join('、') || '无'
  if (typeof value === 'object' && 'mode' in value) {
    if ('model' in value) return modelLabel(value as AgentModel)
    if (value.mode === 'global') return '全局'
    if (value.mode === 'local' && 'parents' in value && Array.isArray(value.parents)) {
      return `局部 · ${value.parents.join('、') || '未绑定主 Preset'}`
    }
    if (value.mode === 'native') return 'DSH 默认子代理'
    if (value.mode === 'inherit') return '跟随默认'
    if (value.mode === 'all') return '跟随可见目录'
    if (value.mode === 'off') return '关闭'
    if (value.mode === 'pick' && 'keep' in value && Array.isArray(value.keep)) return `只保留：${value.keep.join('、') || '空名单'}`
    if (value.mode === 'spawn' && 'children' in value && Array.isArray(value.children)) {
      const fallback = 'default' in value && value.default !== null ? refValue(value.default as AgentRef) : '待选择'
      return `${value.children.map(refValue).join('、') || '空名单'}；默认 ${fallback}`
    }
  }
  return JSON.stringify(value, null, 2)
}

export function focusField(path: string): void {
  requestAnimationFrame(() => {
    const direct = document.getElementById(fieldId(path))
    const root = document.getElementById(`cdx-agent-section-${groupOf(path)}`)
    const fallback = root?.querySelector<HTMLElement>('input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)')
    ;(direct ?? fallback ?? root)?.focus()
  })
}
