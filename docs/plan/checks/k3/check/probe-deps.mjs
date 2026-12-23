#!/usr/bin/env node
// K3 检查：libs/dsh-api 的依赖钉死与锁文件解析（只读 root）。
// 用法：node probe-deps.mjs <repo-root>
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(process.argv[2] ?? process.cwd())
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

let failed = 0
const pass = (msg) => console.log(`[probe-deps] PASS  ${msg}`)
const bad = (msg) => {
  failed += 1
  console.log(`[probe-deps] FAIL  ${msg}`)
}

const pkg = JSON.parse(read('libs/dsh-api/package.json'))
const expectedVersion = (name) => {
  if (name === '@deepseek-ai/cordis') return '4.2.0'
  if (name === '@deepseek-ai/schemastery') return '3.20.0'
  if (name.startsWith('@deepseek-ai/dsh-')) return '0.3.0-rc.1'
  return null
}

// 1) 只有 devDependencies，没有运行时依赖
if (pkg.dependencies === undefined) pass('package.json 没有 dependencies')
else bad(`package.json 有 dependencies: ${JSON.stringify(pkg.dependencies)}`)
if (pkg.peerDependencies === undefined) pass('package.json 没有 peerDependencies')
else bad(`package.json 有 peerDependencies: ${JSON.stringify(pkg.peerDependencies)}`)
if (pkg.private === true) pass('package.json private: true')
else bad('package.json 不是 private')

const dev = pkg.devDependencies ?? {}
const names = Object.keys(dev).sort()
if (names.length === 17) pass('devDependencies 共 17 个')
else bad(`devDependencies 个数 = ${names.length}，预期 17`)
for (const name of names) {
  const want = expectedVersion(name)
  if (want === null) bad(`未知/未钉的 DSH 包名: ${name}@${dev[name]}`)
  else if (dev[name] !== want) bad(`${name} 钉 ${dev[name]}，预期 ${want}`)
  else pass(`${name} 钉 ${want}`)
}

// 2) pnpm-lock.yaml 的 libs/dsh-api importer：17 条、specifier 与解析版本
const lockLines = read('pnpm-lock.yaml').split('\n')
const start = lockLines.findIndex((l) => /^  libs\/dsh-api:/.test(l))
if (start < 0) {
  bad('pnpm-lock.yaml 没有 libs/dsh-api importer')
} else {
  let end = start + 1
  while (end < lockLines.length && !/^  [^ ]/.test(lockLines[end])) end += 1
  let section = null
  const rows = []
  for (let i = start + 1; i < end; i += 1) {
    const l = lockLines[i]
    let m
    if (/^    (devDependencies|dependencies|peerDependencies):/.test(l)) {
      section = l.trim().replace(/:$/, '')
      continue
    }
    m = l.match(/^      '?([^':]+)'?:$/)
    if (m) {
      rows.push({ section, pkg: m[1] })
      continue
    }
    m = l.match(/^        specifier: (.+)$/)
    if (m && rows.length > 0) {
      rows[rows.length - 1].specifier = m[1]
      continue
    }
    m = l.match(/^        version: (.+)$/)
    if (m && rows.length > 0) {
      rows[rows.length - 1].version = m[1]
      continue
    }
  }
  if (rows.length === 17) pass('lockfile importer 有 17 条')
  else bad(`lockfile importer 条数 = ${rows.length}，预期 17`)
  for (const row of rows) {
    const want = expectedVersion(row.pkg)
    const base = (row.version ?? '').replace(/\(.*$/, '')
    const ok = row.section === 'devDependencies' && row.specifier === want && base === want
    if (ok) pass(`lock ${row.pkg}: spec=${row.specifier} -> ${base}`)
    else bad(`lock ${row.pkg}: section=${row.section} spec=${row.specifier} version=${row.version}（预期 devDependencies/${want}/${want}）`)
  }
  const extra = names.filter((n) => !rows.some((r) => r.pkg === n))
  if (extra.length === 0) pass('package.json 的 17 个 devDependencies 全在 lockfile importer 里')
  else bad(`lockfile 缺: ${extra.join(', ')}`)
}

// 3) 实际安装：从 libs/dsh-api/node_modules 往 root node_modules 找第一个命中，版本应等于钉版
console.log('[probe-deps] 实际安装版本（libs/dsh-api/node_modules 优先，其次 root node_modules）：')
for (const name of names) {
  const want = expectedVersion(name)
  const candidates = [
    path.join(ROOT, 'libs/dsh-api/node_modules', name, 'package.json'),
    path.join(ROOT, 'node_modules', name, 'package.json'),
  ]
  const hit = candidates.find((p) => fs.existsSync(p))
  if (hit === undefined) {
    bad(`${name}: node_modules 里找不到`)
    continue
  }
  const version = JSON.parse(fs.readFileSync(hit, 'utf8')).version
  const from = hit.includes(`${path.sep}libs${path.sep}`) ? 'libs/dsh-api/node_modules' : 'root node_modules'
  if (version === want) pass(`${name}@${version} (${from})`)
  else bad(`${name}: 安装在 ${from} 的是 ${version}，钉版 ${want}`)
}

if (failed > 0) {
  console.log(`[probe-deps] FAILED (${failed})`)
  process.exit(1)
}
console.log('[probe-deps] OK')
