// 对外标识：读 tools/contract-guard/identifiers.json，回答「这个文件命中/声明了哪些对外契约」。
// 只读清单，不重复实现 check.mjs 的强制逻辑；清单缺失时返回空集（降级，不报错）。
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { ROOT } from './repo.mjs'

let cached = null

export function loadIdentifiers() {
  if (cached) return cached
  let raw
  try {
    raw = JSON.parse(readFileSync(path.join(ROOT, 'tools', 'contract-guard', 'identifiers.json'), 'utf8'))
  } catch {
    cached = { file: 'tools/contract-guard/identifiers.json', available: false, entries: [] }
    return cached
  }
  const entries = []
  for (const [group, key] of [
    ['immutable', 'immutable'],
    ['mutable', 'mutable'],
    ['m4Relocate', 'm4Relocate'],
  ]) {
    for (const entry of raw[key] ?? []) {
      entries.push({
        id: entry.id,
        value: entry.value,
        kind: entry.kind,
        group,
        immutable: group === 'immutable',
        sourceFile: entry.source?.file ?? null,
        sourceLine: entry.source?.line ?? null,
        match: entry.match ?? null,
        why: entry.why ?? null,
      })
    }
  }
  cached = { file: 'tools/contract-guard/identifiers.json', available: true, entries }
  return cached
}

/**
 * 该文件命中的对外标识。
 *  - declaration：清单里 source.file 就是它（改这里直接动契约）
 *  - usage：文件里某一行匹配清单的 match 正则（用到契约值的地方）
 */
export function identifiersForFile(relativePath, content) {
  const lines = content.split(/\r?\n/)
  const hits = []
  for (const entry of loadIdentifiers().entries) {
    if (entry.sourceFile === relativePath) {
      hits.push({
        id: entry.id,
        value: entry.value,
        kind: entry.kind,
        group: entry.group,
        role: 'declaration',
        line: entry.sourceLine,
      })
      continue
    }
    if (!entry.match) continue
    let pattern
    try {
      pattern = new RegExp(entry.match)
    } catch {
      continue
    }
    const lineIndex = lines.findIndex((line) => pattern.test(line))
    if (lineIndex >= 0) {
      hits.push({
        id: entry.id,
        value: entry.value,
        kind: entry.kind,
        group: entry.group,
        role: 'usage',
        line: lineIndex + 1,
      })
    }
  }
  return hits
}
