// GET /dsh-horon/_dsh/graph, the /dsh-horon/ console page and its api/* routes. graph.py and
// console_api.py are the real package scripts run through the configured interpreter against the
// fixture backend; only the runtime's Python boundary is a stub.
import assert from 'node:assert'
import fs from 'node:fs'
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
const dataDir = await tempDir('dsh-horon-routes-graph-')
const plugin = await makePlugin({
  source,
  python,
  dataDir,
  hooks: false,
  project: false,
  skills: false,
})
fs.writeFileSync(`${dataDir}/horon.db`, 'stub-db')

after(async () => {
  await cleanupTempDirs()
})

const get = (url) => callRoute(plugin, { method: 'GET', url })
const post = (url, body) => callRoute(plugin, { method: 'POST', url, body })

const ALPHA = {
  id: 1,
  name: 'alpha',
  role: 'plain',
  is_active: 0,
  lifespan: 'permanent',
  activation_type: null,
  when_to_read: 'when alpha',
  degree: 1,
  tags: ['boot'],
  byte_size: 9,
}
const BETA = {
  id: 2,
  name: 'beta',
  role: 'guard',
  is_active: 0,
  lifespan: 'permanent',
  activation_type: null,
  when_to_read: 'when beta',
  degree: 1,
  tags: [],
  byte_size: 9,
}

test('GET graph returns nodes, links and stats from graph.py', async () => {
  const res = await get(`${API}/graph`)
  assert.equal(res.status, 200)
  const body = jsonBody(res)
  assert.ok(Array.isArray(body.nodes))
  assert.ok(Array.isArray(body.links))
  assert.equal(body.nodes.length, 2)
  assert.deepEqual(body.nodes[0], ALPHA)
  assert.deepEqual(body.nodes[1], BETA)
  assert.deepEqual(body.links, [
    { source: 2, target: 1, relation_id: 1, status: 'inactive', kind: 'directed' },
  ])
  assert.deepEqual(body.stats, {
    nodes: 2,
    links: 1,
    plain: 1,
    sensors: 0,
    logic: 0,
    guards: 1,
    tags: 1,
    lit: 0,
  })
})

test('GET graph accepts a session id and defaults a blank one', async (t) => {
  for (const query of ['', '?session=session-abc_1:2', '?session=a.b', '?session=%20%20']) {
    await t.test(query || '(no query)', async () => {
      const res = await get(`${API}/graph${query}`)
      assert.equal(res.status, 200)
      assert.equal(jsonBody(res).stats.nodes, 2)
    })
  }
})

test('GET graph rejects malformed session ids with 400', async (t) => {
  for (const [query, pattern] of [
    ['?session=../escape', /session contains unsupported characters/],
    ['?session=bad%20session', /session contains unsupported characters/],
    ['?session=a%2Fb', /session contains unsupported characters/],
    ['?session=a%00b', /session contains unsupported characters/],
    ['?session=a%09b', /session contains unsupported characters/],
    ['?session=a%3Fb', /session contains unsupported characters/],
    [`?session=${'a'.repeat(129)}`, /session must be at most 128 characters/],
  ]) {
    await t.test(query.slice(0, 40), async () => {
      const res = await get(`${API}/graph${query}`)
      assert.equal(res.status, 400)
      assert.match(jsonBody(res).error, pattern)
    })
  }
})

test('the bare console route redirects to the trailing-slash page', async () => {
  const res = await get(CONSOLE)
  assert.equal(res.status, 302)
  assert.equal(res.headers.location, `${CONSOLE}/`)
  assert.equal(res.text, undefined)

  const withQuery = await get(`${CONSOLE}?x=1`)
  assert.equal(withQuery.status, 302)
  assert.equal(withQuery.headers.location, `${CONSOLE}/?x=1`)
})

test('the console page serves the first-party web/ assets', async (t) => {
  for (const [path, type, needle] of [
    ['/', 'text/html', /<title>Horon 记忆<\/title>/],
    ['/app.js', 'text/javascript', /createGraphView|import \{/],
    ['/app.css', 'text/css', /\.app|:root/],
    ['/favicon.svg', 'image/svg+xml', /svg/],
  ]) {
    await t.test(path, async () => {
      const res = await get(`${CONSOLE}${path}`)
      assert.equal(res.status, 200)
      assert.ok(res.headers['content-type'].startsWith(type), `content-type ${res.headers['content-type']}`)
      assert.match(res.text, needle)
      assert.equal(res.headers['cache-control'], 'no-cache')
    })
  }
})

test('the console page returns 404 for a missing asset', async () => {
  const res = await get(`${CONSOLE}/missing.js`)
  assert.equal(res.status, 404)
  assert.equal(res.text, 'not found')
})

test('the console page rejects traversal and malformed paths', async (t) => {
  for (const url of [
    `${CONSOLE}/%2e%2e%2fsecret`,
    `${CONSOLE}/..%2fsecret`,
    `${CONSOLE}/%2e%2e%5csecret`,
    `${CONSOLE}/%5csecret`,
    `${CONSOLE}/a%00b`,
    `${CONSOLE}/%E0%A4%A`,
  ]) {
    await t.test(url, async () => {
      const res = await get(url)
      assert.equal(res.status, 400)
      assert.equal(res.text, 'bad request')
    })
  }
  for (const url of [`${CONSOLE}/../secret`, `${CONSOLE}/%2e%2e/secret`]) {
    await t.test(url, async () => {
      const res = await get(url)
      assert.notEqual(res.status, 200, 'a normalized traversal never serves a file')
      assert.ok(!(res.text ?? '').includes('secret'))
    })
  }
})

test('console api GET routes forward to console_api.py', async (t) => {
  for (const [url, expected] of [
    [`${CONSOLE}/api/sessions`, [{ session_id: 'session-stub', adapter: 'dsh', last_active_at: '2026-12-22T00:00:00+00:00' }]],
    [`${CONSOLE}/api/graph?session_id=s1`, { nodes: [{ id: 1, name: 'alpha' }], links: [] }],
    [`${CONSOLE}/api/concepts/search?q=Horon`, [{ id: 1, q: 'Horon' }]],
    [`${CONSOLE}/api/concepts/7?session_id=s1`, { id: 7, name: 'alpha' }],
    [`${CONSOLE}/api/neighborhood/7`, { focal: { id: 7 }, neighbors: [] }],
    [`${CONSOLE}/api/reviews`, [{ concept_id: 1, status: 'pending' }]],
  ]) {
    await t.test(url, async () => {
      const res = await get(url)
      assert.equal(res.status, 200)
      assert.deepEqual(jsonBody(res), expected)
    })
  }
})

test('console api POST routes forward to console_api.py', async (t) => {
  for (const [url, expected] of [
    [`${CONSOLE}/api/reviews/1/approve`, { concept_id: 1, approved: true }],
    [`${CONSOLE}/api/reviews/2/rollback`, { concept_id: 2, rolled_back: true }],
    [`${CONSOLE}/api/audit`, { report: 'ok' }],
  ]) {
    await t.test(url, async () => {
      const res = await post(url)
      assert.equal(res.status, 200)
      assert.deepEqual(jsonBody(res), expected)
    })
  }
})

test('console api unknown routes and wrong methods return 404', async (t) => {
  for (const [method, url] of [
    ['GET', `${CONSOLE}/api/nope`],
    ['POST', `${CONSOLE}/api/sessions`],
    ['DELETE', `${CONSOLE}/api/sessions`],
    ['GET', `${CONSOLE}/api/reviews/1/approve`],
    ['POST', `${CONSOLE}/api/reviews//approve`],
  ]) {
    await t.test(`${method} ${url}`, async () => {
      const res = await callRoute(plugin, { method, url })
      assert.equal(res.status, 404)
      assert.deepEqual(jsonBody(res), { detail: 'not found' })
    })
  }
  const bare = await get(`${CONSOLE}/api`)
  assert.equal(bare.status, 404)
  assert.equal(bare.text, 'not found')
})

test('console api rejects bad arguments with the forwarded status', async (t) => {
  for (const [url, status, pattern] of [
    [`${CONSOLE}/api/concepts/abc`, 404, /invalid literal for int/],
    [`${CONSOLE}/api/neighborhood/abc`, 404, /invalid literal for int/],
    [`${CONSOLE}/api/concepts/search`, 500, /missing argument/],
  ]) {
    await t.test(url, async () => {
      const res = await get(url)
      assert.equal(res.status, status)
      assert.match(jsonBody(res).detail, pattern)
    })
  }
})

test('a missing database degrades graph and console api', async () => {
  fs.rmSync(`${dataDir}/horon.db`, { force: true })
  const graph = await get(`${API}/graph`)
  assert.equal(graph.status, 500)
  const graphBody = jsonBody(graph)
  assert.match(graphBody.error, /Horon database not found or empty/)
  assert.match(graphBody.error, /graph\.py exited with code 2/)
  assert.equal(graphBody.code, 2, 'error.details is spread onto the error response')
  assert.match(graphBody.stderr, /Horon database not found or empty/)

  const sessions = await get(`${CONSOLE}/api/sessions`)
  assert.equal(sessions.status, 404)
  assert.deepEqual(jsonBody(sessions), { detail: '记忆库文件不存在。' })
})
