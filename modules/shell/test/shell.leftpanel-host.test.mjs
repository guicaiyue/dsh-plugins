// modules/shell/test/shell.leftpanel-host.test.mjs —— 左侧面板宿主半边（`harness-leftpanel` 行）。
// 搬自旧包 packages/dsh-leftpanel/test/host-state.test.mjs 与 client-selfcheck.mjs 的宿主用例，
// 断言强度只升：
//   - 路由挂在 DSH 认证栅栏里（`auth: 'required'`）且再经 kernel 鉴权闸（没有 peer → 401）；
//   - `$DSH_HOME/left-panel.json` 的格式、字段顺序、0600 权限与原子写（不留临时文件）；
//   - 老文件/坏文件/不可写目录的降级与旧包逐字一致；
//   - **bug ② 回归**：并发 POST `hidden` 与 `collection` 不能丢更新（K12a 独立复现）。
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { apply, inject, name } from '../src/host/leftpanel.ts'
import {
  COLLECTION_DEFAULT,
  MAX_BODY_BYTES,
  ROUTE_EFFECT_LABEL,
  STATE_PATH,
  STATE_VERSION,
  createLeftpanelStore,
  createStateHandler,
  normalizeCollection,
  normalizeDocument,
  normalizeHidden,
  resolveStateFile,
} from '../src/host/leftpanel-state.ts'

const DEFAULTS = { version: 1, hidden: [], collection: { enabled: true, selectedId: null } }
const PEER = { id: 'test-peer' }

async function withHome(prefix, run) {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  try {
    await run(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** 装一个假 ctx：捕获路由与 effect（`ctx.effect` 立刻执行工厂，和 Cordis 一样）。 */
function makeCtx() {
  const routes = []
  const effects = []
  const warnings = []
  const ctx = {
    webServer: {
      register(route) {
        routes.push(route)
        return () => {
          route.__disposed = true
        }
      },
    },
    effect(factory, label) {
      const dispose = factory()
      effects.push({ label, dispose })
      return () => {}
    },
    logger: { warn: (message) => warnings.push(message) },
  }
  return { ctx, routes, effects, warnings }
}

function capture() {
  const captured = { status: 0, headers: {}, body: '' }
  return {
    captured,
    res: {
      writeHead(status, headers) {
        captured.status = status
        captured.headers = headers
      },
      end(body) {
        captured.body = body ?? ''
      },
    },
  }
}

function jsonOf(captured) {
  return JSON.parse(captured.body)
}

/** 一条 fetch 形状的请求（handler 优先用 `text()` 读体）。 */
function request(method, body) {
  return {
    method,
    url: `http://local${STATE_PATH}`,
    headers: {},
    ...(body === undefined ? {} : { text: async () => body }),
  }
}

/** 起一个真实路由处理器（走 `apply` 注册的、被鉴权闸包过的那一个）。 */
async function withRoute(homeDir, run) {
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = homeDir
  try {
    const { ctx, routes, effects, warnings } = makeCtx()
    apply(ctx)
    assert.equal(routes.length, 1, '必须注册一条状态路由')
    const route = routes[0]
    const send = async (method, body, ...peers) => {
      const peer = peers.length > 0 ? peers[0] : PEER
      const { res, captured } = capture()
      await route.handler({ ...request(method, body), headers: {} }, res, peer)
      return captured
    }
    await run({ route, send, effects, warnings })
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
  }
}

test('行入口：name / inject 是 Loader 行的形状，注册一条 required 的状态路由', async () => {
  assert.equal(name, 'harness-leftpanel')
  assert.deepEqual([...inject], ['webServer'])

  await withHome('sh3-row-', async (dir) => {
    await withRoute(dir, async ({ route, effects }) => {
      assert.equal(route.kind, 'exact')
      assert.equal(route.path, STATE_PATH)
      assert.equal(route.path, '/api/left-panel/state', '路由前缀是冻结的对外标识')
      assert.equal(route.auth, 'required', '与旧包挂在 Connection 栅栏里等价：只给已认证页面')
      assert.equal(typeof route.handler, 'function')
      assert.equal(effects.length, 1)
      assert.equal(effects[0].label, ROUTE_EFFECT_LABEL)
      assert.equal(typeof effects[0].dispose, 'function', '路由注册可被 effect 清理')
    })
  })
})

test('鉴权闸 fail-closed：没有准入 peer 的请求 401，带 peer 的 200', async () => {
  await withHome('sh3-gate-', async (dir) => {
    await withRoute(dir, async ({ send }) => {
      const anonymous = await send('GET', undefined, undefined)
      assert.equal(anonymous.status, 401)
      assert.equal(anonymous.body, 'unauthorized')
      assert.equal(anonymous.headers['cache-control'], 'no-store')

      const admitted = await send('GET', undefined, PEER)
      assert.equal(admitted.status, 200)
      assert.deepEqual(jsonOf(admitted), DEFAULTS)
    })
  })
})

test('GET 在全新 home 上回默认文档（JSON + no-store），且不建文件', async () => {
  await withHome('sh3-defaults-', async (dir) => {
    await withRoute(dir, async ({ send }) => {
      const got = await send('GET')
      assert.equal(got.status, 200)
      assert.equal(got.headers['content-type'], 'application/json; charset=utf-8')
      assert.equal(got.headers['cache-control'], 'no-store')
      assert.deepEqual(jsonOf(got), DEFAULTS)
      assert.deepEqual(await readdir(dir), [], '读不建文件')
    })
  })
})

test('POST 落盘：文档形状、字段顺序、2 空格 + 末尾换行、0600、无残留临时文件', async () => {
  await withHome('sh3-shape-', async (dir) => {
    await withRoute(dir, async ({ send }) => {
      const posted = await send(
        'POST',
        JSON.stringify({ hidden: ['b', 'a', 'a'], collection: { enabled: false, selectedId: ' horon ' } }),
      )
      const expected = { version: 1, hidden: ['a', 'b'], collection: { enabled: false, selectedId: 'horon' } }
      assert.deepEqual(jsonOf(posted), expected, '响应就是存下来的那份文档')

      const raw = await readFile(join(dir, 'left-panel.json'), 'utf8')
      assert.equal(raw, `${JSON.stringify(expected, null, 2)}\n`, 'pretty JSON + 末尾换行（旧包同格式）')
      assert.deepEqual(Object.keys(JSON.parse(raw)), ['version', 'hidden', 'collection'], '字段顺序不变')
      assert.deepEqual(Object.keys(JSON.parse(raw).collection), ['enabled', 'selectedId'])
      assert.deepEqual(await readdir(dir), ['left-panel.json'], '原子写的临时文件被 rename 走')
      const info = await stat(join(dir, 'left-panel.json'))
      assert.equal(info.mode & 0o777, 0o600, 'kernel 原子写默认 0600')
    })
  })
})

test('不支持的方法与坏请求体被拒，且不碰文件', async () => {
  await withHome('sh3-reject-', async (dir) => {
    await withRoute(dir, async ({ send }) => {
      await send('POST', JSON.stringify({ hidden: ['plugins'] }))
      const before = await readFile(join(dir, 'left-panel.json'), 'utf8')

      const put = await send('PUT')
      assert.equal(put.status, 405)
      assert.deepEqual(jsonOf(put), { error: 'method-not-allowed' })

      const patch = await send('PATCH')
      assert.equal(patch.status, 405)

      const bad = await send('POST', '{not json')
      assert.equal(bad.status, 400)
      assert.deepEqual(jsonOf(bad), { error: 'unreadable-body' })

      assert.equal(await readFile(join(dir, 'left-panel.json'), 'utf8'), before, '被拒的请求一个字节都不动文件')
    })
  })
})

test('POST 可以只带一半：另一外一半保持原样；非数组 hidden 归零但不碰 collection', async () => {
  await withHome('sh3-patch-', async (dir) => {
    await withRoute(dir, async ({ send }) => {
      await send('POST', JSON.stringify({ hidden: ['plugins'], collection: { enabled: false, selectedId: 'horon' } }))

      const empty = await send('POST', '{}')
      assert.deepEqual(jsonOf(empty), {
        version: 1,
        hidden: ['plugins'],
        collection: { enabled: false, selectedId: 'horon' },
      })

      const nullBody = await send('POST', 'null')
      assert.deepEqual(jsonOf(nullBody), {
        version: 1,
        hidden: ['plugins'],
        collection: { enabled: false, selectedId: 'horon' },
      })

      const badHidden = await send('POST', JSON.stringify({ hidden: 'plugins' }))
      assert.deepEqual(
        jsonOf(badHidden),
        { version: 1, hidden: [], collection: { enabled: false, selectedId: 'horon' } },
        '非数组 hidden 归零，collection 那一半保住',
      )
    })
  })
})

test('旧格式文件（没有 collection 键、带多余字段）读得回来，下一次写把它归一化', async () => {
  await withHome('sh3-oldfile-', async (dir) => {
    // 这就是旧包写出来的那一份：`{version, hidden, collection}`，但这份更老、没有 collection。
    await writeFile(
      join(dir, 'left-panel.json'),
      JSON.stringify({ version: 7, hidden: ['b', 'a', 'a'], extra: 'drop' }),
      'utf8',
    )
    await withRoute(dir, async ({ send }) => {
      const got = await send('GET')
      assert.deepEqual(
        jsonOf(got),
        { version: 1, hidden: ['a', 'b'], collection: { enabled: true, selectedId: null } },
        '缺 collection 的老文件读成默认（开），版本号与多余字段丢掉',
      )

      await send('POST', JSON.stringify({ hidden: ['a'] }))
      const onDisk = JSON.parse(await readFile(join(dir, 'left-panel.json'), 'utf8'))
      assert.deepEqual(onDisk, { version: 1, hidden: ['a'], collection: { enabled: true, selectedId: null } })
    })
  })
})

test('数据兼容：旧包写的那一份文档读进来原样一致，再写回去旧读法照样读得出', async () => {
  await withHome('sh3-compat-', async (dir) => {
    // 旧包（index.js）写出来的文档：hidden 已排序、collection 带 selectedId。
    const legacy = {
      version: 1,
      hidden: ['cockpit', 'plugins'],
      collection: { enabled: false, selectedId: 'archify-projects' },
    }
    const legacyRaw = `${JSON.stringify(legacy, null, 2)}\n`
    await writeFile(join(dir, 'left-panel.json'), legacyRaw, 'utf8')

    const store = createLeftpanelStore({ homeDir: dir, logger: { warn: () => {} } })
    const read = await store.read()
    assert.deepEqual(read, legacy, '旧文档逐字段读得回来')

    // 改一次写回：旧读法（直接 JSON.parse + 同样的归一化）读到的还是同一份语义。
    await store.patch({ hidden: ['plugins'] })
    const raw = await readFile(join(dir, 'left-panel.json'), 'utf8')
    assert.equal(raw, `${JSON.stringify({ version: 1, hidden: ['plugins'], collection: legacy.collection }, null, 2)}\n`)
    const oldStyleRead = JSON.parse(raw)
    assert.equal(oldStyleRead.version, 1)
    assert.deepEqual(oldStyleRead.hidden, ['plugins'])
    assert.deepEqual(oldStyleRead.collection, { enabled: false, selectedId: 'archify-projects' })
  })
})

test('bug ② 回归：并发 POST hidden 与 collection 都落地，不丢更新', async () => {
  await withHome('sh3-concurrent-', async (dir) => {
    await withRoute(dir, async ({ send }) => {
      // 两个请求同时到：一个只改隐藏集、一个只改集合设置。旧实现两个都先读快照再整份写，
      // 后写的那个会把前一个改的那一半盖回旧值（K12a 独立复现的丢更新）。
      const [first, second] = await Promise.all([
        send('POST', JSON.stringify({ hidden: ['plugins'] })),
        send('POST', JSON.stringify({ collection: { enabled: false, selectedId: 'cockpit' } })),
      ])
      assert.equal(first.status, 200)
      assert.equal(second.status, 200)

      const onDisk = JSON.parse(await readFile(join(dir, 'left-panel.json'), 'utf8'))
      assert.deepEqual(
        onDisk,
        { version: 1, hidden: ['plugins'], collection: { enabled: false, selectedId: 'cockpit' } },
        '两个半区都在盘上',
      )
      // 响应是各自提交那一刻的文档：两个请求串行落地，所以后提交的那个响应就是盘上的
      // 最终文档（谁在后取决于微任务顺序，只断言「有一个等于最终文档」）。
      const responses = [jsonOf(first), jsonOf(second)]
      assert.ok(
        responses.some((doc) => JSON.stringify(doc) === JSON.stringify(onDisk)),
        '至少一个响应就是最终文档（串行提交，不是各写各的旧快照）',
      )
      assert.ok(
        responses.some((doc) => doc.hidden[0] === 'plugins' && doc.collection.enabled === false),
        '后提交的响应同时带着两个半区',
      )

      // 再来一轮：多个 hidden-only 写并发，最后一次赢，且集合设置不丢。
      await Promise.all([
        send('POST', JSON.stringify({ hidden: ['a'] })),
        send('POST', JSON.stringify({ hidden: ['b'] })),
        send('POST', JSON.stringify({ collection: { enabled: true, selectedId: 'horon' } })),
      ])
      const finalDoc = JSON.parse(await readFile(join(dir, 'left-panel.json'), 'utf8'))
      assert.deepEqual(finalDoc.hidden, ['b'], '同一半区的并发写串行，最后一个赢')
      assert.deepEqual(finalDoc.collection, { enabled: true, selectedId: 'horon' }, '另一外一半没被盖掉')
    })
  })
})

test('store 直接并发 patch 也不丢：两个半区各改各的', async () => {
  await withHome('sh3-store-concurrent-', async (dir) => {
    const store = createLeftpanelStore({ homeDir: dir, logger: { warn: () => {} } })
    await Promise.all([
      store.patch({ hidden: ['plugins'] }),
      store.patch({ collection: { enabled: false, selectedId: 'x' } }),
    ])
    const onDisk = JSON.parse(await readFile(join(dir, 'left-panel.json'), 'utf8'))
    assert.deepEqual(onDisk.hidden, ['plugins'])
    assert.deepEqual(onDisk.collection, { enabled: false, selectedId: 'x' })
  })
})

test('坏文件：降级成默认并只 warn 一次；不可写目录：GET 默认、POST 200 state-failed', async () => {
  await withHome('sh3-broken-', async (dir) => {
    await writeFile(join(dir, 'left-panel.json'), '{ not json', 'utf8')
    await withRoute(dir, async ({ send, warnings }) => {
      const got = await send('GET')
      assert.equal(got.status, 200)
      assert.deepEqual(jsonOf(got), DEFAULTS)
      assert.equal(warnings.filter((m) => m.includes('ignoring unreadable state file')).length, 1, '坏文件只说一次')
    })
  })

  await withHome('sh3-unwritable-', async (dir) => {
    const homeFile = join(dir, 'not-a-directory')
    await writeFile(homeFile, 'x', 'utf8')
    await withRoute(homeFile, async ({ send, warnings }) => {
      const got = await send('GET')
      assert.equal(got.status, 200)
      assert.deepEqual(jsonOf(got), DEFAULTS)
      assert.ok(warnings.some((message) => message.includes('ignoring unreadable state file')))

      const post = await send('POST', JSON.stringify({ hidden: ['plugins'] }))
      assert.equal(post.status, 200)
      assert.deepEqual(jsonOf(post), { error: 'state-failed', hidden: [] })
      assert.ok(warnings.some((message) => message.includes('state request failed')))
    })
  })
})

test('请求体从流里读（真实 node 请求的形状），超过上限 400', async () => {
  await withHome('sh3-stream-', async (dir) => {
    const store = createLeftpanelStore({ homeDir: dir, logger: { warn: () => {} } })
    const handler = createStateHandler(store, {})
    const streamRequest = (body) => ({
      method: 'POST',
      async *[Symbol.asyncIterator]() {
        yield Buffer.from(body, 'utf8')
      },
    })
    const { res, captured } = capture()
    await handler(streamRequest('{"hidden":["streamed"]}'), res)
    assert.deepEqual(jsonOf(captured), { version: 1, hidden: ['streamed'], collection: { enabled: true, selectedId: null } })

    const huge = 'x'.repeat(MAX_BODY_BYTES + 10)
    const { res: res2, captured: captured2 } = capture()
    await handler(streamRequest(`{"hidden":["${huge}"]}`), res2)
    assert.equal(captured2.status, 400)
    assert.deepEqual(jsonOf(captured2), { error: 'unreadable-body' })
  })
})

test('归一化边界（与旧包逐条一致）：只认字面布尔、干净 id、去重排序', () => {
  assert.deepEqual(normalizeCollection({ enabled: 'true' }), { enabled: false, selectedId: null })
  assert.deepEqual(normalizeCollection({ enabled: 1 }), { enabled: false, selectedId: null })
  assert.deepEqual(normalizeCollection({ enabled: true, selectedId: '  horon  ' }), { enabled: true, selectedId: 'horon' })
  assert.deepEqual(normalizeCollection({ enabled: true, selectedId: 'x'.repeat(121) }), { enabled: true, selectedId: null })
  assert.deepEqual(normalizeCollection('nope'), { enabled: true, selectedId: null })
  assert.deepEqual(normalizeCollection(null), { enabled: true, selectedId: null })
  assert.deepEqual(normalizeCollection(undefined), COLLECTION_DEFAULT, '缺键 = 开')
  assert.deepEqual(normalizeHidden(['  plugins  ', '  ']), ['plugins'])
  assert.deepEqual(normalizeHidden(['b', 'a', 'a']), ['a', 'b'])
  assert.deepEqual(normalizeHidden([1, null, {}, 'ok']), ['ok'])
  assert.deepEqual(normalizeHidden('nope'), [])
  assert.deepEqual(normalizeHidden(['x'.repeat(121)]), [])
  assert.deepEqual(normalizeDocument({ version: 9, hidden: ['a'], collection: { enabled: false } }), {
    version: STATE_VERSION,
    hidden: ['a'],
    collection: { enabled: false, selectedId: null },
  })
})

test('数据文件位置：$DSH_HOME/left-panel.json（冻结标识）', async () => {
  await withHome('sh3-path-', async (dir) => {
    const previous = process.env.DSH_HOME
    process.env.DSH_HOME = dir
    try {
      assert.equal(resolveStateFile(), join(dir, 'left-panel.json'))
      assert.equal(resolveStateFile(dir), join(dir, 'left-panel.json'))
    } finally {
      if (previous === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previous
    }
  })
})

test('没有 effect 能力的 ctx 也能注册路由（不抛）', async () => {
  await withHome('sh3-noeffect-', async (dir) => {
    const previous = process.env.DSH_HOME
    process.env.DSH_HOME = dir
    try {
      const routes = []
      const { apply: applyRow } = await import('../src/host/leftpanel.ts')
      assert.equal(
        applyRow({ webServer: { register: (route) => (routes.push(route), () => {}) } }),
        true,
      )
      assert.equal(routes.length, 1)
      assert.equal(routes[0].path, STATE_PATH)
    } finally {
      if (previous === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previous
    }
  })
})
