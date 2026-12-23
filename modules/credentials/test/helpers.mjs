import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { stringify } from 'yaml'
import { createProvider } from '../src/host/lib/provider.mjs'
import { createPolicy } from '../src/host/lib/policy.mjs'

export async function makeTempDir(prefix = 'dsh-cv-') {
  return mkdtemp(path.join(tmpdir(), prefix))
}

export async function removeTempDir(dir) {
  await rm(dir, { recursive: true, force: true })
}

export function testConfig(mock, overrides = {}) {
  return Object.freeze({
    serverUrl: mock.url,
    account: mock.account,
    password: mock.password,
    configured: true,
    ...overrides,
  })
}

/** Minimal launch-environment double with explicit source layers. */
export function createEnv(layers = {}) {
  return {
    getFrom(name, sources) {
      for (const source of sources) {
        const layer = layers[source]
        if (layer !== undefined && Object.prototype.hasOwnProperty.call(layer, name)) {
          return { value: layer[name], source }
        }
      }
      return undefined
    },
  }
}

export async function writeLegacyFile(file, { refs = {}, records = {} } = {}) {
  const document = { version: 1, refs, records }
  await writeFile(file, stringify(document), 'utf8')
  return file
}

export async function createTestCore({
  mock,
  env,
  stateDir,
  legacyPath,
  policyOptions,
  events = {},
  ...rest
}) {
  const dir = stateDir ?? await makeTempDir()
  const legacy = legacyPath ?? path.join(dir, '.credentials.yaml')
  const policy = createPolicy({ stateDir: dir, ...(policyOptions ?? {}) })
  const core = createProvider({
    config: testConfig(mock),
    env,
    policy,
    stateDir: dir,
    legacyPath: legacy,
    emitRef: ref => { (events.refs ??= []).push(ref) },
    emitRecord: key => { (events.records ??= []).push(key) },
    ...rest,
  })
  return {
    core,
    policy,
    dir,
    legacyPath: legacy,
    events,
    async cleanup() {
      await core.dispose()
      await removeTempDir(dir)
    },
  }
}

export function sentinelRefs() {
  return {
    long: 'sk-sentinel-ABCDEFGHIJKLMNOPQRSTUVWXYZ-0123456789',
    short: 'short-value',
    recordSecret: 'record-sentinel-value-9f4b2c7e',
  }
}
