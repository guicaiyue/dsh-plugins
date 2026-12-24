/**
 * Read-only loader for the legacy `$DSH_HOME/.credentials.yaml` document.
 * The file is never written or deleted by this plugin. Diagnostics never quote
 * the offending YAML source line, because that line may hold a secret.
 */

import { access, readFile } from 'node:fs/promises'
import { parseDocument } from 'yaml'
import { ERROR_CODES, VaultwardenError } from './errors.ts'
import { isCredentialKey, isCredentialRefName, normalizeRecord } from './records.ts'
import type { CredentialRecord } from './records.ts'

export const LEGACY_DOCUMENT_VERSION = 1

/** One parsed legacy document (read-only view of `.credentials.yaml`). */
export interface ParsedLegacyDocument {
  readonly refs: Map<string, string>
  readonly records: Map<string, CredentialRecord>
  readonly ignoredKeys: string[]
}

/** `read()` result: whether the file exists plus what it parsed to. */
export interface LegacyDocument extends ParsedLegacyDocument {
  readonly exists: boolean
}

/** Read-only access to the legacy credentials file. */
export interface LegacyStore {
  readonly file: string
  exists(): Promise<boolean>
  read(): Promise<LegacyDocument>
}

function legacyError(message: any) {
  return new VaultwardenError(ERROR_CODES.LEGACY_INVALID, { message })
}

function describeYamlError(error: any) {
  const at = error.linePos?.[0]
  const where = at === undefined ? '' : ` at line ${at.line}, column ${at.col}`
  return `${error.code}${where}`
}

function parseSection(section: any, name: any) {
  if (section === undefined || section === null) return {}
  if (typeof section !== 'object' || Array.isArray(section)) {
    throw legacyError(`legacy "${name}" section must be a mapping`)
  }
  return section
}

/**
 * Parse one legacy credentials document. Unknown top-level keys are ignored
 * (their names are returned); malformed `refs`/`records` entries are rejected.
 */
export function parseLegacyDocument(text: any, filename = '.credentials.yaml'): ParsedLegacyDocument {
  const document = parseDocument(text, { prettyErrors: true, uniqueKeys: true })
  if (document.errors.length > 0) {
    throw legacyError(`invalid legacy credentials file (${filename}): ${document.errors.map(describeYamlError).join('; ')}`)
  }
  const root = document.toJS() ?? {}
  if (typeof root !== 'object' || root === null || Array.isArray(root)) {
    throw legacyError(`legacy credentials file (${filename}) must be a mapping`)
  }
  const keys = Object.keys(root)
  if (keys.length === 0) return { refs: new Map(), records: new Map(), ignoredKeys: [] }
  if (!Object.prototype.hasOwnProperty.call(root, 'version')) {
    throw legacyError(`legacy credentials file (${filename}) has no version field`)
  }
  if (root.version !== LEGACY_DOCUMENT_VERSION) {
    throw legacyError(`unsupported legacy credentials version in ${filename}`)
  }
  const refs = new Map()
  for (const [ref, value] of Object.entries(parseSection(root.refs, 'refs'))) {
    if (!isCredentialRefName(ref)) throw legacyError(`legacy credentials file (${filename}) has an invalid reference name`)
    if (typeof value !== 'string' || value.length === 0) {
      throw legacyError(`legacy reference "${ref}" in ${filename} must be a non-empty string`)
    }
    refs.set(ref, value)
  }
  const records = new Map()
  for (const [key, value] of Object.entries(parseSection(root.records, 'records'))) {
    if (!isCredentialKey(key)) throw legacyError(`legacy credentials file (${filename}) has an invalid record key`)
    try {
      records.set(key, normalizeRecord(key, value))
    } catch (error: any) {
      if (error instanceof VaultwardenError && error.code === ERROR_CODES.INVALID_VALUE) {
        throw legacyError(`legacy record "${key}" in ${filename} is invalid`)
      }
      throw error
    }
  }
  const ignoredKeys = keys.filter(key => !['version', 'refs', 'records'].includes(key))
  return { refs, records, ignoredKeys }
}

export function createLegacyStore({ file }: any): LegacyStore {
  return {
    file,
    async exists() {
      try {
        await access(file)
        return true
      } catch {
        return false
      }
    },
    async read() {
      let text
      try {
        text = await readFile(file, 'utf8')
      } catch (error: any) {
        if (error && error.code === 'ENOENT') {
          return { exists: false, refs: new Map(), records: new Map(), ignoredKeys: [] }
        }
        throw legacyError('legacy credentials file could not be read')
      }
      const parsed = parseLegacyDocument(text, file)
      return { exists: true, ...parsed }
    },
  }
}
