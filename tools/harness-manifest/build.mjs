#!/usr/bin/env node
// dsh-harness 的构建入口：清单检查 → 清目录 → 宿主构建 → 浏览器构建 → 模块资产拷贝 → 产物检查。
//
// 由 packages/dsh-harness 的 build 目标调用：
//   node tools/harness-manifest/build.mjs
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { HARNESS_DIR, loadManifestsStrict, syncOutputs } from './lib.mjs'
import { copyModuleAssets, missingBuiltAssets, validateAssetManifest } from './assets.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const pkgDir = path.join(root, HARNESS_DIR)
const tsdownBin = path.join(root, 'node_modules', '.bin', 'tsdown')
const CLIENT_CHUNK_FILE = /^client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js$/

function fail(message) {
  console.error(`harness build: ${message}`)
  process.exit(1)
}

function runTsdown(configName) {
  const config = path.join(pkgDir, configName)
  if (!fs.existsSync(tsdownBin)) fail(`找不到 tsdown（${tsdownBin}）；先运行 pnpm install`)
  const result = spawnSync(tsdownBin, ['-c', config], { cwd: pkgDir, stdio: 'inherit', env: process.env })
  if (result.error) fail(`tsdown 启动失败：${result.error.message}`)
  if (result.status !== 0) fail(`tsdown ${configName} 退出码 ${String(result.status)}`)
}

// 1) 生成物必须与模块清单一致：不在这里偷偷重写（要重写跑 manifest:write）。
const check = syncOutputs(root, { check: true })
if (check.differing.length > 0) {
  for (const item of check.differing) console.error(`  - ${item.path}: ${item.reason}`)
  fail('生成物与模块清单不一致；先运行 `pnpm -s nx run dsh-harness:manifest:write`')
}
const modules = loadManifestsStrict(root)
const assetProblems = validateAssetManifest(root, modules)
if (assetProblems.length > 0) {
  console.error('harness build: 模块资产清单有问题：')
  for (const problem of assetProblems) console.error(`  - ${problem}`)
  process.exit(1)
}

// 2) 清产物目录（两份 tsdown 配置都写自己的目录，clean:false，避免互相清掉）。
fs.rmSync(path.join(pkgDir, 'lib'), { recursive: true, force: true })
fs.rmSync(path.join(pkgDir, 'dist'), { recursive: true, force: true })

// 3) 宿主构建 + 浏览器构建。
runTsdown('tsdown.host.config.mjs')
runTsdown('tsdown.client.config.mjs')

// 4) 模块资产进包：拷到 lib/modules/<id>/assets/（清单见 assets.mjs；files: ["lib"] 会带上它们）。
const assetFiles = copyModuleAssets(root)

// 5) 产物检查：宿主入口、每行宿主入口、唯一的浏览器入口、每页一个按需块、模块资产齐全。
const problems = []
const rootEntry = path.join(pkgDir, 'lib', 'index.js')
if (!fs.existsSync(rootEntry)) problems.push('缺少 lib/index.js（根行入口）')
for (const module of modules) {
  for (const row of module.hostRows) {
    const file = path.join(pkgDir, 'lib', 'modules', module.id, `${row.subpath}.js`)
    if (!fs.existsSync(file)) problems.push(`缺少宿主入口产物 lib/modules/${module.id}/${row.subpath}.js（行 ${row.id}）`)
  }
}

const distDir = path.join(pkgDir, 'dist')
const distFiles = fs.existsSync(distDir)
  ? fs.readdirSync(distDir).filter((name) => name.endsWith('.js')).sort()
  : []
if (!distFiles.includes('client.js')) problems.push('缺少 dist/client.js（唯一的浏览器入口）')
const entryText = fs.existsSync(path.join(distDir, 'client.js'))
  ? fs.readFileSync(path.join(distDir, 'client.js'), 'utf8')
  : ''
const chunkFiles = distFiles.filter((name) => name !== 'client.js')
for (const name of chunkFiles) {
  if (!CLIENT_CHUNK_FILE.test(name)) problems.push(`dist/${name} 不是 DSH 认的块名（client.<名字>.js）`)
}
for (const name of distFiles) {
  const text = fs.readFileSync(path.join(distDir, name), 'utf8')
  if (!text.startsWith('window.__ModuleLoader__.load({id:"dsh-harness"')) {
    problems.push(`dist/${name} 缺少 __ModuleLoader__.load 壳`)
  }
  const hasChunk = /chunk:"client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js"/.test(text)
  if (name === 'client.js' && hasChunk) problems.push('dist/client.js 是入口，不该带 chunk 字段')
  if (name !== 'client.js' && !hasChunk) problems.push(`dist/${name} 缺少 chunk 字段（模块表认不出块名）`)
}
for (const missing of missingBuiltAssets(root)) {
  problems.push(`缺少模块资产产物 ${missing}`)
}
// 入口里每个页面都必须有一处 require.async 引用；不能残留同步 require 的块引用。
if (entryText.includes('Promise.resolve().then(() => require("./client.')) {
  problems.push('dist/client.js 里还残留同步 require 的按需块引用（应为 require.async）')
}
const pages = modules.flatMap((module) => module.pages.map((page) => `${module.id}:${page.key}`))
const asyncRefs = [...entryText.matchAll(/require\.async\("\.\/client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js"\)/g)].length
if (asyncRefs < pages.length) {
  problems.push(`dist/client.js 只有 ${String(asyncRefs)} 处 require.async，少于页面数 ${String(pages.length)}`)
}
const reactImplMarkers = ['react.transitional.element', 'ReactCurrentDispatcher', 'REACT_ELEMENT_TYPE']
for (const name of distFiles) {
  const text = fs.readFileSync(path.join(distDir, name), 'utf8')
  for (const marker of reactImplMarkers) {
    if (text.includes(marker)) problems.push(`dist/${name} 里打进了 React 实现（命中 ${marker}）`)
  }
}

if (problems.length > 0) {
  console.error('harness build: 产物检查失败：')
  for (const problem of problems) console.error(`  - ${problem}`)
  process.exit(1)
}

console.log(
  `harness build ok: lib/index.js + ${String(modules.flatMap((m) => m.hostRows).length)} 个模块行入口；`
    + `dist 入口 client.js + 块 ${chunkFiles.join(', ') || '（无）'}；页面 ${String(pages.length)} 个，require.async ${String(asyncRefs)} 处`,
)
console.log(`harness build ok: 模块资产 ${String(assetFiles.length)} 个文件 → lib/modules/<id>/assets/`)
