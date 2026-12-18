#!/usr/bin/env node
/**
 * Opt-in real Vaultwarden smoke test.
 *
 * Skips unless all of VAULTWARDEN_TEST_URL / VAULTWARDEN_TEST_ACCOUNT /
 * VAULTWARDEN_TEST_PASSWORD are set. Never reads or writes the real DSH
 * profile or the real legacy credentials file; state and logs stay in a
 * temporary directory. Reads are non-destructive; writes require the explicit
 * VAULTWARDEN_TEST_ALLOW_WRITES=1 flag and must only be used on a dedicated,
 * disposable test account.
 */

import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { normalizeConfig } from '../lib/config.js'
import { createProvider } from '../lib/provider.js'

const url = process.env.VAULTWARDEN_TEST_URL
const account = process.env.VAULTWARDEN_TEST_ACCOUNT
const password = process.env.VAULTWARDEN_TEST_PASSWORD

async function main() {
  if (!url || !account || !password) {
    console.log('skip: set VAULTWARDEN_TEST_URL, VAULTWARDEN_TEST_ACCOUNT and VAULTWARDEN_TEST_PASSWORD to run the real Vaultwarden smoke test')
    return
  }
  const config = normalizeConfig({ serverUrl: url, account, password })
  if (!config.configured) {
    console.error('integration failed: VAULTWARDEN_TEST_URL must be an https URL and all three variables must be non-empty')
    process.exitCode = 1
    return
  }
  const tempDir = await mkdtemp(path.join(tmpdir(), 'dsh-cv-integration-'))
  const warnings = []
  const core = createProvider({
    config,
    env: undefined,
    stateDir: path.join(tempDir, 'state'),
    legacyPath: path.join(tempDir, '.credentials.yaml'),
    logger: { warn: message => warnings.push(String(message)) },
  })
  try {
    const status = await core.refresh()
    if (status.state !== 'ready') {
      console.error(`integration failed: state=${status.state} code=${status.lastError?.code ?? 'unknown'}`)
      process.exitCode = 1
      return
    }
    console.log(`ready: refs=${status.counts.refs} records=${status.counts.records} legacyImported=${status.legacy.imported}`)

    if (process.env.VAULTWARDEN_TEST_ALLOW_WRITES !== '1') {
      console.log('write probe skipped (set VAULTWARDEN_TEST_ALLOW_WRITES=1 only on a dedicated test account)')
      return
    }

    const suffix = randomBytes(4).toString('hex')
    const ref = `DSH_INTEGRATION_${suffix.toUpperCase()}`
    const recordKey = `dsh-integration/probe-${suffix}`
    const value = `integration-value-${randomBytes(16).toString('hex')}`
    try {
      await core.set(ref, value)
      const resolved = await core.resolve(ref)
      if (!resolved || resolved.value !== value || resolved.source !== 'file') {
        throw new Error('ref round-trip failed')
      }
      await core.modifyRecord(recordKey, () => ({ kind: 'grant', payload: { probe: suffix } }))
      const record = await core.readRecord(recordKey)
      if (!record || record.payload?.probe !== suffix) {
        throw new Error('record round-trip failed')
      }
      console.log('write probe ok: ref and record round-tripped and will be soft-deleted')
    } finally {
      try { await core.unset(ref) } catch { console.error('warning: failed to clean up integration ref') }
      try { await core.deleteRecord(recordKey) } catch { console.error('warning: failed to clean up integration record') }
    }
  } catch (error) {
    // VaultwardenError messages are constructed by this package and carry no secrets.
    console.error(`integration failed: ${error?.code ?? 'unexpected-error'}`)
    process.exitCode = 1
  } finally {
    await core.dispose()
    await rm(tempDir, { recursive: true, force: true })
    if (warnings.length > 0) console.log(`warnings: ${warnings.length} (details suppressed)`)
  }
}

await main()
