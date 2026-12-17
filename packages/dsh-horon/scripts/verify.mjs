#!/usr/bin/env node
// Host-half gate for dsh-horon, ported from the old standalone ci.yml:
// syntax, horon.lock.json assertions, market entry consistency, the host smoke test,
// and the published tarball contents. Runs from the package directory inside the
// dsh-plugins monorepo; no dsh or running Horon service is required.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN = path.dirname(HERE)

function fail(message) {
  console.error(`verify: ${message}`)
  process.exit(1)
}

function run(cmd, args, opts = {}) {
  const shell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(cmd)
  const r = spawnSync(cmd, args, {
    cwd: PLUGIN,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    shell,
    ...opts,
  })
  if (r.error) fail(`failed to run ${cmd}: ${r.error.message}`)
  if (r.status !== 0) {
    if (r.stdout) process.stdout.write(r.stdout)
    if (r.stderr) process.stderr.write(r.stderr)
    process.exit(r.status ?? 1)
  }
  return r.stdout
}

// 1. syntax of the shipped host files and maintenance scripts
for (const file of [
  'index.js',
  'harness.js',
  'client.js',
  'docker.js',
  'artifact.js',
  'scripts/assemble.mjs',
  'scripts/lock-sync.mjs',
  'scripts/market-entry.mjs',
  'scripts/verify.mjs',
]) {
  run(process.execPath, ['--check', file])
}

const python = ['python3', 'python'].find(
  (bin) => spawnSync(bin, ['--version'], { encoding: 'utf8' }).status === 0,
)
if (!python) fail('python3 not found (needed to compile bootstrap.py and horon_web_app.py)')
run(python, ['-m', 'py_compile', 'scripts/bootstrap.py', 'horon_web_app.py'])

// 2. horon.lock.json is the single source of truth for the pinned commit, image and artifacts
const lock = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'horon.lock.json'), 'utf8'))
if (!/^[0-9a-f]{40}$/.test(lock.horon?.commit ?? ''))
  fail('horon.lock.json: horon.commit must be a 40-character sha')
if (!lock.image?.name || !lock.image?.tag)
  fail('horon.lock.json: image.name and image.tag are required')
if (!lock.artifact?.baseUrl || !lock.artifact?.asset)
  fail('horon.lock.json: artifact.baseUrl and artifact.asset are required')
if (!Array.isArray(lock.platforms) || lock.platforms.length === 0)
  fail('horon.lock.json: platforms must be a non-empty array')
console.log(`pinned horon commit: ${lock.horon.commit}`)
console.log(`image:               ${lock.image.name}:${lock.image.tag}`)

// 3. the market entry generator still produces a valid single-plugin index for this version
const pkg = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'package.json'), 'utf8'))
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-horon-market-'))
try {
  const outFile = path.join(tmp, 'dsh-horon.json')
  run(process.execPath, ['scripts/market-entry.mjs', '--timestamp', '1762732800', '--out', outFile])
  const index = JSON.parse(fs.readFileSync(outFile, 'utf8'))
  if (index.format !== 1) fail('market entry: format must be 1')
  if (!index.title?.en) fail('market entry: title needs en')
  const entry = index.plugins?.[0]
  if (!entry) fail('market entry: no plugin entry')
  if (entry.name !== pkg.name) fail(`market entry: name mismatch: ${entry.name}`)
  const version = entry.versions?.[0]
  if (version?.version !== pkg.version) fail(`market entry: version mismatch: ${version?.version}`)
  if (version?.source?.type !== 'npm') fail('market entry: source must be npm')
  if (!entry.description?.en || !entry.description?.zh)
    fail('market entry: description needs en and zh')
  console.log(`market entry ok: ${entry.name}@${version.version}`)
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}

// 4. host-half smoke test (no live service unless HORON_SMOKE_LIVE=1)
run(process.execPath, ['test/host-smoke.mjs'])

// 5. published tarball must contain every runtime file and leak no generated/secret file
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const packOut = run(npmCommand, ['pack', '--dry-run', '--json'])
let packInfo
try {
  packInfo = Object.values(JSON.parse(packOut))[0]
} catch {
  fail('npm pack --dry-run --json did not return JSON')
}
if (!packInfo?.files) fail('npm pack returned no files')
const packed = new Set(packInfo.files.map((f) => f.path))
const required = [
  'index.js',
  'harness.js',
  'client.js',
  'docker.js',
  'artifact.js',
  'paths.js',
  'seed.js',
  'horon_web_app.py',
  'horon.lock.json',
  'cordis.patch.yml',
  'scripts/bootstrap.py',
  'tag_plugins/记忆入库.py',
]
for (const file of required) {
  if (!packed.has(file)) fail(`missing from the package: ${file}`)
}
for (const file of packed) {
  if (/(^|\/)docker\/context(\/|$)/.test(file) || file.endsWith('.env') || file.endsWith('.db')) {
    fail(`generated or secret files leaked into the package: ${file}`)
  }
}
console.log(`package contents ok: ${packed.size} files`)
console.log('verify ok')
