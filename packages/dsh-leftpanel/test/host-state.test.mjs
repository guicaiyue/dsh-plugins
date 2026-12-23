/**
 * Host-side `/api/left-panel/state` route and `left-panel.json` document.
 *
 * `client-selfcheck.mjs` already pins the store round-trip, the corrupt-file
 * degradation, serialised writes and the partial-update POST. This file pins
 * the wire contract and the document shape the browser half depends on:
 *
 *   - GET answers the documented default/current document with JSON headers;
 *   - POST answers the document it stored, whatever half it changed;
 *   - malformed bodies and unsupported methods are rejected without touching
 *     the file;
 *   - the file is exactly `{ version, hidden, collection }`, written pretty
 *     with a trailing newline and no leftover temp file;
 *   - an old/hand-edited/corrupt-ish document is normalised on read;
 *   - an unwritable home degrades to a 200 `state-failed` payload plus a warn.
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const HOST = await import(pathToFileURL(join(HERE, '..', 'index.js')).href)

const DEFAULTS = { version: 1, hidden: [], collection: { enabled: true, selectedId: null } }

/** Run `apply` against a temp home and capture the registered route handler + warnings. */
async function withHost(homeDir, run) {
  const warnings = []
  let handler
  const ctx = {
    inject(names, callback) {
      assert.deepEqual(names, ['connection'])
      callback({
        connection: {
          fetch: {
            register(route) {
              handler = route.fetch
              return () => {}
            },
          },
        },
      })
    },
    effect(factory) {
      const dispose = factory()
      return typeof dispose === 'function' ? dispose : () => {}
    },
    logger: { warn: (message) => warnings.push(message) },
  }
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = homeDir
  try {
    HOST.apply(ctx)
    assert.equal(typeof handler, 'function', 'the host must register the state route')
    const request = (method, body) =>
      handler(new Request('http://local' + HOST.STATE_PATH, {
        method,
        ...(body === undefined ? {} : { body }),
      }))
    await run({ request, warnings })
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

test('GET answers the documented defaults with JSON headers on a fresh home', async () => {
  await withHome('left-panel-host-', async (dir) => {
    await withHost(dir, async ({ request }) => {
      const response = await request('GET')
      assert.equal(response.status, 200)
      assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8')
      assert.equal(response.headers.get('cache-control'), 'no-store')
      assert.deepEqual(await response.json(), DEFAULTS)
      assert.deepEqual(await readdir(dir), [], 'a read must not create the file')
    })
  })
})

test('POST stores the documented document shape with no leftover temp file', async () => {
  await withHome('left-panel-shape-', async (dir) => {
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
      assert.deepEqual(await response.json(), expected, 'the response is the document that was stored')

      const raw = await readFile(join(dir, 'left-panel.json'), 'utf8')
      assert.equal(raw, JSON.stringify(expected, null, 2) + '\n', 'pretty JSON with a trailing newline')
      assert.deepEqual(Object.keys(JSON.parse(raw)), ['version', 'hidden', 'collection'])
      assert.deepEqual(Object.keys(JSON.parse(raw).collection), ['enabled', 'selectedId'])
      assert.deepEqual(await readdir(dir), ['left-panel.json'], 'the atomic temp file is renamed away')
    })
  })
})

test('unsupported methods and malformed bodies are rejected without touching the file', async () => {
  await withHome('left-panel-reject-', async (dir) => {
    await withHost(dir, async ({ request }) => {
      await request('POST', JSON.stringify({ hidden: ['plugins'] }))
      const before = await readFile(join(dir, 'left-panel.json'), 'utf8')

      const put = await request('PUT')
      assert.equal(put.status, 405)
      assert.deepEqual(await put.json(), { error: 'method-not-allowed' })

      const patch = await request('PATCH')
      assert.equal(patch.status, 405)

      const bad = await request('POST', '{not json')
      assert.equal(bad.status, 400)
      assert.deepEqual(await bad.json(), { error: 'unreadable-body' })

      assert.equal(await readFile(join(dir, 'left-panel.json'), 'utf8'), before)
    })
  })
})

test('a POST may omit a half, and a non-array hidden clears only the hidden set', async () => {
  await withHome('left-panel-patch-', async (dir) => {
    await withHost(dir, async ({ request }) => {
      await request('POST', JSON.stringify({ hidden: ['plugins'], collection: { enabled: false, selectedId: 'horon' } }))

      const empty = await request('POST', JSON.stringify({}))
      assert.deepEqual(await empty.json(), {
        version: 1,
        hidden: ['plugins'],
        collection: { enabled: false, selectedId: 'horon' },
      })

      const nullBody = await request('POST', 'null')
      assert.deepEqual(await nullBody.json(), {
        version: 1,
        hidden: ['plugins'],
        collection: { enabled: false, selectedId: 'horon' },
      })

      const badHidden = await request('POST', JSON.stringify({ hidden: 'plugins' }))
      assert.deepEqual(await badHidden.json(), {
        version: 1,
        hidden: [],
        collection: { enabled: false, selectedId: 'horon' },
      }, 'a non-array hidden is coerced to empty and the collection half is preserved')
    })
  })
})

test('an existing file is normalised on read and unknown fields are dropped on the next write', async () => {
  await withHome('left-panel-normalise-', async (dir) => {
    await writeFile(
      join(dir, 'left-panel.json'),
      JSON.stringify({ version: 7, hidden: ['b', 'a', 'a'], collection: { selectedId: ' horon ' }, extra: 'drop' }),
      'utf8',
    )
    await withHost(dir, async ({ request }) => {
      const got = await request('GET')
      assert.deepEqual(await got.json(), {
        version: 1,
        hidden: ['a', 'b'],
        collection: { enabled: true, selectedId: 'horon' },
      })

      await request('POST', JSON.stringify({ hidden: ['a'] }))
      const onDisk = JSON.parse(await readFile(join(dir, 'left-panel.json'), 'utf8'))
      assert.deepEqual(onDisk, {
        version: 1,
        hidden: ['a'],
        collection: { enabled: true, selectedId: 'horon' },
      }, 'the collection read from disk survives a hidden-only write and unknown fields are gone')
    })
  })
})

test('a fresh store keeps the collection it read from disk across a hidden-only write', async () => {
  await withHome('left-panel-store-', async (dir) => {
    await writeFile(
      join(dir, 'left-panel.json'),
      JSON.stringify({ version: 1, hidden: [], collection: { enabled: false, selectedId: 'plugins' } }),
      'utf8',
    )
    const store = HOST.createStateStore({ homeDir: dir, logger: { warn: () => {} } })
    await store.read()
    const written = await store.write(['schedules'])
    assert.deepEqual(written.collection, { enabled: false, selectedId: 'plugins' })
    const onDisk = JSON.parse(await readFile(join(dir, 'left-panel.json'), 'utf8'))
    assert.deepEqual(onDisk.collection, { enabled: false, selectedId: 'plugins' })
  })
})

test('normalizeCollection accepts only literal booleans and clean ids', () => {
  assert.deepEqual(HOST.normalizeCollection({ enabled: 'true' }), { enabled: false, selectedId: null })
  assert.deepEqual(HOST.normalizeCollection({ enabled: 1 }), { enabled: false, selectedId: null })
  assert.deepEqual(HOST.normalizeCollection({ enabled: true, selectedId: '  horon  ' }), { enabled: true, selectedId: 'horon' })
  assert.deepEqual(HOST.normalizeCollection({ enabled: true, selectedId: 'x'.repeat(121) }), { enabled: true, selectedId: null })
  assert.deepEqual(HOST.normalizeCollection('nope'), { enabled: true, selectedId: null })
  assert.deepEqual(HOST.normalizeCollection(null), { enabled: true, selectedId: null })
  assert.deepEqual(HOST.normalizeHidden(['  plugins  ', '  ']), ['plugins'])
  assert.deepEqual(HOST.normalizeHidden(null), [])
})

test('an unwritable home degrades to a 200 state-failed payload and warns', async () => {
  await withHome('left-panel-unwritable-', async (dir) => {
    const homeFile = join(dir, 'not-a-directory')
    await writeFile(homeFile, 'x', 'utf8')
    await withHost(homeFile, async ({ request, warnings }) => {
      const got = await request('GET')
      assert.equal(got.status, 200)
      assert.deepEqual(await got.json(), DEFAULTS)
      assert.ok(warnings.some((message) => message.includes('ignoring unreadable state file')))

      const post = await request('POST', JSON.stringify({ hidden: ['plugins'] }))
      assert.equal(post.status, 200)
      assert.deepEqual(await post.json(), { error: 'state-failed', hidden: [] })
      assert.ok(warnings.some((message) => message.includes('state request failed')))
    })
  })
})
