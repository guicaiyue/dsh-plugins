// 模块接线用的 kernel 面（K5b 只加不改的部分）：
//   - `skipped` 条目：既不算过也不算失败，空自检仍是失败；
//   - `registerHarnessSelfCheck`：模块行把自检登记进根行 harness 服务（直接 / inject 等 / 没有服务）；
//   - 匿名摘要的 `itemNames`：只带检查项名 + ok（不含 detail），默认仍只给计数；
//   - `moduleTracer` / `lazyNodeRoute`：模块行拿根行 tracer，拿不到就裸跑 handler。
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createDiagnosticsRoute,
  createSelfCheckRegistry,
  failItem,
  getTracerService,
  lazyNodeRoute,
  moduleTracer,
  okItem,
  readSpanTail,
  registerHarnessSelfCheck,
  selfCheckOf,
  shutdownTracing,
  skipItem,
  toAnonymousSummary,
  collectDiagnostics,
  wrapNodeRoute,
  type SelfCheckContributor,
} from '../src/index.ts'
import type { Tracer } from '@opentelemetry/api'

void test('skipped 条目：不算过也不算失败；空自检仍然失败；失败原因里不列 skipped', async () => {
  assert.deepEqual(skipItem('module-row', 'skipped：行未启用'), {
    name: 'module-row',
    ok: true,
    detail: 'skipped：行未启用',
    skipped: true,
  })
  assert.equal(selfCheckOf([skipItem('a', 'skipped')]).ok, true, '全 skipped = 没有适用项 = 没有失败')
  assert.equal(selfCheckOf([skipItem('a', 'skipped'), okItem('b', 'fine')]).ok, true)
  assert.equal(selfCheckOf([skipItem('a', 'skipped'), failItem('b', 'broken')]).ok, false)
  assert.equal(selfCheckOf([]).ok, false, '空自检不许算通过')

  const registry = createSelfCheckRegistry([
    { id: 'skipped-only', check: () => selfCheckOf([skipItem('module-row', 'skipped：行未启用')]) },
  ])
  const report = await registry.run()
  assert.equal(report.ok, true)
  assert.deepEqual(report.failures, [])
  assert.equal(report.modules[0]?.items[0]?.skipped, true, 'skipped 标记要穿过归一化')
})

void test('registerHarnessSelfCheck：直接登记 / 等 inject / 没有 harness 服务时不抛错', () => {
  const registered: SelfCheckContributor[] = []
  const contributor: SelfCheckContributor = { id: 'memory', name: 'Memory', check: () => selfCheckOf([okItem('x', 'ok')]) }
  const harness = {
    registerSelfCheck(entry: SelfCheckContributor): () => void {
      registered.push(entry)
      return () => {
        const index = registered.indexOf(entry)
        if (index >= 0) registered.splice(index, 1)
      }
    },
  }

  // 1) 服务已就绪：立刻登记，注销函数真的删掉
  const direct = registerHarnessSelfCheck({ get: (name) => (name === 'harness' ? harness : undefined) }, contributor)
  assert.equal(registered.length, 1)
  assert.equal(registered[0]?.id, 'memory')
  direct()
  assert.equal(registered.length, 0, '注销后条目消失')

  // 2) 服务还没就绪：走 inject 等 harness 服务
  const pending: ((scope: { get(name: string): unknown }) => unknown)[] = []
  const ctx = {
    get: () => undefined,
    inject(deps: readonly string[], run: (scope: { get(name: string): unknown }) => unknown) {
      assert.deepEqual([...deps], ['harness'])
      pending.push(run)
      return () => {}
    },
  }
  const disposeLater = registerHarnessSelfCheck(ctx, contributor)
  assert.equal(registered.length, 0, '服务没就绪前不登记')
  pending[0]?.({ get: (name: string) => (name === 'harness' ? harness : undefined) })
  assert.equal(registered.length, 1, 'harness 服务就绪后补登记')
  disposeLater()
  assert.equal(registered.length, 0, '注销函数对 inject 路径同样有效')

  // 3) 没有 harness 服务、也没有 inject（测试桩 / 老宿主）：静默跳过
  assert.doesNotThrow(() => registerHarnessSelfCheck({ get: () => undefined }, contributor)())
  assert.doesNotThrow(() => registerHarnessSelfCheck(undefined, contributor)())
  // 4) 服务形状不对（registerSelfCheck 不是函数）：也不抛错
  assert.doesNotThrow(() => registerHarnessSelfCheck({ get: () => ({}) }, contributor)())
})

void test('匿名摘要 itemNames：给了就带检查项名 + ok（不含 detail），默认仍只给计数', async () => {
  const registry = createSelfCheckRegistry([
    {
      id: 'memory',
      name: 'Memory',
      check: () => selfCheckOf([okItem('db-readable', '细节里有秘密'), failItem('runtime', '原因文本')]),
    },
    { id: 'shell', name: 'Shell', check: () => selfCheckOf([skipItem('module-row', 'skipped：行未启用')]) },
  ])
  const snapshot = await collectDiagnostics({ selfChecks: registry, includeAbsolutePath: false })

  const without = toAnonymousSummary(snapshot)
  assert.equal('items' in (without.selfChecks.modules[0] ?? {}), false, '默认不给条目')
  assert.equal(without.selfChecks.modules[0]?.itemCount, 2)

  const withNames = toAnonymousSummary(snapshot, { itemNames: true })
  assert.deepEqual(withNames.selfChecks.modules[0]?.items, [
    { name: 'db-readable', ok: true },
    { name: 'runtime', ok: false },
  ])
  assert.equal(JSON.stringify(withNames).includes('细节里有秘密'), false, '条目名可以给，detail 永远不给')
  assert.equal(JSON.stringify(withNames).includes('原因文本'), false)
  assert.deepEqual(withNames.selfChecks.modules[1]?.items, [{ name: 'module-row', ok: true, skipped: true }])

  // 路由：itemNames 开关同样生效
  const route = createDiagnosticsRoute({ selfChecks: registry, itemNames: true })
  const response = await route.fetch(new Request('http://127.0.0.1/api/harness/diagnostics'))
  const payload = (await response.json()) as { value: { selfChecks: { modules: { items?: unknown }[] } } }
  assert.ok(Array.isArray(payload.value.selfChecks.modules[0]?.items), '路由要把 itemNames 传下去')
  const plain = createDiagnosticsRoute({ selfChecks: registry })
  const plainPayload = (await (await plain.fetch(new Request('http://127.0.0.1/api/harness/diagnostics'))).json()) as {
    value: { selfChecks: { modules: { items?: unknown }[] } }
  }
  assert.equal('items' in (plainPayload.value.selfChecks.modules[0] ?? {}), false, '不传 itemNames 时行为不变')
})

void test('moduleTracer / lazyNodeRoute：模块行拿根行 tracer；拿不到就裸跑 handler（不丢功能）', async () => {
  const fakeTracer = { startSpan: () => { throw new Error('不该被调用') } } as unknown as Tracer
  const harness = { tracer: { tracer: (scope?: string) => (scope === 'memory' ? fakeTracer : undefined) } }
  assert.equal(moduleTracer({ get: (name: string) => (name === 'harness' ? harness : undefined) }, 'memory'), fakeTracer)
  assert.equal(moduleTracer({ get: () => undefined }, 'memory'), undefined, '根行没就绪 → undefined')
  assert.equal(moduleTracer({ get: () => ({ tracer: {} }) }, 'memory'), undefined, '服务形状不对 → undefined')
  assert.equal(
    moduleTracer({ get: () => { throw new Error('boom') } }, 'memory'),
    undefined,
    'get 抛错也要吞掉（埋点不许把路由带崩）',
  )

  // 没有 tracer：handler 照常跑、状态码照常写
  let calls = 0
  const handler = lazyNodeRoute(
    () => undefined,
    { route: '/api/k5b/none' },
    (_req, res) => {
      calls += 1
      res.statusCode = 204
      res.end()
    },
  )
  const res = { statusCode: 0, body: '', writeHead(status: number) { this.statusCode = status }, end(body?: string) { this.body = body ?? '' } }
  await handler({ method: 'GET' }, res)
  assert.equal(calls, 1, '没有 tracer 时 handler 照常执行')
  assert.equal(res.statusCode, 204)

  // 有 tracer：真的记一条 span（route 属性与状态码都在）
  const dir = await mkdtemp(join(tmpdir(), 'kernel-k5b-lazy-'))
  try {
    const service = getTracerService({ dir, onWarning: () => {} })
    const traced = lazyNodeRoute(
      () => service.tracer('memory'),
      { route: '/api/k5b/traced', module: 'memory' },
      (_req, response) => {
        response.statusCode = 200
        response.end('ok')
      },
    )
    const res2 = { statusCode: 0, body: '', writeHead(status: number) { this.statusCode = status }, end(body?: string) { this.body = body ?? '' } }
    await traced({ method: 'GET' }, res2)
    await service.forceFlush()
    const tail = await readSpanTail(service.file, 5)
    const span = tail.spans.find((entry) => entry.name === 'http /api/k5b/traced')
    assert.ok(span, `没找到 lazyNodeRoute 的 span（有：${tail.spans.map((entry) => entry.name).join(', ')}）`)
    assert.equal(span.attributes['http.route'], '/api/k5b/traced')
    assert.equal(span.attributes['harness.module'], 'memory')
    assert.equal(span.attributes['http.response.status_code'], 200)
  } finally {
    await shutdownTracing()
    await rm(dir, { recursive: true, force: true })
  }
})

void test('wrapNodeRoute 仍然可用（既有 API 不因新助手改动）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kernel-k5b-wrap-'))
  try {
    const service = getTracerService({ dir, onWarning: () => {} })
    const handler = wrapNodeRoute(
      service.tracer('kernel'),
      { route: '/api/k5b/wrap' },
      (_req, res) => {
        res.statusCode = 200
        res.end()
      },
    )
    await handler({ method: 'GET' }, { statusCode: 0, end() {}, writeHead(status: number) { this.statusCode = status } })
    await service.forceFlush()
    const tail = await readSpanTail(service.file, 5)
    assert.ok(tail.spans.some((entry) => entry.name === 'http /api/k5b/wrap'))
  } finally {
    await shutdownTracing()
    await rm(dir, { recursive: true, force: true })
  }
})
