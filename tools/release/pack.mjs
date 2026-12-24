#!/usr/bin/env node
// 本地打包命令（`pnpm -s release:pack`）：构建 → 校验产物 → npm pack → 版本化资产 + 稳定别名。
//
// 产物（默认 `build/release/`，.gitignore 的 `*.tgz` 与 `/build/` 都忽略）：
//   - `dsh-harness-<version>.tgz`：更新安装目标（distribution 的 releases.ts 按它找版本化资产）；
//   - `dsh-harness.tgz`：稳定别名（同一文件复制，给手装/文档用）。
//
// 退出码 0 才代表 abort-free：构建失败、tarball 缺任何一项资产、或夹带源码目录都红。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { HORON_REQUIRED_ASSETS, listAssetFiles } from '../harness-manifest/assets.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const PKG_DIR = path.join(ROOT, 'packages', 'dsh-harness')

function fail(message) {
  console.error(`release:pack failed: ${message}`)
  process.exit(1)
}

const args = process.argv.slice(2)
let outDir = path.join(ROOT, 'build', 'release')
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--out') {
    const value = args[i + 1]
    if (value === undefined) fail('--out 需要一个目录参数')
    outDir = path.resolve(value)
    i += 1
  } else if (args[i].startsWith('--out=')) outDir = path.resolve(args[i].slice('--out='.length))
}
if (args.includes('--help') || args.includes('-h')) {
  console.log('用法：node tools/release/pack.mjs [--out <目录>]（默认 build/release）')
  process.exit(0)
}

const pkg = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'package.json'), 'utf8'))
const version = pkg.version
if (pkg.name !== 'dsh-harness') fail(`包名应是 dsh-harness，实际 ${String(pkg.name)}`)
if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version)) fail(`版本不是 semver：${version}`)

// 1) 构建（build.mjs 内含清单检查、tsdown 宿主/浏览器构建、模块资产拷贝与产物检查）
const build = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'harness-manifest', 'build.mjs')], {
  cwd: ROOT,
  encoding: 'utf8',
  timeout: 300000,
  maxBuffer: 64 * 1024 * 1024,
})
process.stdout.write(build.stdout ?? '')
process.stderr.write(build.stderr ?? '')
if (build.status !== 0) fail(`dsh-harness:build 退出码 ${String(build.status)}`)

// 2) 打包前产物自检：入口 + 资产（资产清单单源在 tools/harness-manifest/assets.mjs）
for (const rel of ['lib/index.js', 'dist/client.js', 'cordis.patch.yml']) {
  if (!fs.existsSync(path.join(PKG_DIR, rel))) fail(`构建产物缺失 packages/dsh-harness/${rel}`)
}
// 发布链路强制要求发布生成物（horon-src / skills）已在源码树里组装好；缺了这里就抛。
let assetFiles
try {
  assetFiles = listAssetFiles(ROOT, undefined, { requireReleaseOnly: true })
} catch (error) {
  fail(
    `${error instanceof Error ? error.message : String(error)}；先跑 node tools/harness-manifest/assemble-horon.mjs`,
  )
}
for (const file of assetFiles) {
  if (!fs.existsSync(file.target)) {
    fail(`构建产物缺模块资产 ${path.relative(ROOT, file.target)}（跑 node tools/harness-manifest/build.mjs）`)
  }
}

// 3) npm pack → 版本化文件名
fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })
const pack = spawnSync(
  'npm',
  ['pack', '--pack-destination', outDir, '--ignore-scripts=false'],
  { cwd: PKG_DIR, encoding: 'utf8', timeout: 180000, maxBuffer: 32 * 1024 * 1024 },
)
if (pack.error) fail(`npm pack 启动失败：${pack.error.message}`)
if (pack.status !== 0) fail(`npm pack 退出码 ${String(pack.status)}：${(pack.stderr ?? '').trim()}`)
const packedName = `${pkg.name}-${version}.tgz`
const packedPath = path.join(outDir, packedName)
if (!fs.existsSync(packedPath)) {
  const found = fs.readdirSync(outDir).filter((name) => name.endsWith('.tgz'))
  fail(`npm pack 没有产出 ${packedName}（实际 ${JSON.stringify(found)}）`)
}

// 4) 校验 tarball 内容：必须恰好 = package.json + cordis.patch.yml + README.md + lib/** + dist/**，
//    模块资产一个不少、也不夹带源码目录（modules/、src/、test/ 等）。
const listed = spawnSync('tar', ['-tzf', packedPath], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
if (listed.status !== 0) fail(`tar -tzf 失败：${(listed.stderr ?? '').trim()}`)
const entries = (listed.stdout ?? '')
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line !== '' && !line.endsWith('/'))
  .sort()

const walkFiles = (dir, prefix) => {
  if (!fs.existsSync(dir)) return []
  const out = []
  for (const name of fs.readdirSync(dir).sort()) {
    const abs = path.join(dir, name)
    const rel = `${prefix}/${name}`
    if (fs.statSync(abs).isDirectory()) out.push(...walkFiles(abs, rel))
    else out.push(rel)
  }
  return out
}
const expected = new Set([
  'package/package.json',
  'package/cordis.patch.yml',
  'package/README.md',
  ...walkFiles(path.join(PKG_DIR, 'lib'), 'package/lib'),
  ...walkFiles(path.join(PKG_DIR, 'dist'), 'package/dist'),
])
for (const file of assetFiles) {
  expected.add(`package/lib/modules/${file.moduleId}/assets/${file.rel}`)
}
const missing = [...expected].filter((entry) => !entries.includes(entry)).sort()
const unexpected = entries.filter((entry) => !expected.has(entry))
const forbidden = entries.filter((entry) => /^package\/(modules|src|test|\.github)\//.test(entry))
if (missing.length > 0) {
  console.error('tarball 缺这些文件（前 20 条）：')
  for (const entry of missing.slice(0, 20)) console.error(`  - ${entry}`)
  fail(`tarball 缺 ${String(missing.length)} 个预期文件（资产 ${String(assetFiles.length)} 个应有）`)
}
if (unexpected.length > 0) fail(`tarball 夹带未预期文件：${JSON.stringify(unexpected.slice(0, 10))}`)
if (forbidden.length > 0) fail(`tarball 夹带源码目录：${JSON.stringify(forbidden.slice(0, 10))}`)

// 4b) Horon 运行时关键文件必须在 tarball 里（缺一个就等于「装完不能跑 Horon」）。
const missingHoron = HORON_REQUIRED_ASSETS.filter(
  (rel) => !entries.includes(`package/lib/modules/memory/assets/${rel}`),
)
if (missingHoron.length > 0) {
  fail(`tarball 缺 Horon 运行时关键文件：${JSON.stringify(missingHoron)}（先跑 assemble-horon.mjs）`)
}

// 5) 稳定别名（同一文件复制）
const aliasPath = path.join(outDir, `${pkg.name}.tgz`)
fs.copyFileSync(packedPath, aliasPath)

const sha = spawnSync('sha256sum', [packedPath], { encoding: 'utf8' }).stdout?.trim() ?? ''
console.log(`release:pack ok: ${version}`)
console.log(`  版本化资产：${packedPath}（${entries.length} 个文件；模块资产 ${assetFiles.length} 个）`)
console.log(`  稳定别名  ：${aliasPath}`)
console.log(`  SHA-256   ：${sha}`)
