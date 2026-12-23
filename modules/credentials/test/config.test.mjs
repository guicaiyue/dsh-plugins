import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CONFIG_KEYS,
  deviceFor,
  normalizeConfig,
  normalizeServerUrl,
  resolveLegacyPath,
  resolveStateDir,
  statePaths,
} from '../src/host/lib/config.mjs'
import { maskCredential } from '../src/host/lib/mask.mjs'
import {
  cloneRecord,
  isCredentialKey,
  isCredentialRefName,
  normalizeRecord,
  sameJsonValue,
} from '../src/host/lib/records.mjs'
import { resolveEnvFallback } from '../src/host/lib/fallbacks.mjs'
import { VaultwardenError } from '../src/host/lib/errors.mjs'

function codeOf(fn) {
  try {
    fn()
    return undefined
  } catch (error) {
    assert.ok(error instanceof VaultwardenError)
    return error.code
  }
}

test('normalizeConfig accepts exactly serverUrl/account/password and defaults to unconfigured', () => {
  assert.deepEqual(CONFIG_KEYS, ['serverUrl', 'account', 'password'])
  const empty = normalizeConfig(undefined)
  assert.equal(empty.serverUrl, '')
  assert.equal(empty.account, '')
  assert.equal(empty.password, '')
  assert.equal(empty.configured, false)

  const config = normalizeConfig({
    serverUrl: ' https://vault.example.com/ ',
    account: '  User@Example.com ',
    password: '  keep-spaces  ',
  })
  assert.equal(config.serverUrl, 'https://vault.example.com')
  assert.equal(config.account, 'User@Example.com')
  assert.equal(config.normalizedAccount, 'user@example.com')
  assert.equal(config.password, '  keep-spaces  ')
  assert.equal(config.configured, true)
  assert.equal(Object.isFrozen(config), true)

  // Any one missing field leaves the provider unconfigured.
  assert.equal(normalizeConfig({ serverUrl: 'https://vault.example.com', account: 'a' }).configured, false)
  assert.equal(normalizeConfig({ serverUrl: 'https://vault.example.com', password: 'p' }).configured, false)
  assert.equal(normalizeConfig({ account: 'a', password: 'p' }).configured, false)
})

test('normalizeConfig rejects unknown keys and invalid values without echoing the password', () => {
  const sentinel = 'CONFIG-SENTINEL-PASSWORD-123'
  assert.throws(
    () => normalizeConfig({ serverUrl: 'https://vault.example.com', account: 'a', password: sentinel, extra: true }),
    error => {
      assert.equal(error.code, 'VAULTWARDEN_CONFIG_INVALID')
      assert.ok(error.message.includes('extra'))
      assert.ok(!error.message.includes(sentinel))
      return true
    },
  )
  assert.equal(codeOf(() => normalizeConfig({ serverUrl: 'http://vault.example.com' })), 'VAULTWARDEN_CONFIG_INVALID')
  assert.equal(codeOf(() => normalizeConfig({ serverUrl: 'https://user:pass@vault.example.com' })), 'VAULTWARDEN_CONFIG_INVALID')
  assert.equal(codeOf(() => normalizeConfig({ serverUrl: 'https://vault.example.com?a=1' })), 'VAULTWARDEN_CONFIG_INVALID')
  assert.equal(codeOf(() => normalizeConfig({ serverUrl: 'https://vault.example.com#x' })), 'VAULTWARDEN_CONFIG_INVALID')
  assert.equal(codeOf(() => normalizeConfig({ serverUrl: 'not a url' })), 'VAULTWARDEN_CONFIG_INVALID')
  assert.equal(codeOf(() => normalizeConfig({ serverUrl: 5 })), 'VAULTWARDEN_CONFIG_INVALID')
  assert.equal(codeOf(() => normalizeConfig({ account: 5 })), 'VAULTWARDEN_CONFIG_INVALID')
  assert.equal(codeOf(() => normalizeConfig({ password: 5 })), 'VAULTWARDEN_CONFIG_INVALID')
  assert.equal(codeOf(() => normalizeConfig([])), 'VAULTWARDEN_CONFIG_INVALID')
  assert.equal(normalizeServerUrl(''), '')
})

test('device identifiers are deterministic, non-secret, and distinct per account/server', () => {
  const a = deviceFor('https://vault.example.com', 'User@Example.com')
  const b = deviceFor('https://vault.example.com', ' user@example.com ')
  const c = deviceFor('https://vault.example.com', 'other@example.com')
  assert.equal(a.identifier, b.identifier)
  assert.notEqual(a.identifier, c.identifier)
  assert.match(a.identifier, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.equal(a.name, 'dsh-credentials-vaultwarden')
  assert.equal(a.type, 25)
})

test('maskCredential follows the local provider rule', () => {
  assert.equal(maskCredential('short'), '•••••')
  const long = 'sk-demo-ABCDEFGHIJKLMNOPQRSTUVWXYZ-0123456789'
  const masked = maskCredential(long)
  assert.notEqual(masked, long)
  assert.equal(masked.startsWith('sk-demo-'), true)
  assert.equal(masked.endsWith('6789'), true)
  assert.ok(masked.includes('•'))
  assert.equal(Array.from(masked).length, Array.from(long).length)
  // The threshold is 8 hidden code points: shorter secrets are fully masked.
  const sevenHidden = 'sk-12345' + 'x'.repeat(7) + '6789'
  assert.equal(maskCredential(sevenHidden), '•'.repeat(Array.from(sevenHidden).length))
  const eightHidden = 'sk-12345' + 'x'.repeat(8) + '6789'
  assert.ok(maskCredential(eightHidden).includes('x') === false)
  assert.equal(maskCredential('🔐🔐🔐🔐🔐🔐'), '••••••')
})

test('record normalization validates shapes and returns fresh JSON-safe values', () => {
  for (const badKey of ['', '/', 'a/b/c', 'A/b', 'a/B', 'a/b_c', '1a/b']) {
    assert.equal(isCredentialKey(badKey), false, badKey)
  }
  assert.equal(isCredentialKey('provider-store/openai'), true)
  assert.equal(isCredentialRefName('OPENAI_API_KEY'), true)
  assert.equal(isCredentialRefName('1BAD'), false)

  assert.deepEqual(normalizeRecord('provider/openai', { kind: 'api-key' }), { kind: 'api-key' })
  const input = { kind: 'api-key', key: 'k', env: { OPENAI_API_KEY: 'v' } }
  const normalized = normalizeRecord('provider/openai', input)
  assert.deepEqual(normalized, input)
  normalized.env.OPENAI_API_KEY = 'changed'
  assert.equal(input.env.OPENAI_API_KEY, 'v')

  const grant = { kind: 'grant', payload: { a: [1, true, null, { b: 'x' }] } }
  const grantNormalized = normalizeRecord('plugin/a', grant)
  assert.deepEqual(grantNormalized, grant)
  assert.equal(sameJsonValue({ a: 1, b: 2 }, { b: 2, a: 1 }), true)
  assert.equal(sameJsonValue({ a: 1 }, { a: 2 }), false)
  assert.deepEqual(cloneRecord(grantNormalized), grant)

  const cyclic = {}
  cyclic.self = cyclic
  const badValues = [
    null,
    [],
    {},
    { kind: 'other' },
    { kind: 'api-key', extra: 1 },
    { kind: 'api-key', key: '' },
    { kind: 'api-key', env: [] },
    { kind: 'api-key', env: { '1BAD': 'x' } },
    { kind: 'api-key', env: { GOOD: '' } },
    { kind: 'grant' },
    { kind: 'grant', payload: undefined },
    { kind: 'grant', payload: NaN },
    { kind: 'grant', payload: Infinity },
    { kind: 'grant', payload: 1n },
    { kind: 'grant', payload: new Date() },
    { kind: 'grant', payload: cyclic },
  ]
  for (const value of badValues) {
    assert.equal(codeOf(() => normalizeRecord('provider/openai', value)), 'VAULTWARDEN_INVALID_VALUE')
  }
})

test('env fallback prefers process over project-env over user-env and treats empty as unset', () => {
  const env = {
    getFrom(name, sources) {
      const layers = {
        process: name === 'A' ? { value: 'from-process', source: 'process' } : name === 'EMPTY' ? { value: '', source: 'process' } : undefined,
        'project-env': name === 'A' ? { value: 'from-project', source: 'project-env' } : name === 'B' ? { value: 'from-project', source: 'project-env' } : name === 'EMPTY' ? { value: 'project-after-empty', source: 'project-env' } : undefined,
        'user-env': name === 'C' ? { value: 'from-user', source: 'user-env' } : undefined,
      }
      for (const source of sources) {
        const hit = layers[source]
        if (hit !== undefined) return hit
      }
      return undefined
    },
  }
  assert.deepEqual(resolveEnvFallback(env, 'A'), { value: 'from-process', source: 'env' })
  assert.deepEqual(resolveEnvFallback(env, 'B'), { value: 'from-project', source: 'project-env' })
  assert.deepEqual(resolveEnvFallback(env, 'C'), { value: 'from-user', source: 'user-env' })
  assert.deepEqual(resolveEnvFallback(env, 'EMPTY'), { value: 'project-after-empty', source: 'project-env' })
  assert.equal(resolveEnvFallback(env, 'MISSING'), undefined)
  assert.equal(resolveEnvFallback(undefined, 'A'), undefined)
})

test('state and legacy path helpers use DSH-style layout', () => {
  assert.equal(resolveLegacyPath({ home: '/tmp/dsh-home' }), '/tmp/dsh-home/.credentials.yaml')
  const paths = statePaths('/tmp/dsh-home/state/credentials-vaultwarden')
  assert.equal(paths.stateFile, '/tmp/dsh-home/state/credentials-vaultwarden/state.json')
  assert.equal(paths.lockDir, '/tmp/dsh-home/state/credentials-vaultwarden/locks')
  assert.equal(
    resolveStateDir({ home: '/tmp/dsh-home' }),
    '/tmp/dsh-home/state/credentials-vaultwarden',
  )
})
