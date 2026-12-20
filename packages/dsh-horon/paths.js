// Where everything Horon-related lives for the local runtime.
//
// One path decides all of it: `dataDir`, by default ~/.horon. The database, the key file, the
// runtime source/venv and the tag plugins are all derived from it, so a user only ever answers
// "where do I keep this" once.

import os from 'node:os'
import path from 'node:path'

/** The public release proxy used when downloading from GitHub by default. */
export const DEFAULT_PROXY = 'https://gh-proxy.com'

export function expandHome(value) {
  return value === '~' || /^~[\\/]/.test(value) ? path.join(os.homedir(), value.slice(1)) : value
}

export function defaultDataDir() {
  return path.join(os.homedir(), '.horon')
}

const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : undefined)

/** The configured data directory, absolute. */
export function resolveDataDir(config) {
  const given = text(config?.dataDir)
  return given === undefined ? defaultDataDir() : path.resolve(expandHome(given))
}

/** The key/value file (API keys, proxies) lives at `<root>/.env`. */
export function envFileFor(root) {
  return path.join(root, '.env')
}

export const dbFileFor = (root) => path.join(root, 'horon.db')
export const runtimeDirFor = (root) => path.join(root, 'runtime')
export const tagPluginsDirFor = (root) => path.join(root, 'tag_plugins')
export const localDirFor = (root) => path.join(root, 'local')

/** Download proxy: empty means a direct connection. */
export function proxyOf(config) {
  const given = config?.proxy
  if (given === null) return ''
  return typeof given === 'string' ? given.trim() : DEFAULT_PROXY
}

/** Prefix a URL with the proxy: https://gh-proxy.com/https://github.com/... */
export function proxied(url, proxy) {
  const base = String(proxy ?? '').trim().replace(/\/+$/, '')
  return base === '' ? url : `${base}/${url}`
}
