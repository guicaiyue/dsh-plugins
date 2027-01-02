// modules/shell/test/design-library.host.test.mjs —— 资料库宿主侧（路由/鉴权闸/HTTP 协议/工具）。
//
// 用假 ctx + 假 req/res 直接调 GuardedRoute.handler，不启动 DSH、不碰真实 $DSH_HOME：
//   - 路由注册为 prefix `/api/harness/design-library`、`auth: 'required'`，effect 标签可撤销；
//   - 没有 peer 时被 kernel 鉴权闸挡下（401，纯文本 `unauthorized`）；带 peer 才进业务；
//   - 路由清单与信封、405/404/400/409/413/503、列表/详情/预览的字段隔离；
//   - 工具 `design_library` 的 name/schema/execute 往返，且和 HTTP 共用同一个资料服务实例。
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  ROUTES_EFFECT_LABEL,
  ROUTE_PREFIX,
  TOOL_EFFECT_LABEL,
  TOOL_NAME,
  registerDesignLibrary,
} from '../src/host/design-library.ts'
import { createDesignLibrary } from '../src/host/design-library/library.ts'
import { readRecords, writeAssets, writeLegacyStore } from './helpers/design-library-fixture.mjs'

const PEER = { id: 'test-peer' }

async function withWorkspace(run) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-dl-host-'))
  try {
    await run(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

/** 装一套假 ctx：捕获路由/effect/inject/tools 与 warn。 */
function makeHostCtx({ tools = false, toolsWithoutRegister = false, throwOnRegister = false } = {}) {
  const routes = []
  const effects = []
  const injectCalls = []
  const toolDefs = []
  const warnings = []
  const ctx = {
    webServer: {
      register(route) {
        if (throwOnRegister) throw new Error('webServer exploded')
        routes.push(route)
        return () => {
          route.__disposed = true
        }
      },
    },
    effect(fn, label) {
      const dispose = fn()
      effects.push({ label, dispose })
      return () => {
        if (typeof dispose === 'function') dispose()
      }
    },
    logger: { warn: (message) => warnings.push(message) },
  }
  if (tools || toolsWithoutRegister) {
    ctx.inject = (services, callback) => {
      injectCalls.push([...services])
      const scopedEffects = []
      const scoped = {
        effect(fn, label) {
          const dispose = fn()
          scopedEffects.push({ label, dispose })
          effects.push({ label, dispose })
          return () => {}
        },
      }
      if (tools) {
        scoped.tools = {
          register(definition) {
            toolDefs.push(definition)
            return () => {}
          },
        }
      } else if (toolsWithoutRegister) {
        scoped.tools = {}
      }
      callback(scoped)
      return () => {}
    }
  }
  return { ctx, routes, effects, injectCalls, toolDefs, warnings }
}

function fakeRes() {
  const captured = { status: 0, headers: {}, body: '' }
  return {
    captured,
    res: {
      writeHead(status, headers) {
        captured.status = status
        captured.headers = headers ?? {}
      },
      end(body) {
        captured.body = body ?? ''
      },
    },
  }
}

function fakeReq(method, subpath, { body, rawBody } = {}) {
  const text = rawBody !== undefined ? rawBody : body === undefined ? undefined : JSON.stringify(body)
  const chunks = text === undefined ? [] : [Buffer.from(text, 'utf8')]
  return {
    method,
    url: `/api/harness/design-library${subpath}`,
    headers: {},
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) yield chunk
    },
  }
}

async function call(route, method, subpath, options = {}) {
  const { captured, res } = fakeRes()
  // 显式传 `peer: undefined` 表示「没有 peer」（不能被 ?? 兜回 PEER）。
  const peer = Object.prototype.hasOwnProperty.call(options, 'peer') ? options.peer : PEER
  await route.handler(fakeReq(method, subpath, options), res, peer)
  return captured
}

function parse(captured) {
  return JSON.parse(captured.body)
}

/** 起一个带假 ctx 的资料库宿主侧（路由 + 工具）和临时 home/assets。 */
async function boot(root, ctxOptions = {}) {
  const home = join(root, 'home')
  const assets = join(root, 'assets')
  await writeAssets(assets)
  const library = createDesignLibrary({ homeDir: home, assetsDir: assets })
  const harness = makeHostCtx(ctxOptions)
  registerDesignLibrary(harness.ctx, { library })
  return { home, assets, library, ...harness, route: harness.routes[0] }
}

test('注册：prefix 路由 auth required、两个 effect 标签、tools 动态注入一次', async () => {
  await withWorkspace(async (root) => {
    const harness = await boot(root, { tools: true })

    assert.equal(harness.routes.length, 1, '只挂一条 prefix 路由')
    const route = harness.route
    assert.equal(route.kind, 'prefix')
    assert.equal(route.path, ROUTE_PREFIX)
    assert.equal(ROUTE_PREFIX, '/api/harness/design-library')
    assert.equal(route.auth, 'required')
    assert.equal(typeof route.handler, 'function')

    assert.deepEqual(harness.injectCalls, [['tools']], '工具是动态注入的（inject 名单不变）')
    assert.deepEqual(
      harness.effects.map((entry) => entry.label),
      [ROUTES_EFFECT_LABEL, TOOL_EFFECT_LABEL],
    )
    assert.equal(ROUTES_EFFECT_LABEL, 'harness-shell: design-library routes')
    assert.equal(TOOL_EFFECT_LABEL, 'harness-shell: design_library tool')
    assert.equal(typeof harness.effects[0].dispose, 'function')

    assert.equal(harness.toolDefs.length, 1)
    const tool = harness.toolDefs[0]
    assert.equal(tool.name, TOOL_NAME)
    assert.equal(TOOL_NAME, 'design_library')
    assert.ok(tool.description.length > 40)
    assert.equal(tool.parameters.type, 'object')
    assert.deepEqual(tool.parameters.required, ['action'])
    assert.equal(tool.parameters.additionalProperties, false)
    const actions = tool.parameters.properties.action.enum
    assert.deepEqual(actions, [
      'search', 'list', 'get', 'preview', 'tags', 'guide', 'contracts', 'create', 'update', 'delete', 'status',
    ])
    assert.equal(tool.parameters.properties.includeDemo.type, 'boolean')
    assert.equal(tool.parameters.properties.ids.type, 'array')
    assert.equal(typeof tool.execute, 'function')
    const rendered = tool.output.render({}, '{"ok":true}')
    assert.deepEqual(rendered, [{ type: 'text', text: '{"ok":true}' }])

    assert.deepEqual(harness.warnings, [])
    assert.equal(existsSync(join(root, 'home', 'design-library')), false, '注册本身不落盘')
  })
})

test('鉴权闸：没有 peer → 401 纯文本 unauthorized；带 peer 才进业务（整棵子树都过闸）', async () => {
  await withWorkspace(async (root) => {
    const { route } = await boot(root, { tools: true })

    for (const [method, subpath] of [['GET', '/list'], ['GET', '/status'], ['POST', '/delete'], ['GET', '/nope']]) {
      const denied = await call(route, method, subpath, { peer: undefined, body: method === 'POST' ? {} : undefined })
      assert.equal(denied.status, 401, `${method} ${subpath} 无 peer 必须 401`)
      assert.equal(denied.body, 'unauthorized', '拒绝响应是纯文本 unauthorized（kernel 默认）')
      assert.match(denied.headers['content-type'] ?? '', /text\/plain/)
    }
    // 带 peer：同一路由正常返回 JSON 信封。
    const admitted = await call(route, 'GET', '/status')
    assert.equal(admitted.status, 200)
    assert.match(admitted.headers['content-type'], /application\/json/)
    assert.equal(parse(admitted).ok, true)
  })
})

test('读接口：list/get/preview/tags/guide/status 的形状与字段隔离、404/400', async () => {
  await withWorkspace(async (root) => {
    const { route } = await boot(root, { tools: true })

    // GET /list：元数据分页，绝不含 prompt/demoHtml。
    const listed = await call(route, 'GET', '/list?limit=2')
    assert.equal(listed.status, 200)
    assert.equal(listed.headers['cache-control'], 'no-store')
    assert.match(listed.headers['content-type'], /application\/json; charset=utf-8/)
    const listBody = parse(listed)
    assert.equal(listBody.ok, true)
    assert.equal(listBody.value.total, 3)
    assert.equal(listBody.value.designs.length, 2)
    assert.equal(listBody.value.limit, 2)
    assert.equal(JSON.stringify(listBody).includes('demoHtml'), false)
    assert.equal(listBody.value.designs.some((item) => 'prompt' in item), false)

    // 标签过滤与检索。
    const byTag = parse(await call(route, 'GET', `/list?tag=${encodeURIComponent('弹窗')}`))
    assert.deepEqual(byTag.value.designs.map((item) => item.id), ['beta'])
    const byQuery = parse(await call(route, 'GET', `/list?q=${encodeURIComponent('对话框')}`))
    assert.ok(byQuery.value.total >= 1)
    assert.ok(byQuery.value.designs.some((item) => item.id === 'beta' || item.tags.includes('弹窗')))

    // 非法列表参数。
    assert.equal((await call(route, 'GET', '/list?limit=abc')).status, 400)
    const badLimit = parse(await call(route, 'GET', '/list?limit=-1'))
    assert.equal(badLimit.error.code, 'invalid-field')

    // GET /get：元数据 + prompt + related 解析；不含 demoHtml。
    const detail = parse(await call(route, 'GET', '/get?id=alpha'))
    assert.equal(detail.ok, true)
    assert.equal(detail.value.design.id, 'alpha')
    assert.equal(detail.value.prompt, '实现列表卡片布局：纵向卡片列表。')
    assert.equal(detail.value.related[0].resolved, true)
    assert.equal(JSON.stringify(detail).includes('demoHtml'), false)
    // 按名字（URL 编码）查。
    const byName = parse(await call(route, 'GET', `/get?id=${encodeURIComponent('弹窗提示')}`))
    assert.equal(byName.value.design.id, 'beta')
    // 缺 id → 400；找不到 → 404。
    const noId = await call(route, 'GET', '/get')
    assert.equal(noId.status, 400)
    assert.equal(parse(noId).error.code, 'invalid-field')
    const missing = await call(route, 'GET', '/get?id=does-not-exist')
    assert.equal(missing.status, 404)
    assert.equal(parse(missing).error.code, 'not-found')

    // GET /preview：已审内置可执行（sandbox+CSP）；未知 404；缺 id 400。
    const preview = parse(await call(route, 'GET', '/preview?id=alpha'))
    assert.equal(preview.value.executable, true)
    assert.equal(preview.value.mode, 'sandboxed-iframe')
    assert.equal(preview.value.html, '<div class="list-card">列表</div><script>window.__alpha = 1</script>')
    assert.equal(preview.value.sourceText, null)
    assert.equal(preview.value.sandbox, 'allow-scripts')
    assert.match(preview.value.csp, /default-src 'none'/)
    assert.equal((await call(route, 'GET', '/preview?id=nope')).status, 404)
    assert.equal((await call(route, 'GET', '/preview')).status, 400)

    // GET /tags、/guide、/status。
    const tags = parse(await call(route, 'GET', '/tags'))
    assert.equal(tags.ok, true)
    assert.equal(tags.value.total, 5)
    assert.equal(tags.value.tags[0].tag.length > 0, true)

    const guide = parse(await call(route, 'GET', '/guide'))
    assert.equal(guide.value.available, true)
    assert.match(guide.value.text, /^# 设计规范/)

    const status = parse(await call(route, 'GET', '/status'))
    assert.equal(status.value.visibleTotal, 3)
    assert.equal(status.value.builtinTotal, 3)
    assert.equal(status.value.assetsAvailable, true)
    assert.equal(status.value.importSourceAvailable, false)
  })
})

test('写接口：create → update（嵌套 patch / 平铺字段）→ delete → 404，以及冲突与校验', async () => {
  await withWorkspace(async (root) => {
    const { home, route } = await boot(root, { tools: true })

    // POST /create。
    const created = await call(route, 'POST', '/create', {
      body: {
        id: 'http-user',
        name: 'HTTP 新建',
        tags: ['HTTP'],
        summary: '走 HTTP 建的设计',
        prompt: '实现 HTTP 新建',
        demoHtml: '<div class="http">HTTP</div><script>window.__http=1</script>',
      },
    })
    assert.equal(created.status, 200)
    const createdBody = parse(created)
    assert.equal(createdBody.ok, true)
    assert.equal(createdBody.value.design.id, 'http-user')
    assert.equal(createdBody.value.design.reviewStatus, 'unreviewed')
    assert.equal(createdBody.value.revision, 1)
    assert.equal(existsSync(join(home, 'design-library', 'records', 'http-user.json')), true)
    assert.equal((await readRecords(home)).get('http-user').revision, 1)

    // 未审内容预览：只能拿源码。
    const userPreview = parse(await call(route, 'GET', '/preview?id=http-user'))
    assert.equal(userPreview.value.executable, false)
    assert.equal(userPreview.value.mode, 'source')
    assert.equal(userPreview.value.html, null)
    assert.equal(userPreview.value.sourceText, '<div class="http">HTTP</div><script>window.__http=1</script>')
    assert.equal(userPreview.value.sandbox, null)
    assert.equal(userPreview.value.csp, null)

    // 重复 id / 重名 / 缺字段。
    assert.equal((await call(route, 'POST', '/create', { body: { id: 'http-user', name: '别的名', prompt: 'p', demoHtml: '<div>x</div>' } })).status, 409)
    assert.equal(parse(await call(route, 'POST', '/create', { body: { id: 'http-user', name: '别的名', prompt: 'p', demoHtml: '<div>x</div>' } })).error.code, 'id-exists')
    assert.equal(parse(await call(route, 'POST', '/create', { body: { name: '列表卡片', prompt: 'p', demoHtml: '<div>x</div>' } })).error.code, 'duplicate-name')
    const incomplete = await call(route, 'POST', '/create', { body: { name: '缺字段' } })
    assert.equal(incomplete.status, 400)
    assert.equal(parse(incomplete).error.code, 'invalid-field')

    // POST /update：嵌套 patch 形式。
    const updated = await call(route, 'POST', '/update', {
      body: { id: 'alpha', expectedRevision: 0, patch: { summary: 'HTTP 改的说明' } },
    })
    assert.equal(updated.status, 200)
    const updatedBody = parse(updated)
    assert.equal(updatedBody.value.revision, 1)
    assert.equal(updatedBody.value.design.summary, 'HTTP 改的说明')
    assert.equal(updatedBody.value.design.source, 'user')
    assert.equal(updatedBody.value.design.reviewStatus, 'unreviewed')

    // 旧 revision 再改 → 409 revision-conflict（details 不进响应，message 带当前值）。
    const conflict = await call(route, 'POST', '/update', {
      body: { id: 'alpha', expectedRevision: 0, summary: '过期写' },
    })
    assert.equal(conflict.status, 409)
    const conflictBody = parse(conflict)
    assert.equal(conflictBody.ok, false)
    assert.equal(conflictBody.error.code, 'revision-conflict')
    assert.match(conflictBody.error.message, /当前是 1/)
    assert.equal('details' in conflictBody.error, false)

    // 平铺字段 + 当前 revision。
    const flat = await call(route, 'POST', '/update', {
      body: { id: 'alpha', expectedRevision: 1, hint: '平铺改的提示', tags: ['布局'] },
    })
    assert.equal(flat.status, 200)
    assert.equal(parse(flat).value.revision, 2)
    assert.equal(parse(flat).value.design.hint, '平铺改的提示')
    assert.equal(parse(flat).value.design.summary, 'HTTP 改的说明', 'patch 合并保留上一次修改')

    // 缺 id / 找不到 / 非法 expectedRevision。
    assert.equal((await call(route, 'POST', '/update', { body: { summary: 'x' } })).status, 400)
    assert.equal((await call(route, 'POST', '/update', { body: { id: 'nope', summary: 'x' } })).status, 404)
    assert.equal(
      parse(await call(route, 'POST', '/update', { body: { id: 'alpha', expectedRevision: 'abc', summary: 'x' } })).error.code,
      'invalid-field',
    )

    // POST /delete 单条。
    const removed = await call(route, 'POST', '/delete', { body: { id: 'http-user', expectedRevision: 1 } })
    assert.equal(removed.status, 200)
    const removedBody = parse(removed)
    assert.deepEqual(removedBody.value.missing, [])
    assert.deepEqual(removedBody.value.conflicts, [])
    assert.equal(removedBody.value.deleted.length, 1)
    assert.equal(removedBody.value.deleted[0].id, 'http-user')
    assert.equal(removedBody.value.deleted[0].revision, 2)
    assert.equal((await call(route, 'GET', '/get?id=http-user')).status, 404)

    // 已删再删 → 404；删不存在的 → 404。
    assert.equal((await call(route, 'POST', '/delete', { body: { id: 'http-user' } })).status, 404)
    assert.equal((await call(route, 'POST', '/delete', { body: { id: 'nope' } })).status, 404)
    assert.equal((await call(route, 'POST', '/delete', { body: {} })).status, 400)
  })
})

test('批量删除：{ids} 与 {items} 两种入口，汇报 deleted/missing/conflicts；超 200 → 400', async () => {
  await withWorkspace(async (root) => {
    const { route } = await boot(root, { tools: true })

    // 先把 alpha 改到 rev 1，方便测冲突。
    await call(route, 'POST', '/update', { body: { id: 'alpha', expectedRevision: 0, summary: '先改一次' } })

    // {ids} 批量：删 gamma 与不存在的 nope。
    const byIds = await call(route, 'POST', '/delete', { body: { ids: ['gamma', 'nope'] } })
    assert.equal(byIds.status, 200)
    const byIdsBody = parse(byIds)
    assert.equal(byIdsBody.value.deleted.length, 1)
    assert.equal(byIdsBody.value.deleted[0].id, 'gamma')
    assert.deepEqual(byIdsBody.value.missing, ['nope'])
    assert.deepEqual(byIdsBody.value.conflicts, [])

    // {items} 批量：alpha 用旧 revision 0 → 冲突；beta 无 expectedRevision 但版本对 → 删；缺 id → 400。
    const byItems = await call(route, 'POST', '/delete', {
      body: { items: [{ id: 'alpha', expectedRevision: 0 }, { id: 'beta', expectedRevision: 0 }] },
    })
    assert.equal(byItems.status, 200)
    const byItemsBody = parse(byItems)
    assert.deepEqual(byItemsBody.value.deleted.map((entry) => entry.id), ['beta'])
    assert.equal(byItemsBody.value.deleted[0].revision, 1)
    assert.deepEqual(byItemsBody.value.conflicts, [{ id: 'alpha', currentRevision: 1 }])
    // 冲突项没被删。
    assert.equal((await call(route, 'GET', '/get?id=alpha')).status, 200)

    // 非法 body。
    assert.equal((await call(route, 'POST', '/delete', { body: { items: 'alpha' } })).status, 400)
    assert.equal((await call(route, 'POST', '/delete', { body: { items: [{ id: '' }] } })).status, 400)
    assert.equal((await call(route, 'POST', '/delete', { body: { ids: 'alpha' } })).status, 400)
    assert.equal(
      parse(await call(route, 'POST', '/delete', { body: { items: [{ id: 'alpha', expectedRevision: -1 }] } })).error.code,
      'invalid-field',
    )

    // 批量上限 200。
    const tooMany = await call(route, 'POST', '/delete', {
      body: { ids: Array.from({ length: 201 }, (_, i) => `x${i}`) },
    })
    assert.equal(tooMany.status, 400)
    assert.equal(parse(tooMany).error.code, 'batch-too-large')
    const emptyBatch = await call(route, 'POST', '/delete', { body: { ids: [] } })
    assert.equal(emptyBatch.status, 400)
    assert.equal(parse(emptyBatch).error.code, 'invalid-request')
  })
})

test('POST /import：旧库缺失 404、成功计数、非法 source/overwrite 400', async () => {
  await withWorkspace(async (root) => {
    const { home, route } = await boot(root, { tools: true })

    const missing = await call(route, 'POST', '/import', { body: {} })
    assert.equal(missing.status, 404)
    assert.equal(parse(missing).error.code, 'import-source-missing')

    // 旧库只有一条新设计。
    await writeLegacyStore(home, {
      designs: [
        {
          id: 'legacy-http',
          name: '旧库来的',
          tags: ['旧库'],
          aliases: [],
          summary: '',
          usage: '',
          caution: '',
          hint: '',
          inspiration: '',
          related: [],
          prompt: '实现旧库来的',
          demoHtml: '<div class="legacy">旧库</div>',
          createdAt: 1795000000000,
          updatedAt: 1795000000000,
        },
      ],
    })
    const imported = await call(route, 'POST', '/import', { body: {} })
    assert.equal(imported.status, 200)
    const importedBody = parse(imported)
    assert.equal(importedBody.value.source, 'ui-design-pro')
    assert.equal(importedBody.value.imported, 1)
    assert.equal(importedBody.value.totalLegacy, 1)
    assert.equal(importedBody.value.sourcePath, join(home, 'storages', 'ui-design-pro'))
    const detail = parse(await call(route, 'GET', '/get?id=legacy-http'))
    assert.equal(detail.value.design.origin, 'user')
    assert.equal(detail.value.prompt, '实现旧库来的')

    // 再导一次：已有记录 → skippedExisting。
    const again = parse(await call(route, 'POST', '/import', { body: { source: 'ui-design-pro' } }))
    assert.equal(again.value.skippedExisting, 1)
    // overwrite:true 能覆盖。
    const overwrite = parse(await call(route, 'POST', '/import', { body: { overwrite: true } }))
    assert.equal(overwrite.value.overwritten, 1)

    // source 只支持 ui-design-pro；overwrite 必须是布尔值。
    const badSource = await call(route, 'POST', '/import', { body: { source: 'other' } })
    assert.equal(badSource.status, 400)
    assert.equal(parse(badSource).error.code, 'invalid-field')
    const badOverwrite = await call(route, 'POST', '/import', { body: { overwrite: 'yes' } })
    assert.equal(badOverwrite.status, 400)
    assert.equal(parse(badOverwrite).error.code, 'invalid-field')
  })
})

test('协议：未知路径 404、方法不匹配 405+allow、坏 JSON 400、非对象 body 400、超 2MB 413', async () => {
  await withWorkspace(async (root) => {
    const { route } = await boot(root, { tools: true })

    const unknown = await call(route, 'GET', '/nope')
    assert.equal(unknown.status, 404)
    assert.equal(parse(unknown).error.code, 'not-found')
    assert.equal(parse(unknown).error.message, 'no route for GET /nope')

    // 方法不匹配：GET 打 POST 路由 / POST 打 GET 路由。
    const postList = await call(route, 'POST', '/list', { body: {} })
    assert.equal(postList.status, 405)
    assert.equal(parse(postList).error.code, 'method-not-allowed')
    assert.equal(postList.headers.allow, 'GET')
    const getCreate = await call(route, 'GET', '/create')
    assert.equal(getCreate.status, 405)
    assert.equal(parse(getCreate).error.code, 'method-not-allowed')
    assert.equal(getCreate.headers.allow, 'POST')

    // 坏 JSON / 非对象 JSON。
    const badJson = await call(route, 'POST', '/create', { rawBody: '{not json' })
    assert.equal(badJson.status, 400)
    assert.equal(parse(badJson).error.code, 'invalid-body')
    const arrayBody = await call(route, 'POST', '/create', { rawBody: '[1,2,3]' })
    assert.equal(arrayBody.status, 400)
    assert.equal(parse(arrayBody).error.code, 'invalid-body')
    const stringBody = await call(route, 'POST', '/create', { rawBody: '"hello"' })
    assert.equal(stringBody.status, 400)
    assert.equal(parse(stringBody).error.code, 'invalid-body')

    // 空 body 当 {}：create 因缺字段 400（不是 500）。
    const empty = await call(route, 'POST', '/create', { rawBody: '' })
    assert.equal(empty.status, 400)
    assert.equal(parse(empty).error.code, 'invalid-field')

    // 超 2MB → 413（在读 body 时就拒绝，不解析）。
    const huge = await call(route, 'POST', '/create', { rawBody: 'x'.repeat(2 * 1024 * 1024 + 10) })
    assert.equal(huge.status, 413)
    assert.equal(parse(huge).error.code, 'body-too-large')
    // 小于 2MB 的坏 JSON 仍是 400。
    const underLimit = await call(route, 'POST', '/create', { rawBody: `{${' '.repeat(1024 * 1024)}` })
    assert.equal(underLimit.status, 400)
    assert.equal(parse(underLimit).error.code, 'invalid-body')
  })
})

test('工具 design_library：与 HTTP 共用同一实例；search/get/preview/tags/guide/status/create/update/delete 往返', async () => {
  await withWorkspace(async (root) => {
    const { route, toolDefs } = await boot(root, { tools: true })
    const tool = toolDefs[0]
    const run = async (args) => {
      const text = await tool.execute(args)
      assert.equal(typeof text, 'string')
      return JSON.parse(text)
    }

    // search：只给元数据。
    const search = await run({ action: 'search', q: '对话框' })
    assert.equal(search.ok, true)
    assert.equal(search.action, 'search')
    assert.ok(search.total >= 1)
    assert.ok(search.designs.some((item) => item.id === 'beta' || item.tags.includes('弹窗')))
    assert.equal(JSON.stringify(search).includes('demoHtml'), false)
    assert.equal(search.designs.some((item) => 'prompt' in item), false)

    // list：浏览（忽略 q）。
    const list = await run({ action: 'list', tag: '布局' })
    assert.equal(list.ok, true)
    assert.deepEqual(list.designs.map((item) => item.id), ['alpha'])

    // get（不带 demo）：元数据 + prompt + related，无 demoHtml。
    const get = await run({ action: 'get', id: 'alpha' })
    assert.equal(get.ok, true)
    assert.equal(get.design.id, 'alpha')
    assert.equal(get.prompt, '实现列表卡片布局：纵向卡片列表。')
    assert.equal(get.related[0].resolved, true)
    assert.equal('demoHtml' in get, false)
    assert.equal(JSON.stringify(get).includes('demoHtml'), false)

    // get + includeDemo：demo 作为文本 + 隔离信号（已审 executable:true）。
    const withDemo = await run({ action: 'get', id: 'alpha', includeDemo: true })
    assert.equal(withDemo.ok, true)
    assert.match(withDemo.demoHtml, /list-card/)
    assert.equal(withDemo.demo.executable, true)
    assert.equal(withDemo.demo.reviewStatus, 'reviewed')
    assert.equal(withDemo.demo.bytes > 0, true)
    assert.equal(withDemo.demo.signals.hasScript, true)

    // preview。
    const preview = await run({ action: 'preview', id: 'beta' })
    assert.equal(preview.ok, true)
    assert.equal(preview.executable, true)
    assert.equal(preview.mode, 'sandboxed-iframe')
    assert.match(preview.html, /modal/)

    // tags / guide / status。
    const tags = await run({ action: 'tags' })
    assert.equal(tags.ok, true)
    assert.equal(tags.total, 5)
    const guide = await run({ action: 'guide' })
    assert.equal(guide.ok, true)
    assert.match(guide.text, /^# 设计规范/)
    assert.equal(guide.available, true)
    const status = await run({ action: 'status' })
    assert.equal(status.ok, true)
    assert.equal(status.status.visibleTotal, 3)

    // create：自动 id（工具不接受显式 id），新建内容未审。
    const created = await run({ action: 'create', name: '工具新建', tags: ['工具'], prompt: '实现工具新建', demoHtml: '<div class="tool">工具</div>' })
    assert.equal(created.ok, true)
    assert.equal(created.revision, 1)
    assert.match(created.design.id, /^[A-Za-z0-9][A-Za-z0-9._-]*$/)
    assert.equal(created.design.reviewStatus, 'unreviewed')
    const createdId = created.design.id

    // 工具建的条目：HTTP 也能看到（同一实例），预览只给源码。
    const viaHttp = parse(await call(route, 'GET', `/get?id=${encodeURIComponent(createdId)}`))
    assert.equal(viaHttp.value.design.name, '工具新建')
    const previewUser = await run({ action: 'preview', id: createdId })
    assert.equal(previewUser.executable, false)
    assert.equal(previewUser.html, null)
    assert.equal(previewUser.sourceText, '<div class="tool">工具</div>')

    // update：带 expectedRevision 正常；旧 revision 返回错误 JSON（不抛）。
    const updated = await run({ action: 'update', id: createdId, expectedRevision: 1, summary: '工具改的' })
    assert.equal(updated.ok, true)
    assert.equal(updated.revision, 2)
    assert.equal(updated.design.summary, '工具改的')
    assert.equal(updated.design.name, '工具新建', '未传字段保留')
    const stale = await run({ action: 'update', id: createdId, expectedRevision: 1, summary: '过期' })
    assert.equal(stale.ok, false)
    assert.equal(stale.error.code, 'revision-conflict')

    // delete：可以按 id 或名字，批量用 ids。
    const removed = await run({ action: 'delete', id: '工具新建', expectedRevision: 2 })
    assert.equal(removed.ok, true)
    assert.equal(removed.deleted.length, 1)
    assert.equal(removed.deleted[0].id, createdId)
    const viaHttpAfter = await call(route, 'GET', `/get?id=${encodeURIComponent(createdId)}`)
    assert.equal(viaHttpAfter.status, 404, 'HTTP 与工具共用同一个可见集')

    const batch = await run({ action: 'delete', ids: ['alpha', 'nope'] })
    assert.equal(batch.ok, true)
    assert.deepEqual(batch.deleted.map((entry) => entry.id), ['alpha'])
    assert.deepEqual(batch.missing, ['nope'])

    // 非法 action / 非法参数 → 错误 JSON，不抛。
    const badAction = await run({ action: 'explode' })
    assert.equal(badAction.ok, false)
    assert.equal(badAction.error.code, 'invalid-action')
    const badLimit = await run({ action: 'search', limit: -3 })
    assert.equal(badLimit.ok, false)
    assert.equal(badLimit.error.code, 'invalid-field')
    const missingId = await run({ action: 'get' })
    assert.equal(missingId.ok, false)
    assert.equal(missingId.error.code, 'invalid-field')
    const notFound = await run({ action: 'get', id: 'nope' })
    assert.equal(notFound.ok, false)
    assert.equal(notFound.error.code, 'not-found')
    await assert.doesNotReject(() => tool.execute(null))
    const nullArgs = JSON.parse(await tool.execute(null))
    assert.equal(nullArgs.ok, false)
  })
})

test('注册容错：无 inject / scoped 无 tools / 无 webServer / register 抛错都不抛，只 warn', async () => {
  await withWorkspace(async (root) => {
    const home = join(root, 'home')
    const assets = join(root, 'assets')
    await writeAssets(assets)
    const library = createDesignLibrary({ homeDir: home, assetsDir: assets })

    // 1) 完全没有 inject → 不注册工具，只有 routes effect。
    const noInject = makeHostCtx()
    assert.doesNotThrow(() => registerDesignLibrary(noInject.ctx, { library }))
    assert.equal(noInject.routes.length, 1)
    assert.deepEqual(noInject.effects.map((entry) => entry.label), [ROUTES_EFFECT_LABEL])

    // 2) inject 的 scoped 没有 tools / tools 没有 register → 静默跳过，不抛。
    for (const options of [{ toolsWithoutRegister: true }]) {
      const noTools = makeHostCtx(options)
      assert.doesNotThrow(() => registerDesignLibrary(noTools.ctx, { library }))
      assert.equal(noTools.toolDefs.length, 0)
      assert.deepEqual(noTools.effects.map((entry) => entry.label), [ROUTES_EFFECT_LABEL])
      assert.deepEqual(noTools.injectCalls, [['tools']])
    }

    // 3) webServer.register 抛错 → 捕获并 warn，工具注册照常；不向上抛。
    const brokenRegister = makeHostCtx({ tools: true, throwOnRegister: true })
    assert.doesNotThrow(() => registerDesignLibrary(brokenRegister.ctx, { library }))
    assert.equal(brokenRegister.routes.length, 0)
    assert.equal(brokenRegister.toolDefs.length, 1, '路由失败不影响工具注册')
    assert.ok(brokenRegister.warnings.some((line) => /routes registration skipped/.test(line)))
    assert.ok(brokenRegister.warnings.some((line) => /webServer exploded/.test(line)))

    // 4) 空 ctx（没有 webServer / effect / inject）：不抛、不落盘，返回同一个 library。
    const returned = registerDesignLibrary({}, { library })
    assert.equal(returned, library)
    assert.equal(existsSync(join(home, 'design-library')), false)
  })
})
