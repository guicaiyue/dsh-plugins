import assert from 'node:assert/strict'
import test from 'node:test'
import { installContextLimits, limitAssembly, limitMessages, type ContextLimits } from '../src/context-limits.ts'

const assembly = () => ({
  sections: [
    { name: 'deployment:persona-prefix', text: 'p' }, { name: 'tool:read', text: 'r' }, { name: 'horon:memory-policy', text: 'h' },
    { name: 'mcp:rea', text: 'rea' }, { name: 'mcp:od:tools', text: 'od' },
    { name: 'mcp-resource-servers', text: 'servers: ["od","rea"].' },
  ],
  contexts: [{ name: 'working-directory:current', text: 'w' }, { name: 'timeline:state', text: 't' }],
})
const live = (value: ReturnType<typeof assembly>) => value.sections.filter((s) => s.text !== '').map((s) => s.name)
const message = (kind: string) => ({ source: { kind } })

void test('empties blocked sections and keeps the preset persona', () => {
    const out = limitAssembly(assembly(), { sections: { mode: 'only', names: ['tool:read', 'working-directory:current'] }, mcp: { mode: 'only', names: [] } })
    assert.equal(out.sections.length, 6)
    assert.deepEqual(live(out), ['deployment:persona-prefix', 'tool:read'])
    assert.deepEqual(out.contexts.map((c) => c.name), ['working-directory:current'])
})

void test('filters MCP servers by name including the resource list', () => {
    const out = limitAssembly(assembly(), { mcp: { mode: 'exclude', names: ['rea'] } })
    assert.ok(!live(out).includes('mcp:rea'))
    assert.ok(live(out).includes('mcp:od:tools'))
    assert.equal(out.sections.at(-1)?.text, 'servers: ["od"].')
})

void test('keeps conversation messages under an allowlist', () => {
    const kinds = ['user', 'subagent-settled', 'horon', 'skill-catalog'].map(message)
    assert.deepEqual(limitMessages(kinds, { messages: { mode: 'only', names: ['skill-catalog'] } }).map((m) => m.source.kind),
    ['user', 'subagent-settled', 'skill-catalog'])
})

void test('filters only agents with limits and only entering steps', async () => {
    const handlers = new Map<string, (...args: any[]) => any>()
    const limits: ContextLimits = { messages: { mode: 'exclude', names: ['horon'] } }
    installContextLimits<string>({ on: (event, listener) => { handlers.set(event, listener) } }, (agent) => agent === 'a' ? limits : undefined)
    const step = (agent: string, kind: string) => handlers.get('agent/pre-step')!({ agent }, async () => ({ kind, messages: [message('horon')] }))
    assert.deepEqual((await step('a', 'enter')).messages, [])
    assert.equal((await step('b', 'enter')).messages.length, 1)
    assert.equal((await step('a', 'reject')).messages.length, 1)
})

void test('stays outside listeners that prepend later', async () => {
  const steps: ((...args: any[]) => any)[] = []
  let assemble!: (...args: any[]) => any
  installContextLimits<string>({
    on: (event, listener, options) => {
      if (event !== 'agent/pre-step') { assemble = listener; return () => {} }
      if (options?.prepend) steps.unshift(listener); else steps.push(listener)
      return () => { steps.splice(steps.indexOf(listener), 1) }
    },
  }, () => ({ messages: { mode: 'exclude', names: ['time-context'] } }))
  steps.unshift(async (_input: unknown, next: () => Promise<any>) => {
    const decision = await next()
    return { ...decision, messages: [...decision.messages, message('time-context')] }
  })
  await assemble({}, { agent: 'a' }, async () => ({ sections: [], contexts: [] }))
  let index = 0
  const dispatch = (): Promise<any> => {
    const step = steps[index++]
    return step ? step({ agent: 'a' }, dispatch) : Promise.resolve({ kind: 'enter', messages: [] })
  }
  assert.deepEqual((await dispatch()).messages, [])
})
