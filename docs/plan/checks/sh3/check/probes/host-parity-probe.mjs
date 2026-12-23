#!/usr/bin/env node
// 冻结面「行为对拍」：把同一串 HTTP 请求分别打给旧包（packages/dsh-leftpanel/index.js，只读）
// 与新宿主行（modules/shell/src/host/leftpanel.ts），比较状态码、响应体、content-type、
// cache-control 与落盘字节。再加一条路由元数据/鉴权对照。
//
// 隔离：两份数据目录都在 mkdtemp(tmpdir())，DSH_HOME 强制指到临时目录。
//   node docs/plan/checks/sh3/check/probes/host-parity-probe.mjs
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const WORKTREE = process.env.SH3_WORKTREE ?? resolve(HERE, '../../../../../..')

const oldHost = await import(pathToFileURL(join(WORKTREE, 'packages/dsh-leftpanel/index.js')).href)
const newHost = await import(pathToFileURL(join(WORKTREE, 'modules/shell/src/host/leftpanel.ts')).href)
const newStateHost = await import(pathToFileURL(join(WORKTREE, 'modules/shell/src/host/leftpanel-state.ts')).href)
const newClientConstants = await import(
  pathToFileURL(join(WORKTREE, 'modules/shell/src/client/leftpanel/constants.ts')).href
)

const logger = { warn: () => {} }
const oldDir = await mkdtemp(join(tmpdir(), 'chk-sh3-parity-old-'))
const newDir = await mkdtemp(join(tmpdir(), 'chk-sh3-parity-new-'))
if (!resolve(oldDir).startsWith(resolve(tmpdir())) || !resolve(newDir).startsWith(resolve(tmpdir()))) {
  process.stderr.write(`拒绝运行：数据目录不在临时目录\n`)
  process.exit(3)
}

let pass = 0
let fail = 0
const record = (ok, name, detail) => {
  if (ok) {
    pass += 1
    console.log(`PASS ${name}${detail === undefined ? '' : `\n     ${detail}`}`)
  } else {
    fail += 1
    console.log(`FAIL ${name}\n     ${detail}`)
  }
}

// ── 旧包：走它真的注册路径（ctx.inject → connection.fetch.register）──────────
let oldFetchHandler = null
const oldCtx = {
  inject(_names, callback) {
    callback({
      connection: {
        fetch: {
          register(route) {
            oldFetchHandler = route.fetch
            return () => {}
          },
        },
      },
      effect(factory) {
        return factory()
      },
    })
  },
  effect(factory) {
    return factory()
  },
  logger,
}
// 旧包的 store 在 apply 时用 resolveHome() 读 DSH_HOME：先指旧目录。
process.env.DSH_HOME = oldDir
oldHost.apply(oldCtx)
assert.equal(typeof oldFetchHandler, 'function', '旧包必须注册出 fetch handler')

// 新宿主行同样在 apply 时解析 $DSH_HOME。
process.env.DSH_HOME = newDir

// ── 新宿主行：走真 apply（webServer.register）→ 真实 node:http 服务器 ─────────
const newRoutes = []
const newCtx = {
  webServer: {
    register(route) {
      newRoutes.push(route)
      return () => {}
    },
  },
  effect(factory) {
    return factory()
  },
  logger,
}
assert.equal(newHost.apply(newCtx), true)
assert.equal(newRoutes.length, 1)
const newRoute = newRoutes[0]

const server = createServer(async (req, res) => {
  // `?nopeer=1` 模拟 DSH 没给准入 peer 的请求（路径匹配会忽略 query）。
  const peer = String(req.url ?? '').includes('nopeer=1') ? undefined : { id: 'chk-peer' }
  await newRoute.handler(req, res, peer)
})
await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
const port = server.address().port
const base = `http://127.0.0.1:${String(port)}`
const url = '/api/left-panel/state'

async function callOld(method, body) {
  const request = new Request(`http://local${url}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body }),
  })
  const response = await oldFetchHandler(request)
  return { status: response.status, headers: response.headers, text: await response.text() }
}
async function callNew(method, body) {
  const response = await fetch(`${base}${url}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body }),
  })
  return { status: response.status, headers: response.headers, text: await response.text() }
}

let headerMismatch = 0
const CASES = [
  ['GET 空文档', 'GET', undefined],
  ['POST 两半（含脏值）', 'POST', JSON.stringify({ hidden: ['b', 'a', 'a'], collection: { enabled: false, selectedId: ' horon ' } })],
  ['GET 写后', 'GET', undefined],
  ['POST 空对象', 'POST', '{}'],
  ['POST null', 'POST', 'null'],
  ['POST 只带 collection', 'POST', JSON.stringify({ collection: { enabled: true, selectedId: 'cockpit' } })],
  ['POST 非数组 hidden', 'POST', JSON.stringify({ hidden: 'plugins' })],
  ['POST 坏 JSON', 'POST', '{not json'],
  ['POST 空体', 'POST', ''],
  ['PUT 不支持的方法', 'PUT', undefined],
  ['DELETE 不支持的方法', 'DELETE', undefined],
]

// 两边都在同样的初始状态上跑同一串请求；每步比较响应与落盘字节。
for (const [label, method, body] of CASES) {
  const [oldRes, newRes] = await Promise.all([callOld(method, body), callNew(method, body)])
  const same = JSON.stringify({ status: oldRes.status, text: oldRes.text }) === JSON.stringify({ status: newRes.status, text: newRes.text })
  record(
    same,
    `[wire] ${label}`,
    `旧=${oldRes.status} ${oldRes.text} | 新=${newRes.status} ${newRes.text}`,
  )
  const ctSame = oldRes.headers.get('content-type') === newRes.headers.get('content-type')
  const ccSame = oldRes.headers.get('cache-control') === newRes.headers.get('cache-control')
  if (!(ctSame && ccSame)) {
    headerMismatch += 1
    record(false, `[headers] ${label}`, `旧=${oldRes.headers.get('content-type')}/${oldRes.headers.get('cache-control')} 新=${newRes.headers.get('content-type')}/${newRes.headers.get('cache-control')}`)
  }
  const oldFile = await readFile(join(oldDir, 'left-panel.json'), 'utf8').catch((error) => `(no file: ${error.code})`)
  const newFile = await readFile(join(newDir, 'left-panel.json'), 'utf8').catch((error) => `(no file: ${error.code})`)
  if (oldFile !== newFile) {
    record(false, `[file] ${label}`, `旧=${JSON.stringify(oldFile)} 新=${JSON.stringify(newFile)}`)
  }
}
record(headerMismatch === 0, '[headers] 所有用例 content-type/cache-control 一致', `不一致 ${String(headerMismatch)} 条`)

// ── 路由元数据与鉴权 ────────────────────────────────────────────────────────
const authMeta = {
  routeKind: newRoute.kind,
  routeAuth: newRoute.auth,
  routePath: newRoute.path,
  oldPath: oldHost.STATE_PATH,
  newClientPath: newClientConstants.STATE_PATH,
  importedPath: newStateHost.STATE_PATH,
}
record(
  authMeta.routeAuth === 'required' &&
    authMeta.routePath === '/api/left-panel/state' &&
    authMeta.oldPath === authMeta.routePath &&
    authMeta.newClientPath === authMeta.routePath &&
    authMeta.importedPath === authMeta.routePath,
  '[route] 路径与鉴权标签：旧包同值，新宿主行 required，浏览器常量同值',
  JSON.stringify(authMeta),
)

// 新路由无 peer → 401（旧包挂在 Connection 栅栏里，等价于只给已认证页面；这里核对新闸 fail-closed）。
const anon = await fetch(`${base}${url}?nopeer=1`)
const anonBody = await anon.text()
record(anon.status === 401 && anonBody === 'unauthorized', '[auth] 无 peer → 401 unauthorized', `status=${String(anon.status)} body=${anonBody}`)

// 新路由带 peer 的 GET 200；顺带看匿名白名单：模块里不该出现 anonymous 路由。
const srcText = await readFile(join(WORKTREE, 'modules/shell/src/host/leftpanel-state.ts'), 'utf8')
record(!/anonymous\s*:/.test(srcText) && !/auth\s*:\s*'anonymous'/.test(srcText), '[auth] 没有匿名白名单（新模块源码里无 anonymous 路由）')

// ── 冻结常量逐字对拍 ───────────────────────────────────────────────────────
const oldClientSrc = await readFile(join(WORKTREE, 'packages/dsh-leftpanel/client/client.js'), 'utf8')
const literal = (source, name) => {
  const match = new RegExp(`${name}\\s*=\\s*'([^']+)'`).exec(source)
  return match === null ? null : match[1]
}
const frozenPairs = [
  ['MIRROR_KEY', literal(oldClientSrc, 'MIRROR_KEY'), newClientConstants.MIRROR_KEY],
  ['COLLECTION_MIRROR_KEY', literal(oldClientSrc, 'COLLECTION_MIRROR_KEY'), newClientConstants.COLLECTION_MIRROR_KEY],
  ['HIDE_ATTR', literal(oldClientSrc, 'HIDE_ATTR'), newClientConstants.HIDE_ATTR],
  ['COLLECTION_ATTR', literal(oldClientSrc, 'COLLECTION_ATTR'), newClientConstants.COLLECTION_ATTR],
  ['CARD_ATTR', literal(oldClientSrc, 'CARD_ATTR'), newClientConstants.CARD_ATTR],
  ['MORE_HIDE_ATTR', literal(oldClientSrc, 'MORE_HIDE_ATTR'), newClientConstants.MORE_HIDE_ATTR],
  ['PIN_ATTR', literal(oldClientSrc, 'PIN_ATTR'), newClientConstants.PIN_ATTR],
  ['SLOT', literal(oldClientSrc, 'SLOT'), newClientConstants.SLOT],
  ['SECTION_ID', literal(oldClientSrc, 'SECTION_ID'), newClientConstants.SECTION_ID],
  ['NS', literal(oldClientSrc, 'NS'), newClientConstants.NS],
]
for (const [name, oldValue, newValue] of frozenPairs) {
  record(oldValue !== null && oldValue === newValue, `[const] ${name}: ${String(oldValue)}`, `旧=${String(oldValue)} 新=${String(newValue)}`)
}
record(
  /const order:\s*18|order:\s*18/.test(oldClientSrc) && newClientConstants.SECTION_ORDER === 18,
  '[const] 设置页 section order = 18',
  `旧源码含 order: 18；新 SECTION_ORDER=${String(newClientConstants.SECTION_ORDER)}`,
)

// 「更多」折起/钉住/卡片属性，旧包是否确有；未使用的 SUB_ATTR 只声明不设置。
const subAttrUsed = /SUB_ATTR/.test(oldClientSrc) && (oldClientSrc.match(/SUB_ATTR/g) ?? []).length > 1
record(!subAttrUsed, '[const] 旧包 data-dsh-leftpanel-subcard 只声明未使用（不必搬）', `旧源码 SUB_ATTR 出现 ${(oldClientSrc.match(/SUB_ATTR/g) ?? []).length} 次（只有声明）`)

await new Promise((resolveClose) => server.close(resolveClose))
await rm(oldDir, { recursive: true, force: true })
await rm(newDir, { recursive: true, force: true })

console.log(`\nSUMMARY pass=${String(pass)} fail=${String(fail)}`)
process.exitCode = fail === 0 ? 0 : 1
