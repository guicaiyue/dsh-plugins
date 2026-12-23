#!/usr/bin/env node
/**
 * ME1 检查轮 · 发布缺口探测（M3）：把模块资产放到 npm 包里的「自然位置」，看装配产物找不找得到。
 *
 * 背景（与 SH1/AR1 同一个缺口）：dsh-harness 的 files 只有 lib/dist/cordis.patch.yml/README.md，
 * 构建只编 TS 入口，不拷模块资产。BLOCKED #2/#3 已记「资产不进发布包」。本探测再走一步：
 * 就算 M3 把资产拷到最自然的位置 <pkg>/lib/modules/memory/（紧挨着 lib/modules/memory/memory.js），
 * 产物里的 path 候选仍然找不到 —— 因为打包后的 SOURCE_MODULE_DIR = HERE/../.. = <pkg>/lib，
 * 比 bundle 目录（<pkg>/lib/modules/memory）高两级；BUILT_MODULE_DIR 是「往上五级 + modules/memory」，
 * 在 npm 安装布局下落到 <profile>/modules/memory（不存在）。
 *
 * 依赖：iso-check.mjs 已构建 $CHK/iso/stage/harness-root。stage 的 memory 入口是检查方副本
 * （加了只在 CHK_ME1_TOOL_PROBE 下生效的只读探针 + 导出 moduleDirCandidates/moduleFile）；
 * 模块资产解析函数本身一个字节没改。
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const CHK = '/home/xirizhi/work/tmp/2026-12-23/chk-me1'
const STAGE = path.join(CHK, 'iso/stage/harness-root')
const BUILT = path.join(STAGE, 'packages/dsh-harness')
const SIM = path.join(CHK, 'iso/npm-sim')

const results = []
function check(label, ok, detail = '') {
  results.push({ label, ok: Boolean(ok), detail })
  console.log(`[npm-layout] ${ok ? 'PASS' : 'FAIL'} ${label}${detail === '' ? '' : ` —— ${detail}`}`)
}
function note(label, detail = '') {
  console.log(`[npm-layout] .. ${label}${detail === '' ? '' : ` —— ${detail}`}`)
}

if (!existsSync(path.join(BUILT, 'lib/modules/memory/memory.js'))) {
  console.error('[npm-layout] FAIL 找不到 iso-check 构建的 stage 产物；先跑 iso-check.mjs')
  process.exit(1)
}

rmSync(SIM, { recursive: true, force: true })
mkdirSync(path.join(SIM, 'node_modules/dsh-harness'), { recursive: true })
const PKG = path.join(SIM, 'node_modules/dsh-harness')
cpSync(path.join(BUILT, 'lib'), path.join(PKG, 'lib'), { recursive: true })
cpSync(path.join(BUILT, 'dist'), path.join(PKG, 'dist'), { recursive: true })
cpSync(path.join(BUILT, 'package.json'), path.join(PKG, 'package.json'))
cpSync(path.join(BUILT, 'cordis.patch.yml'), path.join(PKG, 'cordis.patch.yml'))
// 把模块资产放到最自然的位置：lib/modules/memory/（紧挨 memory.js）
cpSync(path.join(STAGE, 'modules/memory'), path.join(PKG, 'lib/modules/memory'), { recursive: true })

const bundle = path.join(PKG, 'lib/modules/memory/memory.js')
const bundleText = readFileSync(bundle, 'utf8')
check('打包产物里仍是原始候选公式（SOURCE=HERE/../..；BUILT=往上五级+modules/memory）',
  bundleText.includes('path.resolve(HERE, "..", "..")') && bundleText.includes('path.resolve(HERE, "..", "..", "..", "..", "..", "modules", "memory")'), '')

const mod = await import(pathToFileURL(bundle).href)
if (typeof mod.moduleDirCandidates !== 'function') {
  console.error('[npm-layout] FAIL 产物没有导出 moduleDirCandidates（检查方探针导出缺失）')
  process.exit(1)
}
const candidates = mod.moduleDirCandidates()
note('候选目录', JSON.stringify(candidates))
check('候选 1 是 <pkg>/lib（比 bundle 目录高两级，不是 lib/modules/memory）',
  candidates[0] === path.join(PKG, 'lib'), candidates[0])
check('候选 2 在 <sim>/modules/memory（npm 安装下不存在）',
  candidates[1] === path.join(SIM, 'modules/memory') && !existsSync(candidates[1]), candidates[1])

const assets = [
  'console_api.py',
  'graph.py',
  'env.example',
  'requirements.lock.txt',
  'horon.lock.json',
  'web/index.html',
  'horon-project/SKILL.md',
  'tag_plugins/记忆入库.py',
]
const copied = assets.filter((rel) => existsSync(path.join(PKG, 'lib/modules/memory', rel)))
check('资产确实已拷到 <pkg>/lib/modules/memory/（8/8）', copied.length === assets.length, `${copied.length}/${assets.length}`)

const unresolved = []
for (const rel of assets) {
  const resolved = mod.moduleFile(rel)
  if (!existsSync(resolved)) unresolved.push(rel)
}
check('但 moduleFile() 对这些资产 8/8 都解析不到（候选没覆盖 lib/modules/memory）',
  unresolved.length === assets.length,
  `unresolved=${unresolved.length}/${assets.length}`)
note('moduleFile(console_api.py) 返回', mod.moduleFile('console_api.py'))
note('资产真实位置', path.join(PKG, 'lib/modules/memory/console_api.py'))

// 另外两种直觉布局也不在候选里：
check('候选里没有 <pkg>/lib/modules/memory（紧挨 bundle 的位置）', !candidates.includes(path.join(PKG, 'lib/modules/memory')), '')
check('候选里没有 <pkg>/modules/memory（包根）', !candidates.includes(path.join(PKG, 'modules/memory')), '')

const failed = results.filter((r) => !r.ok)
console.log(`\n[npm-layout] ${failed.length === 0 ? 'ALL PASS' : `${failed.length} FAIL`}（${results.length - failed.length}/${results.length}）`)
for (const item of failed) console.log(`  FAIL ${item.label} —— ${item.detail}`)
if (failed.length > 0) process.exitCode = 1
