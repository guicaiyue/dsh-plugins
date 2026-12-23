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
 *
 * 同一行上只认匹配最长的那个标识：清单里有些 `match` 是通用正则（例如
 * `cockpit.page.context-domains` 的 `["']context-domains['"]`），它会被更具体的匹配
 * （`data.context-domains.dir` 的 `path.join(dshHome(env), 'context-domains')`）压掉，
 * 免得把数据目录字面量误报成页面 key 的 usage。
 */
export function identifiersForFile(relativePath, content) {
  const lines = content.split(/\r?\n/)
  const declarations = []
  const usageCandidates = []
  const maxLengthOnLine = new Map()

  for (const entry of loadIdentifiers().entries) {
    if (entry.sourceFile === relativePath) {
      declarations.push({
        id: entry.id,
        value: entry.value,
        kind: entry.kind,
        group: entry.group,
        role: 'declaration',
        line: entry.sourceLine,
      })
    }
    if (!entry.match) continue
    let pattern
    try {
      pattern = new RegExp(entry.match)
    } catch {
      continue
    }
    lines.forEach((line, index) => {
      const matched = pattern.exec(line)
      if (!matched) return
      const length = matched[0].length
      usageCandidates.push({ entry, line: index + 1, length })
      const current = maxLengthOnLine.get(index + 1) ?? 0
      if (length > current) maxLengthOnLine.set(index + 1, length)
    })
  }

  const hits = [...declarations]
  const seen = new Set(declarations.map((entry) => `${entry.id}\u0000declaration`))
  for (const candidate of usageCandidates) {
    // 声明文件自己只报 declaration，不再报一条 usage
    if (candidate.entry.sourceFile === relativePath) continue
    // 同一行上有更具体的标识匹配时，通用正则不算数
    if (candidate.length < (maxLengthOnLine.get(candidate.line) ?? 0)) continue
    const key = `${candidate.entry.id}\u0000usage`
    if (seen.has(key)) continue
    seen.add(key)
    hits.push({
      id: candidate.entry.id,
      value: candidate.entry.value,
      kind: candidate.entry.kind,
      group: candidate.entry.group,
      role: 'usage',
      line: candidate.line,
    })
  }
  return hits
}
