// modules/shell/test/shell.leftpanel.host.test.mjs —— 左侧面板宿主半边（SH3a）的行为测试。
//
// 旧包 `packages/dsh-leftpanel/test/host-state.test.mjs` 的每条契约都在这里用新实现重测
// （路由 / 文档形状 / 归一化 / 旧文件兼容 / 坏文件回落 / 不可写 home），并加严：
//   - 鉴权：没有 DSH 准入 peer 一律 401，不读不写文件（旧包靠 connection 栅栏，新路由 auth: required）；
//   - 并发 POST `hidden` 与 `collection` 不丢更新（K12a 复现的 bug ② 的回归测试）；
//   - 落盘文件权限 0600、原子写不留临时文件；
//   - 请求体上限、串行链失败不毒化。
// 不启动 DSH：假 ctx 收集 `webServer.register` 的路由，直接调 handler（第三参是 peer 约定）。
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'

import { apply, inject, name } from '../src/host/leftpanel.ts'
import {
  COLLECTION_DEFAULT,
  MAX_BODY_BYTES,
  ROUTE_EFFECT_LABEL,
  STATE_PATH,
  STATE_VERSION,
  applyLeftpanel,
  createLeftpanelStore,
  createStateHandler,
  normalizeCollection,
  normalizeDocument,
  normalizeHidden,
  resolveStateFile,
} from '../src/host/leftpanel-state.ts'

const DEFAULTS = { version: 1, hidden: [], collection: { enabled: true, selectedId: null } }
const PEER = Object.freeze({ user: 'test' })

/** 假的 node 响应：收下状态码、头与正文（writeNodeText / writeNodeJson 的用法）。 */
function captureResponse() {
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

/** 真的 Readable 当 IncomingMessage：覆盖「无 text()、走异步迭代」的真实宿主路径。 */
function streamRequest(method, body) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(body, 'utf8')])
  req.method = method
  req.url = STATE_PATH
  req.headers = {}
  return req
}

/** 带 `text()` 的请求：正文要等 release() 才到，用来把两个请求真正卡在同一时刻。 */
function heldRequest(method, body) {
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  return {
    req: {
      method,
      url: STATE_PATH,
      headers: {},
      async text() {
        await gate
        return body
      },
    },
    release,
  }
}

/** 起一个只收路由的假宿主；`run` 拿到 request（默认带 peer）与原始 route。 */
async function withHost(homeDir, run) {
  const warnings = []
  const routes = []
  const effects = []
  const ctx = {
    webServer: {
      register(route) {
        routes.push(route)
        return () => {}
      },
    },
    effect(factory, label) {
      const dispose = factory()
      effects.push({ label, dispose })
      return typeof dispose === 'function' ? dispose : () => {}
    },
    logger: { warn: (message) => warnings.push(message) },
  }
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = homeDir
  try {
    assert.equal(apply(ctx), true, '宿主行必须注册成功')
    assert.equal(routes.length, 1, '只注册一条路由')
    const route = routes[0]

    /** 发一次请求；`peer` 原样作为 handler 第三参（`undefined` = 未准入）。 */
    async function call(method, body, peer, makeRequest = streamRequest) {
      const req = makeRequest(method, body)
      const { res, captured } = captureResponse()
      await route.handler(req, res, peer)
      return {
        status: captured.status,
        headers: captured.headers,
        body: captured.body,
        json: () => JSON.parse(captured.body),
      }
    }

    const request = (method, body, peer = PEER) => call(method, body, peer)
    await run({ request, call, route, warnings, effects })
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
  }
}

async function withHome(prefix, run) {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  try {
    await run(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const readDoc = async (dir) => JSON.parse(await readFile(join(dir, 'left-panel.json'), 'utf8'))

test('宿主行：导出名、inject、路由路径与鉴权级别、effect 标签', async () => {
  assert.equal(name, 'harness-leftpanel', 'Loader 行 id 不变（用户单行开关用）')
  assert.deepEqual([...inject], ['webServer'], '只依赖 webServer')
  assert.equal(STATE_PATH, '/api/left-panel/state', '路由路径是 K10 冻结标识')
  assert.equal(STATE_VERSION, 1)
  assert.deepEqual(COLLECTION_DEFAULT, { enabled: true, selectedId: null })
  assert.equal(resolveStateFile('/tmp/home-x'), join('/tmp/home-x', 'left-panel.json'))

  await withHome('leftpanel-host-', async (dir) => {
    await withHost(dir, async ({ route, effects }) => {
      assert.equal(route.kind, 'exact')
      assert.equal(route.path, STATE_PATH)
      assert.equal(route.auth, 'required', '旧包在 connection 栅栏里；新路由必须 required，不能匿名')
      assert.equal(effects.length, 1)
      assert.equal(effects[0].label, ROUTE_EFFECT_LABEL)
      assert.equal(typeof effects[0].dispose, 'function', '路由注册可被 effect 清理')
    })
  })
})

test('注册失败只 warn 不抛；没有 effect 能力时直接注册', async () => {
  await withHome('leftpanel-fail-', async (dir) => {
    const previous = process.env.DSH_HOME
    process.env.DSH_HOME = dir
    try {
      const warnings = []
      const ctx = {
        webServer: {
          register() {
            throw new Error('boom')
          },
        },
        effect(factory) {
          return factory()
        },
        logger: { warn: (message) => warnings.push(message) },
      }
      assert.equal(apply(ctx), false, '注册失败返回 false，不抛')
      assert.ok(warnings.some((message) => message.includes('state route registration skipped')))

      const routes = []
      const noEffect = {
        webServer: {
          register(route) {
            routes.push(route)
            return () => {}
          },
        },
      }
      assert.equal(applyLeftpanel(noEffect), true)
      assert.equal(routes.length, 1)
    } finally {
      if (previous === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previous
    }
  })
})

test('GET：未带准入 peer 一律 401，不读不建文件；带 peer 回默认文档与 JSON 头', async () => {
  await withHome('leftpanel-get-', async (dir) => {
    await withHost(dir, async ({ request, call }) => {
      const denied = await call('GET', undefined, undefined)
      assert.equal(denied.status, 401, '没有 DSH 准入 peer 必须拒绝')
      assert.equal(denied.body, 'unauthorized')
      assert.equal(denied.headers['cache-control'], 'no-store')
      assert.deepEqual(await readdir(dir), [], '被拒的请求不能创建文件')

      const deniedPost = await call('POST', JSON.stringify({ hidden: ['plugins'] }), undefined)
      assert.equal(deniedPost.status, 401)
      assert.deepEqual(await readdir(dir), [], '被拒的 POST 也不能写文件')

      // peer 约定：只要不是 undefined 就算已准入（null/false 也算，见 libs/kernel README）。
      const falsyPeer = await call('GET', undefined, false)
      assert.equal(falsyPeer.status, 200, 'falsy peer 仍算已准入（kernel 的 peer 约定）')

      const got = await request('GET')
      assert.equal(got.status, 200)
      assert.equal(got.headers['content-type'], 'application/json; charset=utf-8')
      assert.equal(got.headers['cache-control'], 'no-store')
      assert.deepEqual(got.json(), DEFAULTS)
      assert.deepEqual(await readdir(dir), [], '读不创建文件')
    })
  })
})

test('POST 两份字段：响应即落盘文档；文件形状、0600、pretty + 换行、无临时文件', async () => {
  await withHome('leftpanel-shape-', async (dir) => {
    await withHost(dir, async ({ request }) => {
      const response = await request(
        'POST',
        JSON.stringify({ hidden: ['b', 'a', 'a'], collection: { enabled: false, selectedId: ' horon ' } }),
      )
      assert.equal(response.status, 200)
      const expected = {
        version: 1,
        hidden: ['a', 'b'],
        collection: { enabled: false, selectedId: 'horon' },
      }
      assert.deepEqual(response.json(), expected, '响应是落盘的那份文档')

      const raw = await readFile(join(dir, 'left-panel.json'), 'utf8')
      assert.equal(raw, `${JSON.stringify(expected, null, 2)}\n`, '2 空格缩进 + 末尾换行')
      assert.deepEqual(Object.keys(JSON.parse(raw)), ['version', 'hidden', 'collection'])
      assert.deepEqual(Object.keys(JSON.parse(raw).collection), ['enabled', 'selectedId'])
      assert.deepEqual(await readdir(dir), ['left-panel.json'], '原子写的临时文件已改名消失')
      assert.equal((await stat(join(dir, 'left-panel.json'))).mode & 0o777, 0o600, '文件权限 0600')
    })
  })
})

test('POST 缺省不改：只带一半只改那一半；{} / null / 数组都不动文档', async () => {
  await withHome('leftpanel-patch-', async (dir) => {
    await withHost(dir, async ({ request }) => {
      await request(
        'POST',
        JSON.stringify({ hidden: ['plugins'], collection: { enabled: false, selectedId: 'horon' } }),
      )

      const empty = await request('POST', '{}')
      assert.deepEqual(empty.json(), {
        version: 1,
        hidden: ['plugins'],
        collection: { enabled: false, selectedId: 'horon' },
      })

      const nullBody = await request('POST', 'null')
      assert.deepEqual(nullBody.json(), {
        version: 1,
        hidden: ['plugins'],
        collection: { enabled: false, selectedId: 'horon' },
      })

      const arrayBody = await request('POST', '[]')
      assert.deepEqual(arrayBody.json(), {
        version: 1,
        hidden: ['plugins'],
        collection: { enabled: false, selectedId: 'horon' },
      })

      // 只改 hidden：collection 原样保留。
      const hiddenOnly = await request('POST', JSON.stringify({ hidden: ['schedules'] }))
      assert.deepEqual(hiddenOnly.json(), {
        version: 1,
        hidden: ['schedules'],
        collection: { enabled: false, selectedId: 'horon' },
      })

      // 只改 collection：hidden 原样保留。
      const collectionOnly = await request('POST', JSON.stringify({ collection: { enabled: true, selectedId: null } }))
      assert.deepEqual(collectionOnly.json(), {
        version: 1,
        hidden: ['schedules'],
        collection: { enabled: true, selectedId: null },
      })
      assert.deepEqual(await readDoc(dir), collectionOnly.json())

      // 显式给了坏形状 → 按归一化规则落成空/默认，而不是保留旧值。
      const badHidden = await request('POST', JSON.stringify({ hidden: 'plugins' }))
      assert.deepEqual(badHidden.json(), {
        version: 1,
        hidden: [],
        collection: { enabled: true, selectedId: null },
      }, '非数组 hidden 归一成空，collection 不动')

      const badCollection = await request('POST', JSON.stringify({ collection: { enabled: 'true', selectedId: 7 } }))
      assert.deepEqual(badCollection.json(), {
        version: 1,
        hidden: [],
        collection: { enabled: false, selectedId: null },
      }, 'collection 给了就按归一化结果写（enabled 只认字面 true）')
    })
  })
})

test('不支持的方法与坏请求体被拒，且不碰文件', async () => {
  await withHome('leftpanel-reject-', async (dir) => {
    await withHost(dir, async ({ request }) => {
      await request('POST', JSON.stringify({ hidden: ['plugins'] }))
      const before = await readFile(join(dir, 'left-panel.json'), 'utf8')

      for (const method of ['PUT', 'PATCH', 'DELETE']) {
        const response = await request(method)
        assert.equal(response.status, 405, `${method} 应回 405`)
        assert.deepEqual(response.json(), { error: 'method-not-allowed' })
      }

      const bad = await request('POST', '{not json')
      assert.equal(bad.status, 400)
      assert.deepEqual(bad.json(), { error: 'unreadable-body' })

      const emptyBody = await request('POST', '')
      assert.equal(emptyBody.status, 400, '空正文不是合法 JSON')
      assert.deepEqual(emptyBody.json(), { error: 'unreadable-body' })

      assert.equal(await readFile(join(dir, 'left-panel.json'), 'utf8'), before, '被拒的请求不能改文件')
    })
  })
})

test('请求体上限：超过 MAX_BODY_BYTES 回 400，不写文件', async () => {
  await withHome('leftpanel-big-', async (dir) => {
    await withHost(dir, async ({ request }) => {
      const big = JSON.stringify({ hidden: Array.from({ length: 12000 }, (_, index) => `id-${String(index)}`) })
      assert.ok(Buffer.byteLength(big, 'utf8') > MAX_BODY_BYTES)
      const response = await request('POST', big)
      assert.equal(response.status, 400)
      assert.deepEqual(response.json(), { error: 'unreadable-body' })
      assert.deepEqual(await readdir(dir), [], '超限请求不能创建文件')
    })
  })
})

test('旧文件兼容：缺 collection 按默认值回落；多余字段下一次写被丢弃；版本号归 1', async () => {
  await withHome('leftpanel-normalise-', async (dir) => {
    await writeFile(
      join(dir, 'left-panel.json'),
      JSON.stringify({ version: 7, hidden: ['b', 'a', 'a'], collection: { selectedId: ' horon ' }, extra: 'drop' }),
      'utf8',
    )
    await withHost(dir, async ({ request }) => {
      const got = await request('GET')
      assert.deepEqual(got.json(), {
        version: 1,
        hidden: ['a', 'b'],
        collection: { enabled: true, selectedId: 'horon' },
      }, 'collection 缺 enabled → 默认开（不是关）')

      await request('POST', JSON.stringify({ hidden: ['a'] }))
      const onDisk = await readDoc(dir)
      assert.deepEqual(onDisk, {
        version: 1,
        hidden: ['a'],
        collection: { enabled: true, selectedId: 'horon' },
      }, 'hidden-only 写保留读到的 collection，未知字段被丢弃')

      // 旧读法（旧包 createStateStore 的规则）仍能读这份文件：只有 version/hidden/collection 三键。
      assert.deepEqual(Object.keys(onDisk), ['version', 'hidden', 'collection'])
      assert.equal(onDisk.version, 1)
      assert.equal(typeof onDisk.collection.enabled, 'boolean')
    })
  })
})

test('老文件根本没有 collection 键（collection 功能之前写的）→ 按默认开回落，再写回仍带 collection', async () => {
  await withHome('leftpanel-legacy-', async (dir) => {
    await writeFile(join(dir, 'left-panel.json'), JSON.stringify({ version: 1, hidden: ['plugins'] }), 'utf8')
    await withHost(dir, async ({ request }) => {
      const got = await request('GET')
      assert.deepEqual(got.json(), {
        version: 1,
        hidden: ['plugins'],
        collection: { enabled: true, selectedId: null },
      })
      const post = await request('POST', JSON.stringify({ collection: { enabled: false, selectedId: 'schedules' } }))
      assert.deepEqual(post.json(), {
        version: 1,
        hidden: ['plugins'],
        collection: { enabled: false, selectedId: 'schedules' },
      })
    })
  })
})

test('坏文件 / 空文件：回落成空文档并 warn 一次，不报错', async () => {
  await withHome('leftpanel-corrupt-', async (dir) => {
    await writeFile(join(dir, 'left-panel.json'), '{"hidden": [', 'utf8')
    await withHost(dir, async ({ request, warnings }) => {
      const got = await request('GET')
      assert.equal(got.status, 200)
      assert.deepEqual(got.json(), DEFAULTS, '坏 JSON 当成没有隐藏集')
      assert.ok(
        warnings.some((message) => message.includes('ignoring unreadable state file')),
        '坏文件要在日志里说一次',
      )
    })
  })

  await withHome('leftpanel-empty-', async (dir) => {
    await writeFile(join(dir, 'left-panel.json'), '', 'utf8')
    await withHost(dir, async ({ request, warnings }) => {
      const got = await request('GET')
      assert.deepEqual(got.json(), DEFAULTS, '空文件回落成默认文档')
      assert.ok(warnings.some((message) => message.includes('ignoring unreadable state file')))
    })
  })

  await withHome('leftpanel-array-', async (dir) => {
    await writeFile(join(dir, 'left-panel.json'), '["not", "a", "document"]', 'utf8')
    await withHost(dir, async ({ request }) => {
      const got = await request('GET')
      assert.deepEqual(got.json(), DEFAULTS, '顶层不是对象也回落成默认文档')
    })
  })
})

test('不可写 home：GET 回落默认并 warn；POST 回 200 state-failed 并 warn', async () => {
  await withHome('leftpanel-unwritable-', async (dir) => {
    const homeFile = join(dir, 'not-a-directory')
    await writeFile(homeFile, 'x', 'utf8')
    await withHost(homeFile, async ({ request, warnings }) => {
      const got = await request('GET')
      assert.equal(got.status, 200)
      assert.deepEqual(got.json(), DEFAULTS)
      assert.ok(warnings.some((message) => message.includes('ignoring unreadable state file')))

      const post = await request('POST', JSON.stringify({ hidden: ['plugins'] }))
      assert.equal(post.status, 200)
      assert.deepEqual(post.json(), { error: 'state-failed', hidden: [] })
      assert.ok(warnings.some((message) => message.includes('state request failed')))
    })
  })
})

test('并发 POST hidden 与 collection：两个字段都保留，不丢更新（bug ② 回归）', async () => {
  await withHome('leftpanel-concurrent-', async (dir) => {
    await withHost(dir, async ({ call }) => {
      // 两个正文都在 release() 那一刻才到，保证两个请求同时进入 handler。
      const first = heldRequest('POST', JSON.stringify({ hidden: ['plugins'] }))
      const second = heldRequest('POST', JSON.stringify({ collection: { enabled: false, selectedId: 'horon' } }))

      const pending = [
        call('POST', undefined, PEER, () => first.req),
        call('POST', undefined, PEER, () => second.req),
      ]
      first.release()
      second.release()
      const responses = await Promise.all(pending)

      assert.deepEqual(responses.map((response) => response.status), [200, 200])
      const expected = {
        version: 1,
        hidden: ['plugins'],
        collection: { enabled: false, selectedId: 'horon' },
      }
      assert.deepEqual(await readDoc(dir), expected, '并发写后文件必须两个字段都在')
      assert.deepEqual(responses[1].json(), expected, '第二个请求看到的是第一个已合并的结果')
    })
  })
})

test('store 层并发 patch：串行合并，后一个读到前一个的结果', async () => {
  await withHome('leftpanel-store-concurrent-', async (dir) => {
    const store = createLeftpanelStore({ homeDir: dir, logger: { warn: () => {} } })
    const [first, second] = await Promise.all([
      store.patch({ hidden: ['plugins'] }),
      store.patch({ collection: { enabled: false, selectedId: 'horon' } }),
    ])
    assert.deepEqual(first.hidden, ['plugins'])
    assert.deepEqual(second, {
      version: 1,
      hidden: ['plugins'],
      collection: { enabled: false, selectedId: 'horon' },
    })
    assert.deepEqual(await readDoc(dir), second)
    assert.deepEqual(await store.read(), second)
  })
})

test('store：读盘后 hidden-only write 保留 collection；write 兼容旧签名；文件路径固定', async () => {
  await withHome('leftpanel-store-', async (dir) => {
    await writeFile(
      join(dir, 'left-panel.json'),
      JSON.stringify({ version: 1, hidden: [], collection: { enabled: false, selectedId: 'plugins' } }),
      'utf8',
    )
    const store = createLeftpanelStore({ homeDir: dir, logger: { warn: () => {} } })
    assert.equal(store.file, join(dir, 'left-panel.json'), '文件在 $DSH_HOME 根（K10 冻结标识）')
    await store.read()
    const written = await store.write(['schedules'])
    assert.deepEqual(written.collection, { enabled: false, selectedId: 'plugins' })
    assert.deepEqual(await readDoc(dir), {
      version: 1,
      hidden: ['schedules'],
      collection: { enabled: false, selectedId: 'plugins' },
    })

    // 旧签名的两参 write（hidden + collection 都给）也要能落盘。
    const both = await store.write(['a'], { enabled: true, selectedId: 'b' })
    assert.deepEqual(both, { version: 1, hidden: ['a'], collection: { enabled: true, selectedId: 'b' } })
  })
})

test('store：一次写失败不毒化串行链，后续写照常成功', async () => {
  await withHome('leftpanel-store-fail-', async (dir) => {
    const file = join(dir, 'left-panel.json')
    // 目标位置先放一个目录 → rename 覆盖会失败（EISDIR）。
    const { mkdir } = await import('node:fs/promises')
    await mkdir(file)
    const store = createLeftpanelStore({ homeDir: dir, logger: { warn: () => {} } })
    await assert.rejects(store.patch({ hidden: ['a'] }), '目标被目录占住时写必须失败')
    await rm(file, { recursive: true, force: true })

    const recovered = await store.patch({ hidden: ['b'] })
    assert.deepEqual(recovered.hidden, ['b'], '失败后链仍可用，下一次写成功')
    assert.deepEqual(await readDoc(dir), { version: 1, hidden: ['b'], collection: { enabled: true, selectedId: null } })
  })
})

test('归一化限制：hidden 只留干净字符串并排序去重；collection 只认字面布尔与干净 id', () => {
  assert.deepEqual(normalizeHidden(['  plugins  ', '  ', 7, null, 'a b', 'x'.repeat(121), 'horon']), ['horon', 'plugins'])
  assert.deepEqual(normalizeHidden(null), [])
  assert.deepEqual(normalizeHidden('plugins'), [])
  assert.deepEqual(normalizeHidden(['b', 'a', 'b']), ['a', 'b'], '去重 + 排序')

  assert.deepEqual(normalizeCollection({ enabled: 'true' }), { enabled: false, selectedId: null })
  assert.deepEqual(normalizeCollection({ enabled: 1 }), { enabled: false, selectedId: null })
  assert.deepEqual(normalizeCollection({ enabled: true, selectedId: '  horon  ' }), { enabled: true, selectedId: 'horon' })
  assert.deepEqual(normalizeCollection({ enabled: true, selectedId: 'x'.repeat(121) }), { enabled: true, selectedId: null })
  assert.deepEqual(normalizeCollection({ enabled: true, selectedId: 'a b' }), { enabled: true, selectedId: null })
  assert.deepEqual(normalizeCollection({}), { enabled: true, selectedId: null }, 'enabled 缺省为开')
  assert.deepEqual(normalizeCollection('nope'), { enabled: true, selectedId: null })
  assert.deepEqual(normalizeCollection(null), { enabled: true, selectedId: null })

  assert.deepEqual(normalizeDocument({ version: 9, hidden: ['b', 'a'], collection: { selectedId: 'x' }, extra: 1 }), {
    version: 1,
    hidden: ['a', 'b'],
    collection: { enabled: true, selectedId: 'x' },
  })
  assert.deepEqual(normalizeDocument(null), DEFAULTS)
})

test('createStateHandler 可直接用假响应驱动（不经路由包装）', async () => {
  await withHome('leftpanel-handler-', async (dir) => {
    const store = createLeftpanelStore({ homeDir: dir, logger: { warn: () => {} } })
    const handler = createStateHandler(store, { warn: () => {} })
    const { res, captured } = captureResponse()
    await handler(streamRequest('GET'), res)
    assert.equal(captured.status, 200)
    assert.deepEqual(JSON.parse(captured.body), DEFAULTS)
  })
})
