import assert from 'node:assert/strict'
import { readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { createAgentStore } from '../src/host/agents/store.ts'
import { createAgentRequests, trackAgentLaunch } from '../src/host/agents/requests.ts'
import { temporary } from './_agents-host.mjs'

test('Agent storage preserves future/damaged files and original bytes on failed atomic rename', async (t) => {
  const root = await temporary(t)
  const file = join(root, 'agents.json')
  const store = createAgentStore(file)
  await store.mutate('web', () => null)
  const good = await readFile(file, 'utf8')
  const { writeJsonFile } = await import('@dsh-harness/kernel')
  const broken = createAgentStore(file, (file, doc) => writeJsonFile(file, doc, { beforeRename() { throw new Error('failed') } }))
  await assert.rejects(() => broken.mutate('web', () => null), { code: 'agent-store-write-failed' })
  assert.equal(await readFile(file, 'utf8'), good)
  assert.deepEqual(await readdir(root), ['agents.json'])
  await writeFile(file + '.lock', '{"pid":1234}')
  await assert.rejects(() => store.mutate('web', () => null), { code: 'agent-store-busy' })
  await rm(file + '.lock')
  const future = JSON.stringify({ ...JSON.parse(good), schemaVersion: 42 })
  await writeFile(file, future)
  await assert.rejects(() => store.mutate('web', () => null), { code: 'agent-store-read-only' })
  assert.equal(await readFile(file, 'utf8'), future)
  await writeFile(file, '{broken')
  await assert.rejects(() => store.view('web'), { code: 'agent-store-unreadable' })
  assert.equal(await readFile(file, 'utf8'), '{broken')
})

test('launch receipts prevent replay across service lifetimes and leave interrupted outcome unknown', async (t) => {
  const root = await temporary(t)
  const file = join(root, 'agents.json')
  const store = createAgentStore(file)
  const result = { sessionId: 'session-a', presetId: 'hc-review-v1', status: 'ready', diagnostics: [] }
  let starts = 0
  const launch = async () => { starts += 1; return result }
  assert.deepEqual(await trackAgentLaunch(store, 'web', 'req-a', { cwd: '/local/directory' }, launch), result)
  assert.deepEqual(await trackAgentLaunch(createAgentStore(file), 'web', 'req-a', { cwd: '/local/directory' }, launch), result)
  await assert.rejects(() => trackAgentLaunch(store, 'web', 'req-a', { cwd: '/other' }, launch), { code: 'request-conflict' })
  await assert.rejects(() => trackAgentLaunch(store, 'web', 'req-b', {}, async () => { throw new Error('crash') }))
  await assert.rejects(() => trackAgentLaunch(store, 'web', 'req-b', {}, launch), { code: 'launch-unknown' })
  assert.equal(starts, 1)
  assert.doesNotMatch(await readFile(file, 'utf8'), /req-a|local\/directory/)
  const once = createAgentRequests()
  const a = once('try', 'identity', { prompt: 'private input' }, () => Promise.resolve('ready'))
  const b = once('try', 'identity', { prompt: 'private input' }, () => Promise.resolve('duplicate'))
  assert.equal(a, b)
  assert.throws(() => once('try', 'identity', { prompt: 'changed' }, () => Promise.resolve('wrong')), { code: 'request-conflict' })
})
