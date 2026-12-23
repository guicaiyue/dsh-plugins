#!/usr/bin/env node
// K3 检查：清单本身的结构/口径核对（只读 root 下的产物）。
// 用法：node probe-inventory.mjs <repo-root>
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(process.argv[2] ?? process.cwd())
const INV_FILE = path.join(ROOT, 'libs/dsh-api/api-inventory.json')
const MD_FILE = path.join(ROOT, 'libs/dsh-api/dsh-api.md')
const KINDS = ['service', 'inject', 'event', 'slot', 'page']

let failed = 0
const pass = (msg) => console.log(`[probe-inventory] PASS  ${msg}`)
const bad = (msg) => {
  failed += 1
  console.log(`[probe-inventory] FAIL  ${msg}`)
}
const eq = (desc, actual, expected) => {
  if (actual === expected) pass(`${desc} = ${JSON.stringify(actual)}`)
  else bad(`${desc}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`)
}
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')
const linesOf = (rel) => read(rel).split('\n')

const inv = JSON.parse(fs.readFileSync(INV_FILE, 'utf8'))

// 1) 顶层形状与计数
eq('schemaVersion', inv.schemaVersion, 1)
eq('generator', inv.generator, 'libs/dsh-api/scripts/inventory.mjs')
eq('roots', JSON.stringify(inv.roots), JSON.stringify(['packages', 'modules', 'libs']))
eq('skippedRoots', JSON.stringify(inv.skippedRoots), '[]')
eq('total', inv.total, 102)
eq('entries.length', inv.entries.length, 102)
eq('sum(counts)', KINDS.reduce((sum, kind) => sum + inv.counts[kind], 0), 102)
for (const kind of KINDS) eq(`counts.${kind}`, inv.counts[kind], { service: 11, inject: 33, event: 12, slot: 36, page: 10 }[kind])

// 2) 每条 file:line 真的指向这一行（含 name，或用 via 的常量名）
let lineMismatches = 0
let viaEntries = 0
for (const entry of inv.entries) {
  const abs = path.join(ROOT, entry.file)
  if (!fs.existsSync(abs)) {
    bad(`entry file missing: ${entry.file}`)
    lineMismatches += 1
    continue
  }
  const line = linesOf(entry.file)[entry.line - 1] ?? ''
  const needle = entry.via ?? entry.name
  if (!line.includes(needle)) {
    bad(`line mismatch ${entry.kind}/${entry.name} ${entry.file}:${entry.line} -> ${JSON.stringify(line.trim())}`)
    lineMismatches += 1
  }
  if (entry.via !== undefined) viaEntries += 1
}
eq('file:line 不含 name/via 的条目数', lineMismatches, 0)
eq('via 条目数', viaEntries, 7)

// 3) via 的常量确实在同文件里定义成这个名字
for (const entry of inv.entries.filter((e) => e.via !== undefined)) {
  const text = read(entry.file)
  const re = new RegExp(`(?:export\\s+)?const\\s+${entry.via}\\s*=\\s*['"]${entry.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]`)
  if (re.test(text)) pass(`via 可核实: ${entry.via}=${entry.name} @ ${entry.file}`)
  else bad(`via 常量对不上: ${entry.via}=${entry.name} @ ${entry.file}`)
}

// 4) 五种 kind 各抽 2 条，打印那一行
const picked = {
  service: ['skills', 'agents'],
  inject: ['webServer', 'remote.pluginManager'],
  event: ['agent/pre-step', 'connection/reset'],
  slot: ['conversation.hero.options', 'settings.section'],
  page: ['horon-graph', 'context-domains'],
}
console.log('[probe-inventory] 抽样 10 条（2 条/kind）：')
for (const [kind, names] of Object.entries(picked)) {
  for (const name of names) {
    const e = inv.entries.find((x) => x.kind === kind && x.name === name)
    if (e === undefined) {
      bad(`抽样条目不存在: ${kind}/${name}`)
      continue
    }
    const line = (linesOf(e.file)[e.line - 1] ?? '').trim()
    console.log(`  ${kind.padEnd(7)} ${name.padEnd(32)} ${e.file}:${e.line} | ${line.slice(0, 110)}`)
    if (!line.includes(e.via ?? e.name)) bad(`抽样行不含 name/via: ${kind}/${name}`)
  }
}

// 5) inject 的 33 条 = 15 条 ctx.inject + 18 条声明数组（9 个声明点）
const injectEntries = inv.entries.filter((e) => e.kind === 'inject')
let ctxInject = 0
const declSites = new Set()
for (const e of injectEntries) {
  const line = linesOf(e.file)[e.line - 1] ?? ''
  if (line.includes('ctx.inject')) ctxInject += 1
  else if (/inject\s*[:=]/.test(line)) declSites.add(`${e.file}:${e.line}`)
  else bad(`inject 来源既不是 ctx.inject 也不是 inject 声明: ${e.file}:${e.line} ${line.trim()}`)
}
eq('inject 条目总数', injectEntries.length, 33)
eq('inject：ctx.inject 调用条数', ctxInject, 15)
eq('inject：声明数组条目数', injectEntries.length - ctxInject, 18)
eq('inject：声明点个数', declSites.size, 9)

// 6) slot 36 / page 10 的重叠口径：10 个 page 每个由 inject+register 两处 slot 组成；
//    cockpit.page 的 slot 共 22 处（20 处来自 10 个页面注册 + cockpit 自己 2 处）
eq('slot 条目总数', inv.counts.slot, 36)
eq('page 条目总数', inv.counts.page, 10)
const cockpitSlot = inv.entries.filter((e) => e.kind === 'slot' && e.name === 'cockpit.page')
eq('slot 里 cockpit.page 的处数', cockpitSlot.length, 22)
let pageMappingBad = 0
for (const page of inv.entries.filter((e) => e.kind === 'page')) {
  const related = cockpitSlot.filter((s) => s.file === page.file && s.line <= page.line && page.line - s.line <= 8)
  console.log(`  page ${page.name.padEnd(26)} @${page.line} <- slot@[${related.map((s) => s.line + (s.via ? '/' + s.via : '')).join(', ')}]`)
  if (related.length !== 2) {
    bad(`page ${page.name} 附近的 cockpit.page slot 不是 2 处（实际 ${related.length}）`)
    pageMappingBad += 1
  }
}
if (pageMappingBad === 0) pass('10 个 page key 各自对应 2 处 cockpit.page slot（inject + register）')

// 7) 任务的验收 3 说法：11 处 service 里 3 处字面 ctx.get(…)、8 处可选调用
let literal = 0
let optional = 0
for (const e of inv.entries.filter((x) => x.kind === 'service')) {
  const line = linesOf(e.file)[e.line - 1] ?? ''
  if (/ctx\.get\(\s*'/.test(line)) literal += 1
  else if (/ctx\??\.get\?\./.test(line)) optional += 1
  else bad(`service 行既不是字面 ctx.get 也不是可选调用: ${e.file}:${e.line}`)
}
eq('service：字面 ctx.get(…)', literal, 3)
eq('service：可选调用 ctx.get?.(…)', optional, 8)

// 8) md 概览与 JSON 一致
const md = fs.readFileSync(MD_FILE, 'utf8')
if (md.includes('- 条目总数：**102**（service 11 · inject 33 · event 12 · slot 36 · page 10）')) {
  pass('dsh-api.md 概览 = 102 / 11·33·12·36·10')
} else {
  bad('dsh-api.md 概览与 JSON 不一致')
}

if (failed > 0) {
  console.log(`[probe-inventory] FAILED (${failed})`)
  process.exit(1)
}
console.log('[probe-inventory] OK')
