// 旧包 lib/*.js 与 modules/credentials/src/host/lib/*.ts 的行为对拍（独立于开发测试）。
// 同一组输入分别喂给旧实现与新实现，比较返回值 / 错误码 / 错误文案。
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const REPO = process.env.CHK_REPO ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..')
const OLD = path.join(REPO, 'packages/dsh-credentials-vaultwarden')
const NEW = path.join(REPO, 'modules/credentials/src/host')
const imp = (p) => import(pathToFileURL(p).href)

const oldConfig = await imp(path.join(OLD, 'lib/config.js'))
const newConfig = await imp(path.join(NEW, 'lib/config.ts'))
const oldMask = await imp(path.join(OLD, 'lib/mask.js'))
const newMask = await imp(path.join(NEW, 'lib/mask.ts'))
const oldFallbacks = await imp(path.join(OLD, 'lib/fallbacks.js'))
const newFallbacks = await imp(path.join(NEW, 'lib/fallbacks.ts'))
const oldRecords = await imp(path.join(OLD, 'lib/records.js'))
const newRecords = await imp(path.join(NEW, 'lib/records.ts'))
const oldErrors = await imp(path.join(OLD, 'lib/errors.js'))
const newErrors = await imp(path.join(NEW, 'lib/errors.ts'))
const oldLegacy = await imp(path.join(OLD, 'lib/legacy.js'))
const newLegacy = await imp(path.join(NEW, 'lib/legacy.ts'))
const oldCodec = await imp(path.join(OLD, 'lib/item-codec.js'))
const newCodec = await imp(path.join(NEW, 'lib/item-codec.ts'))
const oldKeys = await imp(path.join(OLD, 'lib/crypto/keys.js'))
const newKeys = await imp(path.join(NEW, 'lib/crypto/keys.ts'))
const oldMockMod = await imp(path.join(OLD, 'test/mock-vault.mjs'))
const newMockMod = await imp(path.join(NEW, '../../test/mock-vault.mjs'))
const oldProviderMod = await imp(path.join(OLD, 'lib/provider.js'))
const newProviderMod = await imp(path.join(NEW, 'lib/provider.ts'))
const oldPolicyMod = await imp(path.join(OLD, 'lib/policy.js'))
const newPolicyMod = await imp(path.join(NEW, 'lib/policy.ts'))

const results = []
const eq = (label, a, b) => {
  const ja = JSON.stringify(a)
  const jb = JSON.stringify(b)
  const ok = ja === jb
  results.push({ label, ok, old: ja, new: jb })
  console.log(`${ok ? 'SAME' : 'DIFF'} ${label}${ok ? '' : `\n  old=${ja}\n  new=${jb}`}`)
}

function tryIt(fn) {
  try {
    return { ok: true, value: fn() }
  } catch (e) {
    return { ok: false, code: e?.code ?? null, name: e?.constructor?.name ?? null, message: String(e?.message ?? e) }
  }
}
async function tryAsync(fn) {
  try {
    return { ok: true, value: await fn() }
  } catch (e) {
    return { ok: false, code: e?.code ?? null, name: e?.constructor?.name ?? null, message: String(e?.message ?? e) }
  }
}

// ── 1. 纯函数：配置校验 / 规范化 / 设备标识 ──────────────────────────────────
const configCases = [
  undefined,
  {},
  { serverUrl: '', account: '', password: '' },
  { serverUrl: 'https://vault.example.com', account: 'me@example.com', password: 'p' },
  { serverUrl: 'https://vault.example.com/', account: 'me@example.com', password: 'p' },
  { serverUrl: 'http://vault.example.com', account: 'me@example.com', password: 'p' },
  { serverUrl: 'https://vault.example.com', account: 'me@example.com', password: '' },
  { serverUrl: 'not a url', account: 'me@example.com', password: 'p' },
  { serverUrl: 'https://vault.example.com', account: '', password: 'p' },
]
for (const [i, c] of configCases.entries()) {
  eq(`normalizeConfig[${i}]`, tryIt(() => oldConfig.normalizeConfig(c)), tryIt(() => newConfig.normalizeConfig(c)))
}
for (const u of ['https://vault.example.com', 'https://vault.example.com/', 'https://vault.example.com:8443/path', 'http://x', 'ftp://x', '', 'nope']) {
  eq(`normalizeServerUrl(${JSON.stringify(u)})`, tryIt(() => oldConfig.normalizeServerUrl(u)), tryIt(() => newConfig.normalizeServerUrl(u)))
}
for (const [u, a] of [['https://vault.example.com', 'me@example.com'], ['https://v.example.com/', 'A@B.C']]) {
  eq(`deriveDeviceIdentifier(${u},${a})`, tryIt(() => oldConfig.deriveDeviceIdentifier(u, a)), tryIt(() => newConfig.deriveDeviceIdentifier(u, a)))
}
eq('CONFIG_KEYS/FOLDER/CLIENT 常量', [
  oldConfig.CONFIG_KEYS, oldConfig.FOLDER_NAME, oldConfig.CREDENTIAL_FOLDER_NAME,
  oldConfig.CLIENT_ID, oldConfig.CLIENT_VERSION, oldConfig.DEVICE_TYPE, oldConfig.DEVICE_NAME, oldConfig.DEVICE_ID_NAMESPACE,
], [
  newConfig.CONFIG_KEYS, newConfig.FOLDER_NAME, newConfig.CREDENTIAL_FOLDER_NAME,
  newConfig.CLIENT_ID, newConfig.CLIENT_VERSION, newConfig.DEVICE_TYPE, newConfig.DEVICE_NAME, newConfig.DEVICE_ID_NAMESPACE,
])

// ── 2. 掩码 / env 回退 ──────────────────────────────────────────────────────
for (const v of ['', 'a', 'abc', 'abcd', 'short-value', 'sk-ABCDEFGHIJKLMNOPQRSTUVWXYZ-0123456789', '中文密钥']) {
  eq(`maskCredential(${JSON.stringify(v)})`, tryIt(() => oldMask.maskCredential(v)), tryIt(() => newMask.maskCredential(v)))
}
const env = {
  getFrom(name, sources) {
    const layers = { process: { DEMO_KEY: 'env-value', EMPTY: '' }, 'project-env': { PROJECT_KEY: 'project-value', EMPTY: 'project-fallback' }, 'user-env': { USER_KEY: 'user-value' } }
    for (const s of sources) {
      if (layers[s] && Object.prototype.hasOwnProperty.call(layers[s], name)) return { value: layers[s][name], source: s }
    }
    return undefined
  },
}
for (const ref of ['DEMO_KEY', 'PROJECT_KEY', 'USER_KEY', 'EMPTY', 'MISSING', 'bad-name']) {
  eq(`resolveEnvFallback(${ref})`, tryIt(() => oldFallbacks.resolveEnvFallback(env, ref)), tryIt(() => newFallbacks.resolveEnvFallback(env, ref)))
}

// ── 3. 记录校验（错误码 / 文案） ─────────────────────────────────────────────
const recordCalls = [
  ['isCredentialRefName', ['DEMO_KEY']], ['isCredentialRefName', ['bad-name']], ['isCredentialRefName', ['']],
  ['isCredentialName', ['provider/openai']], ['isCredentialName', ['Bad/Key']],
  ['normalizeCredentialKey', [' client-connection/browser-session ']], ['normalizeCredentialKey', ['a//b']],
  ['isCredentialKey', ['client-connection/browser-session']], ['isCredentialKey', ['bad']],
  ['assertRefName', ['DEMO_KEY']], ['assertRefName', ['bad-name']],
  ['assertCredentialName', ['provider/openai']], ['assertCredentialName', ['bad name']],
  ['assertCredentialValue', ['v']], ['assertCredentialValue', ['']], ['assertCredentialValue', ['x'.repeat(65537)]],
  ['normalizeCredentialDescription', ['  hi  ']], ['normalizeCredentialDescription', [undefined]], ['normalizeCredentialDescription', [123]],
]
for (const [fn, args] of recordCalls) {
  eq(`records.${fn}(${args.map((a) => JSON.stringify(typeof a === 'string' && a.length > 40 ? a.slice(0, 12) + '...' : a)).join(',')})`, tryIt(() => oldRecords[fn](...args)), tryIt(() => newRecords[fn](...args)))
}
eq('ERROR_CODES 全表', oldErrors.ERROR_CODES, newErrors.ERROR_CODES)
const errCases = [new oldErrors.VaultwardenError('VAULTWARDEN_UNCONFIGURED'), new oldErrors.VaultwardenError('VAULTWARDEN_CONFLICT'), new Error('boom')]
const newErrCases = [new newErrors.VaultwardenError('VAULTWARDEN_UNCONFIGURED'), new newErrors.VaultwardenError('VAULTWARDEN_CONFLICT'), new Error('boom')]
for (const [i, e] of errCases.entries()) {
  eq(`errors.safeErrorView[${i}]`, tryIt(() => oldErrors.safeErrorView(e)), tryIt(() => newErrors.safeErrorView(newErrCases[i])))
  eq(`errors.isTransientError[${i}]`, tryIt(() => oldErrors.isTransientError(e)), tryIt(() => newErrors.isTransientError(newErrCases[i])))
  eq(`errors.asVaultwardenError[${i}]`, tryIt(() => oldErrors.asVaultwardenError(e).code), tryIt(() => newErrors.asVaultwardenError(newErrCases[i]).code))
}

// ── 4. legacy 文档解析 ─────────────────────────────────────────────────────
const legacyTexts = [
  'version: 1\nrefs:\n  A: one\nrecords: {}\n',
  'version: 1\nrefs: {}\nrecords:\n  provider/openai:\n    kind: api-key\n    key: k\n',
  'version: 2\nrefs: {}\nrecords: {}\n',
  'not yaml: [',
  '',
]
for (const [i, t] of legacyTexts.entries()) {
  eq(`parseLegacyDocument[${i}]`, tryIt(() => oldLegacy.parseLegacyDocument(t)), tryIt(() => newLegacy.parseLegacyDocument(t)))
}

// ── 5. 编解码跨实现兼容（旧加密 → 新解密、新加密 → 旧解密） ─────────────────
const userKey = oldKeys.generateUserKey()
const userKeyNew = Buffer.from(userKey)
for (const [label, codec, key] of [['old-encode', oldCodec, userKey], ['new-encode', newCodec, userKeyNew]]) {
  const folder = codec.encodeFolderName('DSH', key)
  const decoded = codec.decodeFolderName({ name: folder }, key)
  eq(`${label}: folder roundtrip`, decoded, 'DSH')
  const refItem = codec.encodeRefItem({ ref: 'DEMO_KEY', value: 'secret-value', userKey: key, folderId: null, encryptedFor: null })
  eq(`${label}: ref item decodes with old`, oldCodec.decodeDshCipher(refItem, userKey).value, 'secret-value')
  eq(`${label}: ref item decodes with new`, newCodec.decodeDshCipher(refItem, userKeyNew).value, 'secret-value')
}

// ── 6. provider 行为对拍（真 mock vault，两端各一份） ─────────────────────────
async function runProvider(mod, mockMod, policyMod, tempPrefix) {
  const mock = await mockMod.createMockVault()
  const dir = await mkdtemp(path.join(tmpdir(), tempPrefix))
  const events = { refs: [], records: [] }
  const policy = policyMod.createPolicy({ stateDir: dir })
  const core = mod.createProvider({
    config: { serverUrl: mock.url, account: mock.account, password: mock.password, configured: true },
    env,
    policy,
    stateDir: dir,
    legacyPath: path.join(dir, '.credentials.yaml'),
    emitRef: (r) => events.refs.push(r),
    emitRecord: (k) => events.records.push(k),
  })
  const out = {}
  const rec = async (name, fn) => { out[name] = await tryAsync(fn) }
  try {
    await rec('resolve.ENV', () => core.resolve('DEMO_KEY'))
    await rec('describe.ENV', () => core.describe('DEMO_KEY'))
    await rec('describeRecord.empty', () => core.describeRecord('client-connection/browser-session'))
    await rec('readRecord.empty', () => core.readRecord('client-connection/browser-session'))
    await rec('listRecords.empty', () => core.listRecords())
    await rec('set', () => core.set('DEMO_KEY', 'stored-value'))
    await rec('resolve.stored', () => core.resolve('DEMO_KEY'))
    await rec('describe.stored', () => core.describe('DEMO_KEY'))
    await rec('modifyRecord.grant', () => core.modifyRecord('client-connection/browser-session', () => ({ kind: 'grant', payload: { token: 't', nested: [1, true, null] } })))
    await rec('readRecord.grant', () => core.readRecord('client-connection/browser-session'))
    await rec('describeRecord.grant', () => core.describeRecord('client-connection/browser-session'))
    await rec('modifyRecord.apiKey', () => core.modifyRecord('provider/openai', () => ({ kind: 'api-key', key: 'k-1', env: { OPENAI_API_KEY: 'v-1' } })))
    await rec('listRecords', () => core.listRecords())
    await rec('deleteRecord', () => core.deleteRecord('client-connection/browser-session'))
    await rec('readRecord.deleted', () => core.readRecord('client-connection/browser-session'))
    await rec('unset', () => core.unset('DEMO_KEY'))
    await rec('resolve.unset', () => core.resolve('DEMO_KEY'))
    await rec('set.invalidName', () => core.set('BAD-NAME', 'v'))
    await rec('set.emptyValue', () => core.set('DEMO_KEY', ''))
    await rec('readRecord.invalidKey', () => core.readRecord('Bad/Key'))
    await rec('modifyRecord.invalidKind', () => core.modifyRecord('provider/openai', () => ({ kind: 'api-key', extra: 1 })))
    await rec('status', () => core.status())
    out.events = { refs: events.refs, records: events.records }
  } finally {
    await core.dispose().catch(() => {})
    await mock.close().catch(() => {})
    await rm(dir, { recursive: true, force: true })
  }
  return out
}
const oldOut = await runProvider(oldProviderMod, oldMockMod, oldPolicyMod, 'chk-old-')
const newOut = await runProvider(newProviderMod, newMockMod, newPolicyMod, 'chk-new-')
const normStatus = (v) => {
  if (v === null || typeof v !== 'object') return v
  const s = JSON.stringify(v)
  return JSON.parse(s.replace(/http:\/\/127\.0\.0\.1:\d+/g, 'http://MOCK').replace(/"lastSyncAt":"[^"]*"/g, '"lastSyncAt":"T"').replace(/"importedAt":"[^"]*"/g, '"importedAt":"T"'))
}
for (const key of Object.keys(oldOut)) {
  eq(`provider.${key}`, key === 'status' ? normStatus(oldOut[key]) : oldOut[key], key === 'status' ? normStatus(newOut[key]) : newOut[key])
}

// ── 7. unconfigured 坏配置行为对拍 ───────────────────────────────────────────
async function runUnconfigured(mod, policyMod, prefix) {
  const dir = await mkdtemp(path.join(tmpdir(), prefix))
  const core = mod.createProvider({
    config: mod.normalizeConfig ? mod.normalizeConfig({}) : {},
    env,
    stateDir: dir,
    legacyPath: path.join(dir, '.credentials.yaml'),
    policy: policyMod.createPolicy({ stateDir: dir }),
  })
  const out = {}
  try {
    out.resolve = await tryAsync(() => core.resolve('DEMO_KEY'))
    out.set = await tryAsync(() => core.set('DEMO_KEY', 'x'))
    out.unset = await tryAsync(() => core.unset('DEMO_KEY'))
    out.modifyRecord = await tryAsync(() => core.modifyRecord('client-connection/browser-session', () => ({ kind: 'api-key' })))
    out.deleteRecord = await tryAsync(() => core.deleteRecord('client-connection/browser-session'))
    out.status = await tryAsync(() => core.status())
  } finally {
    await core.dispose().catch(() => {})
    await rm(dir, { recursive: true, force: true })
  }
  return out
}
// 旧 provider 自己会 normalizeConfig；新 provider 也一样（传 raw 即可）
const oldUn = await runUnconfigured(oldProviderMod, oldPolicyMod, 'chk-old-u-')
const newUn = await runUnconfigured(newProviderMod, newPolicyMod, 'chk-new-u-')
for (const key of Object.keys(oldUn)) eq(`unconfigured.${key}`, oldUn[key], newUn[key])

// ── 8. legacy 数据读取对拍（旧 .credentials.yaml 作只读迁移源） ─────────────
async function runLegacy(mod, mockMod, policyMod, prefix) {
  const mock = await mockMod.createMockVault()
  const dir = await mkdtemp(path.join(tmpdir(), prefix))
  const legacyFile = path.join(dir, '.credentials.yaml')
  await writeFile(legacyFile, 'version: 1\nrefs:\n  LEGACY_KEY: legacy-secret\nrecords:\n  provider/openai:\n    kind: api-key\n    key: legacy-key\n', 'utf8')
  const core = mod.createProvider({
    config: { serverUrl: mock.url, account: mock.account, password: mock.password, configured: true },
    env,
    stateDir: dir,
    legacyPath: legacyFile,
    policy: policyMod.createPolicy({ stateDir: dir }),
  })
  const out = {}
  try {
    out['resolve.legacy'] = await tryAsync(() => core.resolve('LEGACY_KEY'))
    out['readRecord.legacy'] = await tryAsync(() => core.readRecord('provider/openai'))
    out.listRecords = await tryAsync(() => core.listRecords())
    out.status = await tryAsync(() => core.status())
  } finally {
    await core.dispose().catch(() => {})
    await mock.close().catch(() => {})
    await rm(dir, { recursive: true, force: true })
  }
  return out
}
const oldLeg = await runLegacy(oldProviderMod, oldMockMod, oldPolicyMod, 'chk-old-l-')
const newLeg = await runLegacy(newProviderMod, newMockMod, newPolicyMod, 'chk-new-l-')
for (const key of Object.keys(oldLeg)) eq(`legacy.${key}`, key === 'status' ? normStatus(oldLeg[key]) : oldLeg[key], key === 'status' ? normStatus(newLeg[key]) : newLeg[key])

const diffs = results.filter((r) => !r.ok)
console.log(`\nSUMMARY: ${results.length} 项对拍，${diffs.length} 项不一致`)
if (diffs.length > 0) {
  for (const d of diffs) console.log(`  DIFF ${d.label}\n    old=${d.old}\n    new=${d.new}`)
  process.exit(1)
}
console.log('SUMMARY: 旧实现与新实现逐项一致')
