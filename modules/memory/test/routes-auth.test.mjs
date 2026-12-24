// Route authentication: with no peer identity the handler asks connection.requestRejection; a
// missing hook rejects with 401, a hook returning a number rejects with that status, and an
// explicit peer skips the check. All route families are covered.
import assert from 'node:assert'
import { after, test } from 'node:test'
import {
  API,
  CONSOLE,
  callRoute,
  cleanupTempDirs,
  findPython,
  isolateHome,
  jsonBody,
  makePlugin,
  makeRuntimeSource,
  tempDir,
} from './support.mjs'

const env = await isolateHome()
const python = findPython()
assert.ok(python, 'python is required for the local runtime fixture')
const source = await makeRuntimeSource()
const dataDir = await tempDir('dsh-horon-routes-auth-')
const plugin = await makePlugin({
  source,
  python,
  dataDir,
  hooks: false,
  project: false,
  skills: false,
})

after(async () => {
  await cleanupTempDirs()
})

const routes = [
  ['GET', `${API}/status`],
  ['GET', `${API}/config`],
  ['POST', `${API}/config`],
  ['GET', `${API}/graph`],
  ['POST', `${API}/prepare`],
  ['POST', `${API}/maintenance/run`],
  ['GET', `${API}/maintenance/manual?name=horon-cli`],
  ['GET', CONSOLE],
  ['GET', `${CONSOLE}/`],
  ['GET', `${CONSOLE}/app.js`],
  ['GET', `${CONSOLE}/app.css`],
  ['GET', `${CONSOLE}/favicon.svg`],
  ['GET', `${CONSOLE}/api/sessions`],
  ['GET', `${CONSOLE}/api/graph`],
  ['GET', `${CONSOLE}/api/concepts/search?q=x`],
  ['GET', `${CONSOLE}/api/concepts/1`],
  ['GET', `${CONSOLE}/api/neighborhood/1`],
  ['GET', `${CONSOLE}/api/reviews`],
  ['POST', `${CONSOLE}/api/reviews/1/approve`],
  ['POST', `${CONSOLE}/api/reviews/1/rollback`],
  ['POST', `${CONSOLE}/api/audit`],
]

test('the plugin registers one prefix route at /dsh-horon', () => {
  assert.equal(plugin.routes.length, 1)
  assert.equal(plugin.routes[0].kind, 'prefix')
  assert.equal(plugin.routes[0].path, CONSOLE)
  assert.equal(plugin.routes[0].path, '/dsh-horon')
  assert.equal(typeof plugin.routes[0].handler, 'function')
})

test('anonymous requests get 401 when no requestRejection hook is installed', async (t) => {
  assert.equal(plugin.ctx.connection.requestRejection, undefined)
  for (const [method, url] of routes) {
    await t.test(`${method} ${url}`, async () => {
      const res = await callRoute(plugin, { method, url, anonymous: true })
      assert.equal(res.status, 401)
      assert.equal(res.text, undefined, 'a rejected request returns no body')
    })
  }
})

test('anonymous requests follow the status from connection.requestRejection', async () => {
  plugin.ctx.connection.requestRejection = () => 403
  try {
    const res = await callRoute(plugin, { method: 'GET', url: `${API}/status`, anonymous: true })
    assert.equal(res.status, 403)
    assert.equal(res.text, undefined)
  } finally {
    delete plugin.ctx.connection.requestRejection
  }

  plugin.ctx.connection.requestRejection = () => undefined
  try {
    const status = await callRoute(plugin, { method: 'GET', url: `${API}/status`, anonymous: true })
    assert.equal(status.status, 200)
    assert.equal(jsonBody(status).mode, 'local')
    // 旧静态控制台已删（H1）：认证栅栏放行后，`/dsh-horon/` 由路由自己回 404（不再提供页面）。
    const page = await callRoute(plugin, { method: 'GET', url: `${CONSOLE}/`, anonymous: true })
    assert.equal(page.status, 404)
    assert.deepEqual(jsonBody(page), { detail: 'not found' })
  } finally {
    delete plugin.ctx.connection.requestRejection
  }
})

test('an explicit peer skips requestRejection', async () => {
  plugin.ctx.connection.requestRejection = () => 401
  try {
    const status = await callRoute(plugin, { method: 'GET', url: `${API}/status` })
    assert.equal(status.status, 200)
    assert.equal(jsonBody(status).mode, 'local')

    const maintenance = await callRoute(plugin, {
      method: 'POST',
      url: `${API}/maintenance/run`,
      body: { command: 'audit', args: [] },
    })
    assert.equal(maintenance.status, 200)
    assert.equal(jsonBody(maintenance).ok, true)

    const page = await callRoute(plugin, { method: 'GET', url: `${CONSOLE}/` })
    assert.equal(page.status, 404)
  } finally {
    delete plugin.ctx.connection.requestRejection
  }
})

test('requestRejection receives the incoming request', async () => {
  let seen
  plugin.ctx.connection.requestRejection = (req) => {
    seen = req
    return 401
  }
  try {
    await callRoute(plugin, { method: 'GET', url: `${API}/status?x=1`, anonymous: true })
    assert.ok(seen, 'requestRejection was called')
    assert.equal(seen.method, 'GET')
    assert.equal(seen.url, `${API}/status?x=1`)
  } finally {
    delete plugin.ctx.connection.requestRejection
  }
})
