import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import {
  createSelfCheckRegistry,
  failItem,
  item,
  normalizeSelfCheckResult,
  okItem,
  selfCheckOf,
  type SelfCheckItem,
} from '../src/self-check.ts'

void test('okItem / failItem / item / selfCheckOf：条目与整体 ok 的对应关系', () => {
  assert.deepEqual(okItem('a', 'fine'), { name: 'a', ok: true, detail: 'fine' })
  assert.deepEqual(failItem('b', 'broken'), { name: 'b', ok: false, detail: 'broken' })
  assert.deepEqual(item('c', true, 'x'), { name: 'c', ok: true, detail: 'x' })

  const green = selfCheckOf([okItem('a', 'fine'), okItem('b', 'fine')])
  assert.equal(green.ok, true)
  const red = selfCheckOf([okItem('a', 'fine'), failItem('b', 'broken')])
  assert.equal(red.ok, false)
  // 什么都没查不算通过
  assert.equal(selfCheckOf([]).ok, false)
})

void test('normalizeSelfCheckResult：坏条目被降级成失败条目，不抛给调用方', () => {
  const result = normalizeSelfCheckResult({
    ok: true,
    items: [null, { name: 'good', ok: true, detail: 'ok' }, { ok: false }],
  })
  assert.equal(result.items.length, 3)
  assert.equal(result.items[0]?.ok, false)
  assert.equal(result.items[1]?.ok, true)
  assert.equal(result.items[2]?.name, 'item-2')
  // 只要有一条不过，整体就是 false（模块报的 ok 不被采信）
  assert.equal(result.ok, false)
  assert.throws(() => normalizeSelfCheckResult({ ok: true }), /items array/)
  assert.throws(() => normalizeSelfCheckResult('nope'), /must return an object/)
})

void test('createSelfCheckRegistry：按模块汇总，失败条目扁平列出', async () => {
  const registry = createSelfCheckRegistry([
    { id: 'kernel', name: '内核', check: () => selfCheckOf([okItem('tracer', 'ok')]) },
    {
      id: 'cockpit',
      name: '驾驶舱',
      check: () => selfCheckOf([okItem('route', 'ok'), failItem('page', '页面没注册')]),
    },
  ])
  assert.deepEqual(registry.ids(), ['kernel', 'cockpit'])
  const report = await registry.run()
  assert.equal(report.ok, false)
  assert.equal(report.modules.length, 2)
  assert.equal(report.modules[0]?.ok, true)
  assert.equal(report.modules[1]?.name, '驾驶舱')
  assert.deepEqual(report.failures, [{ module: 'cockpit', name: 'page', detail: '页面没注册' }])
  assert.match(report.generatedAt, /^\d{4}-\d{2}-\d{2}T/)
})

void test('createSelfCheckRegistry：自检抛错只影响自己那个模块', async () => {
  const registry = createSelfCheckRegistry([
    { id: 'bad', check: () => { throw new Error('自检炸了') } },
    { id: 'good', check: async () => selfCheckOf([okItem('fine', 'ok')]) },
  ])
  const report = await registry.run()
  assert.equal(report.ok, false)
  const bad = report.modules.find((module) => module.id === 'bad')
  assert.equal(bad?.ok, false)
  assert.equal(bad?.error, '自检炸了')
  assert.deepEqual(bad?.items, [])
  const good = report.modules.find((module) => module.id === 'good')
  assert.equal(good?.ok, true)
  assert.deepEqual(report.failures, [{ module: 'bad', name: 'selfCheck', detail: '自检炸了' }])
})

void test('createSelfCheckRegistry：卡住的自检会超时，不拖垮整个诊断入口', async () => {
  const registry = createSelfCheckRegistry([
    { id: 'hang', check: () => new Promise<never>(() => {}) },
    { id: 'fast', check: () => selfCheckOf([okItem('fast', 'ok')]) },
  ])
  const started = Date.now()
  const report = await registry.run({ timeoutMillis: 20 })
  assert.ok(Date.now() - started < 2000, '超时要真的生效')
  assert.equal(report.modules.find((module) => module.id === 'hang')?.ok, false)
  assert.match(report.modules.find((module) => module.id === 'hang')?.error ?? '', /超过 20ms 没有返回/u)
  assert.equal(report.modules.find((module) => module.id === 'fast')?.ok, true)
})

void test('createSelfCheckRegistry：空自检不算通过；形状不合法记 error', async () => {
  const registry = createSelfCheckRegistry([{ id: 'empty', check: () => ({ ok: true, items: [] }) }])
  const empty = await registry.run()
  assert.equal(empty.modules[0]?.ok, false)
  assert.equal(empty.failures.length, 1)
  assert.equal(empty.failures[0]?.name, 'selfCheck')

  const broken = createSelfCheckRegistry([{ id: 'shape', check: () => ({ ok: true }) as unknown as { ok: boolean; items: readonly SelfCheckItem[] } }])
  const shape = await broken.run()
  assert.equal(shape.modules[0]?.ok, false)
  assert.match(shape.modules[0]?.error ?? '', /items array/)
})

void test('createSelfCheckRegistry：注销函数幂等，注销后模块从诊断里消失', async () => {
  const registry = createSelfCheckRegistry()
  const unregister = registry.register({ id: 'temp', check: () => selfCheckOf([okItem('x', 'ok')]) })
  assert.deepEqual(registry.ids(), ['temp'])
  assert.equal((await registry.run()).ok, true)
  unregister()
  unregister()
  assert.deepEqual(registry.ids(), [])
  const report = await registry.run()
  assert.equal(report.ok, false)
  assert.deepEqual(report.modules, [])
})

void test('createSelfCheckRegistry：同一 id 重复登记会覆盖，且旧注销函数不会误删新条目', async () => {
  const registry = createSelfCheckRegistry()
  const start = Date.now()
  const firstUnregister = registry.register({ id: 'dup', check: () => selfCheckOf([failItem('v1', 'old')]) })
  registry.register({ id: 'dup', check: () => selfCheckOf([okItem('v2', 'new')]) })
  firstUnregister()
  const report = await registry.run()
  assert.equal(report.modules.length, 1)
  assert.equal(report.modules[0]?.items[0]?.name, 'v2')
  assert.equal(report.ok, true)
  assert.ok(Date.now() - start < 1000)
})

void test('自检超时在纯脚本里也能拿到结果（不靠别的 handle 拖住事件循环，F10）', () => {
  const moduleUrl = new URL('../src/self-check.ts', import.meta.url).href
  const script = [
    `import { createSelfCheckRegistry } from ${JSON.stringify(moduleUrl)}`,
    `const registry = createSelfCheckRegistry([{ id: 'hang', check: () => new Promise(() => {}) }])`,
    `const report = await registry.run({ timeoutMillis: 50 })`,
    `process.stdout.write(JSON.stringify({ ok: report.modules[0].ok, error: report.modules[0].error }))`,
  ].join('\n')
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 20_000 })
  assert.equal(result.error, undefined)
  assert.equal(result.status, 0, `子进程退出码 ${String(result.status)}（13 = 超时定时器被 unref 掉、事件循环空转退出）：\n${result.stderr}`)
  const parsed = JSON.parse(result.stdout) as { ok: boolean; error: string }
  assert.equal(parsed.ok, false)
  assert.match(parsed.error, /超过 50ms 没有返回/u)
})

void test('createSelfCheckRegistry：非法登记当场报错，不静默接受', () => {
  const registry = createSelfCheckRegistry()
  assert.throws(() => registry.register({ id: '', check: () => selfCheckOf([]) }), /non-empty id/)
  assert.throws(
    () => registry.register({ id: 'x', check: undefined as unknown as () => ReturnType<typeof selfCheckOf> }),
    /needs a check\(\) function/,
  )
})
