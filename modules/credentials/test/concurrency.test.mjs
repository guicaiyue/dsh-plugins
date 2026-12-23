import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { createMockVault } from './mock-vault.mjs'
import {
  createTestCore,
  makeTempDir,
  removeTempDir,
} from './helpers.mjs'
import { decodeCredentialCipher, decodeDshCipher } from '../src/host/lib/item-codec.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const WRITER = path.join(HERE, 'concurrent-writer.mjs')

function startChild(args, env) {
  const child = spawn(process.execPath, [WRITER, ...args], {
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let stdout = ''
  let stderr = ''
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', chunk => { stdout += chunk })
  child.stderr.on('data', chunk => { stderr += chunk })
  const exit = new Promise((resolve, reject) => {
    child.on('exit', (code, signal) => resolve({ code, signal, stdout, stderr }))
    child.on('error', reject)
  })
  return {
    child,
    exit,
    get stdout() { return stdout },
    get stderr() { return stderr },
  }
}

function waitForLine(handle, line, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const started = Date.now()
    const timer = setInterval(() => {
      if (handle.stdout.includes(line)) {
        clearInterval(timer)
        resolve()
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(timer)
        reject(new Error(`timed out waiting for child line ${line}`))
      }
    }, 10)
    handle.exit.then(() => {
      clearInterval(timer)
      if (handle.stdout.includes(line)) resolve()
      else reject(new Error(`child exited before ${line}: ${handle.stdout}${handle.stderr}`))
    })
  })
}

function childEnv(mock, dir) {
  return {
    DSH_CV_URL: mock.url,
    DSH_CV_ACCOUNT: mock.account,
    DSH_CV_PASSWORD: mock.password,
    DSH_CV_STATE_DIR: dir,
  }
}

function liveCiphers(mock) {
  return [...mock.ciphers.values()].filter(cipher => !cipher.deletedDate)
}

async function assertChildrenOk(handles) {
  const results = await Promise.all(handles.map(handle => handle.exit))
  for (const result of results) {
    assert.equal(result.code, 0, `child failed: ${result.stderr}`)
  }
  return results
}

test('two processes concurrently setting the same ref create exactly one item', async () => {
  const mock = await createMockVault()
  const dir = await makeTempDir()
  try {
    const env = childEnv(mock, dir)
    const first = startChild(['set', 'RACE_SET_SET', 'value-A'], env)
    const second = startChild(['set', 'RACE_SET_SET', 'value-B'], env)
    await assertChildrenOk([first, second])
    const live = liveCiphers(mock)
    assert.equal(live.length, 1)
    const entry = decodeCredentialCipher(live[0], mock.userKey)
    assert.equal(entry.identity, 'credential:RACE_SET_SET')
    assert.ok(['value-A', 'value-B'].includes(entry.value))
  } finally {
    await removeTempDir(dir)
    await mock.close()
  }
})

test('a process setting while another unsets leaves no item (no lost delete)', async () => {
  const mock = await createMockVault()
  const dir = await makeTempDir()
  try {
    const setup = await createTestCore({ mock, stateDir: dir })
    await setup.core.set('RACE_UNSET', 'v1')
    await setup.core.dispose()
    const env = childEnv(mock, dir)
    // Hold the first writer inside its update request so its identity lock is
    // definitely held before the second process starts.
    const delay = mock.delayNextRequest('PUT', '/api/ciphers/', 500)
    const setter = startChild(['set', 'RACE_UNSET', 'v2'], env)
    await delay.started
    const unsetter = startChild(['unset', 'RACE_UNSET'], env)
    await assertChildrenOk([setter, unsetter])
    assert.equal(liveCiphers(mock).length, 0)
    assert.equal(mock.deleteEndpointHits.length, 0)
  } finally {
    await removeTempDir(dir)
    await mock.close()
  }
})

test('two processes appending to one record serialize and keep both updates', async () => {
  const mock = await createMockVault()
  const dir = await makeTempDir()
  try {
    const env = childEnv(mock, dir)
    const first = startChild(['modifyRecord', 'race/records', 'A', '700'], env)
    await waitForLine(first, 'mutate-started')
    const second = startChild(['modifyRecord', 'race/records', 'B', '0'], env)
    await assertChildrenOk([first, second])
    const live = liveCiphers(mock)
    assert.equal(live.length, 1)
    const entry = decodeDshCipher(live[0], mock.userKey)
    assert.deepEqual(entry.record, { kind: 'grant', payload: { steps: ['A', 'B'] } })
  } finally {
    await removeTempDir(dir)
    await mock.close()
  }
})

test('a process setting a ref and another modifying a record both survive first-folder creation', async () => {
  const mock = await createMockVault()
  const dir = await makeTempDir()
  try {
    const env = childEnv(mock, dir)
    const setter = startChild(['set', 'RACE_SET_MOD', 'value'], env)
    const modifier = startChild(['modifyRecord', 'race/set-mod', 'A', '0'], env)
    await assertChildrenOk([setter, modifier])
    const live = liveCiphers(mock)
    assert.equal(live.length, 2)
    // Classify by decoding through both codecs.
    const decoded = live.map(cipher => decodeCredentialCipher(cipher, mock.userKey) ?? decodeDshCipher(cipher, mock.userKey))
    assert.ok(decoded.every(Boolean))
    assert.deepEqual(decoded.map(entry => entry.identity).sort(), ['credential:RACE_SET_MOD', 'record:race/set-mod'])
    // The record lives in DSH, the credential in Agent Credentials: two folders,
    // each created exactly once across both racing processes.
    assert.equal(new Set(live.map(cipher => cipher.folderId)).size, 2)
    assert.equal([...mock.folders.values()].length, 2)
  } finally {
    await removeTempDir(dir)
    await mock.close()
  }
})
