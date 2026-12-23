/**
 * Pure-logic DSH credential provider facade.
 *
 * Implements the CredentialProvider seam semantics over a VaultSession:
 * resolve/describe/set/unset for references, read/describe/list/modify/delete
 * for records, source:'file' for stored values, local masking rules, env
 * fallback, and the legacy read-only migration window.
 *
 * CR2 拆分：CR1 检查指出本文件（545 行）超过「单文件 ≤ 400 行」的约定，于是按职责拆成四份 ——
 *   - provider-internals.ts：原来 createProvider 里的闭包助手（warn / readLegacySafely /
 *     writablePrecheck / readyForWrite / writableView / credentialMetadata / emitRefIfValid /
 *     recordSummary / pageEnsureReady / ensureReadyForRead / resolveInternal / readRecordInternal /
 *     listRecordsInternal / fallbackRecordForMutation，以及模块级 legacyReadable / unavailable）；
 *   - provider-seam.ts：DSH credential seam 的方法（start / dispose / ensureReady / refresh / status /
 *     setReadOnly / resolve / describe / set / unset / readRecord / describeRecord / listRecords /
 *     modifyRecord / deleteRecord）；
 *   - provider-page.ts：页面 API 的方法（listCredentials / revealCredential / createCredential /
 *     updateCredential / deleteCredential / listPrivateRecords / getPrivateRecord）；
 *   - 本文件：createProvider 的 options 解析、config/policy/legacy/session 组装，以及把上面三份拼回的
 *     返回对象（键、顺序与拆分前一致；方法体与注释逐字保留，只是不再直接闭包）。
 */

import {
  deviceFor,
  normalizeConfig,
  resolveLegacyPath,
  resolveStateDir,
} from './config.ts'
import { createLegacyStore } from './legacy.ts'
import { createPolicy } from './policy.ts'
import { isCredentialKey } from './records.ts'
import { VaultSession, READY_TIMEOUT_MS, SYNC_INTERVAL_MS } from './session.ts'
import { VaultwardenClient, DEFAULT_TIMEOUT_MS } from './vault-client.ts'
import { createProviderInternals } from './provider-internals.ts'
import { createSeamMethods } from './provider-seam.ts'
import { createPageMethods } from './provider-page.ts'

export function createProvider(options: any = {}) {
  const rawConfig = options.config
  const config = rawConfig && typeof rawConfig.configured === 'boolean' && typeof rawConfig.serverUrl === 'string'
    ? rawConfig
    : normalizeConfig(rawConfig)
  const env = options.env
  const logger = options.logger ?? { warn() {} }
  const now = options.now ?? (() => Date.now())
  const emitRef = options.emitRef ?? (() => {})
  const emitRecord = options.emitRecord ?? (() => {})
  const stateDir = options.stateDir ?? resolveStateDir()
  const legacyPath = options.legacyPath ?? resolveLegacyPath()
  const policy = options.policy ?? createPolicy({ stateDir, ...(options.policyOptions ?? {}) })
  const legacy = options.legacyStore ?? createLegacyStore({ file: legacyPath })

  let session = options.session
  if (session === undefined) {
    const client = options.client ?? new VaultwardenClient({
      baseUrl: config.configured ? config.serverUrl : 'https://unconfigured.invalid',
      timeoutMs: options.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS,
      ...(options.clientOptions ?? {}),
      device: config.configured ? deviceFor(config.serverUrl, config.account) : undefined,
    })
    session = new VaultSession({
      config,
      client,
      policy,
      legacy,
      logger,
      now,
      emitRef,
      emitRecord,
      readyTimeoutMs: options.readyTimeoutMs ?? READY_TIMEOUT_MS,
      syncIntervalMs: options.syncIntervalMs ?? SYNC_INTERVAL_MS,
    })
  }
  // CR2：助手与两组方法分别在 provider-internals.ts / provider-seam.ts / provider-page.ts；这里把
  // 它们拼成与拆分前同一个返回对象（原来的闭包改成了传入的 internals，值是同一批对象引用）。
  const internals = createProviderInternals({
    config,
    session,
    policy,
    legacy,
    env,
    logger,
    emitRef,
    emitRecord,
  })

  return {
    config,
    policy,
    session,
    legacy,
    ...createSeamMethods(internals),
    ...createPageMethods(internals),
  }
}

export { isCredentialKey }
