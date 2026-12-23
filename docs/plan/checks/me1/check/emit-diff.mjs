#!/usr/bin/env node
/**
 * ME1 检查轮 · 函数面结构对拍（旧包 8 个宿主 JS → 新模块 29 个宿主 TS）。
 *
 * 做法：把 modules/memory/src/host/*.ts 用 tsc 发射成 JS（类型错误忽略，只为拿结构），
 * 抽取旧文件与新产物里的 `function NAME(` 名单：
 *   - 旧包里除 `generatedSource`（新模块改叫 `bundledSource`）以外的每个函数名都必须还在；
 *   - 新模块新增的函数名（拆文件产生的 helper）列出来供人工过目；
 *   - 顺便打印名字数量。
 * 不做函数体逐字对拍（tsc 会把 import 前缀/分号/防御性强转改形，噪声大）；行为保真由
 * 360 条同文测试、静态字面量检查、skill 对拍与隔离 DSH 实测兜底。函数体我另做过一次
 * tsc emit 后的归一化 diff（见 CHECK.md「搬迁保真」一节，不纳入失败判定）。
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const WT = path.resolve(HERE, '../../../../..')
const CHK = '/home/xirizhi/work/tmp/2026-12-23/chk-me1'
const EMIT = path.join(CHK, 'emit')
const TSC = path.join(WT, 'node_modules', '.bin', 'tsc')

const results = []
function check(label, ok, detail = '') {
  results.push({ label, ok: Boolean(ok), detail })
  console.log(`[emit-diff] ${ok ? 'PASS' : 'FAIL'} ${label}${detail === '' ? '' : ` —— ${detail}`}`)
}
function note(label, detail = '') {
  console.log(`[emit-diff] .. ${label}${detail === '' ? '' : ` —— ${detail}`}`)
}

if (!existsSync(TSC)) {
  check('找到 tsc', false, TSC)
  process.exit(1)
}
rmSync(EMIT, { recursive: true, force: true })
const tsc = spawnSync(
  TSC,
  [
    ...readdirSync(path.join(WT, 'modules/memory/src/host')).filter((f) => f.endsWith('.ts')).map((f) => path.join('modules/memory/src/host', f)),
    '--target', 'es2022',
    '--module', 'nodenext',
    '--moduleResolution', 'nodenext',
    '--outDir', EMIT,
  ],
  { cwd: WT, encoding: 'utf8', timeout: 120_000 },
)
if (tsc.error) throw tsc.error
check('tsc 发射出 JS（允许类型错误，只看产出）', existsSync(path.join(EMIT, 'index.js')), `exit=${tsc.status}`)

function functions(text) {
  return [...new Set([...text.matchAll(/\bfunction ([A-Za-z0-9_$]+)\(/g)].map((m) => m[1]))].sort()
}
const oldFiles = ['index.js', 'harness.js', 'local.js', 'env.js', 'model-env.js', 'paths.js', 'seed.js', 'project.js']
const oldText = oldFiles.map((f) => readFileSync(path.join(WT, 'packages/dsh-horon', f), 'utf8')).join('\n')
const newFiles = readdirSync(EMIT).filter((f) => f.endsWith('.js'))
const newText = newFiles.map((f) => readFileSync(path.join(EMIT, f), 'utf8')).join('\n')
const oldNames = functions(oldText)
const newNames = functions(newText)
const onlyOld = oldNames.filter((name) => !newNames.includes(name))
const onlyNew = newNames.filter((name) => !oldNames.includes(name))

note('旧函数名数量 / 新产物函数名数量', `${oldNames.length} / ${newNames.length}`)
check('旧包函数除 generatedSource(→bundledSource) 外全部保留',
  onlyOld.length <= 1 && onlyOld.every((name) => name === 'generatedSource'),
  `onlyOld=${JSON.stringify(onlyOld)}`)
note('新模块新增函数（拆文件 helper）', onlyNew.join(', '))

const failed = results.filter((r) => !r.ok)
console.log(`\n[emit-diff] ${failed.length === 0 ? 'ALL PASS' : `${failed.length} FAIL`}（${results.length - failed.length}/${results.length}）`)
for (const item of failed) console.log(`  FAIL ${item.label} —— ${item.detail}`)
if (failed.length > 0) process.exitCode = 1
