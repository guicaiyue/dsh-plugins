// POST /dsh-horon/_dsh/config with a live config editor: patch cleaning, merge semantics and
// the 503 when the plugin row is not a configuration entry of the active profile.
import assert from 'node:assert'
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
const dataDir = await tempDir('dsh-horon-config-edit-')

const entry = {
  options: {
    id: 'dsh-horon',
    config: {
      dataDir,
      proxy: 'https://old.example',
      HORON_EMBEDDING_MODEL: 'old-model',
      keep: 'yes',
    },
  },
  edits: 0,
}
const editor = {
  entries: () => [entry],
  async edit(target, update) {
    target.edits += 1
    target.options.config = update(target.options.config)
  },
}

const plugin = await makePlugin({
  source,
  python,
  dataDir,
  configEditor: editor,
  hooks: false,
  project: false,
  skills: false,
})

after(async () => {
  await cleanupTempDirs()
})

const postConfig = (body, options = {}) =>
  callRoute(plugin, { method: 'POST', url: `${API}/config`, body, ...options })

test('GET config reports editable when a config editor is available', async () => {
  const res = await callRoute(plugin, { method: 'GET', url: `${API}/config` })
  assert.equal(res.status, 200)
  const body = jsonBody(res)
  assert.equal(body.editable, true)
  assert.equal(body.config.dataDir, dataDir)
})

test('POST config trims values, deletes empty keys and merges into the profile row', async () => {
  const res = await postConfig({
    config: {
      proxy: '',
      dataDir: '  /tmp/elsewhere  ',
      HORON_EMBEDDING_MODEL: 'new-model',
      HORON_EMBEDDING_DIMENSIONS: '768',
    },
  })
  assert.equal(res.status, 200)
  assert.deepEqual(jsonBody(res), {
    ok: true,
    config: {
      proxy: null,
      dataDir: '/tmp/elsewhere',
      HORON_EMBEDDING_MODEL: 'new-model',
      HORON_EMBEDDING_DIMENSIONS: '768',
    },
  })
  assert.equal(entry.edits, 1)
  assert.equal(entry.options.config.proxy, undefined, 'an empty string deletes the key')
  assert.equal(entry.options.config.dataDir, '/tmp/elsewhere')
  assert.equal(entry.options.config.HORON_EMBEDDING_MODEL, 'new-model')
  assert.equal(entry.options.config.HORON_EMBEDDING_DIMENSIONS, '768')
  assert.equal(entry.options.config.keep, 'yes', 'unrelated keys in the row are preserved')
})

test('POST config ignores keys that are not editable and never writes secrets', async () => {
  const before = JSON.stringify(entry.options.config)
  const editsBefore = entry.edits
  const res = await postConfig({
    config: { unknown: 'x', HORON_NAMER_API_KEY: 'secret-value', dataDir: '   ' },
  })
  assert.equal(res.status, 200)
  assert.deepEqual(jsonBody(res), { ok: true, config: { dataDir: null } })
  assert.equal(entry.edits, editsBefore + 1)
  assert.ok(!res.text.includes('secret-value'))
  assert.ok(!('HORON_NAMER_API_KEY' in entry.options.config))
  assert.ok(!('unknown' in entry.options.config))
  // Only the null patch was merged; the row keeps its other values.
  assert.equal(entry.options.config.HORON_EMBEDDING_MODEL, JSON.parse(before).HORON_EMBEDDING_MODEL)
})

test('POST config rejects malformed patches with 400 and leaves the row untouched', async (t) => {
  const before = JSON.stringify(entry.options.config)
  const editsBefore = entry.edits
  for (const [name, body, pattern] of [
    ['array config', { config: [] }, /config must be an object/],
    ['string value', { config: { dataDir: 5 } }, /dataDir must be a string or null/],
    [
      'bad dimensions',
      { config: { HORON_EMBEDDING_DIMENSIONS: 'abc' } },
      /HORON_EMBEDDING_DIMENSIONS must be a positive integer/,
    ],
  ]) {
    await t.test(name, async () => {
      const res = await postConfig(body)
      assert.equal(res.status, 400)
      assert.match(jsonBody(res).error, pattern)
    })
  }
  assert.equal(entry.edits, editsBefore)
  assert.equal(JSON.stringify(entry.options.config), before)
})

test('POST config with a null config is a no-op', async () => {
  const editsBefore = entry.edits
  const res = await postConfig({ config: null })
  assert.equal(res.status, 200)
  assert.deepEqual(jsonBody(res), { ok: true, config: {} })
  assert.equal(entry.edits, editsBefore)
})

test('POST config returns 503 when the plugin is not a configuration entry', async () => {
  entry.options.id = 'another-plugin'
  try {
    const res = await postConfig({ config: { proxy: 'https://x.example' } })
    assert.equal(res.status, 503)
    assert.match(jsonBody(res).error, /not a configuration entry/)
  } finally {
    entry.options.id = 'dsh-horon'
  }
  const ok = await postConfig({ config: { proxy: 'https://y.example' } })
  assert.equal(ok.status, 200)
  assert.equal(entry.options.config.proxy, 'https://y.example')
})
