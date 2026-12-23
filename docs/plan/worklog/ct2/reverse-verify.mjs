#!/usr/bin/env node
// CT2 反向验证：把三处实现故意改坏 → 对应用例变红；还原 → 全绿。
//
// 规矩：只动本任务允许改的文件（`modules/context-domains/**`），每次改坏后立刻用
// `git checkout -- <文件>` 还原，并在最后复核 `git status --porcelain` 为空。
// 输出直接写进 docs/plan/worklog/ct2/reverse-verify.out（本脚本的 stdout 就是那份证据）。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')

function run(label, command, args) {
  const result = spawnSync(command, args, { cwd: REPO, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  const summary = output
    .split('\n')
    .filter((line) => /^(ℹ (tests|pass|fail)|✖|AssertionError|manifest:|nx run|.*✖ )/.test(line.trim()))
    .slice(0, 12)
  console.log(`\n$ ${label}`)
  for (const line of summary) console.log(`    ${line.trim()}`)
  console.log(`    -> exit ${result.status ?? -1}`)
  return result.status ?? -1
}

function status() {
  const result = spawnSync('git', ['status', '--porcelain'], { cwd: REPO, encoding: 'utf8' })
  return (result.stdout ?? '').trim()
}

function patch(file, from, to) {
  const full = path.join(REPO, file)
  const before = fs.readFileSync(full, 'utf8')
  if (!before.includes(from)) throw new Error(`${file} 里找不到要改坏的片段：${from.slice(0, 60)}`)
  fs.writeFileSync(full, before.replace(from, to))
}

function restore(file) {
  const result = spawnSync('git', ['checkout', '--', file], { cwd: REPO, encoding: 'utf8' })
  if ((result.status ?? -1) !== 0) throw new Error(`还原 ${file} 失败：${result.stderr ?? ''}`)
}

const build = () => run('pnpm -s nx run dsh-harness:build --skip-nx-cache', 'pnpm', ['-s', 'nx', 'run', 'dsh-harness:build', '--skip-nx-cache'])
const moduleTests = () => run('node --test modules/context-domains/test', 'node', ['--test', 'modules/context-domains/test'])

console.log('CT2 反向验证（红 → 绿）')
console.log(`仓库 ${REPO}`)
console.log(`起始 git status：${status() === '' ? '（干净）' : JSON.stringify(status())}`)

// ── 0. 起点：全绿 ─────────────────────────────────────────────────────────
build()
const startCode = moduleTests()
if (startCode !== 0) {
  console.log('\n!! 起点就不是绿的，反向验证无意义，停在这里')
  process.exit(1)
}

// ── R1：页面根标记改坏（页面块 + 页面渲染） ────────────────────────────────
console.log('\n===== R1：SkillsPage 的 data-harness-page 改坏（context-domains:context-domains → context-domains:broken）')
patch('modules/context-domains/src/client/SkillsPage.tsx', 'data-harness-page="context-domains:context-domains"', 'data-harness-page="context-domains:broken"')
build()
const r1Client = run('node --test …/context-domains.client.test.mjs（改坏后）', 'node', ['--test', 'modules/context-domains/test/context-domains.client.test.mjs'])
const r1Pages = run('node --test …/context-domains.pages.test.mjs（改坏后）', 'node', ['--test', 'modules/context-domains/test/context-domains.pages.test.mjs'])
console.log(`    R1 结论：client=${r1Client === 0 ? '绿（不该）' : '红 ✓'} pages=${r1Pages === 0 ? '绿（不该）' : '红 ✓'}`)
restore('modules/context-domains/src/client/SkillsPage.tsx')
build()
const r1Back = run('node --test …（还原后）', 'node', ['--test', 'modules/context-domains/test/context-domains.client.test.mjs', 'modules/context-domains/test/context-domains.pages.test.mjs'])
console.log(`    R1 还原后：${r1Back === 0 ? '绿 ✓' : '仍然红 ✗'}`)

// ── R2：module.json 的页 key 改错且不重生成（清单生成物 / 清单契约） ─────────
console.log('\n===== R2：module.json 的页 key 改错（context-domains → context-domains-typo，不跑 manifest:write）')
patch('modules/context-domains/module.json', '"key": "context-domains",', '"key": "context-domains-typo",')
const r2Check = run('pnpm -s nx run dsh-harness:manifest:check（改坏后）', 'pnpm', ['-s', 'nx', 'run', 'dsh-harness:manifest:check'])
const r2Module = run('node --test …/context-domains.module.test.mjs（改坏后）', 'node', ['--test', 'modules/context-domains/test/context-domains.module.test.mjs'])
console.log(`    R2 结论：manifest:check=${r2Check === 0 ? '绿（不该）' : '红 ✓'} module=${r2Module === 0 ? '绿（不该）' : '红 ✓'}`)
restore('modules/context-domains/module.json')
const r2CheckBack = run('pnpm -s nx run dsh-harness:manifest:check（还原后）', 'pnpm', ['-s', 'nx', 'run', 'dsh-harness:manifest:check'])
const r2ModuleBack = run('node --test …/context-domains.module.test.mjs（还原后）', 'node', ['--test', 'modules/context-domains/test/context-domains.module.test.mjs'])
console.log(`    R2 还原后：manifest:check=${r2CheckBack === 0 ? '绿 ✓' : '仍然红 ✗'} module=${r2ModuleBack === 0 ? '绿 ✓' : '仍然红 ✗'}`)

// ── R3：样式标签的标记改坏（入口安装） ─────────────────────────────────────
console.log('\n===== R3：styles.ts 的 STYLE_TAG 改坏（context-domains/plugin.css → context-domains/other.css）')
patch('modules/context-domains/src/client/styles.ts', "export const STYLE_TAG = \"context-domains/plugin.css\"", "export const STYLE_TAG = \"context-domains/other.css\"")
build()
const r3Entry = run('node --test …/context-domains.entry.test.mjs（改坏后）', 'node', ['--test', 'modules/context-domains/test/context-domains.entry.test.mjs'])
console.log(`    R3 结论：entry=${r3Entry === 0 ? '绿（不该）' : '红 ✓'}`)
restore('modules/context-domains/src/client/styles.ts')
build()
const r3Back = run('node --test …/context-domains.entry.test.mjs（还原后）', 'node', ['--test', 'modules/context-domains/test/context-domains.entry.test.mjs'])
console.log(`    R3 还原后：${r3Back === 0 ? '绿 ✓' : '仍然红 ✗'}`)

// ── 收尾：全套绿 + 工作树干净 ──────────────────────────────────────────────
console.log('\n===== 收尾')
const finalCode = moduleTests()
const harnessVerify = run('pnpm -s nx run dsh-harness:verify --skip-nx-cache', 'pnpm', ['-s', 'nx', 'run', 'dsh-harness:verify', '--skip-nx-cache'])
// 工作日志目录（本脚本自己写出的证据）不计入「改坏后是否还原干净」的判定；
// 它由下一次提交收进仓库，断言只盯源码/清单/测试这些被改坏的地方有没有还原。
const afterAll = status().split('\n').filter((line) => line !== '')
const after = afterAll.filter((line) => !line.includes('docs/plan/worklog/ct2/')).join('\n')
console.log(`    git status --porcelain（不看 docs/plan/worklog/ct2/）：${after === '' ? '（干净）' : JSON.stringify(after)}`)
console.log(`    git status --porcelain（全部）：${JSON.stringify(afterAll)}`)
const ok = startCode === 0 && r1Client !== 0 && r1Pages !== 0 && r1Back === 0 && r2Check !== 0 && r2Module !== 0 && r2CheckBack === 0 && r2ModuleBack === 0 && r3Entry !== 0 && r3Back === 0 && finalCode === 0 && harnessVerify === 0 && after === ''
console.log(`\n== 反向验证结论：${ok ? '通过（三处改坏各自变红，还原全绿，工作树干净）' : '不通过（看上面哪一步没红/没绿）'}`)
process.exit(ok ? 0 : 1)
