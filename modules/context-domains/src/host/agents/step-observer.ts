import type { AgentContextContribution, AgentInspection } from '../../shared/agents/types.ts'
import type { NativeAgent } from './native.ts'
import { toolNames } from './tool-inventory.ts'

interface ToolSnapshot {
  agent?: NativeAgent
  toolStep?: { declarations: ReadonlyArray<{ name: string }> }
}

interface StepDecision {
  kind?: string
  messages?: ReadonlyArray<{ source?: { kind?: unknown; name?: unknown } }>
}

type StepRecord = { step: NonNullable<AgentInspection['step']>; contributions: AgentContextContribution[] }

export function createStepObserver() {
  const pending = new WeakMap<NativeAgent, string[]>()
  const records = new WeakMap<NativeAgent, StepRecord>()

  function capture({ agent, toolStep }: ToolSnapshot) {
    if (agent && toolStep) pending.set(agent, toolNames(toolStep.declarations))
  }

  function record(agent: NativeAgent | undefined, value: unknown) {
    if (!agent) return
    const decision = value as StepDecision | undefined
    const tools = pending.get(agent)
    pending.delete(agent)
    if (!tools || decision?.kind !== 'enter') return
    const names = new Map<string, AgentContextContribution>()
    for (const { source } of decision.messages ?? []) {
      if (source?.kind === 'skill-catalog') names.set('skill-catalog', {
        name: 'skill-catalog', source: '@deepseek-ai/dsh-tool-skill', scope: '最近观测的会话步骤',
        control: '技能模式与会话名单', status: 'observed', detail: '预处理结果包含技能摘要消息。',
      })
      if (source?.kind === 'skill-invocation' && typeof source.name === 'string' && /^[a-zA-Z0-9_.-]{1,128}$/.test(source.name)) {
        names.set(`skill-invocation:${source.name}`, {
          name: `skill-invocation · ${source.name}`, source: '@deepseek-ai/dsh-tool-skill', scope: '最近观测的会话步骤',
          control: '用户显式调用', status: 'observed', detail: '预处理结果包含技能正文消息。',
        })
      }
      if (source?.kind === 'horon') names.set('horon', {
        name: 'Horon 提醒', source: 'dsh-harness/memory', scope: '最近观测的会话步骤',
        control: '记忆模块生命周期钩子', status: 'observed', detail: '预处理结果包含 Horon 消息。',
      })
    }
    records.set(agent, { step: { tools, observedAt: new Date().toISOString() }, contributions: [...names.values()] })
  }

  function clear(agent: NativeAgent | undefined) {
    if (agent) {
      pending.delete(agent)
      records.delete(agent)
    }
  }

  return { capture, record, clear, get: (agent: NativeAgent) => records.get(agent) }
}
