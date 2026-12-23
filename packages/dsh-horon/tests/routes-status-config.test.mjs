// /dsh-horon/_dsh/status, /config, /prepare: method/path/status, response shape, auth-less
// status codes, malformed input and body limits. These routes are exercised through the real
// webServer handler registered by index.js.
import assert from 'node:assert'
import process from 'node:process'
import { after, test } from 'node:test'
import {
  API,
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
const dataDir = await tempDir('dsh-horon-routes-status-')
const plugin = await makePlugin({
  source,
  python,
  dataDir,
  hooks: true,
  project: true,
  skills: false,
  config: {
    HORON_EMBEDDING_MODEL: 'qwen3-embedding:0.6b',
    HORON_EMBEDDING_BASE_URL: 'http://192.168.1.4:11434/v1',
    HORON_EMBEDDING_DIMENSIONS: '768',
    HORON_NAMER_API_KEY: 'secret-should-not-leak',
  },
})

after(async () => {
  await cleanupTempDirs()
})

const call = (method, url, options) => callRoute(plugin, { method, url, ...options })

test('GET status reports the local runtime and hook counters', async () => {
  const res = await call('GET', `${API}/status`)
  assert.equal(res.status, 200)
  assert.match(res.headers['content-type'], /application\/json/)
  assert.equal(res.headers['cache-control'], 'no-store')
  const body = jsonBody(res)
  assert.equal(body.mode, 'local')
  assert.equal(body.base, null)
  assert.equal(body.serving, false)
  assert.equal(body.deploying, false)
  assert.equal(body.provisioning, false)
  assert.equal(body.local.mode, 'local')
  assert.equal(body.local.available, true)
  assert.equal(body.local.ready, true)
  assert.equal(body.local.sourceReady, true)
  assert.equal(body.local.pythonReady, true)
  assert.equal(body.local.managed, false)
  assert.equal(body.local.python, python)
  assert.equal(body.local.root, source)
  assert.equal(body.local.dataDir, dataDir)
  assert.equal(body.local.dbFile, `${dataDir}/horon.db`)
  assert.equal(body.local.envFile, `${dataDir}/.env`)
  assert.equal(body.local.sourceDir, source)
  assert.match(body.local.commit, /^[0-9a-f]{40}$/)
  assert.deepEqual(body.hooks, {
    enabled: true,
    calls: 0,
    denied: 0,
    failed: 0,
    degraded: false,
    lastError: null,
  })
})

test('status only answers GET; other verbs fall through to 404', async (t) => {
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
    await t.test(method, async () => {
      const res = await call(method, `${API}/status`)
      assert.equal(res.status, 404)
      assert.equal(jsonBody(res).error, `unknown endpoint: ${method} status`)
    })
  }
})

test('unknown or method-mismatched API endpoints return 404', async (t) => {
  for (const [method, url, action] of [
    ['GET', `${API}/nope`, 'GET nope'],
    ['GET', `${API}/prepare`, 'GET prepare'],
    ['POST', `${API}/graph`, 'POST graph'],
    ['GET', `${API}/maintenance/run`, 'GET maintenance/run'],
    ['POST', `${API}/maintenance/manual`, 'POST maintenance/manual'],
    ['DELETE', `${API}/config`, 'DELETE config'],
    ['GET', `${API}/`, 'GET '],
  ]) {
    await t.test(`${method} ${url}`, async () => {
      const res = await call(method, url)
      assert.equal(res.status, 404)
      assert.equal(jsonBody(res).error, `unknown endpoint: ${action}`)
    })
  }
})

test('GET config describes the runtime and never leaks secret keys', async () => {
  const res = await call('GET', `${API}/config`)
  assert.equal(res.status, 200)
  const body = jsonBody(res)
  assert.equal(body.mode, 'local')
  assert.equal(body.base, null)
  assert.equal(body.editable, false, 'no config editor is available in the fake context')
  assert.equal(body.platform, process.platform)
  assert.equal(body.home, env.home)
  assert.equal(body.defaultDataDir, `${env.home}/.horon`)
  assert.equal(body.defaultProxy, 'https://gh-proxy.com')
  assert.equal(body.localDir, `${dataDir}/local`)
  assert.equal(body.resolved.dataDir, dataDir)
  assert.equal(body.resolved.dbFile, `${dataDir}/horon.db`)
  assert.equal(body.resolved.envFile, `${dataDir}/.env`)
  assert.equal(body.resolved.tagPluginsDir, `${dataDir}/tag_plugins`)
  assert.equal(body.resolved.localDir, `${dataDir}/local`)
  assert.equal(body.resolved.root, source)
  assert.equal(body.resolved.sourceDir, source)
  assert.equal(body.resolved.runtimeDir, `${dataDir}/runtime/local`)
  assert.equal(body.resolved.venvDir, `${dataDir}/runtime/local/venv`)
  assert.equal(body.resolved.python, python)
  assert.match(body.resolved.commit, /^[0-9a-f]{40}$/)
  assert.equal(body.local.ready, true)
  assert.equal(body.config.dataDir, dataDir)
  assert.equal(body.config.project, true)
  assert.equal(body.config.HORON_EMBEDDING_MODEL, 'qwen3-embedding:0.6b')
  assert.equal(body.config.HORON_EMBEDDING_BASE_URL, 'http://192.168.1.4:11434/v1')
  assert.equal(body.config.HORON_EMBEDDING_DIMENSIONS, '768')
  assert.equal(body.config.HORON_NAMER_API_KEY, undefined)
  assert.equal(body.models.HORON_NAMER_API_KEY, undefined)
  assert.ok(!res.text.includes('secret-should-not-leak'), 'the API key value is never serialised')
})

test('POST config without a config editor returns 503', async () => {
  const res = await call('POST', `${API}/config`, { body: { config: { proxy: 'https://example.invalid' } } })
  assert.equal(res.status, 503)
  assert.match(jsonBody(res).error, /configuration editor/)
  assert.match(jsonBody(res).error, /profile patch/)
})

test('POST config rejects malformed bodies with 400 (or 413 for oversize)', async (t) => {
  for (const [name, options, status, pattern] of [
    [
      'invalid JSON',
      { rawBody: '{not json' },
      400,
      /request body is not valid JSON/,
    ],
    ['config is an array', { body: { config: [] } }, 400, /config must be an object/],
    ['config is a string', { body: { config: 'x' } }, 400, /config must be an object/],
    ['non-string value', { body: { config: { dataDir: 5 } } }, 400, /dataDir must be a string or null/],
    [
      'non-numeric dimensions',
      { body: { config: { HORON_EMBEDDING_DIMENSIONS: 'abc' } } },
      400,
      /HORON_EMBEDDING_DIMENSIONS must be a positive integer/,
    ],
    [
      'zero dimensions',
      { body: { config: { HORON_EMBEDDING_DIMENSIONS: '0' } } },
      400,
      /HORON_EMBEDDING_DIMENSIONS must be a positive integer/,
    ],
    [
      'fractional dimensions',
      { body: { config: { HORON_EMBEDDING_DIMENSIONS: '1.5' } } },
      400,
      /HORON_EMBEDDING_DIMENSIONS must be a positive integer/,
    ],
    [
      'oversize body',
      { rawBody: 'a'.repeat(512 * 1024 + 1024) },
      413,
      /request body too large/,
    ],
  ]) {
    await t.test(name, async () => {
      const res = await call('POST', `${API}/config`, options)
      assert.equal(res.status, status)
      assert.match(jsonBody(res).error, pattern)
    })
  }
})

test('POST config with an empty body is a no-op even without an editor', async () => {
  const res = await call('POST', `${API}/config`)
  assert.equal(res.status, 200)
  assert.deepEqual(jsonBody(res), { ok: true, config: {} })
})

test('POST prepare reports the local runtime status', async () => {
  const res = await call('POST', `${API}/prepare`, { body: {} })
  assert.equal(res.status, 200)
  const body = jsonBody(res)
  assert.equal(body.mode, 'local')
  assert.equal(body.available, true)
  assert.equal(body.ready, true)
  assert.equal(body.sourceReady, true)
  assert.equal(body.pythonReady, true)
  assert.equal(body.managed, false)
  assert.equal(body.python, python)
  assert.equal(body.root, source)
  assert.equal(body.dataDir, dataDir)
  assert.equal(body.dbFile, `${dataDir}/horon.db`)
  assert.equal(body.envFile, `${dataDir}/.env`)
  assert.equal(body.sourceDir, source)
  assert.equal(body.state, 'ready')
  assert.match(body.commit, /^[0-9a-f]{40}$/)
})

test('POST prepare applies config overrides only to the returned status', async () => {
  const res = await call('POST', `${API}/prepare`, {
    body: { config: { HORON_EMBEDDING_MODEL: 'other-model' } },
  })
  assert.equal(res.status, 200)
  const body = jsonBody(res)
  assert.equal(body.mode, 'local')
  assert.equal(body.dataDir, dataDir, 'the runtime settings still point at the temp data dir')
  const configAfter = jsonBody(await call('GET', `${API}/config`))
  assert.equal(configAfter.config.HORON_EMBEDDING_MODEL, 'qwen3-embedding:0.6b', 'the live config is unchanged')
})

test('POST prepare rejects malformed config bodies', async (t) => {
  for (const [name, options, pattern] of [
    ['invalid JSON', { rawBody: '[' }, /request body is not valid JSON/],
    ['config is an array', { body: { config: [] } }, /config must be an object/],
    ['non-string root', { body: { config: { root: 5 } } }, /root must be a string or null/],
  ]) {
    await t.test(name, async () => {
      const res = await call('POST', `${API}/prepare`, options)
      assert.equal(res.status, 400)
      assert.match(jsonBody(res).error, pattern)
    })
  }
})
