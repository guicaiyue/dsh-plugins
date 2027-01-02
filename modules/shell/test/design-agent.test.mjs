import assert from 'node:assert/strict'
import test from 'node:test'

import {
  contributeChildPreset,
  listChildPresetContributions,
} from '@dsh-harness/kernel/host'
import {
  DESIGN_CHILD_HOST_PRESET_ID,
  DESIGN_CHILD_PRESET_ID,
  DESIGN_DELEGATION_TEXT,
  buildDesignChildDefinition,
  designDelegationContextText,
  registerDesignAgent,
} from '../src/host/design-agent.ts'

const CORDIS_ROOT = Symbol.for('cordis.root')

function fakeHost({ toolsVisible = true, composed = 'standard', orderBase = 1000 } = {}) {
  const root = {}
  const contexts = []
  let contextDisposed = 0
  const effects = []
  const ctx = {
    [CORDIS_ROOT]: root,
    get(name) {
      if (name === 'tools') {
        return {
          getAll: () => (toolsVisible ? [{ name: 'read' }, { name: 'preset_subagent' }] : [{ name: 'read' }]),
          get: (toolName) => (toolsVisible && toolName === 'preset_subagent' ? { name: toolName } : undefined),
        }
      }
      if (name === 'agentPresets') {
        return { composedPreset: () => composed }
      }
      if (name === 'systemPrompt') {
        return {
          getContextOrder: (name) => (name === 'WORKING_DIRECTORY' ? orderBase : undefined),
          context: (spec) => {
            contexts.push(spec)
            return () => { contextDisposed += 1 }
          },
        }
      }
      return undefined
    },
    effect(fn, label) {
      effects.push({ label, dispose: fn() })
    },
  }
  return { ctx, root, contexts, effects, countDisposed: () => contextDisposed }
}

test('设计子 Preset 定义：全局子会话用途、继承模型、不委派、技能与工具面收口', () => {
  const def = buildDesignChildDefinition()
  assert.equal(def.id, DESIGN_CHILD_PRESET_ID)
  assert.deepEqual(def.usage, ['child'])
  assert.deepEqual(def.childScope, { mode: 'global' })
  assert.deepEqual(def.model, { mode: 'inherit' })
  assert.deepEqual(def.delegation, { mode: 'off' })
  assert.deepEqual(def.skills, { mode: 'pick', keep: ['dsh-design', 'page-check'] })
  const tools = def.tools
  assert.ok(tools.includes('design_library') && tools.includes('read') && tools.includes('write'))
  assert.ok(!tools.includes('bash') && !tools.includes('pwsh'), '设计子代理不开放 shell')
  assert.match(def.persona.prefix, /不修改任何现有业务源码文件/)
  assert.match(def.persona.prefix, /dsh-design/)
  assert.match(def.persona.prefix, /action="contracts"/)
  assert.match(def.persona.prefix, /ComponentProps/)
  assert.ok(!def.persona.prefix.includes('libs/ui-react/src/contracts.json'), 'persona 不绑定 monorepo 相对路径')

  assert.match(DESIGN_DELEGATION_TEXT, /不要反复重试 list/)
  assert.match(DESIGN_DELEGATION_TEXT, /局部微调或跟进修改/)
  assert.match(DESIGN_DELEGATION_TEXT, /绝对路径/)
  assert.match(DESIGN_DELEGATION_TEXT, /暂不改业务代码/)
})

test('委派上下文：只注入给有 preset_subagent 的主会话；子会话/本设计 preset/无工具时不注入', () => {
  const host = fakeHost()
  const mainAgent = { ctx: {}, session: { header: { agentPreset: 'standard' } } }
  assert.equal(designDelegationContextText(host.ctx, { agent: mainAgent }), DESIGN_DELEGATION_TEXT)
  assert.match(DESIGN_DELEGATION_TEXT, /preset_subagent/)
  assert.match(DESIGN_DELEGATION_TEXT, /design-system/)

  assert.equal(designDelegationContextText(host.ctx, {}), '', '无真实 agent（如后台 catalog 组装）不注入')
  for (const header of [
    { parentSession: 'p1', agentPreset: 'standard' },
    { origin: 'subagent', agentPreset: 'standard' },
    { delegationDepth: 1, agentPreset: 'standard' },
  ]) {
    assert.equal(designDelegationContextText(host.ctx, { agent: { ctx: {}, session: { header } } }), '')
  }

  assert.equal(
    designDelegationContextText(fakeHost({ composed: DESIGN_CHILD_HOST_PRESET_ID }).ctx, { agent: mainAgent }),
    '',
    '本设计 preset 会话自身不再收到委派提示',
  )
  assert.equal(
    designDelegationContextText(fakeHost({ toolsVisible: false }).ctx, { agent: mainAgent }),
    '',
    '宿主组合允许名单挡住 preset_subagent 时不误报可用',
  )
})

test('registerDesignAgent：跨宿主行通过 cordis.root 共享贡献，effect 清理完整', () => {
  const host = fakeHost()
  const cleanup = registerDesignAgent(host.ctx)
  assert.equal(host.effects[0].label, 'harness-shell: design agent')
  assert.equal(host.contexts.length, 1)
  assert.equal(host.contexts[0].required, true)
  assert.equal(host.contexts[0].interpolate, false)
  assert.equal(host.contexts[0].order, 1020)

  // 模拟 context-domains 从另一行 ctx（同一个 cordis.root）读取贡献。
  const otherRow = { [CORDIS_ROOT]: host.root }
  const rows = listChildPresetContributions(otherRow)
  assert.deepEqual(rows.map((row) => [row.id, row.owner]), [['design-system', 'dsh-harness/shell']])

  // 重复贡献同 key 会覆盖而非翻倍。
  const retract = contributeChildPreset(host.ctx, { id: 'design-system', owner: 'other-owner', definition: {} })
  assert.equal(listChildPresetContributions(otherRow).length, 2)
  retract()

  host.effects[0].dispose()
  cleanup() // 幂等
  assert.deepEqual(listChildPresetContributions(otherRow), [])
  assert.equal(host.countDisposed(), 1, 'systemPrompt.context 注销一次')
})
