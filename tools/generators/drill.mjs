#!/usr/bin/env node
// 演练脚本：证明「生成 → 过闸 → 再生成 → 再删」这条链是真的通。
//
//   node tools/generators/drill.mjs            # 在本工作树里演练 add-module → add-page → remove-module
//   node tools/generators/drill.mjs --reverse  # 反向验证：删掉生成的测试，基线棘轮必须红（在临时副本里做）
//
// 默认模式会真的建出 modules/probe、跑门禁、再删掉它；只动 modules/probe 与装配产物，
// 收尾要求 `git status --porcelain` 里没有 modules/probe（装配产物回到原样）。
//
// `--reverse` 为什么在副本里做：`pnpm agent:verify` 的「每包测试数只许长不许退」只覆盖
// tools/baseline/verify-baseline.json 里登记过的包（现在是八个旧包）。新模块的测试要进棘轮，
// 必须先由基线主人（K1 / 主会话）重录基线；那一步不在 K8 地界。所以反向验证在 /tmp 的副本里
// 把 `mod-probe` 补进基线，模拟「重录之后」的状态，再删测试看它红。
import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const DRILL_ID = 'probe'
const DRILL_PAGE = 'probe-page'
const BASELINE_REL = 'tools/baseline/verify-baseline.json'
/** 反向验证删掉的生成测试（2 条用例）。 */
const REVERSE_DELETED_TEST = 'modules/probe/test/probe.host.test.mjs'
/** 演练前后必须逐字节回到原值的生成物（三份装配产物 + 接口清单两份）。 */
const SNAPSHOT_FILES = [
  'packages/dsh-harness/cordis.patch.yml',
  'packages/dsh-harness/package.json',
  'packages/dsh-harness/src/generated/modules.ts',
  'libs/dsh-api/api-inventory.json',
  'libs/dsh-api/dsh-api.md',
]

const args = new Set(process.argv.slice(2))
const options = {
  reverse: args.has('--reverse'),
  keep: args.has('--keep'),
  skipVerify: args.has('--skip-verify'),
}

const steps = []
let failed = null

function record(name, status, detail) {
  steps.push({ name, status, detail })
  const mark = status === 'ok' ? '✔' : status === 'skip' ? '…' : '✘'
  console.log(`${mark} ${name}${detail ? ` — ${detail}` : ''}`)
  if (status === 'fail') failed = name
}

/** 去掉 ANSI 颜色（本机 FORCE_COLOR 生效时 node/nx 都会上色，解析前先清掉）。 */
function stripAnsi(text) {
  return String(text ?? '').replace(/\u001b\[[0-9;]*m/g, '')
}

/** 跑一条命令；expect 是期望的退出码（默认 0）。返回合并输出。 */
function run(name, command, commandArgs, { cwd = ROOT, expect = 0, quiet = false, env = process.env } = {}) {
  if (failed !== null) return { status: -1, output: '' }
  const result = spawnSync(command, commandArgs, { cwd, encoding: 'utf8', env })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  const status = result.error ? -1 : (result.status ?? -1)
  const ok = status === expect
  record(name, ok ? 'ok' : 'fail', `exit=${status}（期望 ${expect}）`)
  if (!ok || (!quiet && output.trim() !== '')) {
    if (!quiet) console.log(indent(tail(output, ok ? 6 : 40)))
  }
  return { status, output }
}

function pnpm(name, commandArgs, runOptions = {}) {
  return run(name, 'pnpm', commandArgs, runOptions)
}

function indent(text) {
  return text
    .split('\n')
    .map((line) => `    ${line}`)
    .join('\n')
}

function tail(text, lines) {
  const all = stripAnsi(text)
    .trimEnd()
    .split(/\r?\n/)
  return all.slice(Math.max(0, all.length - lines)).join('\n')
}

function gitStatus() {
  const result = spawnSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' })
  return (result.stdout ?? '').trim()
}

/** 生成物的 sha256 快照（演练前后比一遍，证明删除后逐字节还原）。 */
function snapshotFiles(cwd = ROOT) {
  const snapshot = new Map()
  for (const rel of SNAPSHOT_FILES) {
    const file = path.join(cwd, rel)
    snapshot.set(rel, fs.existsSync(file) ? crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') : null)
  }
  return snapshot
}

/** 对比两份快照，返回变了/缺了的文件；also 供演练收尾打印。 */
function diffSnapshots(before, after) {
  const changed = []
  for (const rel of SNAPSHOT_FILES) {
    if (before.get(rel) !== after.get(rel)) changed.push(rel)
  }
  return changed
}

/** 把工作树的已跟踪文件 + 未跟踪但不被忽略的文件搬到副本里（不含 node_modules / .git / 产物）。 */
function exportTree(target) {
  const list = spawnSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'buffer', maxBuffer: 256 * 1024 * 1024 })
  const untracked = spawnSync('git', ['ls-files', '-z', '--others', '--exclude-standard'], {
    cwd: ROOT,
    encoding: 'buffer',
    maxBuffer: 64 * 1024 * 1024,
  })
  const buffer = Buffer.concat([list.stdout, untracked.stdout])
  // maxBuffer 必须放开：整棵树打包后是几十 MB，spawnSync 默认 1MB 会 ENOBUFS。
  const tar = spawnSync('tar', ['--null', '-T', '-', '-cf', '-'], {
    cwd: ROOT,
    input: buffer,
    maxBuffer: 512 * 1024 * 1024,
  })
  if (tar.error || tar.status !== 0) {
    throw new Error(`tar 打包失败：${tar.error?.message ?? String(tar.stderr)}`)
  }
  const untar = spawnSync('tar', ['xf', '-', '-C', target], {
    input: tar.stdout,
    maxBuffer: 64 * 1024 * 1024,
  })
  if (untar.error || untar.status !== 0) {
    throw new Error(`tar 解包失败：${untar.error?.message ?? String(untar.stderr)}`)
  }
}

/** 本机 pnpm store 路径（副本离线安装要用它；只读，不往里写新东西）。 */
/** 副本根（/tmp 或系统 tmp；$HOME 下一律不落，避免 horon 隔离测试扫 home 假红）。 */
function pnpmStorePath() {
  const result = spawnSync('pnpm', ['store', 'path'], { cwd: ROOT, encoding: 'utf8' })
  const lines = String(result.stdout ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('/'))
  if (lines.length === 0) throw new Error('读不到 pnpm store path（pnpm store path 没有输出绝对路径）')
  return lines[lines.length - 1]
}

/** 把 `mod-probe` 补进副本的测试数基线（模拟基线主人重录之后的状态）。 */
function patchBaseline(copyRoot, tests) {
  const file = path.join(copyRoot, BASELINE_REL)
  const baseline = JSON.parse(fs.readFileSync(file, 'utf8'))
  baseline.expectedPerPackage = { ...baseline.expectedPerPackage, 'mod-probe': tests }
  if (baseline.expectedBaseline) {
    baseline.expectedBaseline.tests = (baseline.expectedBaseline.tests ?? 0) + tests
    baseline.expectedBaseline.passed = (baseline.expectedBaseline.passed ?? 0) + tests
  }
  fs.writeFileSync(file, `${JSON.stringify(baseline, null, 2)}\n`)
  return baseline.expectedBaseline?.tests ?? null
}

function parseTests(output) {
  const match = /ℹ tests (\d+)/.exec(stripAnsi(output))
  return match ? Number(match[1]) : null
}

// ── 默认演练：在这棵工作树里生成 → 过闸 → 加页面 → 过闸 → 删掉 → 过闸 ──────────────
function drillInPlace() {
  const moduleDir = path.join(ROOT, 'modules', DRILL_ID)
  if (fs.existsSync(moduleDir)) {
    throw new Error(`modules/${DRILL_ID} 已存在；演练会覆盖它，先手工清掉再跑`)
  }

  pnpm('add-module --dry-run', ['-s', 'nx', 'g', 'tools:add-module', DRILL_ID, '--dry-run'], { quiet: true })
  record(
    'dry-run 不落盘',
    fs.existsSync(moduleDir) ? 'fail' : 'ok',
    fs.existsSync(moduleDir) ? `modules/${DRILL_ID} 被 dry-run 建出来了` : `modules/${DRILL_ID} 仍不存在`,
  )

  const before = snapshotFiles()

  pnpm('add-module', ['-s', 'nx', 'g', 'tools:add-module', DRILL_ID], { quiet: true })
  pnpm('manifest:check', ['-s', 'nx', 'run', 'dsh-harness:manifest:check'], { quiet: true })
  pnpm(`mod-${DRILL_ID}:verify`, ['-s', 'nx', 'run', `mod-${DRILL_ID}:verify`, '--outputStyle=static'], { quiet: true })
  pnpm('dsh-harness:build', ['-s', 'nx', 'run', 'dsh-harness:build', '--outputStyle=static'], { quiet: true })
  pnpm('dsh-harness:test', ['-s', 'nx', 'run', 'dsh-harness:test', '--outputStyle=static'], { quiet: true })
  pnpm('dsh-api:verify', ['-s', 'nx', 'run', 'dsh-api:verify', '--outputStyle=static'], { quiet: true })
  if (!options.skipVerify) pnpm('agent:verify（模块后）', ['agent:verify'], { quiet: true })

  pnpm(`add-page ${DRILL_PAGE}`, ['-s', 'nx', 'g', 'tools:add-page', DRILL_ID, DRILL_PAGE], { quiet: true })
  pnpm('manifest:check（加页面后）', ['-s', 'nx', 'run', 'dsh-harness:manifest:check'], { quiet: true })
  pnpm('dsh-harness:build（加页面后）', ['-s', 'nx', 'run', 'dsh-harness:build', '--outputStyle=static'], { quiet: true })
  pnpm('dsh-harness:test（加页面后）', ['-s', 'nx', 'run', 'dsh-harness:test', '--outputStyle=static'], { quiet: true })
  pnpm('dsh-api:verify（加页面后）', ['-s', 'nx', 'run', 'dsh-api:verify', '--outputStyle=static'], { quiet: true })
  if (!options.skipVerify) pnpm('agent:verify（加页面后）', ['agent:verify'], { quiet: true })

  pnpm('remove-module', ['-s', 'nx', 'g', 'tools:remove-module', DRILL_ID], { quiet: true })
  pnpm('manifest:check（删除后）', ['-s', 'nx', 'run', 'dsh-harness:manifest:check'], { quiet: true })
  pnpm('dsh-harness:build（删除后）', ['-s', 'nx', 'run', 'dsh-harness:build', '--outputStyle=static'], { quiet: true })
  pnpm('dsh-harness:test（删除后）', ['-s', 'nx', 'run', 'dsh-harness:test', '--outputStyle=static'], { quiet: true })
  pnpm('dsh-api:verify（删除后）', ['-s', 'nx', 'run', 'dsh-api:verify', '--outputStyle=static'], { quiet: true })
  if (!options.skipVerify) pnpm('agent:verify（删除后）', ['agent:verify'], { quiet: true })

  record(
    '演练后仓库回到干净状态',
    fs.existsSync(moduleDir) ? 'fail' : 'ok',
    fs.existsSync(moduleDir) ? `modules/${DRILL_ID} 还在` : 'modules/probe 已删除',
  )
  const changed = diffSnapshots(before, snapshotFiles())
  record(
    '三份装配产物 + 接口清单逐字节回到原值',
    changed.length === 0 ? 'ok' : 'fail',
    changed.length === 0 ? `${SNAPSHOT_FILES.length} 个文件 sha256 与演练前相同` : `变了：${changed.join(', ')}`,
  )
}

/** 失败兜底：把演练模块删掉、装配产物恢复，别把工作树留在半成品状态。 */
function cleanupInPlace() {
  const moduleDir = path.join(ROOT, 'modules', DRILL_ID)
  if (!fs.existsSync(moduleDir)) return
  console.log('\n[drill] 收尾：删掉 drills 产物并恢复装配产物')
  spawnSync('rm', ['-rf', moduleDir], { cwd: ROOT })
  spawnSync(process.execPath, [path.join(ROOT, 'tools/harness-manifest/generate.mjs')], { cwd: ROOT, stdio: 'inherit' })
}

// ── 反向验证：删掉生成的测试，基线棘轮必须红（副本 + 补进基线）────────────────────
function drillReverse() {
  // 副本自己一份 nx 缓存与 daemon：别和主工作树抢。
  const copyEnv = { ...process.env, NX_DAEMON: 'false' }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  // 副本必须落在 /tmp：落在 $HOME 下会被记忆模块（原 dsh-horon）的隔离测试（扫 home）假红，见 docs/plan/checks/k8/CHECK.md。
  const baseTmp = os.tmpdir().startsWith(os.homedir()) ? '/tmp' : os.tmpdir()
  const copyRoot = path.join(baseTmp, `k8-reverse-${stamp}`)
  fs.mkdirSync(copyRoot, { recursive: true })
  try {
    console.log(`\n[drill] 临时副本：${copyRoot}`)
    exportTree(copyRoot)
    record('导出工作树到副本', 'ok', `${copyRoot}（已跟踪 + 未跟踪，不含 node_modules/.git）`)

    // 副本在 /tmp：pnpm 默认 store 在 ~ 下、跨文件系统不能硬链接，会退回 /tmp 的空 store 然后离线装不上。
    // 所以显式指回本机 store + copy 导入（只读 store，不写它）。
    const storeDir = pnpmStorePath()
    run(
      '副本 pnpm install',
      'pnpm',
      ['install', '--frozen-lockfile', '--offline', '--store-dir', storeDir, '--config.package-import-method=copy'],
      { cwd: copyRoot, quiet: true, env: copyEnv },
    )
    run('副本 add-module probe', 'pnpm', ['-s', 'nx', 'g', 'tools:add-module', DRILL_ID], { cwd: copyRoot, quiet: true, env: copyEnv })

    const counted = run('数生成模块的测试', 'node', ['--test', `modules/${DRILL_ID}/test`], { cwd: copyRoot, quiet: true, env: copyEnv })
    const tests = parseTests(counted.output)
    if (tests === null || tests === 0) {
      record('数生成模块的测试', 'fail', '没解析到 `ℹ tests N`')
      return
    }
    record('数生成模块的测试', 'ok', `${tests} 条`)

    const total = patchBaseline(copyRoot, tests)
    record('副本里把 mod-probe 补进基线', 'ok', `expectedPerPackage['mod-probe']=${tests}，合计期望 ${String(total)}`)

    run('agent:verify（生成测试还在 → 绿）', 'node', ['tools/agent/cli.mjs', 'verify'], { cwd: copyRoot, quiet: true, env: copyEnv })

    const deletedFile = path.join(copyRoot, REVERSE_DELETED_TEST)
    const backup = fs.readFileSync(deletedFile)
    fs.rmSync(deletedFile)
    console.log(`\n[drill] 已删掉 ${REVERSE_DELETED_TEST}（2 条用例）`)
    const red = run('agent:verify（删掉生成的测试 → 必须红）', 'node', ['tools/agent/cli.mjs', 'verify'], {
      cwd: copyRoot,
      expect: 1,
      quiet: true,
      env: copyEnv,
    })
    const redLines = stripAnsi(red.output)
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => /baseline-regression|verify-empty|未通过|✖|^FAIL/.test(line))
    if (redLines.length > 0) console.log(indent(redLines.slice(0, 6).join('\n')))
    const mentionsBaseline = /baseline-regression|verify-empty/.test(stripAnsi(red.output))
    record(
      '红的原因对得上（baseline-regression / verify-empty）',
      mentionsBaseline ? 'ok' : 'fail',
      mentionsBaseline ? '输出里有基线回归' : '输出里没看到基线相关错误',
    )

    fs.writeFileSync(deletedFile, backup)
    console.log(`\n[drill] 已还原 ${REVERSE_DELETED_TEST}`)
    run('agent:verify（还原后 → 绿）', 'node', ['tools/agent/cli.mjs', 'verify'], { cwd: copyRoot, quiet: true, env: copyEnv })
  } finally {
    if (options.keep) {
      console.log(`[drill] --keep：保留副本 ${copyRoot}`)
    } else {
      fs.rmSync(copyRoot, { recursive: true, force: true })
      console.log(`[drill] 已删除副本 ${copyRoot}`)
    }
  }
}

// ── 主流程 ────────────────────────────────────────────────────────────────
function main() {
  const startedAt = Date.now()
  console.log(`[drill] 仓库：${ROOT}`)
  console.log(`[drill] 模式：${options.reverse ? '反向验证（副本）' : '生成→过闸→删除（本工作树）'}`)
  const before = gitStatus()

  try {
    if (options.reverse) {
      drillReverse()
    } else {
      drillInPlace()
    }
  } catch (error) {
    record('演练脚本本身报错', 'fail', error instanceof Error ? error.message : String(error))
  } finally {
    if (!options.reverse) cleanupInPlace()
  }

  const after = gitStatus()
  const leaked = after
    .split('\n')
    .filter((line) => line.includes(`modules/${DRILL_ID}`))
  if (leaked.length > 0) record('工作树没有残留演练模块', 'fail', leaked.join(' / '))

  console.log(`\n[drill] 开工前 git status：${before === '' ? '（空）' : ''}`)
  if (before !== '') console.log(indent(before))
  console.log(`[drill] 现在 git status：${after === '' ? '（空）' : ''}`)
  if (after !== '') console.log(indent(after))
  console.log(`[drill] 用时 ${((Date.now() - startedAt) / 1000).toFixed(1)}s`)
  console.log(`[drill] 结论：${failed === null ? '全部通过' : `失败在「${failed}」`}`)
  process.exit(failed === null ? 0 : 1)
}

main()
