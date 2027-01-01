#!/usr/bin/env node
// DSH compatibility gate for every bundled plugin:
//   1. engines.dsh must be a valid range and accept each target DSH version;
//   2. engines.node must accept the Node version this repo supports (26.15.1, the current
//      stable release; Node 24 is no longer an acceptance target — `node --test <dir>` fails
//      there with `Cannot find module`, see docs/plan/checks G3 review);
//   3. known removed/renamed DSH 0.3/0.4 APIs must not be called without a runtime guard.
//
// 第 3 项走 ast-grep 语法树规则（tools/rules/dsh-compat/*.yml），不是正则：
//   - 注释、字符串里的旧 API 名不再误报；
//   - 规则按调用/属性访问匹配，别名包一层也能命中；
//   - 旧脚本的 guarded() 判定保留为文件级 feature-detect 守卫（同一套规则目录里的
//     info 级 guard-*.yml）：文件里出现 `typeof x.requestRejection === 'function'`、
//     `tools.getAll`，或工作区目录能力探测（`environments.mainDirectory` /
//     `resolveByPath` / `typeof x.path === 'string'` / `typeof x.status === 'function'`）
//     时，该文件对应的旧 API 调用放行。
//
// Usage: node tools/check-dsh-compat.mjs [--target 0.3.0-rc.4] [--target 0.4.0-rc.1]
//        DSH_COMPAT_TARGETS=0.3.0-rc.4,0.4.0-rc.1 node tools/check-dsh-compat.mjs
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import semver from 'semver'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PACKAGES = path.join(ROOT, 'packages')
const DEFAULT_TARGETS = ['0.3.0-rc.1', '0.3.0-rc.3', '0.3.0-rc.4', '0.4.0-rc.1', '0.4.0-rc.2']
// 用户已定：只用当前 Node 正式版（26.15.1），去掉 Node 24 双跑与兼容目标（27 还是 alpha）。
// 判据从「接受 DSH 上游支持的所有版本」收成「接受本仓唯一的验收版本」；`engines.dsh` 的检查不受影响。
const REQUIRED_NODE_VERSIONS = ['26.15.1']
const SOURCE_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.jsx',
  '.ts',
  '.mts',
  '.cts',
  '.tsx',
])
const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  '.build',
  'coverage',
  '.git',
  '.nx',
  'test',
  'tests',
  'docs',
  'mock',
  'skills',
  'locale',
])
const RULES_CONFIG = path.join(ROOT, 'tools', 'rules', 'sgconfig.yml')
const AST_GREP_BIN = path.join(ROOT, 'node_modules', '.bin', 'ast-grep')

function parseTargets() {
  const cli = []
  const argv = process.argv.slice(2)
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--target') {
      const value = argv[i + 1]
      if (value === undefined) fail('--target requires a version')
      cli.push(value)
      i += 1
    } else if (arg.startsWith('--target=')) {
      cli.push(arg.slice('--target='.length))
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node tools/check-dsh-compat.mjs [--target <dsh-version>]...')
      process.exit(0)
    } else {
      fail(`unknown argument: ${arg}`)
    }
  }
  if (cli.length > 0) return cli
  const fromEnv = (process.env.DSH_COMPAT_TARGETS ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
  return fromEnv.length > 0 ? fromEnv : DEFAULT_TARGETS
}

function fail(message) {
  console.error(`check-dsh-compat: ${message}`)
  process.exit(1)
}

function walkSourceFiles(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walkSourceFiles(path.join(dir, entry.name), out)
      continue
    }
    if (!entry.isFile() || !SOURCE_EXTENSIONS.has(path.extname(entry.name))) continue
    out.push(path.join(dir, entry.name))
  }
}

/**
 * 跑 ast-grep 规则，返回「未放行的旧 API 调用」错误列表。
 * 守卫规则（severity: info，metadata.kind=guard）只用来标记文件已 feature-detect，
 * 不当作违规；放行粒度与旧脚本一致：按文件 + 守卫种类生效。
 */
function scanRemovedApis(files) {
  if (files.length === 0) return []
  if (!fs.existsSync(AST_GREP_BIN)) {
    fail(`ast-grep not found at ${AST_GREP_BIN}; run pnpm install first`)
  }
  if (!fs.existsSync(RULES_CONFIG)) fail(`ast-grep rules config missing: ${RULES_CONFIG}`)

  const result = spawnSync(
    AST_GREP_BIN,
    [
      'scan',
      '--config',
      RULES_CONFIG,
      '--json=compact',
      '--include-metadata',
      ...files,
    ],
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  )
  if (result.error) fail(`ast-grep failed to start: ${result.error.message}`)
  // ast-grep 发现 error 级命中时退出码为 1；其余非 0 都是规则/配置错误。
  if (result.status !== 0 && result.status !== 1) {
    fail(`ast-grep exited ${result.status}\n${result.stderr ?? ''}`)
  }
  const stdout = (result.stdout ?? '').trim()
  if (stdout === '') {
    if (result.status !== 0) fail(`ast-grep produced no output\n${result.stderr ?? ''}`)
    return []
  }
  let matches
  try {
    matches = JSON.parse(stdout)
  } catch (error) {
    fail(`ast-grep output is not JSON: ${error.message}\n${stdout.slice(0, 500)}`)
  }
  if (!Array.isArray(matches)) fail('ast-grep output is not a JSON array')

  const guards = new Set()
  for (const match of matches) {
    if (match.metadata?.kind !== 'guard') continue
    guards.add(`${match.file}\u0000${match.metadata.guard}`)
  }

  const errors = []
  for (const match of matches) {
    if (match.severity !== 'error') continue
    const guard = match.metadata?.guard
    if (guard !== undefined && guards.has(`${match.file}\u0000${guard}`)) continue
    const line = (match.range?.start?.line ?? 0) + 1
    errors.push(`${path.relative(ROOT, match.file)}:${line}: ${match.message}`)
  }
  return errors
}

const targets = parseTargets()
for (const target of targets) {
  if (semver.valid(target) === null) fail(`invalid target version: ${target}`)
}

const errors = []
const packageDirs = fs
  .readdirSync(PACKAGES, { withFileTypes: true })
  .filter(
    (entry) =>
      entry.isDirectory() && fs.existsSync(path.join(PACKAGES, entry.name, 'package.json')),
  )
  .map((entry) => entry.name)
  .sort()

for (const dir of packageDirs) {
  const manifest = path.join(PACKAGES, dir, 'package.json')
  const pkg = JSON.parse(fs.readFileSync(manifest, 'utf8'))
  const label = pkg.name ?? dir
  const dshRange = pkg.engines?.dsh
  const nodeRange = pkg.engines?.node

  if (typeof dshRange !== 'string' || dshRange.trim() === '' || dshRange.includes('workspace:')) {
    errors.push(`${label}: engines.dsh is missing, empty, or invalid`)
  } else if (semver.validRange(dshRange, { includePrerelease: true }) === null) {
    errors.push(`${label}: engines.dsh is not a valid semver range: ${dshRange}`)
  } else {
    for (const target of targets) {
      if (!semver.satisfies(target, dshRange, { includePrerelease: true })) {
        errors.push(`${label}: engines.dsh "${dshRange}" does not accept DSH ${target}`)
      }
    }
    if (semver.satisfies('0.4.0', dshRange, { includePrerelease: true })) {
      errors.push(
        `${label}: engines.dsh "${dshRange}" is unbounded into 0.4.0; pin a tested upper bound`,
      )
    }
  }

  if (typeof nodeRange !== 'string' || nodeRange.trim() === '') {
    errors.push(`${label}: engines.node is missing`)
  } else if (semver.validRange(nodeRange, { includePrerelease: true }) === null) {
    errors.push(`${label}: engines.node is not a valid semver range: ${nodeRange}`)
  } else {
    for (const version of REQUIRED_NODE_VERSIONS) {
      if (!semver.satisfies(version, nodeRange, { includePrerelease: true })) {
        errors.push(`${label}: engines.node "${nodeRange}" does not accept Node ${version}`)
      }
    }
  }
}

// M2 起 modules/ 与 libs/ 也有源码（模块宿主/浏览器代码、共享内核），同样要过已移除 API 检查；
// engines.dsh / engines.node 检查仍只针对 packages/ 下可发布的包（modules/libs 不发 npm 包）。
const SCAN_ROOTS = [PACKAGES, path.join(ROOT, 'modules'), path.join(ROOT, 'libs')].filter((dir) =>
  fs.existsSync(dir),
)
const files = []
for (const root of SCAN_ROOTS) walkSourceFiles(root, files)
files.sort()
const apiErrors = scanRemovedApis(files)
errors.push(...apiErrors)

if (errors.length > 0) {
  console.error('DSH compatibility check failed:')
  for (const error of errors) console.error(`  - ${error}`)
  process.exit(1)
}

console.log(
  `DSH compatibility check ok: ${packageDirs.length} packages accept ${targets.join(', ')}; ` +
    `${files.length} source files scanned by ast-grep, ${apiErrors.length} unguarded removed-API calls`,
)
