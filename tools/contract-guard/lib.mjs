// Shared helpers for the contract guard scripts.
//
// The guard intentionally uses only Node built-ins: this project is not part of
// the pnpm workspace and must stay runnable from a fresh checkout.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const HERE = path.dirname(fileURLToPath(import.meta.url))
export const ROOT = path.resolve(HERE, '../..')
export const MANIFEST_PATH = path.join(HERE, 'identifiers.json')
export const REPORT_PATH = path.join(ROOT, 'docs/contracts/external-identifiers.md')

/** Load identifiers.json and validate its shape before any check runs. */
export function loadManifest() {
  const raw = fs.readFileSync(MANIFEST_PATH, 'utf8')
  let manifest
  try {
    manifest = JSON.parse(raw)
  } catch (error) {
    throw new Error(`identifiers.json 不是合法 JSON: ${error.message}`)
  }
  validateManifest(manifest)
  return manifest
}

/** Validate required fields and the immutable/mutable group consistency. */
export function validateManifest(manifest) {
  const problems = []
  if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('identifiers.json 顶层必须是对象')
  }
  if (manifest.schemaVersion !== 1) {
    problems.push(`schemaVersion 必须是 1，实际为 ${JSON.stringify(manifest.schemaVersion)}`)
  }
  const scan = manifest.scan
  if (scan === null || typeof scan !== 'object' || Array.isArray(scan)) {
    problems.push('缺少 scan 配置对象')
  } else {
    if (!Array.isArray(scan.roots) || scan.roots.length === 0) problems.push('scan.roots 必须是非空数组')
    if (!Array.isArray(scan.extensions) || scan.extensions.length === 0) {
      problems.push('scan.extensions 必须是非空数组')
    }
    if (!Array.isArray(scan.excludeDirs)) problems.push('scan.excludeDirs 必须是数组')
    if (!Array.isArray(scan.excludeFiles)) problems.push('scan.excludeFiles 必须是数组')
  }

  const groups = [
    ['immutable', true],
    ['mutable', false],
    ['m4Relocate', false],
  ]
  const ids = new Set()
  for (const [group, immutable] of groups) {
    const list = manifest[group]
    if (!Array.isArray(list)) {
      problems.push(`${group} 必须是数组`)
      continue
    }
    list.forEach((entry, index) => {
      const where = `${group}[${index}]`
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
        problems.push(`${where} 必须是对象`)
        return
      }
      for (const field of ['id', 'value', 'kind', 'why', 'verification', 'match']) {
        if (typeof entry[field] !== 'string' || entry[field].trim() === '') {
          problems.push(`${where}.${field} 必须是非空字符串`)
        }
      }
      if (entry.immutable !== immutable) {
        problems.push(`${where}.immutable 必须是 ${immutable}（与所在组一致）`)
      }
      if (
        entry.source === null ||
        typeof entry.source !== 'object' ||
        typeof entry.source.file !== 'string' ||
        entry.source.file.trim() === '' ||
        !Number.isInteger(entry.source.line) ||
        entry.source.line < 1
      ) {
        problems.push(`${where}.source 必须是 { file: 非空字符串, line: >=1 的整数 }`)
      }
      if (typeof entry.id === 'string') {
        if (ids.has(entry.id)) problems.push(`重复的标识 id: ${entry.id}`)
        ids.add(entry.id)
      }
      if (typeof entry.match === 'string') {
        try {
          // Patterns are matched line by line; flags are intentionally not supported.
          new RegExp(entry.match)
        } catch (error) {
          problems.push(`${where}.match 不是合法正则: ${error.message}`)
        }
      }
    })
  }

  if (problems.length > 0) {
    throw new Error(`identifiers.json 校验失败:\n- ${problems.join('\n- ')}`)
  }
}

/** Escape a value for a Markdown table cell. */
export function escapeCell(value) {
  return String(value).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
}
