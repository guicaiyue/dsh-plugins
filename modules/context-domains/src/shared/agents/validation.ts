import type { AgentDefinition, AgentDiagnostic, AgentRef } from './types.ts'

export const AGENT_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const PERSONA_MAX_BYTES = 16 * 1024
export const PERSONA_VARIABLES = ['model', 'provider']
export const PLUGIN_ENTRY_ID = /^[a-z\d_-]+(?:[.:][a-z\d_-]+)*$/i
const ROUTE_PART = /^[a-zA-Z0-9][a-zA-Z0-9_.:/@+ -]{0,127}$/
type ObjectValue = Record<string, unknown>

export function isAgentId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 48 && AGENT_ID.test(value)
}

export function isRecord(value: unknown): value is ObjectValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function validVersion(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1
}

export function agentRefKey(ref: AgentRef): string {
  return `${ref.id}@${ref.version}`
}

export function validateAgentDefinition(input: unknown): {
  definition: AgentDefinition | null
  diagnostics: AgentDiagnostic[]
} {
  const diagnostics: AgentDiagnostic[] = []
  let validShape = true
  const issue = (path: string, message: string, code = 'invalid-field') => {
    diagnostics.push({ severity: 'error', path, code, message })
  }
  const shape = (path: string, message: string) => {
    validShape = false
    issue(path, message)
  }
  const object = (value: unknown, path: string, allowed: readonly string[]): ObjectValue => {
    if (!isRecord(value)) {
      shape(path, '应为对象。')
      return {}
    }
    if (Object.keys(value).some((key) => !allowed.includes(key))) shape(path, '对象含有未支持的字段。')
    return value
  }
  const str = (value: unknown, path: string, limit: number): string => {
    if (typeof value !== 'string' || value.length > limit || value.includes('\u0000')) {
      shape(path, `应为不超过 ${limit} 字符的文本。`)
      return ''
    }
    return value
  }
  const bool = (value: unknown, path: string) => {
    if (typeof value !== 'boolean') shape(path, '应为布尔值。')
    return value === true
  }
  const array = (value: unknown, path: string, limit: number): unknown[] => {
    if (!Array.isArray(value) || value.length > limit) {
      shape(path, `应为不超过 ${limit} 项的列表。`)
      return []
    }
    return value
  }
  const names = (value: unknown, path: string, limit: number, pattern = /^[a-z0-9][a-z0-9_-]*$/): string[] => {
    const items = array(value, path, limit)
    const result = items.map((item, index) => str(item, `${path}.${index}`, 160))
    if (result.some((item) => !pattern.test(item))) shape(path, '名单包含无效名称。')
    if (new Set(result).size !== result.length) shape(path, '名单包含重复项。')
    return result.sort()
  }
  const ref = (value: unknown, path: string): AgentRef => {
    const row = object(value, path, ['id', 'version'])
    if (!isAgentId(row.id) || !validVersion(row.version)) {
      shape(path, '请重新选择有效的 Preset。')
      return { id: '', version: 1 }
    }
    return { id: row.id, version: row.version }
  }

  const root = object(input, 'definition', [
    'id', 'name', 'description', 'usage', 'persona', 'model', 'context', 'tools', 'plugins', 'skills', 'delegation', 'childScope', 'limits', 'workspaceIds',
  ])
  const id = str(root.id, 'id', 48)
  if (!isAgentId(id)) shape('id', 'ID 须使用小写字母、数字和单连字符，最多 48 字符。')
  const name = str(root.name, 'name', 64).trim()
  if (name === '') issue('name', '请填写显示名。', 'incomplete')
  const usage = array(root.usage, 'usage', 2).filter((item): item is 'primary' | 'child' => {
    if (item === 'primary' || item === 'child') return true
    shape('usage', '请选择主会话、子会话或两者。')
    return false
  })
  if (usage.length === 0) issue('usage', '至少选择一种用途。', 'incomplete')
  if (new Set(usage).size !== usage.length) shape('usage', '名单包含重复项。')
  const persona = object(root.persona, 'persona', ['prefix', 'suffix'])
  const prefix = str(persona.prefix, 'persona.prefix', PERSONA_MAX_BYTES)
  const suffix = str(persona.suffix, 'persona.suffix', PERSONA_MAX_BYTES)
  if (prefix.trim() === '') issue('persona.prefix', '请填写主要指令。', 'incomplete')
  if (new TextEncoder().encode(prefix + suffix).length > PERSONA_MAX_BYTES) {
    shape('persona', '主要指令和补充指令合计不能超过 16 KiB。')
  }
  for (const [part, value] of Object.entries({ prefix, suffix })) {
    const matches = value.matchAll(/\{\{(.*?)\}\}/gs)
    if ([...matches].some((match) => !PERSONA_VARIABLES.includes(match[1] ?? ''))) {
      issue(`persona.${part}`, '仅支持 {{model}} 和 {{provider}} 变量。', 'unknown-variable')
    }
  }
  const modelObject = object(root.model, 'model', isRecord(root.model) && root.model.mode === 'fixed'
    ? ['mode', 'provider', 'model', 'effort'] : ['mode'])
  let model: AgentDefinition['model'] = { mode: 'inherit' }
  if (modelObject.mode === 'fixed') {
    const provider = str(modelObject.provider, 'model.provider', 128)
    const modelId = str(modelObject.model, 'model.model', 128)
    const effort = modelObject.effort === undefined ? '' : str(modelObject.effort, 'model.effort', 128)
    for (const [field, value] of Object.entries({ provider, model: modelId, effort })) {
      if (value && !ROUTE_PART.test(value)) shape(`model.${field}`, '模型路由格式无效。')
    }
    if (!provider || !modelId) issue('model', '请选择提供者和模型。', 'incomplete')
    model = { mode: 'fixed', provider, model: modelId, ...(effort ? { effort } : {}) }
  } else if (modelObject.mode !== 'inherit') shape('model.mode', '请选择模型模式。')
  const context = object(root.context, 'context', ['instructions', 'time', 'optionalRuntime', 'compaction'])
  const skillObject = object(root.skills, 'skills', isRecord(root.skills) && root.skills.mode === 'pick'
    ? ['mode', 'keep', 'source'] : ['mode'])
  let skills: AgentDefinition['skills'] = { mode: 'off' }
  if (skillObject.mode === 'all') skills = { mode: 'all' }
  else if (skillObject.mode === 'pick') {
    skills = { mode: 'pick', keep: names(skillObject.keep, 'skills.keep', 512) }
    if (skillObject.source !== undefined) {
      const source = object(skillObject.source, 'skills.source', ['id', 'digest'])
      const sourceId = str(source.id, 'skills.source.id', 160)
      const digest = str(source.digest, 'skills.source.digest', 64)
      if (!sourceId || !/^[a-f0-9]{64}$/.test(digest)) shape('skills.source', '技能预设来源无效。')
      else skills.source = { id: sourceId, digest }
    }
  } else if (skillObject.mode !== 'off') shape('skills.mode', '请选择技能模式。')

  const delegationObject = object(root.delegation, 'delegation', isRecord(root.delegation) && root.delegation.mode === 'spawn'
    ? ['mode', 'children', 'default', 'maxDepth']
    : isRecord(root.delegation) && root.delegation.mode === 'native' ? ['mode', 'maxDepth'] : ['mode'])
  let delegation: AgentDefinition['delegation'] = { mode: 'off' }
  if (delegationObject.mode === 'spawn') {
    const children = array(delegationObject.children, 'delegation.children', 32)
      .map((item, index) => ref(item, `delegation.children.${index}`))
      .sort((a, b) => agentRefKey(a).localeCompare(agentRefKey(b)))
    const defaultChild = delegationObject.default == null ? null : ref(delegationObject.default, 'delegation.default')
    const keys = new Set(children.map(agentRefKey))
    if (keys.size !== children.length) shape('delegation.children', '子 Preset 名单包含重复项。')
    if (children.length === 0) issue('delegation.children', '请至少选择一个子 Preset。', 'incomplete')
    if (defaultChild === null || !keys.has(agentRefKey(defaultChild))) {
      issue('delegation.default', '请从已选的子 Preset 中选择默认项。', 'incomplete')
    }
    if (delegationObject.maxDepth !== 1) shape('delegation.maxDepth', '最多支持一层委派。')
    if (children.some((item) => item.id === id)) issue('delegation.children', '不能委派给自身。', 'self-reference')
    if (usage.includes('child')) issue('delegation', '子 Preset 不能继续委派。', 'delegation-depth')
    delegation = { mode: 'spawn', children, default: defaultChild, maxDepth: 1 }
  } else if (delegationObject.mode === 'native') {
    if (delegationObject.maxDepth !== 1) shape('delegation.maxDepth', '最多支持一层委派。')
    if (!usage.includes('primary') || usage.includes('child')) issue('delegation', '原生委派仅用于主会话 Preset。', 'delegation-depth')
    delegation = { mode: 'native', maxDepth: 1 }
  } else if (delegationObject.mode !== 'off') shape('delegation.mode', '请选择委派模式。')

  const plugins = root.plugins === undefined ? undefined : array(root.plugins, 'plugins', 128).map((item, index) => {
    const path = `plugins.${index}`
    const source = object(item, path, ['entryId', 'enabled', 'skills', 'tools'])
    const entryId = str(source.entryId, `${path}.entryId`, 160)
    if (!PLUGIN_ENTRY_ID.test(entryId)) shape(path, '插件行 ID 无效。')
    return {
      entryId, enabled: bool(source.enabled, `${path}.enabled`),
      skills: names(source.skills, `${path}.skills`, 512),
      tools: names(source.tools, `${path}.tools`, 64, /^[a-zA-Z0-9_-]{1,64}$/),
    }
  }).sort((a, b) => a.entryId.localeCompare(b.entryId))
  if (plugins && new Set(plugins.map(({ entryId }) => entryId)).size !== plugins.length) {
    shape('plugins', '插件行名单包含重复项。')
  }

  let childScope: AgentDefinition['childScope']
  if (root.childScope !== undefined) {
    const scope = object(root.childScope, 'childScope', isRecord(root.childScope) && root.childScope.mode === 'local'
      ? ['mode', 'parents'] : ['mode'])
    if (!usage.includes('child')) issue('childScope', '只有子会话用途可以设置可见范围。')
    if (scope.mode === 'global') childScope = { mode: 'global' }
    else if (scope.mode === 'local') {
      const parents = names(scope.parents, 'childScope.parents', 64, /^(?:custom:[a-z0-9]+(?:-[a-z0-9]+)*|dsh:[a-zA-Z0-9._-]{1,150})$/)
      if (parents.some((parent) => parent.startsWith('custom:') && !isAgentId(parent.slice(7)))) {
        shape('childScope.parents', '主 Preset 标识无效。')
      }
      if (!parents.length) issue('childScope.parents', '请绑定至少一个主 Preset。', 'incomplete')
      if (parents.includes(`custom:${id}`)) issue('childScope.parents', '不能绑定自身。', 'self-reference')
      childScope = { mode: 'local', parents }
    } else shape('childScope.mode', '请选择子 Preset 的可见范围。')
  }

  let limits: AgentDefinition['limits']
  if (root.limits !== undefined) {
    const rows = object(root.limits, 'limits', ['sections', 'messages', 'mcp'])
    limits = {}
    for (const key of ['sections', 'messages', 'mcp'] as const) {
      if (rows[key] === undefined) continue
      const rule = object(rows[key], `limits.${key}`, ['mode', 'names'])
      if (rule.mode !== 'exclude' && rule.mode !== 'only') shape(`limits.${key}.mode`, '请选择限制方式。')
      limits[key] = {
        mode: rule.mode === 'only' ? 'only' : 'exclude',
        names: names(rule.names, `limits.${key}.names`, 256, /^[A-Za-z0-9_.:/@ -]{1,160}$/),
      }
    }
  }

  let workspaceIds: string[] | undefined
  if (root.workspaceIds !== undefined) {
    const ids = names(root.workspaceIds, 'workspaceIds', 64, /^[a-z0-9._-]{1,128}$/i)
    if (!usage.includes('primary')) issue('workspaceIds', '只有包含主会话用途的 Preset 可以绑定工作区。')
    if (ids.length > 0) workspaceIds = ids
  }

  const normalized: AgentDefinition = {
    id, name, description: str(root.description, 'description', 500).trim(),
    usage: usage.sort(), persona: { prefix, suffix }, model,
    context: {
      instructions: bool(context.instructions, 'context.instructions'),
      time: bool(context.time, 'context.time'),
      optionalRuntime: bool(context.optionalRuntime, 'context.optionalRuntime'),
      ...(context.compaction === undefined ? {} : { compaction: bool(context.compaction, 'context.compaction') }),
    },
    tools: names(root.tools, 'tools', 64, /^[a-zA-Z0-9_-]{1,64}$/),
    ...(plugins === undefined ? {} : { plugins }), skills, delegation,
    ...(childScope ? { childScope } : {}),
    ...(workspaceIds ? { workspaceIds } : {}),
    ...(limits ? { limits } : {}),
  }
  return { definition: validShape ? normalized : null, diagnostics }
}
