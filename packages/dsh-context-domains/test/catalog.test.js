// 工具目录要同时支持 DSH 0.2 和 0.3：
//   0.3：ctx.tools.getAll(scope)，无 root registry 时抛 TOOL_REGISTRY_UNAVAILABLE；
//   0.2：ctx.tools.definitions(scope)。
// 0.3 的 PTC root 只返回 run_code 一项，这是宿主定义，插件照实列出即可。
import assert from 'node:assert/strict'
import test from 'node:test'
import { readTools } from '../lib/catalog.js'

function makeCtx(tools, warnings) {
  return {
    get(name) {
      return name === 'tools' ? tools : undefined
    },
    logger: { warn: (message) => warnings.push(message) },
  }
}

test('DSH 0.3：优先用 tools.getAll(scope)，并原样返回条目', () => {
  const warnings = []
  let received
  const scope = { id: 'agent-scope' }
  const ctx = makeCtx(
    {
      getAll(value) {
        received = value
        return [{ name: 'run_code', description: 'PTC root', parameters: { type: 'object' } }]
      },
      definitions() {
        throw new Error('definitions must not be used when getAll exists')
      },
    },
    warnings,
  )
  const result = readTools(ctx, { scope })
  assert.equal(received, scope)
  assert.equal(result.available, true)
  assert.deepEqual(
    result.items.map((item) => item.name),
    ['run_code'],
  )
  assert.equal(warnings.length, 0)
})

test('DSH 0.2：没有 getAll 时回退 tools.definitions(scope)', () => {
  const warnings = []
  let received
  const scope = { id: 'old-scope' }
  const ctx = makeCtx(
    {
      definitions(value) {
        received = value
        return [{ name: 'bash', description: 'shell', parameters: { type: 'object' } }]
      },
    },
    warnings,
  )
  const result = readTools(ctx, { scope })
  assert.equal(received, scope)
  assert.equal(result.available, true)
  assert.deepEqual(
    result.items.map((item) => item.name),
    ['bash'],
  )
  assert.equal(warnings.length, 0)
})

test('DSH 0.3：TOOL_REGISTRY_UNAVAILABLE 时降级为空目录并记录告警', () => {
  const warnings = []
  const ctx = makeCtx(
    {
      getAll() {
        throw Object.assign(new Error('no root selected'), { code: 'TOOL_REGISTRY_UNAVAILABLE' })
      },
    },
    warnings,
  )
  const result = readTools(ctx, {})
  assert.deepEqual(result, { available: false, items: [] })
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /TOOL_REGISTRY_UNAVAILABLE|no root selected/)
})

test('没有任何可用的工具目录 API 时降级为空目录', () => {
  const ctx = makeCtx({}, [])
  assert.deepEqual(readTools(ctx, {}), { available: false, items: [] })
})

test('ctx.tools 不存在时降级为空目录', () => {
  const ctx = makeCtx(undefined, [])
  assert.deepEqual(readTools(ctx, {}), { available: false, items: [] })
})
