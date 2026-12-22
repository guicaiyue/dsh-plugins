#!/usr/bin/env node
// DSH compatibility gate for every bundled plugin:
//   1. engines.dsh must be a valid range and accept each target DSH version;
//   2. engines.node must accept the Node versions DSH 0.3 supports (24.22.3 / 26.13.1);
//   3. known removed/renamed DSH 0.3 APIs must not be called without a runtime guard.
//
// Usage: node tools/check-dsh-compat.mjs [--target 0.3.0-rc.3] [--target 0.3.0-rc.4]
//        DSH_COMPAT_TARGETS=0.3.0-rc.3,0.3.0-rc.4 node tools/check-dsh-compat.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import semver from 'semver'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PACKAGES = path.join(ROOT, 'packages')
const DEFAULT_TARGETS = ['0.3.0-rc.1', '0.3.0-rc.3', '0.3.0-rc.4']
const REQUIRED_NODE_VERSIONS = ['24.22.3', '26.13.1']
const SOURCE_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx'])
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

const removedApiRules = [
  {
    id: 'connection.requestRejection',
    // Direct call or optional call. Allowed only when the file feature-detects the method.
    regex: /\.requestRejection\s*(?:\?\.)?\s*\(/g,
    guarded: (text) => /typeof\s+[^\n]*requestRejection\s*===\s*['"]function['"]/.test(text),
    message:
      'DSH 0.3 removed connection.requestRejection; feature-detect it and fail closed when neither it nor peer exists',
  },
  {
    id: 'tools.definitions',
    regex: /\.definitions\s*\(/g,
    guarded: (text) => /tools\.getAll|typeof\s+[^\n]*getAll\s*===\s*['"]function['"]/.test(text),
    message: 'DSH 0.3 removed tools.definitions(); use tools.getAll(scope) with a 0.2 fallback',
  },
  {
    id: 'ReactDOM.render',
    regex: /\bReactDOM\.render\s*\(/g,
    guarded: () => false,
    message: 'DSH 0.3 clients use React 19 createRoot/hydrateRoot; ReactDOM.render is gone',
  },
  {
    id: 'findDOMNode',
    regex: /\bfindDOMNode\s*\(/g,
    guarded: () => false,
    message: 'findDOMNode is removed in React 19',
  },
]

const files = []
walkSourceFiles(PACKAGES, files)
let flagged = 0
for (const file of files.sort()) {
  const text = fs.readFileSync(file, 'utf8')
  for (const rule of removedApiRules) {
    rule.regex.lastIndex = 0
    if (!rule.regex.test(text)) continue
    if (rule.guarded(text)) continue
    rule.regex.lastIndex = 0
    for (const match of text.matchAll(rule.regex)) {
      const line = text.slice(0, match.index).split('\n').length
      errors.push(`${path.relative(ROOT, file)}:${line}: ${rule.message}`)
      flagged += 1
    }
  }
}

if (errors.length > 0) {
  console.error('DSH compatibility check failed:')
  for (const error of errors) console.error(`  - ${error}`)
  process.exit(1)
}

console.log(
  `DSH compatibility check ok: ${packageDirs.length} packages accept ${targets.join(', ')}; ` +
    `${files.length} source files scanned, ${flagged} unguarded removed-API calls`,
)
