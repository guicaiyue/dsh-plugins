#!/usr/bin/env node
// npm 安装布局探针：把 `release:pack` 产出的 tarball 解到临时 `node_modules/dsh-harness/`，
// 从**安装形态**（没有仓库源码树）跑宿主入口与模块资产解析。
//
// 验什么（ME1 的 npm-layout-probe 缺口，R1 修掉）：
//   1. tarball 里有全部模块资产（清单 = tools/harness-manifest/assets.mjs）且没有夹带源码目录；
//   2. memory 的 8 项资产 + locale 全部解析到 `node_modules/dsh-harness/lib/modules/memory/assets/`；
//   3. archify 的 `resolveBundledSkillRoot()` 非 null、`resolveArchifySkillDir(null)` 指到安装包内
//      skills/archify（两个 preset 的 skill 来源）；
//   4. shell 的 `dsh-design` SKILL.md 从安装包内可读（resolveSkillFile 非 null）；
//   5. credentials 与其它模块宿主入口在安装布局下照常可加载、导出面不变（不依赖任何资产）。
//
// 用法：
//   node tools/release/npm-layout-probe.mjs [--tgz <tarball>] [--keep]
//   默认取 build/release/dsh-harness-<version>.tgz（先跑 `pnpm -s release:pack`）。
//
// 隔离：临时目录用 `os.tmpdir()` 下的 mkdtemp；子进程 HOME 钉在临时目录、DSH_HOME/DSH_PROFILE_DIR
// 清空，不读 `~/.dsh` / `~/.horon`。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { HORON_REQUIRED_ASSETS, listAssetFiles, MODULE_ASSETS } from '../harness-manifest/assets.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const args = process.argv.slice(2)
const keep = args.includes('--keep')
let tgzArg = null
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--tgz') {
    tgzArg = args[i + 1] ?? null
    i += 1
  } else if (args[i].startsWith('--tgz=')) tgzArg = args[i].slice('--tgz='.length)
}
if (args.includes('--help') || args.includes('-h')) {
  console.log('用法：node tools/release/npm-layout-probe.mjs [--tgz <tarball>] [--keep]')
  process.exit(0)
}

const pkgPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'packages', 'dsh-harness', 'package.json'), 'utf8'))
const version = pkgPkg.version
const tgz = path.resolve(tgzArg ?? path.join(ROOT, 'build', 'release', `dsh-harness-${version}.tgz`))
if (!fs.existsSync(tgz)) {
  console.error(`npm-layout-probe: 找不到 tarball ${tgz}；先跑 pnpm -s release:pack`)
  process.exit(2)
}

const failures = []
let passCount = 0
function check(label, condition, detail = '') {
  if (condition) {
    passCount += 1
    console.log(`  PASS ${label}${detail === '' ? '' : ` —— ${detail}`}`)
  } else {
    failures.push(label)
    console.log(`  FAIL ${label}${detail === '' ? '' : ` —— ${detail}`}`)
  }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-harness-npm-layout-'))
const installed = path.join(tmp, 'node_modules', 'dsh-harness')
const fakeHome = path.join(tmp, 'home')
let exitCode = 0
try {
  // 0) 解包到 node_modules/dsh-harness
  const extractDir = path.join(tmp, 'extract')
  fs.mkdirSync(extractDir, { recursive: true })
  fs.mkdirSync(fakeHome, { recursive: true })
  const untar = spawnSync('tar', ['-xzf', tgz, '-C', extractDir], { encoding: 'utf8' })
  if (untar.status !== 0) throw new Error(`tar 解包失败：${(untar.stderr ?? '').trim()}`)
  fs.mkdirSync(path.dirname(installed), { recursive: true })
  fs.renameSync(path.join(extractDir, 'package'), installed)
  console.log(`解包：${path.relative(ROOT, tgz)} → ${path.join(tmp, 'node_modules', 'dsh-harness')}`)
  check('解包目录有 lib/index.js 与 dist/client.js', fs.existsSync(path.join(installed, 'lib/index.js')) && fs.existsSync(path.join(installed, 'dist/client.js')))

  // 1) tarball 资产清单（解出来的树里逐项核对）+ 不含源码树
  const assetFiles = listAssetFiles(ROOT, undefined, { requireReleaseOnly: true })
  const missingAssets = assetFiles
    .map((file) => `lib/modules/${file.moduleId}/assets/${file.rel}`)
    .filter((rel) => !fs.existsSync(path.join(installed, ...rel.split('/'))))
  check(
    `安装包里 ${assetFiles.length} 个模块资产文件一个不少`,
    missingAssets.length === 0,
    missingAssets.length === 0 ? '' : JSON.stringify(missingAssets.slice(0, 6)),
  )
  check(
    '安装包里没有仓库源码树（modules/ 不在 tarball）',
    !fs.existsSync(path.join(installed, 'modules')) && !fs.existsSync(path.join(installed, 'src')),
  )

  // 2) 从安装包 import 宿主入口，核对解析结果（子进程：清环境、cwd 在临时目录）
  const memoryRels = MODULE_ASSETS.memory
  const horonRequired = HORON_REQUIRED_ASSETS
  const child = path.join(tmp, 'probe-imports.mjs')
  fs.writeFileSync(
    child,
    `import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const pkg = process.argv[2]
const memoryRels = JSON.parse(process.argv[3])
const horonRequired = JSON.parse(process.argv[4])
const results = []
const record = (name, ok, detail) => results.push({ name, ok: Boolean(ok), detail: String(detail ?? '') })
const importEntry = (rel) => import(pathToFileURL(path.join(pkg, ...rel.split('/'))).href)
const inside = (p) => path.resolve(p).startsWith(path.resolve(pkg) + path.sep)

try {
  const memory = await importEntry('lib/modules/memory/memory.js')
  const memoryRoot = path.join(pkg, 'lib/modules/memory/assets')
  for (const rel of memoryRels) {
    const resolved = memory.moduleFile(rel)
    const expected = path.join(memoryRoot, ...rel.split('/'))
    record('memory ' + rel, resolved === expected && inside(resolved) && existsSync(resolved), resolved)
  }
  const dirs = memory.moduleDirCandidates()
  record('memory 安装包候选（第 3 个）', dirs.length === 3 && dirs[2] === memoryRoot, JSON.stringify(dirs))
  record('memory bundledSourceAvailable() 为真', memory.bundledSourceAvailable() === true, String(memory.bundledSourceAvailable()))
  for (const rel of horonRequired) {
    const resolved = memory.moduleFile(rel)
    const expected = path.join(memoryRoot, ...rel.split('/'))
    record('horon 关键文件 ' + rel, resolved === expected && inside(resolved) && existsSync(resolved), resolved)
  }

  const archify = await importEntry('lib/modules/archify/archify.js')
  const skillRoot = archify.resolveBundledSkillRoot()
  const expectedRoot = path.join(pkg, 'lib/modules/archify/assets/skills')
  record('archify resolveBundledSkillRoot()', skillRoot === expectedRoot && existsSync(path.join(expectedRoot, 'archify/SKILL.md')), String(skillRoot))
  const skillDir = await archify.resolveArchifySkillDir(null)
  record('archify resolveArchifySkillDir(null)', skillDir === path.join(expectedRoot, 'archify') && existsSync(path.join(skillDir, 'SKILL.md')), String(skillDir))
  record('archify skill 可读（SKILL.md 非空）', skillDir !== null && readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8').length > 200)

  const shell = await importEntry('lib/modules/shell/shell.js')
  const skillFile = shell.resolveSkillFile()
  const expectedSkillFile = path.join(pkg, 'lib/modules/shell/assets/skills/dsh-design/SKILL.md')
  record('shell resolveSkillFile()', skillFile === expectedSkillFile && existsSync(skillFile), String(skillFile))
  record('shell dsh-design skill 可读', skillFile !== null && readFileSync(skillFile, 'utf8').includes('dsh-design'))

  // credentials 不受影响：无磁盘资产，入口从安装包加载、导出面不变
  const credentials = await importEntry('lib/modules/credentials/credentials.js')
  record('credentials 宿主入口加载（name/apply/Config/DEFAULT_BACKEND 不变）', credentials.name === 'harness-credentials' && typeof credentials.apply === 'function' && credentials.DEFAULT_BACKEND === 'local' && credentials.Config !== undefined, String(credentials.name))

  // 其它模块入口在安装布局下也照常加载（只 import，不 attach 到 cordis）
  for (const rel of ['lib/modules/context-domains/context.js', 'lib/modules/distribution/distribution.js', 'lib/modules/shell/leftpanel.js']) {
    const mod = await importEntry(rel)
    record(rel + ' 可加载', typeof mod.name === 'string' && mod.name.length > 0, String(mod.name))
  }
} catch (error) {
  record('安装布局下 import 宿主入口', false, error && error.stack ? error.stack : String(error))
}
process.stdout.write(JSON.stringify(results))
`,
  )
  const env = { ...process.env, HOME: fakeHome, DSH_HOME: '', DSH_PROFILE_DIR: '' }
  delete env.DSH_MODULE_ROOT
  delete env.DSH_ENTRY
  delete env.DSH_BIN
  const probe = spawnSync(process.execPath, [child, installed, JSON.stringify(memoryRels), JSON.stringify(horonRequired)], {
    cwd: tmp,
    env,
    encoding: 'utf8',
    timeout: 120000,
    maxBuffer: 16 * 1024 * 1024,
  })
  if (probe.status !== 0) throw new Error(`探针子进程退出码 ${String(probe.status)}：${(probe.stderr ?? '').trim()}`)
  let results = []
  try {
    results = JSON.parse(probe.stdout)
  } catch {
    throw new Error(`探针子进程输出不是 JSON：${(probe.stdout ?? '').slice(0, 400)}`)
  }
  check('探针子进程跑完了全部检查', results.length > 0)
  for (const result of results) check(result.name, result.ok, result.detail)
  const failed = results.filter((result) => !result.ok)
  if (failed.length > 0) exitCode = 1
} catch (error) {
  console.error(`npm-layout-probe 异常：${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  exitCode = 1
} finally {
  if (!keep) fs.rmSync(tmp, { recursive: true, force: true })
  else console.log(`临时目录保留：${tmp}`)
}

console.log(`\n结果：${passCount} PASS / ${failures.length} FAIL`)
if (failures.length > 0) {
  for (const failure of failures) console.error(`  - ${failure}`)
  exitCode = 1
}
if (exitCode === 0) console.log('npm 安装布局探针通过')
process.exit(exitCode)
