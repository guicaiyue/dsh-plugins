import type { AgentDefinition, AgentPromptStaticSource } from '../../shared/agents/types.ts'
import { listPluginInfos } from '../plugins.ts'
import type { HostCtx } from '../types.ts'
import { nativePresets, type NativeInventory } from './native.ts'

type Status = AgentPromptStaticSource['status']

/** 仅检查已知组件的声明；不执行插件、不读取任意插件配置或工作区文件。 */
export async function staticPromptSources(ctx: HostCtx, presetId: string, definition?: AgentDefinition) {
  const staticSources: AgentPromptStaticSource[] = []
  const warnings: string[] = []
  let preset: NativeInventory | undefined
  try {
    const inventory = await nativePresets(ctx)?.compositionInventory?.()
    preset = inventory?.find(item => item.id === presetId)
  } catch { /* 仍可独立查询宿主插件 */ }
  if (!preset?.rows || preset.broken) warnings.push('Preset 组件清单不可用或异常，无法完整判断静态来源。')

  const rows = preset?.rows ?? []
  function add(id: string, source: string, timing: string, condition: string, template?: string) {
    const plugin = `@deepseek-ai/dsh-${id}`
    const matches = rows.filter(row => row.moduleName === plugin && row.enabled !== false)
    if (!matches.length) return
    const status: Status = preset?.broken ? 'unknown'
      : matches.some(row => row.enabled === true && (row.fiberState === undefined || row.fiberState === 2)) ? 'configured'
      : matches.some(row => row.enabled === 'conditional') ? 'possible' : 'unknown'
    staticSources.push({ source, plugin, timing, condition, status, ...(template ? { template } : {}) })
  }

  add('persona', 'persona:prefix', '组装系统提示词时', '主要指令非空时提供。', definition?.persona.prefix)
  add('persona', 'persona:suffix', '组装系统提示词时', '补充指令可能附加委派说明。', definition?.persona.suffix)
  if (definition?.context.optionalRuntime !== false) {
    add('persona', 'runtime-context', '请求准备时', '可选运行上下文开启时，内容取决于工作目录和执行环境。')
  }
  add('agent-instructions', 'agent-instructions', '加载目录指令时', '按用户与项目目录中适用的指令文件生成。')
  add('time-context', 'time-context', '请求前', '时间与时区根据实际轮次和步骤采样。')
  add('tool-skill', 'skill-catalog', '准备技能目录时', '取决于可用技能、会话目录与技能名单。')
  add('tool-skill', 'skill-invocation', '调用技能时', '仅在触发相应技能时提供正文。')

  const plugins = await listPluginInfos(ctx)
  const memory = plugins.infos.filter(row => row?.entryId === 'harness-memory' || row?.moduleName === 'dsh-harness/memory')
  if (!plugins.available) warnings.push('宿主插件清单不可用，Horon 启用状态未知。')
  if (!plugins.available || memory.some(row => row.enabled !== false)) {
    staticSources.push({
      source: 'horon', plugin: 'dsh-harness/memory', timing: '会话生命周期钩子',
      condition: '宿主级来源，是否提醒或拦截取决于记忆策略与会话状态。',
      status: memory.some(row => row.enabled === true) ? 'possible' : 'unknown',
    })
  }
  return { staticSources, ...(warnings.length ? { staticWarning: warnings.join(' ') } : {}) }
}
