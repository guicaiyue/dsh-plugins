#!/usr/bin/env node
// CR2 检查子代理的静态核对（契约守卫源、旧包清场、全仓引用、默认关口径文字）。
// 只读；不写工作树。用法：node static-checks.mjs [worktreeRoot]
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(process.argv[2] ?? path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../../..'))
const OLD_REV = process.env.CHK_OLD_REV ?? '2e08b36'
const OLD_PACKAGE = 'packages/dsh-credentials-vaultwarden'

let failures = 0
function fail(message) {
  failures += 1
  console.error(`FAIL ${message}`)
}
function ok(label, condition, detail = '') {
  if (!condition) fail(`${label}${detail === '' ? '' : ` :: ${detail}`}`)
  else console.log(`PASS ${label}${detail === '' ? '' : ` :: ${detail}`}`)
}
function observe(message) {
  console.log(`OBSERVE ${message}`)
}
const git = (args) => execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })

// ── 旧包清场 ───────────────────────────────────────────────────────────────
const tracked = git(['ls-files', OLD_PACKAGE]).trim()
ok('git ls-files 旧包为空', tracked === '', tracked.split('\n').slice(0, 5).join(' '))
ok('磁盘上没有 packages/dsh-credentials-vaultwarden', !fs.existsSync(path.join(ROOT, OLD_PACKAGE)))
ok('packages/ 下没有旧凭证包目录', !fs.readdirSync(path.join(ROOT, 'packages')).includes('dsh-credentials-vaultwarden'), JSON.stringify(fs.readdirSync(path.join(ROOT, 'packages'))))

// ── 契约守卫 credentials 4 条不可变：value/match 未变、source 已到 modules/credentials 且行真的声明了 ──
const oldIdentifiers = JSON.parse(git(['show', `${OLD_REV}:tools/contract-guard/identifiers.json`]))
const newIdentifiers = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/contract-guard/identifiers.json'), 'utf8'))
const credImmutable = (set) => set.immutable.filter((entry) => String(entry.id).includes('credentials'))
const oldCreds = credImmutable(oldIdentifiers).sort((a, b) => a.id.localeCompare(b.id))
const newCreds = credImmutable(newIdentifiers).sort((a, b) => a.id.localeCompare(b.id))
ok('不可变 credentials 条目仍是 4 条', oldCreds.length === 4 && newCreds.length === 4, `old=${oldCreds.length} new=${newCreds.length}`)
for (let index = 0; index < oldCreds.length; index += 1) {
  const before = oldCreds[index]
  const after = newCreds[index]
  ok(`契约 ${after.id}: value/match/immutable 未变`, before.id === after.id && before.value === after.value && before.match === after.match && before.immutable === after.immutable && before.kind === after.kind)
  ok(`契约 ${after.id}: source 在 modules/credentials 下`, String(after.source.file).startsWith('modules/credentials/'), after.source.file)
  const lines = fs.readFileSync(path.join(ROOT, after.source.file), 'utf8').split('\n')
  const line = lines[after.source.line - 1] ?? ''
  ok(`契约 ${after.id}: source 行真的声明了该标识（${after.source.file}:${after.source.line}）`, new RegExp(after.match).test(line), line.trim())
}
const mutableOld = oldIdentifiers.mutable.find((entry) => entry.id === 'package.dsh-credentials-vaultwarden')
const mutableNew = newIdentifiers.mutable.find((entry) => entry.id === 'package.dsh-credentials-vaultwarden')
if (mutableNew !== undefined) {
  const line = fs.readFileSync(path.join(ROOT, mutableNew.source.file), 'utf8').split('\n')[mutableNew.source.line - 1] ?? ''
  observe(
    `可变契约 ${mutableNew.id} 保留；source 改为 ${mutableNew.source.file}:${mutableNew.source.line}（该行不含旧包名；contract-guard 记为「允许变更/来源已移动」，不失败；旧条目 source 原为 ${mutableOld?.source?.file ?? '?'}）`,
  )
}

// ── 全仓现役引用扫描（排除 docs/plan 历史）──────────────────────────────────
let refs = ''
try {
  refs = git(['grep', '-n', '--', 'dsh-credentials-vaultwarden', '.', ':!docs/plan'])
} catch (error) {
  refs = String(error.stdout ?? '')
}
const refLines = refs.split('\n').filter((line) => line.trim() !== '')
const refFiles = [...new Set(refLines.map((line) => line.split(':')[0]))].sort()
console.log(`== 旧包名残留（排除 docs/plan）：${refLines.length} 行 / ${refFiles.length} 个文件`)
for (const file of refFiles) {
  console.log(`   - ${file}`)
  const first = refLines.find((line) => line.startsWith(`${file}:`))
  if (first !== undefined) console.log(`       ${first.slice(0, 220)}`)
}
const forbiddenActive = ['package.json', 'pnpm-lock.yaml', 'tools/eslint.boundaries.config.mjs', 'tools/design/install-targets.mjs', 'tools/mobile/check-mobile-runtime.mjs', 'tools/harness-manifest/check-isolated.mjs', 'packages/dsh-harness/cordis.patch.yml', 'packages/dsh-harness/package.json']
for (const file of forbiddenActive) {
  const present = refFiles.includes(file)
  // 有些文件只把旧包名留在「已删除」的历史注释里；这里只对真正的现役配置/产物断言。
  if (file === 'tools/harness-manifest/check-isolated.mjs') {
    if (present) observe(`${file} 里还有旧包名（注释/历史说明；脚本只装 dsh-harness）`)
    continue
  }
  ok(`现役配置/产物 ${file} 不含旧包名`, !present)
}
if (refFiles.includes('tools/agent/README.md')) {
  observe('tools/agent/README.md 仍有旧包路径示例（BLOCKED.md §2 已报，tools/agent/** 归主会话）')
}
if (refFiles.includes('tools/mobile/test/check-mobile-runtime.test.mjs')) {
  observe('tools/mobile/test/check-mobile-runtime.test.mjs 的合成 fixture 还叫 dsh-credentials-vaultwarden（单测替身，不是现役引用）')
}

// ── 默认关口径：module.json description 是否也写了「必须显式 backend: vaultwarden」──
const moduleJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'modules/credentials/module.json'), 'utf8'))
if (!/backend: vaultwarden|显式/.test(moduleJson.description)) {
  observe('module.json description 仍写「配了 serverUrl/account/password 才切到 vaultwarden 后端」，没写必须显式 backend: vaultwarden（与门面/README/AGENTS 的精确口径不一致；generated modules.ts 也带这句）')
}
for (const rel of ['AGENTS.md', 'docs/dsh-0.3-compat.md']) {
  const text = fs.readFileSync(path.join(ROOT, rel), 'utf8')
  const hit = text.split('\n').find((line) => line.includes('才切') && line.includes('credentials'))
  if (hit !== undefined && !hit.includes('backend')) observe(`${rel} 的默认关口径仍是「配了 serverUrl/account/password 才切」（缺 backend 条件）`)
}
const pageSource = fs.readFileSync(path.join(ROOT, 'modules/credentials/src/client/CredentialsPage.tsx'), 'utf8')
if (pageSource.includes("stateName === 'unconfigured'") && pageSource.includes("t('unconfiguredHint')")) {
  observe('页面在 state=unconfigured 时无条件显示旧文案 unconfiguredHint（「请先在 profile 中配置 serverUrl、account、password」）；默认 local 后端下与 backendOffHint 并存，前者漏掉 backend: vaultwarden 条件')
}
const viewSource = fs.readFileSync(path.join(ROOT, 'modules/credentials/src/client/view.ts'), 'utf8')
if (viewSource.includes("value.backend === 'local'")) {
  observe('页面用 isBackendOff(value) = backend === local 判定；vaultwarden 后端的 /state 实际没有 backend 字段（见 probe-vw 的 OBSERVE），靠缺失兜住')
}

console.log(`\nstatic-checks: ${failures === 0 ? 'all PASS' : `${failures} FAIL`}${failures === 0 ? '（OBSERVE 不算失败）' : ''}`)
if (failures > 0) process.exit(1)
