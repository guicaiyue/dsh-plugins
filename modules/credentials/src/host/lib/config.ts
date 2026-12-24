/**
 * The plugin has exactly three configuration fields: serverUrl, account and
 * password. Unknown keys are rejected rather than silently ignored. The
 * password is a secret in the DSH settings projection (`role('secret')`), but
 * it still lives in the profile's cordis.patch.yml in plain text by decision.
 */

import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import path from 'node:path'
import { ERROR_CODES, VaultwardenError } from './errors.ts'

export const CONFIG_KEYS = Object.freeze(['serverUrl', 'account', 'password'])
export const FOLDER_NAME = 'DSH'
export const CREDENTIAL_FOLDER_NAME = 'Agent Credentials'
export const CLIENT_ID = 'cli'
export const CLIENT_VERSION = '2026.12.0'
export const DEVICE_TYPE = 25
export const DEVICE_NAME = 'dsh-credentials-vaultwarden'
export const DEVICE_ID_NAMESPACE = 'dsh-credentials-vaultwarden'

export function configError(message: any) {
  return new VaultwardenError(ERROR_CODES.CONFIG_INVALID, { message })
}

/**
 * Validate and normalize raw plugin config. Missing fields become empty
 * strings. No defaults enable a server by themselves.
 * @param {unknown} raw
 */
export interface VaultwardenConfig {
  readonly serverUrl: string
  readonly account: string
  readonly normalizedAccount: string
  readonly password: string
  readonly configured: boolean
}

export function normalizeConfig(raw: any): VaultwardenConfig {
  const input = raw === undefined || raw === null ? {} : raw
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw configError('credentials-vaultwarden config must be a mapping')
  }
  const keys = Object.keys(input)
  const extra = keys.filter(key => !CONFIG_KEYS.includes(key))
  if (extra.length > 0) {
    throw configError(`unsupported config keys: ${extra.map(key => JSON.stringify(String(key))).join(', ')}`)
  }
  const value = (key: any) => input[key] === undefined ? '' : input[key]
  const rawServerUrl = value('serverUrl')
  const rawAccount = value('account')
  const rawPassword = value('password')
  if (typeof rawServerUrl !== 'string') throw configError('serverUrl must be a string')
  if (typeof rawAccount !== 'string') throw configError('account must be a string')
  if (typeof rawPassword !== 'string') throw configError('password must be a string')

  const account = rawAccount.trim()
  const serverUrl = normalizeServerUrl(rawServerUrl)
  const configured = serverUrl.length > 0 && account.length > 0 && rawPassword.length > 0
  return Object.freeze({
    serverUrl,
    account,
    normalizedAccount: account.toLowerCase(),
    password: rawPassword,
    configured,
  })
}

/** Validate the Vaultwarden base URL: HTTPS only, no userinfo, query or hash. */
export function normalizeServerUrl(raw: any) {
  const trimmed = raw.trim()
  if (trimmed.length === 0) return ''
  let url
  try {
    url = new URL(trimmed)
  } catch {
    throw configError('serverUrl must be a valid URL')
  }
  if (url.protocol !== 'https:') throw configError('serverUrl must use https')
  if (url.username !== '' || url.password !== '') throw configError('serverUrl must not include credentials')
  if (url.search !== '' || url.hash !== '') throw configError('serverUrl must not include a query or fragment')
  return url.href.replace(/\/+$/, '')
}

/** Deterministic, non-secret device identifier for this account/server pair. */
export function deriveDeviceIdentifier(serverUrl: any, account: any) {
  const hex = createHash('sha256')
    .update(`${DEVICE_ID_NAMESPACE}:${serverUrl}:${account.trim().toLowerCase()}`)
    .digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/** Build the DSH login device descriptor used by the Vaultwarden token endpoint. */
export function deviceFor(serverUrl: any, account: any) {
  return {
    identifier: deriveDeviceIdentifier(serverUrl, account),
    name: DEVICE_NAME,
    type: DEVICE_TYPE,
  }
}

/** Default DSH home: non-empty `$DSH_HOME`, else `~/.dsh`. */
export function defaultDshHome() {
  const envHome = process.env.DSH_HOME
  if (typeof envHome === 'string' && envHome.trim().length > 0) return envHome.trim()
  return path.join(homedir(), '.dsh')
}

/** Resolve `$DSH_HOME/state/credentials-vaultwarden` using DSH home-paths when available. */
export function resolveStateDir({ home, dshPath }: any = {}) {
  if (typeof dshPath === 'function') return dshPath('state', 'credentials-vaultwarden')
  return path.join(home ?? defaultDshHome(), 'state', 'credentials-vaultwarden')
}

/** Resolve the legacy credentials file path (`$DSH_HOME/.credentials.yaml`). */
export function resolveLegacyPath({ home }: any = {}) {
  return path.join(home ?? defaultDshHome(), '.credentials.yaml')
}

/** Default state file and lock paths inside the resolved state directory. */
export interface StatePaths {
  stateDir: string
  stateFile: string
  lockDir: string
}

export function statePaths(stateDir: string): StatePaths {
  return {
    stateDir,
    stateFile: path.join(stateDir, 'state.json'),
    lockDir: path.join(stateDir, 'locks'),
  }
}
