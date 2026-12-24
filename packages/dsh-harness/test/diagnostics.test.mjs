// 根行诊断面行为测试（建在 build 产物上，`node --test`）：
//   - 匿名路由 `GET /api/harness/diagnostics` 200，且**只**给脱敏摘要（模块名 + 检查项名与 ok +
//     计数 + 时间）：没有绝对路径、环境变量、堆栈、span 记录、数据内容；
//   - 摘要里**六个模块都在**：登记了自检的用真自检，没登记（行没启用）的补 `skipped` 占位；
//   - owner 侧 `harness_diagnostics` 工具注册得出、返回详细快照（含 span 文件绝对路径）；
//   - 根行两条路由与诊断工具都落 span 到 `$DSH_HOME/harness-spans/spans.jsonl`，字段正确、
//     **不记参数值**。
//
// 期望值一律从 `src/generated/modules.ts` 推导，不写死模块清单与行名。
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SPAN_FILE_NAME, SPAN_PACKAGE_DIR, apply } from '../lib/index.js'
import { HOST_ROWS, MODULES, ROOT_ROW } from '../src/generated/modules.ts'

// span 落 `$DSH_HOME/harness-spans/spans.jsonl`：这里把 DSH_HOME 钉到临时目录，
// **绝不让测试往用户真实的 ~/.dsh 里写**。
const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-harness-diagnostics-test-'))
process.env.DSH_HOME = TMP_HOME
const SPAN_FILE = path.join(TMP_HOME, SPAN_PACKAGE_DIR, SPAN_FILE_NAME)
after(() => {
  fs.rmSync(TMP_HOME, { recursive: true, force: true })
})

const MODULE_IDS = MODULES.map((module) => module.id)
const ROUTE_REGISTRY = '/api/harness/registry'
const ROUTE_DIAGNOSTICS = '/api/harness/diagnostics'
const TOOL_NAME = 'harness_diagnostics'

const ROOT = { options: { id: ROOT_ROW.id, name: ROOT_ROW.name }, disabled: false, fiber: { state: 2 } }
const ALL_ROWS = HOST_ROWS.map((row) => ({
  options: { id: row.rowId, name: row.rowName },
  disabled: false,
  fiber: { state: 2 },
}))

/** 假宿主 ctx：webServer / effect / provide / get('loader')，可选 `tools` + `inject`。 */
function makeCtx({ entries = [ROOT, ...ALL_ROWS], withTools = false } = {}) {
  const routes = []
  const provided = new Map()
  const effects = []
  const tools = []
  const ctx = {
    webServer: {
      register(route) {
        routes.push(route)
        return () => {}
      },
    },
    effect(fn, label) {
      const dispose = fn()
      effects.push({ label, dispose })
      return () => {
        if (typeof dispose === 'function') dispose()
      }
    },
    provide(serviceName, value) {
      provided.set(serviceName, value)
      return () => provided.delete(serviceName)
    },
    get(serviceName) {
      if (serviceName === 'loader') {
        return entries === null ? undefined : { entries: () => entries }
      }
      return undefined
    },
    logger: { info() {}, warn() {} },
    ...(withTools
      ? {
          tools: {
            register(definition) {
              tools.push(definition)
              return () => {}
            },
          },
          inject(dependencies, run) {
            if (dependencies.includes('tools')) run(ctx)
            return () => {}
          },
        }
      : {}),
  }
  return { ctx, routes, provided, effects, tools }
}

/** 调一条 node 风格路由，返回写出去的响应。 */
async function callRoute(route, method = 'GET') {
  const captured = { status: 0, headers: {}, body: '' }
  const res = {
    // 真实 ServerResponse：writeHead 会把 statusCode 记在响应对象上（span 从那里读状态码）。
    statusCode: 0,
    writeHead(status, headers) {
      this.statusCode = status
      captured.status = status
      captured.headers = headers ?? {}
    },
    end(body) {
      captured.body = body ?? ''
    },
  }
  await route.handler({ method, url: route.path }, res)
  return captured
}

/** 等 span 文件攒够 `minLines` 行（导出器按 1s 批量刷盘），返回解析后的 span 记录。 */
async function waitForSpans(minLines = 1, timeoutMillis = 8000) {
  const deadline = Date.now() + timeoutMillis
  let lines = []
  while (Date.now() < deadline) {
    if (fs.existsSync(SPAN_FILE)) {
      lines = fs
        .readFileSync(SPAN_FILE, 'utf8')
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== '')
      if (lines.length >= minLines) return lines.map((line) => JSON.parse(line))
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  return lines.map((line) => JSON.parse(line))
}

function routeByPath(routes, routePath) {
  const route = routes.find((candidate) => candidate.path === routePath)
  assert.ok(route, `没有注册 ${routePath}（已注册：${routes.map((item) => item.path).join(', ')}）`)
  return route
}

async function readDiagnostics() {
  const { ctx, routes, provided, tools } = makeCtx({ withTools: true })
  apply(ctx)
  const captured = await callRoute(routeByPath(routes, ROUTE_DIAGNOSTICS))
  assert.equal(captured.status, 200, captured.body)
  return { body: JSON.parse(captured.body), routes, provided, tools, ctx }
}

// ── 匿名诊断路由：形状 ────────────────────────────────────────────────────────

test('匿名诊断路由：200，含内核/埋点 + 生成表里的每个模块，每模块带检查项名与 ok', async () => {
  const { body } = await readDiagnostics()
  assert.equal(body.value.ok, true, JSON.stringify(body.value?.selfChecks?.failureCount))
  const value = body.value
  assert.equal(typeof value.generatedAt, 'string')
  assert.ok(Number.isFinite(Date.parse(value.generatedAt)), '生成时间要是可解析的 ISO 时间')

  const ids = value.selfChecks.modules.map((module) => module.id)
  assert.deepEqual(ids.slice(0, 2), ['kernel', 'tracing'], '内核与埋点自检排在前面')
  assert.deepEqual(ids.slice(2).sort(), [...MODULE_IDS].sort(), '六个模块一个都不能少')
  assert.equal(value.selfChecks.moduleCount, MODULE_IDS.length + 2)

  for (const module of value.selfChecks.modules) {
    assert.ok(Array.isArray(module.items) && module.items.length > 0, `${module.id} 要有检查项`)
    assert.equal(module.itemCount, module.items.length)
    for (const item of module.items) {
      assert.equal(typeof item.name, 'string')
      assert.ok(item.name !== '')
      assert.equal(typeof item.ok, 'boolean')
      assert.equal('detail' in item, false, '匿名摘要不给检查项 detail')
    }
  }

  // 这一层没装模块行 → 六个模块都是 skipped 占位（不是假装查过、也不是报失败）
  for (const module of value.selfChecks.modules.slice(2)) {
    assert.equal(module.ok, true, `${module.id} 未启用不算失败`)
    assert.equal(module.items[0].name, 'module-row')
    assert.equal(module.items[0].skipped, true, `${module.id} 未启用时要标 skipped`)
  }
  // 内核三条真自检（loader / root-row / modules）
  const kernel = value.selfChecks.modules.find((module) => module.id === 'kernel')
  assert.deepEqual(
    kernel.items.map((item) => item.name),
    ['loader', 'root-row', 'modules'],
  )
  assert.ok(kernel.items.every((item) => item.ok === true))
})

test('匿名诊断路由：只给脱敏摘要——没有绝对路径 / 环境变量 / 堆栈 / span 记录 / 数据内容', async () => {
  const { body } = await readDiagnostics()
  const text = JSON.stringify(body)
  for (const forbidden of [TMP_HOME, '/home/', 'DSH_HOME', 'node_modules', 'at Object.', 'Error:']) {
    assert.equal(text.includes(forbidden), false, `匿名响应里出现了 ${forbidden}：${text.slice(0, 400)}`)
  }
  const value = body.value
  assert.equal('absoluteFile' in (value.tracing ?? {}), false, '匿名的 tracing 段不给绝对路径')
  assert.equal('spans' in (value.tracing ?? {}), false, '匿名的 tracing 段不给 span 记录')
  assert.equal(Array.isArray(value.spans?.spans), false, '匿名的 spans 段只给计数，不给记录')
  assert.deepEqual(Object.keys(value.spans ?? {}).sort(), [
    'bytes',
    'dirLabel',
    'fileLabel',
    'lastErrorPresent',
    'lines',
    'malformed',
    'present',
    'statusCodes',
  ])
  // 非 GET 一律 405，不给「用 POST 套更多信息」的缝
  const { ctx, routes } = makeCtx()
  apply(ctx)
  const rejected = await callRoute(routeByPath(routes, ROUTE_DIAGNOSTICS), 'POST')
  assert.equal(rejected.status, 405)
})

// ── 真自检登记：摘要跟着变 ────────────────────────────────────────────────────

test('模块登记自检后：摘要用真自检，不再给 skipped 占位；注销后回到占位', async () => {
  const { ctx, routes, provided } = makeCtx()
  apply(ctx)
  const harness = provided.get('harness')
  const dispose = harness.registerSelfCheck({
    id: 'memory',
    name: 'Memory',
    check: () => ({ ok: true, items: [{ name: 'db-readable', ok: true, detail: '数据库可读' }] }),
  })
  const captured = await callRoute(routeByPath(routes, ROUTE_DIAGNOSTICS))
  const memory = JSON.parse(captured.body).value.selfChecks.modules.find((module) => module.id === 'memory')
  assert.equal(memory.ok, true)
  assert.deepEqual(memory.items, [{ name: 'db-readable', ok: true }], '用登记的真自检，而不是 skipped 占位')

  dispose()
  const after = JSON.parse((await callRoute(routeByPath(routes, ROUTE_DIAGNOSTICS))).body)
  const memoryAfter = after.value.selfChecks.modules.find((module) => module.id === 'memory')
  assert.equal(memoryAfter.items[0].name, 'module-row', '注销后回到 skipped 占位（不留幽灵模块）')
  assert.equal(memoryAfter.items[0].skipped, true)
})

test('匿名摘要不带自检失败原因文本（原因只走工具）', async () => {
  const { ctx, routes, provided, tools } = makeCtx({ withTools: true })
  apply(ctx)
  const harness = provided.get('harness')
  const secret = 'TOPSECRET-K5B-5f21'
  harness.registerSelfCheck({
    id: 'memory',
    name: 'Memory',
    check: () => ({
      ok: false,
      items: [{ name: 'db-readable', ok: false, detail: `数据库不可读：${secret}` }],
    }),
  })
  const captured = await callRoute(routeByPath(routes, ROUTE_DIAGNOSTICS))
  const body = JSON.parse(captured.body)
  assert.equal(body.value.ok, false, '有失败条目 → 摘要整体不 ok')
  assert.equal(body.value.selfChecks.failureCount, 1)
  const memory = body.value.selfChecks.modules.find((module) => module.id === 'memory')
  assert.equal(memory.ok, false)
  assert.deepEqual(memory.items, [{ name: 'db-readable', ok: false }])
  assert.equal(captured.body.includes(secret), false, '匿名摘要不许带失败原因文本')
  assert.equal(captured.body.includes('数据库不可读'), false, '匿名摘要不许带 detail')

  // owner 侧工具拿得到原因（这就是「匿名只说有没有问题、工具才说为什么」）
  const raw = await tools[0].execute({})
  const result = JSON.parse(raw)
  assert.equal(result.ok, false)
  assert.equal(raw.includes(secret), true, '工具里才有失败原因')
  assert.equal(raw.includes('数据库不可读'), true)
})

// ── owner 侧工具 ─────────────────────────────────────────────────────────────

test('harness_diagnostics 工具注册得出：参数只有 spanTail，返回详细快照与 span 绝对路径', async () => {
  const { ctx, tools, routes } = makeCtx({ withTools: true })
  apply(ctx)
  assert.equal(tools.length, 1, '根行要注册一个诊断工具')
  const definition = tools[0]
  assert.equal(definition.name, TOOL_NAME)
  assert.match(definition.description, /自检|span/u)
  assert.equal(definition.parameters.type, 'object')
  assert.deepEqual(Object.keys(definition.parameters.properties), ['spanTail'])
  assert.equal(definition.parameters.additionalProperties, false)
  assert.equal(typeof definition.execute, 'function')

  // 先打两条路由，让 span 文件有内容
  await callRoute(routeByPath(routes, ROUTE_REGISTRY))
  await callRoute(routeByPath(routes, ROUTE_DIAGNOSTICS))
  await waitForSpans(2)

  const raw = await definition.execute({ spanTail: 5 })
  assert.equal(typeof raw, 'string', '工具返回 JSON 文本（output.schema 是 string）')
  const result = JSON.parse(raw)
  assert.equal(result.ok, true)
  assert.equal(typeof result.summary, 'string')
  assert.equal(result.snapshot.tracing.absoluteFile, SPAN_FILE, '工具给的是绝对路径，模型要靠它找文件')
  assert.ok(result.snapshot.selfChecks.modules.some((module) => module.id === 'kernel'))
  assert.ok(result.snapshot.spans.lines >= 1, '工具读到 span 行数')
  assert.equal(typeof result.snapshot.selfChecks.modules[0].items[0].detail, 'string', '工具里每项都有 detail')
})

// ── 本地 span ────────────────────────────────────────────────────────────────

test('span 落 $DSH_HOME/harness-spans/spans.jsonl：路由名 / 状态码 / 工具名正确，且不记参数值', async () => {
  const { ctx, routes, tools } = makeCtx({ withTools: true })
  apply(ctx)
  await callRoute(routeByPath(routes, ROUTE_REGISTRY))
  await callRoute(routeByPath(routes, ROUTE_DIAGNOSTICS))
  await tools[0].execute({ spanTail: 3 })
  const spans = await waitForSpans(3)
  assert.ok(spans.length >= 3, `span 文件只有 ${String(spans.length)} 行：${SPAN_FILE}`)

  const byName = new Map(spans.map((span) => [span.name, span]))
  const registry = byName.get(`http ${ROUTE_REGISTRY}`)
  assert.ok(registry, `没有注册表路由的 span（有：${[...byName.keys()].join(', ')}）`)
  assert.equal(registry.attributes['http.route'], ROUTE_REGISTRY)
  assert.equal(registry.attributes['http.request.method'], 'GET')
  assert.equal(registry.attributes['http.response.status_code'], 200)
  assert.equal(registry.source, 'kernel')
  assert.equal(registry.status.code, 1, '200 的 span 状态是 OK(1)')

  const diagnostics = byName.get(`http ${ROUTE_DIAGNOSTICS}`)
  assert.ok(diagnostics, '诊断路由也要有 span')
  assert.equal(diagnostics.attributes['http.route'], ROUTE_DIAGNOSTICS)

  const tool = byName.get(`tool ${TOOL_NAME}`)
  assert.ok(tool, '工具调用也要有 span')
  assert.equal(tool.attributes['harness.tool.name'], TOOL_NAME)
  assert.equal(tool.attributes['harness.tool.ok'], true)

  // 不记参数值：工具参数 spanTail=3 不许出现在任何 span 的属性里
  for (const span of spans) {
    const attributes = JSON.stringify(span.attributes)
    assert.equal(attributes.includes('spanTail'), false, `span 属性里出现了参数名：${attributes}`)
    assert.equal(attributes.includes(TMP_HOME), false, 'span 距离里不许出现绝对路径（不记环境变量值）')
  }
})

// ── 关行：诊断路由仍在（根行自己的），模块行关掉后模块项变 skipped ─────────────────

test('模块行关掉（PENDING / disabled）：它的自检条目不受影响地变成 skipped 占位', async () => {
  // 只有根行 ACTIVE：模块行都没装
  const { ctx, routes } = makeCtx({ entries: [ROOT] })
  apply(ctx)
  const captured = await callRoute(routeByPath(routes, ROUTE_DIAGNOSTICS))
  assert.equal(captured.status, 200)
  const body = JSON.parse(captured.body)
  for (const module of body.value.selfChecks.modules.slice(2)) {
    assert.equal(module.items[0].skipped, true, `${module.id} 没装时要 skipped`)
  }
  // loader 读不到 → 内核 loader 项失败，摘要整体不 ok（但仍然是 200：诊断自己不许挂）
  const noLoader = makeCtx({ entries: null })
  apply(noLoader.ctx)
  const degraded = await callRoute(routeByPath(noLoader.routes, ROUTE_DIAGNOSTICS))
  assert.equal(degraded.status, 200)
  const degradedBody = JSON.parse(degraded.body)
  assert.equal(degradedBody.value.ok, false)
  const kernel = degradedBody.value.selfChecks.modules.find((module) => module.id === 'kernel')
  assert.equal(kernel.items.find((item) => item.name === 'loader').ok, false)
})
