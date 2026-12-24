#!/usr/bin/env node
// Contract guard: every immutable external identifier must still be present in
// the source tree. Exit code is non-zero when any immutable identifier is
// missing or its declared source location no longer contains it.

import fs from 'node:fs'
import path from 'node:path'
import { ROOT, loadManifest } from './lib.mjs'

const manifest = loadManifest()
const { scan } = manifest
const codeExtensions = new Set(scan.extensions)
const excludeDirs = new Set(scan.excludeDirs)
const excludeFiles = new Set(scan.excludeFiles)

const toRel = (abs) => path.relative(ROOT, abs).split(path.sep).join('/')

function walk(absDir, out) {
  const entries = fs.readdirSync(absDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of entries) {
    const abs = path.join(absDir, entry.name)
    if (entry.isDirectory()) {
      if (excludeDirs.has(entry.name)) continue
      walk(abs, out)
      continue
    }
    if (!entry.isFile()) continue
    const rel = toRel(abs)
    if (excludeFiles.has(rel)) continue
    // Markdown is scanned only for runtime skill definitions (SKILL.md);
    // README/AGENTS/docs prose must never satisfy a contract check.
    if (codeExtensions.has(path.extname(entry.name)) || entry.name === 'SKILL.md') {
      out.push({ abs, rel })
    }
  }
}

const discovered = []
const missingRoots = []
for (const rootDir of scan.roots) {
  const absRoot = path.join(ROOT, rootDir)
  // M2 will introduce modules/ and libs/ at the repo root; until then a
  // missing root is skipped instead of failing the whole check.
  if (!fs.existsSync(absRoot) || !fs.statSync(absRoot).isDirectory()) {
    missingRoots.push(rootDir)
    continue
  }
  walk(absRoot, discovered)
}

const uniqueFiles = [...new Map(discovered.map((file) => [file.rel, file])).values()]
const corpus = uniqueFiles.map((file) => ({
  rel: file.rel,
  lines: fs.readFileSync(file.abs, 'utf8').split(/\r?\n/),
}))

/** Return up to `limit` source positions whose line matches the pattern. */
function findOccurrences(regex, limit = 5) {
  const hits = []
  for (const file of corpus) {
    for (let index = 0; index < file.lines.length; index += 1) {
      if (regex.test(file.lines[index])) {
        hits.push(`${file.rel}:${index + 1}`)
        if (hits.length >= limit) return hits
      }
    }
  }
  return hits
}

/** Check that the declared file:line still contains the identifier literal. */
function checkDeclaredSource(entry, regex) {
  const abs = path.join(ROOT, entry.source.file)
  if (!fs.existsSync(abs)) {
    return { ok: false, reason: `声明源码文件不存在: ${entry.source.file}` }
  }
  const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/)
  const text = lines[entry.source.line - 1]
  if (text === undefined) {
    return { ok: false, reason: `声明行 ${entry.source.line} 超出文件行数 ${lines.length}` }
  }
  if (!regex.test(text)) {
    const shown = text.trim().length > 120 ? `${text.trim().slice(0, 117)}...` : text.trim()
    return {
      ok: false,
      reason: `声明行 ${entry.source.file}:${entry.source.line} 不含 /${entry.match}/（实际: ${shown}）`,
    }
  }
  // 声明的 value 必须真的出现在这一行里：只比 match 的话，把 value 改掉再重生成报告也能全绿
  // （G2 检查实测过这个假绿口子）；源码里可能是 JSON/引号转义形态，两种都认。
  // data-dir / data-path 的 value 是给人看的归一化写法（$DSH_HOME/…），源码里是 path.join 拼的，
  // 不要求字面出现；其余 kind 的 value 必须真在声明行上。
  const normalizedValueKinds = new Set(['data-dir', 'data-path'])
  if (typeof entry.value === 'string' && entry.value.length > 0 && !normalizedValueKinds.has(entry.kind)) {
    const escaped = JSON.stringify(entry.value).slice(1, -1)
    if (!text.includes(entry.value) && !text.includes(escaped)) {
      const shown = text.trim().length > 120 ? `${text.trim().slice(0, 117)}...` : text.trim()
      return {
        ok: false,
        reason: `声明行 ${entry.source.file}:${entry.source.line} 不含声明的 value ${JSON.stringify(entry.value)}（实际: ${shown}）`,
      }
    }
  }
  return { ok: true }
}

const failures = []

const rootLabel =
  missingRoots.length > 0
    ? `${scan.roots.join(', ')}（不存在的根跳过: ${missingRoots.join(', ')}）`
    : scan.roots.join(', ')
console.log(`contract-guard: 扫描根 ${rootLabel}；源码文件 ${corpus.length} 个`)
console.log('')

for (const entry of manifest.immutable) {
  const regex = new RegExp(entry.match)
  const declared = checkDeclaredSource(entry, regex)
  const hits = findOccurrences(regex)
  const scanOk = hits.length > 0
  const reasons = []
  if (!declared.ok) reasons.push(declared.reason)
  if (!scanOk) reasons.push(`全仓源码扫描 0 处匹配 /${entry.match}/`)

  if (reasons.length === 0) {
    const hitLabel = hits.length >= 5 ? '≥5' : String(hits.length)
    console.log(
      `OK   ${entry.id}  [${entry.kind}]  ${entry.value}  @ ${entry.source.file}:${entry.source.line}  (扫描命中 ${hitLabel} 处)`,
    )
  } else {
    console.log(`FAIL ${entry.id}  [${entry.kind}]  ${entry.value}  @ ${entry.source.file}:${entry.source.line}`)
    for (const reason of reasons) console.log(`     - ${reason}`)
    failures.push({ entry, reasons })
  }
}

console.log('')
for (const entry of manifest.mutable) {
  const regex = new RegExp(entry.match)
  const declared = checkDeclaredSource(entry, regex)
  const state = declared.ok ? '来源已核对' : `允许变更/来源已移动: ${declared.reason}`
  console.log(
    `MUTABLE ${entry.id}  [${entry.kind}]  ${entry.value}  @ ${entry.source.file}:${entry.source.line}  (${state})`,
  )
}

console.log('')
for (const entry of manifest.m4Relocate) {
  const regex = new RegExp(entry.match)
  const declared = checkDeclaredSource(entry, regex)
  const state = declared.ok ? '来源已核对' : `仅记录/来源未命中: ${declared.reason}`
  console.log(
    `M4-RELOCATE ${entry.id}  [${entry.kind}]  ${entry.value}  @ ${entry.source.file}:${entry.source.line}  (${state})`,
  )
}

const totalImmutable = manifest.immutable.length
const totalMutable = manifest.mutable.length
const totalM4Relocate = manifest.m4Relocate.length
console.log('')
console.log(
  `contract-guard: 不可变 ${totalImmutable} 条（失败 ${failures.length} 条），允许变更 ${totalMutable} 条，随 M4 搬走 ${totalM4Relocate} 条（后两组不参与失败判定）。`,
)

if (failures.length > 0) {
  console.error(`contract-guard: MISSING ${failures.length} 条不可变标识：`)
  for (const { entry, reasons } of failures) {
    console.error(`- MISSING ${entry.id} (${entry.value}) @ ${entry.source.file}:${entry.source.line}: ${reasons.join('；')}`)
  }
  process.exit(1)
}

console.log('contract-guard: PASS')
