import { isAgentId, isRecord, validateAgentDefinition } from '../../shared/agents/validation.ts'
import type { AgentPreview } from '../../shared/agents/types.ts'
import { serviceOf, type HostCtx } from '../types.ts'
import { AgentError, badAgentRequest } from './errors.ts'
import type { NativeAgent } from './native.ts'
interface AgentServiceLike {
  list(): Promise<readonly { id: string; activeVersion: number | null; usage: readonly string[]; status: string }[]>
  detail(id: string): Promise<{ id: string; activeVersion: number | null; usage: readonly string[]; status: string; archived: boolean; versions: readonly { version: number; presetId: string; status: string }[] }>
  preview(definition: unknown): Promise<AgentPreview>
}

export const AGENT_CONFIG_TOOL = 'agent_config'

interface ConfigVisibility {
  visible: ReadonlyMap<string, number>
  entries: ReadonlyMap<string, {
    activeVersion: number | null
    activeScoped: boolean
    scopedVersions: ReadonlySet<number>
  }>
}

export function registerAgentConfigTool(
  ctx: HostCtx, agents: AgentServiceLike,
  visibility: (agent?: NativeAgent) => Promise<ConfigVisibility>,
): void {
  const inject = ctx.inject?.bind(ctx)
  const install = (scoped: HostCtx) => {
    const tools = serviceOf<{ register(definition: unknown): () => void }>(scoped, 'tools')
    if (!tools?.register) return
    const effect = () => tools.register({
      name: AGENT_CONFIG_TOOL,
      description: 'List or describe custom Preset versions, validate a proposed configuration, or produce a draft for the user to import. This tool cannot modify configuration.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'describe', 'preview', 'save_draft'] },
          id: { type: 'string' },
          definition: { type: 'object', description: 'A declarative custom Preset definition.' },
        },
        required: ['action'],
        additionalProperties: false,
      },
      output: { schema: { type: 'string' }, render: (_args: unknown, value: unknown) => [{ type: 'text', text: String(value) }] },
      async execute(args: unknown, exec?: { agent?: NativeAgent }): Promise<string> {
        try {
          if (!isRecord(args)) throw badAgentRequest('请传入操作参数。')
          if (args.action === 'list') {
            const { visible, entries } = await visibility(exec?.agent)
            const list = (await agents.list()).flatMap(({ id, activeVersion, usage, status }) => {
              const entry = entries.get(id)
              if (!entry || entry.activeVersion !== activeVersion) return []
              if (!entry.activeScoped) return [{ id, activeVersion, usage, status }]
              const version = visible.get(id)
              return version === activeVersion ? [{ id, activeVersion, usage: ['child'], status }] : []
            })
            return JSON.stringify({ ok: true, value: list })
          }
          if (args.action === 'describe' && isAgentId(args.id)) {
            const { visible, entries } = await visibility(exec?.agent)
            const entry = entries.get(args.id)
            const unavailable = () => new AgentError(404, 'agent-not-found', '找不到此 Preset。')
            const allowed = visible.get(args.id)
            if (!entry || (entry.activeScoped && allowed === undefined)) throw unavailable()
            const { id, activeVersion, usage, status, versions, archived } = await agents.detail(args.id)
            if (entry.activeVersion !== activeVersion) throw unavailable()
            return JSON.stringify({
              ok: true, value: { id, activeVersion, usage: entry.activeScoped ? ['child'] : usage, status, archived,
                versions: versions.filter((row) => !entry.scopedVersions.has(row.version) || row.version === allowed)
                  .map(({ version, presetId, status }) => ({ version, presetId, status })) },
            })
          }
          if (args.action === 'preview' || args.action === 'save_draft') {
            const { definition } = validateAgentDefinition(args.definition)
            if (definition?.delegation.mode === 'spawn') {
              throw badAgentRequest('已有固定引用请通过驾驶舱检查。')
            }
            const { diff: _diff, ...preview } = await agents.preview(args.definition)
            const value = args.action === 'preview' ? preview : {
              ...preview, definition: validateAgentDefinition(args.definition).definition, persisted: false, source: 'agent',
              message: '此宿主未向模型工具授予写入权限。把配置交给用户在 Preset 页面导入草稿。',
            }
            return JSON.stringify({ ok: true, value })
          }
          throw badAgentRequest('操作必须为 list、describe、preview 或 save_draft。')
        } catch (error) {
          const failure = error instanceof AgentError ? { code: error.code, message: error.message } : {
            code: 'internal', message: '当前无法处理 Preset 配置。',
          }
          return JSON.stringify({ ok: false, error: failure })
        }
      },
    })
    if (scoped.effect) scoped.effect(effect, 'context-domains: agent_config')
    else effect()
  }
  if (inject) inject(['tools'], install)
  else install(ctx)
}
