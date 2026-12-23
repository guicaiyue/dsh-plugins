#!/usr/bin/env node
// K3 检查：清单的漏项探测（只读 root 下的源码与清单）。
// 用法：node probe-missing.mjs <repo-root>
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(process.argv[2] ?? process.cwd())
const inv = JSON.parse(fs.readFileSync(path.join(ROOT, 'libs/dsh-api/api-inventory.json'), 'utf8'))
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')
const sourceLines = (rel) => read(rel).split('\n')

let failed = 0
const pass = (msg) => console.log(`[probe-missing] PASS  ${msg}`)
const bad = (msg) => {
  failed += 1
  console.log(`[probe-missing] FAIL  ${msg}`)
}

// --- 1) dsh-archify-projects/src/host 用 serviceOf(ctx,'<name>')（内部是 ctx.get(name) + ctx[name]） ---
// 清单只认字面 ctx.get(...)/ctx.on(...)，这一族 wrapper 全部看不到。
function collectServiceOf() {
  const out = []
  const walk = (relDir) => {
    for (const entry of fs.readdirSync(path.join(ROOT, relDir), { withFileTypes: true })) {
      const rel = `${relDir}/${entry.name}`
      if (entry.isDirectory()) {
        walk(rel)
        continue
      }
      if (!/\.(?:ts|tsx|js|mjs|cjs|jsx)$/.test(entry.name) || entry.name.endsWith('.d.ts')) continue
      if (/\.(?:test|spec)\./.test(entry.name)) continue
      const text = read(rel)
      const re = /serviceOf(?:<[\s\S]*?>)?\(\s*ctx,\s*'([A-Za-z0-9_.]+)'/g
      let m
      while ((m = re.exec(text)) !== null) {
        const line = text.slice(0, m.index).split('\n').length
        out.push({ name: m[1], file: rel, line })
      }
    }
  }
  walk('packages/dsh-archify-projects/src/host')
  return out
}
const serviceOf = collectServiceOf()
console.log(`[probe-missing] serviceOf(ctx,'…') 共 ${serviceOf.length} 处：`)
for (const s of serviceOf) console.log(`  ${s.name.padEnd(20)} ${s.file}:${s.line}`)

const perName = {}
for (const s of serviceOf) perName[s.name] = (perName[s.name] ?? 0) + 1
const wantPerName = {
  workspaceRegistry: 1,
  sessionController: 3,
  agents: 5,
  agentPresets: 2,
  sessionProjections: 2,
  agentDefaultModel: 1,
  connection: 1,
}
const countsOk =
  Object.keys(wantPerName).every((n) => perName[n] === wantPerName[n]) &&
  Object.keys(perName).length === Object.keys(wantPerName).length
if (serviceOf.length === 15 && countsOk) pass('serviceOf 账目 = 15 处 / 7 个名字（各名字次数与源码核对一致）')
else bad(`serviceOf 账目变了：total=${serviceOf.length} perName=${JSON.stringify(perName)}`)

// 清单里这些位置的 service 条目数应为 0（全漏）
const invServiceAt = new Set(inv.entries.filter((e) => e.kind === 'service').map((e) => `${e.file}:${e.line}`))
const notCaptured = serviceOf.filter((s) => !invServiceAt.has(`${s.file}:${s.line}`))
pass(`serviceOf 15 处中未被清单记录的处数 = ${notCaptured.length} 处（预期 15）`)
if (notCaptured.length !== serviceOf.length) bad('有 serviceOf 调用被清单记到了（检查结论需更新）')

// 4 个 service 名字在清单里完全没有；connection 只出现在 inject、不在 service
const serviceNames = new Set(inv.entries.filter((e) => e.kind === 'service').map((e) => e.name))
for (const name of ['workspaceRegistry', 'sessionController', 'sessionProjections', 'agentDefaultModel']) {
  if (serviceNames.has(name)) bad(`清单 service 里出现了 ${name}（漏项结论需更新）`)
  else pass(`清单 service 完全没有 ${name}`)
}
if (serviceNames.has('connection')) bad('清单 service 里出现 connection（预期只在 inject）')
else pass('connection 不在 service 里（只在 inject 出现）')
for (const name of ['agents', 'agentPresets']) {
  const invCount = inv.entries.filter((e) => e.kind === 'service' && e.name === name).length
  console.log(`  service 名字 ${name} 清单 ${invCount} 处；源码另有 serviceOf ${perName[name]} 处未记`)
}

// --- 2) dsh-horon/index.js:1206 的 scope.on('credentials/reference-updated') 被漏 ---
const horonLines = sourceLines('packages/dsh-horon/index.js')
const eventLine = horonLines.findIndex((line) => line.includes("scope.on('credentials/reference-updated'")) + 1
if (eventLine > 0) pass(`源码里有别名接收者事件 scope.on('credentials/reference-updated') @ packages/dsh-horon/index.js:${eventLine}`)
else bad('找不到 scope.on(credentials/reference-updated) —— 源码变了？')
const invEventNames = new Set(inv.entries.filter((e) => e.kind === 'event').map((e) => e.name))
if (invEventNames.has('credentials/reference-updated')) bad('清单 event 里出现了 credentials/reference-updated（漏项结论需更新）')
else pass('清单 event 没有 credentials/reference-updated（1 处漏记）')

// 对照：DSH 0.3 里这个事件是真实存在的（上游源码在的话核一下）
const credTypes = '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh-credentials/src/types.ts'
if (fs.existsSync(credTypes) && fs.readFileSync(credTypes, 'utf8').includes("'credentials/reference-updated'")) {
  pass('DSH 0.3 的 @deepseek-ai/dsh-credentials/src/types.ts 确实声明了 credentials/reference-updated')
} else {
  console.log('[probe-missing] INFO  上游 DSH 树不可用或未声明该事件，跳过对照')
}

// --- 3) serviceOf 内部是动态 ctx.get(name)，同样不可被字面扫描 ---
const ctxTsLines = sourceLines('packages/dsh-archify-projects/src/host/context.ts')
const dynamicGetLine = ctxTsLines.findIndex((line) => line.includes('ctx.get(name)')) + 1
if (dynamicGetLine > 0) pass(`动态读取 service：ctx.get(name) @ packages/dsh-archify-projects/src/host/context.ts:${dynamicGetLine}`)
else bad('找不到 ctx.get(name) 的动态读取点')

// --- 4) 其余（非 DSH）的 .get/.on/.inject 说明不是漏项 ---
console.log('[probe-missing] INFO  其余 .get/.on 调用（query/headers/child/ws 等）不是 DSH 接口；未计入漏项')

if (failed > 0) {
  console.log(`[probe-missing] FAILED (${failed})`)
  process.exit(1)
}
console.log('[probe-missing] OK')
