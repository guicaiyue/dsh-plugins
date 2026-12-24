/**
 * `registry-payload.ts`：根行匿名注册表载荷的**唯一解析实现**（F1b）。
 *
 * 这里钉住 entry 与 shell 两处消费者共同依赖的契约：
 *   - `readActiveModules` / `readModules` 的容错；
 *   - `readRowActive` / `readRootActive` 复用 `loader-state.ts` 的判定（同一行喂给
 *     `isRowActive` 与 `readRootActive` 结论一致；只有旧形状的布尔 `active` 才读它）；
 *   - `activePagesOf` 是「活跃模块 → 页面」的唯一遍历（只留活跃模块、key 非空、同 key 留第一条、
 *     保持清单顺序）；
 *   - `fetchRegistryPayload` 的并发去重（入口与驾驶舱共用一次 `no-store` 请求）、
 *     请求结束即清（不缓存旧行状态）、非 2xx 抛错。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { isRowActive } from '../src/loader-state.ts'
import {
  activePagesOf,
  fetchRegistryPayload,
  readActiveModules,
  readModules,
  readRootActive,
  readRowActive,
} from '../src/registry-payload.ts'

void test('readActiveModules：只留非空字符串、保持顺序、形状不对给空', () => {
  assert.deepEqual(readActiveModules({ activeModules: ['b', '', 42, null, 'a'] }), ['b', 'a'])
  assert.deepEqual(readActiveModules(null), [])
  assert.deepEqual(readActiveModules({}), [])
  assert.deepEqual(readActiveModules({ activeModules: 'shell' }), [])
})

void test('readModules：取载荷里的 modules，形状不对给空', () => {
  const payload = { modules: [{ id: 'a' }, { id: 'b' }] }
  assert.equal(readModules(payload).length, 2)
  assert.deepEqual(readModules({}), [])
  assert.deepEqual(readModules(null), [])
  assert.equal(readModules<{ id?: unknown }>(payload)[0]?.id, 'a')
})

void test('readRowActive：带 loader 原始状态字段时复用 isRowActive（不是读布尔 active）', () => {
  // 载荷行带的是归一化状态名 `fiberState`；同一条 loader 原始行带 `fiber.state`（数值枚举）。
  // 两边的活跃结论必须一致——判定只走 loader-state.ts 那一份。
  const cases: Array<{
    payloadRow: Record<string, unknown>
    loaderRow: Record<string, unknown>
    expected: boolean
  }> = [
    { payloadRow: { disabled: false, fiberState: 'ACTIVE' }, loaderRow: { disabled: false, fiber: { state: 2 } }, expected: true },
    { payloadRow: { disabled: false, fiberState: 'active' }, loaderRow: { disabled: false, fiber: { state: 'active' } }, expected: true },
    { payloadRow: { disabled: false, fiberState: 'PENDING' }, loaderRow: { disabled: false, fiber: { state: 0 } }, expected: false },
    { payloadRow: { disabled: true, fiberState: 'ACTIVE' }, loaderRow: { disabled: true, fiber: { state: 2 } }, expected: false },
    { payloadRow: { disabled: false, fiber: { state: 2 } }, loaderRow: { disabled: false, fiber: { state: 2 } }, expected: true },
    { payloadRow: { disabled: false, fiber: { state: 3 } }, loaderRow: { disabled: false, fiber: { state: 3 } }, expected: false },
    { payloadRow: { options: { disabled: true }, fiber: { state: 2 } }, loaderRow: { options: { disabled: true }, fiber: { state: 2 } }, expected: false },
  ]
  for (const { payloadRow, loaderRow, expected } of cases) {
    assert.equal(readRowActive(payloadRow), expected, `readRowActive(${JSON.stringify(payloadRow)})`)
    assert.equal(isRowActive(loaderRow), expected, `isRowActive(${JSON.stringify(loaderRow)})`)
  }

  // 载荷里只有归一化状态名（没有 fiber 对象）也能判：用 fiberState 还原成 loader 行的状态。
  assert.equal(readRowActive({ disabled: false, fiber: null, fiberState: 'ACTIVE' }), true)
  assert.equal(readRowActive({ disabled: false, fiber: null, fiberState: 'DISPOSED' }), false)

  // 原始状态字段优先于载荷里算好的布尔 active（两者不一致时以 loader-state 判定为准）。
  assert.equal(readRowActive({ disabled: false, fiberState: 'ACTIVE', active: false }), true)
  assert.equal(readRowActive({ disabled: true, fiberState: 'ACTIVE', active: true }), false)

  // 旧形状 / 序列化快照只有布尔 active：读它。
  assert.equal(readRowActive({ moduleId: null, active: true }), true)
  assert.equal(readRowActive({ moduleId: null, active: false }), false)
  assert.equal(readRowActive({ moduleId: null }), false)
  assert.equal(readRowActive(null), false)
  assert.equal(readRowActive('shell'), false)
})

void test('readRootActive：根行 = rows 里 moduleId===null 那条；缺 rows / 缺根行按活跃', () => {
  assert.equal(readRootActive({}), true, '没有 rows 时按活跃处理（读不到行状态不该让页面全空）')
  assert.equal(readRootActive(null), true)
  assert.equal(readRootActive({ rows: [{ moduleId: 'shell', active: false }] }), true, '没有根行那条时按活跃')
  assert.equal(readRootActive({ rows: [{ moduleId: null, active: false }] }), false)
  assert.equal(readRootActive({ rows: [{ moduleId: null, active: true }] }), true)
  // 完整载荷形状：根行的 loader 原始状态字段生效（不是布尔 active）。
  assert.equal(readRootActive({ rows: [{ moduleId: null, disabled: false, fiberState: 'ACTIVE', active: false }] }), true)
  assert.equal(readRootActive({ rows: [{ moduleId: null, disabled: true, fiberState: 'ACTIVE', active: true }] }), false)
  assert.equal(readRootActive({ rows: [{ moduleId: null, disabled: false, fiberState: 'DISPOSED' }] }), false)
})

void test('activePagesOf：只留活跃模块的页面，key 非空，同 key 留第一条，保持清单顺序', () => {
  const modules = [
    { id: 'a', pages: [{ key: 'a1', slot: 's', order: 2, label: 'A1', export: 'A1' }, { key: 'a2' }] },
    { id: 'b', pages: [{ key: 'b1' }] },
    { id: 'c', pages: [{ key: 'a1' }, { key: '', label: '空 key' }, { key: 42 }] },
    { id: '', pages: [{ key: 'x' }] },
    { pages: [{ key: 'y' }] },
    { id: 'd', pages: 'not-an-array' as unknown as [] },
  ]
  const pages = activePagesOf(modules, ['c', 'a', 'd', 'missing', ''])
  // 活跃模块按清单顺序（a 在 c 前面）；c 的 a1 与 a 的 a1 同 key → 只留先到的 a:a1；
  // c 的空 key / 非字符串 key 丢掉；d 的 pages 不是数组 → 没有页面。
  assert.deepEqual(pages.map(({ moduleId, page }) => `${moduleId}:${String(page.key)}`), ['a:a1', 'a:a2'])
  assert.equal(activePagesOf(modules, []).length, 0)
  assert.deepEqual(activePagesOf(null, ['a']), [])
  assert.deepEqual(activePagesOf([{ id: 'a', pages: [{ key: 'k' }] }], new Set(['a'])), [{ moduleId: 'a', page: { key: 'k' } }])
})

function fakeResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response
}

void test('fetchRegistryPayload：同路径并发只发一次请求，结束后再读会重新发（不缓存）', async () => {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = []
  const payload = { activeModules: ['shell'] }
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init })
    return fakeResponse(payload)
  }) as unknown as typeof fetch

  const path = '/api/harness/registry'
  const [first, second] = await Promise.all([
    fetchRegistryPayload({ path, fetchImpl: fakeFetch }),
    fetchRegistryPayload({ path, fetchImpl: fakeFetch }),
  ])
  assert.equal(calls.length, 1, '入口与驾驶舱共用一次 no-store 请求')
  assert.equal(calls[0]?.url, path)
  assert.equal(calls[0]?.init?.cache, 'no-store', '不能吃缓存的旧行状态')
  assert.deepEqual(first, payload)
  assert.equal(first, second, '两个调用方拿到同一个结果对象')

  // 请求结束（settle）后记录清掉：重新 apply / 重进页面要重新读实时行状态。
  await fetchRegistryPayload({ path, fetchImpl: fakeFetch })
  assert.equal(calls.length, 2, '上一次请求结束后，下一次读取重新发请求')

  // 不同路径不共用（不会把别的路由的响应当注册表）。
  await Promise.all([
    fetchRegistryPayload({ path: '/api/harness/registry?x=1', fetchImpl: fakeFetch }),
    fetchRegistryPayload({ path: '/api/harness/registry?x=2', fetchImpl: fakeFetch }),
  ])
  assert.equal(calls.length, 4, '不同路径各自发请求')
})

void test('fetchRegistryPayload：非 2xx 抛错（含状态码）；没有 fetch 时拒绝', async () => {
  const failing = (async () => fakeResponse(null, 500)) as unknown as typeof fetch
  await assert.rejects(fetchRegistryPayload({ path: '/api/harness/registry', fetchImpl: failing }), /HTTP 500/)

  const original = globalThis.fetch
  try {
    globalThis.fetch = undefined as unknown as typeof fetch
    await assert.rejects(fetchRegistryPayload({ path: '/api/harness/registry' }), /fetch 不可用/)
  } finally {
    globalThis.fetch = original
  }
})
