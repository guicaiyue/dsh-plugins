#!/usr/bin/env node
// Host-half gate for the local-only dsh-horon plugin.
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

// `node --test` exits 0 for a suite that is entirely skipped or runs zero tests, so the exit
// code alone cannot gate behaviour tests. Read the spec reporter summary and insist on
// tests > 0, fail == 0, skipped == 0, cancelled == 0 and todo == 0.
function requireBehaviourTestSummary(output) {
  const plain = output.replace(/\u001b\[[0-9;]*m/g, '')
  const read = (label) => {
    const match = new RegExp(`^\\u2139\\s+${label}\\s+(\\d+)\\s*$`, 'm').exec(plain)
    return match === null ? undefined : Number(match[1])
  }
  const summary = {
    tests: read('tests'),
    fail: read('fail'),
    skipped: read('skipped'),
    cancelled: read('cancelled'),
    todo: read('todo'),
  }
  const problems = []
  if (summary.tests === undefined) problems.push('summary line "tests" is missing')
  else if (summary.tests <= 0) problems.push(`tests must be > 0 (got ${summary.tests})`)
  if (summary.fail === undefined) problems.push('summary line "fail" is missing')
  else if (summary.fail !== 0) problems.push(`fail must be 0 (got ${summary.fail})`)
  if (summary.skipped === undefined) problems.push('summary line "skipped" is missing')
  else if (summary.skipped !== 0) problems.push(`skipped must be 0 (got ${summary.skipped})`)
  if (summary.cancelled === undefined) problems.push('summary line "cancelled" is missing')
  else if (summary.cancelled !== 0) problems.push(`cancelled must be 0 (got ${summary.cancelled})`)
  if (summary.todo === undefined) problems.push('summary line "todo" is missing')
  else if (summary.todo !== 0) problems.push(`todo must be 0 (got ${summary.todo})`)
  if (problems.length > 0) {
    fail(`behaviour tests did not pass the summary gate: ${problems.join('; ')}`)
  }
  console.log(`behaviour tests ok: tests ${summary.tests}, fail ${summary.fail}, skipped ${summary.skipped}`)
}

for (const file of [
  'index.js',
  'harness.js',
  'project.js',
  'local.js',
  'env.js',
  'model-env.js',
  'client.js',
  'paths.js',
  'seed.js',
  'scripts/assemble.mjs',
  'scripts/market-entry.mjs',
  'scripts/verify.mjs',
]) {
  run(process.execPath, ['--check', file])
}

const OLD_BRAND = ['hel', 'lo'].join('')
const oldBrand = new RegExp(OLD_BRAND, 'i')
for (const file of ['project.js', 'index.js', 'harness.js', 'README.md', 'AGENTS.md']) {
  let text
  try {
    text = fs.readFileSync(path.join(PLUGIN, file), 'utf8')
  } catch {
    fail(`cannot read ${file} for the naming gate`)
  }
  const found = oldBrand.exec(text)
  if (found) {
    const line = text.slice(0, found.index).split('\n').length
    fail(`old brand naming found in ${file}:${line}`)
  }
}

{
  const project = fs.readFileSync(path.join(PLUGIN, 'project.js'), 'utf8')
  for (const needle of ['docs/horon', 'PROJECT_INDEX_LIMIT', 'renderProjectSkill', 'runProject']) {
    if (!project.includes(needle)) fail(`project.js is missing ${needle}`)
  }
  for (const banned of ['horon-kb', 'HORON_KB_DIR']) {
    if (project.includes(banned)) fail(`project.js must not mention ${banned}`)
  }
  const index = fs.readFileSync(path.join(PLUGIN, 'index.js'), 'utf8')
  if (!index.includes("name: 'horon-cli'")) fail('index.js must register the horon-cli skill')
  if (!index.includes("name: 'horon-project'")) fail('index.js must register the horon-project skill')
  for (const banned of ['horon-memory', 'horon-kb']) {
    if (index.includes(banned)) fail(`index.js must not mention ${banned}`)
  }
  const projectSkill = fs.readFileSync(path.join(PLUGIN, 'horon-project', 'SKILL.md'), 'utf8')
  for (const placeholder of ['{{HORON_INDEX}}', '{{HORON_PROJECT_DIR}}']) {
    if (!projectSkill.includes(placeholder)) fail(`horon-project/SKILL.md is missing ${placeholder}`)
  }
}

{
  for (const file of [
    'console_api.py',
    'web/index.html',
    'web/app.js',
    'web/app.css',
    'web/design-system.css',
    'web/api.js',
    'web/graph-view.js',
    'web/dissection-view.js',
    'web/review-view.js',
  ]) {
    if (!fs.existsSync(path.join(PLUGIN, file))) fail(`the console page needs ${file}`)
  }
  const index = fs.readFileSync(path.join(PLUGIN, 'index.js'), 'utf8')
  for (const needle of ['console_api.py', 'CONSOLE_WEB']) {
    if (!index.includes(needle)) fail(`index.js is missing ${needle} for the console page`)
  }
  run(process.execPath, ['scripts/sync-design-system.mjs', '--check'])
}

const lock = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'horon.lock.json'), 'utf8'))
if (!/^[0-9a-f]{40}$/.test(lock.horon?.commit ?? ''))
  fail('horon.lock.json: horon.commit must be a 40-character sha')
if (lock.image !== undefined || lock.artifact !== undefined)
  fail('horon.lock.json: service image/artifact fields must not remain in the local-only plugin')
console.log(`pinned horon commit: ${lock.horon.commit}`)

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

run(process.execPath, ['test/host-smoke.mjs'])

// Host behaviour suite (node:test): HTTP routes, the horon tool, runtime boundaries and
// data-directory isolation. The summary is printed and then checked: a green exit code from
// node --test is not enough (all-skipped and zero-test suites also exit 0).
const behaviourTests = run(process.execPath, ['--test', '--test-reporter=spec', 'tests'])
process.stdout.write(behaviourTests)
requireBehaviourTestSummary(behaviourTests)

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
  'project.js',
  'local.js',
  'env.js',
  'model-env.js',
  'client.js',
  'paths.js',
  'seed.js',
  'graph.py',
  'horon.lock.json',
  'requirements.lock.txt',
  'env.example',
  'cordis.patch.yml',
  'horon-project/SKILL.md',
  'tag_plugins/记忆入库.py',
]
for (const file of required) {
  if (!packed.has(file)) fail(`missing from the package: ${file}`)
}
for (const file of packed) {
  if (file.endsWith('.env') || file.endsWith('.db')) {
    fail(`generated or secret files leaked into the package: ${file}`)
  }
}
console.log(`package contents ok: ${packed.size} files`)
console.log('verify ok')
