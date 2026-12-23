#!/usr/bin/env node
// 检查子代理自己写的并发 POST 测试（不用开发那条）：通过真实 node:http 服务器
// （真实 IncomingMessage 流 + 真实 ServerResponse）走 `apply()` 注册出来的
// `/api/left-panel/state` 路由，两个 POST 同一时刻发出，确认最终落盘文档里 hidden 与
// collection 两个字段都在。多轮重复，避免碰巧串行。
//
// 隔离：DSH_HOME 强制指向 mkdtemp(tmpdir())，脚本开头就钉死并拒绝非临时目录。
//   node docs/plan/checks/sh3/check/probes/concurrent-post-probe.mjs
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const WORKTREE = process.env.SH3_WORKTREE ?? resolve(HERE, '../../../../../..')

// 无条件钉死隔离目录（继承的 DSH_HOME=/home/xirizhi/.dsh 绝不能留）。
const home = await mkdtemp(join(tmpdir(), 'chk-sh3-concurrent-'))
process.env.DSH_HOME = home
if (process.env.DSH_HOME !== home || !resolve(home).startsWith(resolve(tmpdir()))) {
  process.stderr.write(`拒绝运行：DSH_HOME=[${process.env.DSH_HOME}] 不是隔离临时目录\n`)
  process.exit(3)
}

const host = await import(pathToFileURL(join(WORKTREE, 'modules/shell/src/host/leftpanel.ts')).href)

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
    effects.push(label)
    const dispose = factory()
    return typeof dispose === 'function' ? dispose : () => {}
  },
  logger: { warn: () => {} },
}
assert.equal(host.apply(ctx), true)
assert.equal(routes.length, 1)
assert.equal(routes[0].path, '/api/left-panel/state')
assert.equal(routes[0].auth, 'required')

const server = createServer(async (req, res) => {
  try {
    await routes[0].handler(req, res, { id: 'chk-peer' })
  } catch (error) {
    res.statusCode = 500
    res.end(String(error))
  }
})
await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
const port = server.address().port
const base = `http://127.0.0.1:${String(port)}`
const post = (body) =>
  fetch(`${base}/api/left-panel/state`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }).then(async (response) => ({ status: response.status, body: await response.json() }))

let pass = 0
let fail = 0
try {
  // 热身：先读一次把缓存建起来（首次读不该丢）。
  const warm = await fetch(`${base}/api/left-panel/state`)
  assert.equal(warm.status, 200)
  assert.deepEqual(await warm.json(), { version: 1, hidden: [], collection: { enabled: true, selectedId: null } })

  const rounds = 25
  let lastFinal = null
  for (let round = 0; round < rounds; round += 1) {
    const hidden = [`p${String(round)}`]
    const collection = { enabled: round % 2 === 1, selectedId: `sel${String(round)}` }
    const [a, b] = await Promise.all([post({ hidden }), post({ collection })])
    assert.equal(a.status, 200, `round ${String(round)} hidden POST status=${String(a.status)}`)
    assert.equal(b.status, 200, `round ${String(round)} collection POST status=${String(b.status)}`)
    const onDisk = JSON.parse(await readFile(join(home, 'left-panel.json'), 'utf8'))
    // 这一轮两个字段都必须落地（旧实现里后写的会用旧快照把另一半盖回去）。
    assert.deepEqual(onDisk.hidden, hidden, `round ${String(round)} 落盘 hidden=${JSON.stringify(onDisk.hidden)}`)
    assert.deepEqual(onDisk.collection, collection, `round ${String(round)} 落盘 collection=${JSON.stringify(onDisk.collection)}`)
    const responses = [a.body, b.body]
    assert.ok(
      responses.some((doc) => JSON.stringify(doc) === JSON.stringify(onDisk)),
      `round ${String(round)} 至少一个响应等于最终文档：${JSON.stringify(responses)}`,
    )
    lastFinal = onDisk
  }
  console.log(`PASS 并发 POST × ${String(rounds)} 轮：每轮落盘都是 hidden + collection 齐全`)
  console.log(`     最后一轮落盘：${JSON.stringify(lastFinal)}`)

  // 再发三个并发（hidden / collection / hidden），最后 hidden 取后到的那个、collection 保住。
  const three = await Promise.all([
    post({ hidden: ['x1'] }),
    post({ collection: { enabled: false, selectedId: 'c1' } }),
    post({ hidden: ['x2'] }),
  ])
  assert.ok(three.every((r) => r.status === 200), JSON.stringify(three.map((r) => r.status)))
  const finalDoc = JSON.parse(await readFile(join(home, 'left-panel.json'), 'utf8'))
  assert.deepEqual(finalDoc.hidden, ['x2'], `三个并发后 hidden=${JSON.stringify(finalDoc.hidden)}`)
  assert.deepEqual(finalDoc.collection, { enabled: false, selectedId: 'c1' }, `三个并发后 collection=${JSON.stringify(finalDoc.collection)}`)
  console.log(`PASS 三个并发 POST（hidden / collection / hidden）：hidden=${JSON.stringify(finalDoc.hidden)} collection=${JSON.stringify(finalDoc.collection)}`)

  // 落盘形状：2 空格 + 末尾换行 + 无 tmp 残留。
  const raw = await readFile(join(home, 'left-panel.json'), 'utf8')
  assert.equal(raw, `${JSON.stringify(finalDoc, null, 2)}\n`, '落盘字节形状')
  assert.deepEqual(await readdir(home), ['left-panel.json'], '没有残留临时文件')
  pass = 3
} catch (error) {
  fail += 1
  console.log(`FAIL ${error instanceof Error ? error.message : String(error)}`)
} finally {
  await new Promise((resolveClose) => server.close(resolveClose))
  await rm(home, { recursive: true, force: true })
}
console.log(`\nSUMMARY pass=${String(pass)} fail=${String(fail)}`)
process.exitCode = fail === 0 ? 0 : 1
