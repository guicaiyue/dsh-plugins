#!/usr/bin/env node
/**
 * ME1 检查轮 · 静态保真/冻结面探测（检查方自写）。
 *
 * 只读工作树；不复制、不改任何开发文件。输出 PASS/FAIL，任一 FAIL 退出码 1。
 * 探测项：
 *   1. 地界：git status 只多出 docs/plan/checks/me1/；只读面（旧包 / tools / kernel / 两个只读测试 /
 *      harness 的 package.json 与 cordis.patch.yml / pnpm-lock）相对 ME1 基线 3120693 零改动；
 *   2. kernel.test.mjs / bundle.test.mjs 的 blob 与基线和 refactor/harness 完全相同；
 *   3. 资产逐字节：Python / 锁 / env.example / tag_plugins / horon-project / locale / web 全同；
 *   4. 测试逐条：旧 tests/ 11 个文件按 4 条 import 映射变换后与 modules/memory/test 完全相同；
 *      新旧测试都没有 skip/todo/only/`|| true`；
 *   5. 冻结面：/dsh-horon 前缀与端点、horon 工具名与正常命令白名单、维护命令白名单、
 *      MEMORY_POLICY、dataDir ~/.horon、projectDir docs/horon、两个 skill 名与描述、
 *      page key harness-memory（order 91 / label Memory）与占位页文件；
 *   6. 契约守卫 11 条以旧包为 source 的不可变标识：列出并在新模块里核值是否已存在（ME4 改 source）；
 *   7. 发布面：dsh-harness 的 files 与构建脚本不含模块资产（同 SH1/AR1 缺口，M3）；
 *   8. 隔离：模块源码/测试里没有硬编码 /home/xirizhi 路径；测试统一 isolateHome。
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const WT = path.resolve(HERE, '../../../../..')
const BASE = '31206936f4d5417b93cc0ca325c9ffafac2d7b31'
const OLD = path.join(WT, 'packages/dsh-horon')
const MOD = path.join(WT, 'modules/memory')

const results = []
function check(label, ok, detail = '') {
  results.push({ label, ok: Boolean(ok), detail })
  console.log(`[static] ${ok ? 'PASS' : 'FAIL'} ${label}${detail === '' ? '' : ` —— ${detail}`}`)
}
function note(label, detail = '') {
  console.log(`[static] .. ${label}${detail === '' ? '' : ` —— ${detail}`}`)
}
function git(args) {
  const r = spawnSync('git', args, { cwd: WT, encoding: 'utf8' })
  return { status: r.status, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() }
}
const read = (file) => readFileSync(file, 'utf8')
const lines = (text) => text.split('\n').filter(Boolean)

// ── 1. 地界 ───────────────────────────────────────────────────────────────
const status = git(['status', '--porcelain'])
const dirtyPaths = lines(status.out)
const stray = dirtyPaths.filter((line) => !/ docs\/plan\/checks\/me1\//.test(line) && !line.endsWith('docs/plan/checks/me1/'))
check('git status 只多出检查自己的 docs/plan/checks/me1/', dirtyPaths.every((line) => line.endsWith('docs/plan/checks/me1/')), JSON.stringify(dirtyPaths))

const READONLY = [
  'packages/dsh-horon',
  'tools',
  'libs/kernel',
  'packages/dsh-harness/test',
  'tools/harness-manifest/test',
  'packages/dsh-harness/package.json',
  'packages/dsh-harness/cordis.patch.yml',
  'pnpm-lock.yaml',
]
const changedReadonly = git(['diff', '--name-only', BASE, 'HEAD', '--', ...READONLY]).out
check('只读面相对 ME1 基线零改动（旧包 / tools / kernel / 两个只读测试 / harness 配置 / lock）', changedReadonly === '', changedReadonly)

const harnessDiff = git(['diff', '--name-only', BASE, 'HEAD', '--', 'packages/dsh-harness']).out
const harnessAllowed = new Set(['packages/dsh-harness/src/generated/modules.ts'])
check('packages/dsh-harness 只改了生成的 modules.ts', harnessDiff.split('\n').filter(Boolean).every((p) => harnessAllowed.has(p)), harnessDiff)

// ── 2. 两个只读测试没被改 ────────────────────────────────────────────────
for (const rel of ['packages/dsh-harness/test/kernel.test.mjs', 'tools/harness-manifest/test/bundle.test.mjs']) {
  const now = git(['hash-object', rel]).out
  const atBase = git(['rev-parse', `${BASE}:${rel}`]).out
  const atMain = git(['rev-parse', `refactor/harness:${rel}`]).out
  check(`${path.basename(rel)} 与基线/refactor-harness 同 blob`, now === atBase && now === atMain, `${now.slice(0, 12)} / ${atBase.slice(0, 12)} / ${atMain.slice(0, 12)}`)
}

// ── 3. 资产逐字节 ────────────────────────────────────────────────────────
const assets = [
  'console_api.py',
  'graph.py',
  'horon.lock.json',
  'requirements.lock.txt',
  'env.example',
  'tag_plugins/记忆入库.py',
  'horon-project/SKILL.md',
  'locale/zh.json',
  'locale/en.json',
]
for (const name of readdirSync(path.join(OLD, 'web')).sort()) assets.push(path.join('web', name))
const missing = assets.filter((rel) => !existsSync(path.join(MOD, rel)))
const differing = assets.filter((rel) => existsSync(path.join(MOD, rel)) && readFileSync(path.join(OLD, rel)).compare(readFileSync(path.join(MOD, rel))) !== 0)
check(`资产逐字节相同（${assets.length} 个文件）`, missing.length === 0 && differing.length === 0, `missing=${JSON.stringify(missing)} diff=${JSON.stringify(differing)}`)
const oldWeb = readdirSync(path.join(OLD, 'web')).sort()
const newWeb = existsSync(path.join(MOD, 'web')) ? readdirSync(path.join(MOD, 'web')).sort() : []
check('web/ 文件集合一致', JSON.stringify(oldWeb) === JSON.stringify(newWeb), JSON.stringify(newWeb))

// ── 4. 测试逐条 + 无作弊标记 ─────────────────────────────────────────────
const IMPORT_MAP = [
  ["import('../local.js')", "import('../src/host/local.ts')"],
  ["import('../harness.js')", "import('../src/host/harness.ts')"],
  ["import('../paths.js')", "import('../src/host/paths.ts')"],
  ["import('../index.js')", "import('../src/host/index.ts')"],
]
const oldTests = readdirSync(path.join(OLD, 'tests')).sort()
const newTests = readdirSync(path.join(MOD, 'test')).sort()
check('旧 tests/ 与 modules/memory/test 文件集合一致', JSON.stringify(oldTests) === JSON.stringify(newTests), `${oldTests.length}/${newTests.length}`)
const testDiffs = []
for (const f of oldTests) {
  let a = read(path.join(OLD, 'tests', f))
  for (const [from, to] of IMPORT_MAP) a = a.split(from).join(to)
  const b = read(path.join(MOD, 'test', f))
  if (a !== b) testDiffs.push(f)
}
check('11 个测试文件只有 4 条 import 路径映射差异（断言逐条未改）', testDiffs.length === 0, JSON.stringify(testDiffs))
const banned = /(?:\b(?:test|it|describe)\.(?:skip|todo|only)\b|\b(?:skip|todo)\s*:\s*true|\|\|\s*true\b|\bxit\(|\bxdescribe\()/
const testText = newTests.map((f) => read(path.join(MOD, 'test', f))).join('\n')
const oldTestText = oldTests.map((f) => read(path.join(OLD, 'tests', f))).join('\n')
check('测试里没有 skip/todo/only/|| true（新旧同口径）', !banned.test(testText) && !banned.test(oldTestText), '')
check('新增测试目录里没有 process.exit / 写死输出', !/process\.exit\s*\(/.test(testText), '')

// ── 5. 冻结面 ────────────────────────────────────────────────────────────
const hostFiles = readdirSync(path.join(MOD, 'src/host')).filter((f) => f.endsWith('.ts'))
const hostText = hostFiles.map((f) => read(path.join(WT, `modules/memory/src/host/${f}`))).join('\n')
check('路由前缀 /dsh-horon 保留', hostText.includes("'/dsh-horon'"), '')
check('API 前缀 /dsh-horon/_dsh/ 保留', hostText.includes("'/dsh-horon/_dsh/'"), '')
for (const ep of ["'status'", "'prepare'", "'config'", "'maintenance/run'", "'maintenance/manual'", "'graph'"]) {
  if (!hostText.includes(ep)) check(`端点 ${ep} 保留`, false, '')
}
check('六个 _dsh 端点都在 api.ts/graph 里', ['status', 'prepare', 'config', 'maintenance/run', 'maintenance/manual', 'graph'].every((e) => hostText.includes(e)), '')
check('控制台页面路由 /dsh-horon/（ROUTE + handleConsole）保留', hostText.includes('handleConsole') && hostText.includes("'/dsh-horon'"), '')

function extractSet(text, name) {
  const re = new RegExp(`const ${name} = new Set\\(\\[([\\s\\S]*?)\\]\\)`)
  const m = re.exec(text)
  if (!m) return null
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort()
}
const oldHarness = read(path.join(OLD, 'harness.js'))
const newTool = read(path.join(MOD, 'src/host/tool.ts'))
for (const name of ['NORMAL_COMMANDS', 'NORMAL_ADD_KINDS', 'NORMAL_SET_PROPS', 'NORMAL_DELETE_KINDS']) {
  const a = extractSet(oldHarness, name)
  const b = extractSet(newTool, name)
  check(`工具白名单 ${name} 与旧包一致`, a !== null && JSON.stringify(a) === JSON.stringify(b), JSON.stringify(b))
}
const newMaint = read(path.join(MOD, 'src/host/maintenance.ts'))
for (const name of ['MAINTENANCE_COMMANDS', 'MAINTENANCE_WRITE_COMMANDS', 'MAINTENANCE_SET_PROPS', 'MAINTENANCE_DELETE_KINDS', 'MAINTENANCE_DELETE_VALUE_KINDS', 'MAINTENANCE_ADAPTERS', 'MAINTENANCE_MANUALS']) {
  const a = extractSet(oldHarness, name) ?? extractSet(read(path.join(OLD, 'index.js')), name)
  const b = extractSet(newMaint, name)
  check(`维护白名单 ${name} 与旧包一致`, a !== null && JSON.stringify(a) === JSON.stringify(b), a === null ? 'old sets not in harness.js' : JSON.stringify({ old: a, new: b }))
}

function extractPolicy(text) {
  const m = /const MEMORY_POLICY = \[([\s\S]*?)\]\.join\('\\n'\)/.exec(text)
  if (!m) return null
  return [...m[1].matchAll(/'((?:[^'\\]|\\.)*)'/g)].map((x) => x[1]).join('\n')
}
const oldPolicy = extractPolicy(oldHarness)
const newPolicy = extractPolicy(read(path.join(MOD, 'src/host/policy.ts')))
check('记忆策略提示词逐字一致', oldPolicy !== null && oldPolicy === newPolicy, `len=${newPolicy?.length ?? 0}`)

function extractDescriptionBlock(text) {
  const start = text.indexOf('description:')
  const end = text.indexOf('parameters:', start)
  return text.slice(start, end)
}
const oldDesc = [...extractDescriptionBlock(oldHarness).matchAll(/`([^`]*)`/g)].map((x) => x[1]).join('|')
const newDesc = [...extractDescriptionBlock(newTool).matchAll(/`([^`]*)`/g)].map((x) => x[1]).join('|')
check('horon 工具 description 模板与旧包一致（字面段逐段同）', oldDesc === newDesc, oldDesc === newDesc ? '' : `old=${oldDesc.slice(0, 120)} new=${newDesc.slice(0, 120)}`)

check('dataDir 默认 ~/.horon 的源码形态保留', /path\.join\(os\.homedir\(\), '\.horon'\)/.test(read(path.join(MOD, 'src/host/paths.ts'))), '')
check('projectDir 默认 docs/horon 保留', /DEFAULT_PROJECT_DIR = 'docs\/horon'/.test(read(path.join(MOD, 'src/host/project.ts'))), '')

function extractConst(text, name) {
  const m = new RegExp(`const ${name} =\\s*\\n?\\s*'([^']*)'`).exec(text)
  return m ? m[1] : null
}
const oldIndex = read(path.join(OLD, 'index.js'))
const newSkills = read(path.join(MOD, 'src/host/skills.ts'))
check('skill 描述常量 horon-cli 一致', extractConst(oldIndex, 'MEMORY_SKILL_DESCRIPTION') === extractConst(newSkills, 'MEMORY_SKILL_DESCRIPTION') && extractConst(newSkills, 'MEMORY_SKILL_DESCRIPTION') !== null, '')
check('skill 描述常量 horon-project 一致', extractConst(oldIndex, 'PROJECT_SKILL_DESCRIPTION') === extractConst(newSkills, 'PROJECT_SKILL_DESCRIPTION') && extractConst(newSkills, 'PROJECT_SKILL_DESCRIPTION') !== null, '')
check('两个 skill 名 horon-cli / horon-project 保留', newSkills.includes("'horon-cli'") && newSkills.includes("'horon-project'"), '')
check('skill provider 名改为 harness-memory（identifiers 里标 mutable）', /SKILL_PROVIDER = 'harness-memory'/.test(newSkills), '')
check('horon-project 模板在模块根', existsSync(path.join(MOD, 'horon-project/SKILL.md')), '')

const manifest = JSON.parse(read(path.join(MOD, 'module.json')))
const page = (manifest.pages ?? [])[0] ?? {}
check('占位页 key harness-memory / label Memory / order 91 保留',
  manifest.pages?.length === 1 && page.key === 'harness-memory' && page.label === 'Memory' && page.order === 91,
  JSON.stringify(page))
const pageBlobNow = git(['hash-object', 'modules/memory/src/client/MemoryPage.tsx']).out
const pageBlobBase = git(['rev-parse', `${BASE}:modules/memory/src/client/MemoryPage.tsx`]).out
check('占位页 MemoryPage.tsx 一个字节未改', pageBlobNow === pageBlobBase, pageBlobNow.slice(0, 12))
check('module.json 宿主行 harness-memory（entry src/host/index.ts、行名 dsh-harness/memory）',
  manifest.hostRows?.length === 1 && manifest.hostRows[0].id === 'harness-memory' && manifest.hostRows[0].subpath === 'memory',
  JSON.stringify(manifest.hostRows))

// ── 5b. 其余契约常量 ─────────────────────────────────────────────────────
const oldHooksText = oldHarness
const newHooks = read(path.join(WT, 'modules/memory/src/host/hooks.ts'))
const dshEvents = (text) => [...text.matchAll(/ctx\.on\??\.?\(\s*'([^']+)'/g)].map((m) => m[1]).sort()
check('dsh 生命周期事件集合一致', JSON.stringify(dshEvents(oldHooksText)) === JSON.stringify(dshEvents(newHooks)), JSON.stringify(dshEvents(newHooks)))
const gatewayEvents = (text) => [...new Set([...text.matchAll(/callGateway\(\s*'([A-Za-z]+)'/g)].map((m) => m[1]))].sort()
check('Horon 网关事件集合一致（UserPromptSubmit/SessionStart/PreToolUse/PostToolUse/Interrupt/Stop/Requeue）',
  JSON.stringify(gatewayEvents(oldHooksText)) === JSON.stringify(gatewayEvents(newHooks)), JSON.stringify(gatewayEvents(newHooks)))
check('网关超时 45_000 保留', /const GATEWAY_TIMEOUT_MS = 45_000/.test(newHooks) && /const GATEWAY_TIMEOUT_MS = 45_000/.test(oldHooksText), '')
function openingReminder(text) {
  const m = /const OPENING_REMINDER =\s*\n?([\s\S]*?)\n\n/.exec(text)
  return m ? [...m[1].matchAll(/'((?:[^'\\]|\\.)*)'/g)].map((x) => x[1]).join('') : null
}
check('开局提醒 OPENING_REMINDER 逐字一致', openingReminder(oldHooksText) === openingReminder(newHooks) && openingReminder(newHooks) !== null, '')

function literalKeys(text, name) {
  const m = new RegExp(`const ${name} = new Set(?:<string>)?\\(\\[([\\s\\S]*?)\\]\\)`).exec(text)
  return m ? [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort() : null
}
const oldCfg = read(path.join(OLD, 'index.js'))
const newCfg = read(path.join(WT, 'modules/memory/src/host/config.ts'))
check('可编辑配置字段 EDITABLE 字面量一致', JSON.stringify(literalKeys(oldCfg, 'EDITABLE')) === JSON.stringify(literalKeys(newCfg, 'EDITABLE')), JSON.stringify(literalKeys(newCfg, 'EDITABLE')))
const modelKeys = (text, name) => [...text.matchAll(new RegExp(`${name} = Object\\.freeze\\(\\[([\\s\\S]*?)\\]\\s*(?:as const)?\\)`, 'g'))].flatMap((m) => (m[1] === undefined ? [] : [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]))).sort()
const oldModelEnv = read(path.join(OLD, 'model-env.js'))
const newModelEnv = read(path.join(WT, 'modules/memory/src/host/model-env.ts'))
check('MODEL_ENV_KEYS 与 MODEL_SECRET_KEYS 一致',
  JSON.stringify(modelKeys(oldModelEnv, 'MODEL_ENV_KEYS')) === JSON.stringify(modelKeys(newModelEnv, 'MODEL_ENV_KEYS'))
  && JSON.stringify(modelKeys(oldModelEnv, 'MODEL_SECRET_KEYS')) === JSON.stringify(modelKeys(newModelEnv, 'MODEL_SECRET_KEYS')),
  JSON.stringify(modelKeys(newModelEnv, 'MODEL_SECRET_KEYS')))
check('代理默认值 https://gh-proxy.com 保留', /DEFAULT_PROXY = 'https:\/\/gh-proxy\.com'/.test(read(path.join(OLD, 'paths.js'))) && /DEFAULT_PROXY = 'https:\/\/gh-proxy\.com'/.test(read(path.join(WT, 'modules/memory/src/host/paths.ts'))), '')
const lockJson = JSON.parse(read(path.join(WT, 'modules/memory/horon.lock.json')))
check('horon.lock.json 只锁 horon.commit（40 位 sha，无 image/artifact）',
  /^[0-9a-f]{40}$/.test(lockJson.horon?.commit ?? '') && lockJson.image === undefined && lockJson.artifact === undefined,
  `${lockJson.horon?.commit}`)
const newLocalFiles = read(path.join(WT, 'modules/memory/src/host/local-files.ts'))
check('数据派生名保留（horon.db / .env / runtime / local / tag_plugins）',
  ['horon.db', '.env', 'runtime', 'local', 'tag_plugins'].every((name) => newLocalFiles.includes(`'${name}'`)), '')

// ── 5c. 数值/常量契约 ────────────────────────────────────────────────────
const constOf = (text, name) => {
  const m = new RegExp(`${name} = ([^\\n]+)`).exec(text)
  return m ? m[1].replace(/\s*\/\/.*$/, '').trim() : null
}
const oldIndexText = read(path.join(OLD, 'index.js'))
const oldLocalText = read(path.join(OLD, 'local.js'))
const newApi = read(path.join(WT, 'modules/memory/src/host/api.ts'))
const newGraph = read(path.join(WT, 'modules/memory/src/host/graph.ts'))
const newConsole = read(path.join(WT, 'modules/memory/src/host/console.ts'))
const newHttp = read(path.join(WT, 'modules/memory/src/host/http.ts'))
for (const [label, oldText, newText, name] of [
  ['GRAPH_SESSION_MAX_CHARS', oldIndexText, newGraph, 'GRAPH_SESSION_MAX_CHARS'],
  ['GRAPH_TIMEOUT_MS', oldIndexText, newGraph, 'GRAPH_TIMEOUT_MS'],
  ['GRAPH_STDERR_SNIPPET', oldIndexText, newGraph, 'GRAPH_STDERR_SNIPPET'],
  ['MAINTENANCE_TIMEOUT_MS', oldIndexText, newMaint, 'MAINTENANCE_TIMEOUT_MS'],
  ['MAINTENANCE_WRITE_TIMEOUT_MS', oldIndexText, newMaint, 'MAINTENANCE_WRITE_TIMEOUT_MS'],
  ['MAINTENANCE_MAX_ARGS', oldIndexText, newMaint, 'MAINTENANCE_MAX_ARGS'],
  ['MAINTENANCE_MAX_ARG_CHARS', oldIndexText, newMaint, 'MAINTENANCE_MAX_ARG_CHARS'],
  ['GRAPH_SESSION_DEFAULT', oldIndexText, newGraph, 'GRAPH_SESSION_DEFAULT'],
  ['MAX_BODY_BYTES', oldIndexText, newHttp, 'MAX_BODY_BYTES'],
  ['CONSOLE_TIMEOUT_MS', oldIndexText, newConsole, 'CONSOLE_TIMEOUT_MS'],
  ['SKILL_RANK', oldIndexText, newSkills, 'SKILL_RANK'],
  ['UV_VERSION', oldLocalText, read(path.join(WT, 'modules/memory/src/host/local-uv.ts')), 'UV_VERSION'],
  ['PYTHON_VERSION', oldLocalText, read(path.join(WT, 'modules/memory/src/host/local-uv.ts')), 'PYTHON_VERSION'],
  ['STALE_LOCK_MS', oldLocalText, read(path.join(WT, 'modules/memory/src/host/local-uv.ts')), 'STALE_LOCK_MS'],
]) {
  const a = constOf(oldText, name)
  const b = constOf(newText, name)
  const norm = (v) => (v === null ? null : v.replace(/_/g, '').replace(/\s+/g, ''))
  check(`${label} 常量一致（${a} / ${b}）`, a !== null && b !== null && norm(a) === norm(b), '')
}
check('GRAPH_SESSION_RE 同形保留', oldIndexText.includes('GRAPH_SESSION_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/') && newGraph.includes('GRAPH_SESSION_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/'), '')

// ── 6. 契约守卫 11 条 source 仍指旧包 ───────────────────────────────────
const ids = JSON.parse(read(path.join(WT, 'tools/contract-guard/identifiers.json')))
const horonIds = (ids.immutable ?? []).filter((item) => JSON.stringify(item.source ?? {}).includes('packages/dsh-horon'))
note(`不可变标识里以旧包为 source 的条目：${horonIds.length} 条`, horonIds.map((x) => x.id).join(', '))
const moduleCorpus = hostText + '\n' + read(path.join(MOD, 'src/host/paths.ts')) + '\n' + read(path.join(MOD, 'src/host/project.ts')) + '\n' + read(path.join(MOD, 'web/theme.js'))
const resolved = []
const unresolved = []
for (const item of horonIds) {
  const re = new RegExp(item.match)
  if (re.test(moduleCorpus)) resolved.push(item.id)
  else unresolved.push(item.id)
}
check('旧包 source 的 11 条不可变标识里，已能定位到新模块的（其余归 ME2/旧包）',
  resolved.length >= 6,
  `resolved=${resolved.length} [${resolved.join(', ')}] ; not-yet-in-module=${unresolved.join(', ')}`)

// ── 7. 发布面 ────────────────────────────────────────────────────────────
const hPkg = JSON.parse(read(path.join(WT, 'packages/dsh-harness/package.json')))
const files = hPkg.files ?? []
note('dsh-harness files', JSON.stringify(files))
check('发布 files 仍只有 lib/dist/cordis.patch.yml/README.md（模块资产不在包内）',
  JSON.stringify(files) === JSON.stringify(['lib', 'dist', 'cordis.patch.yml', 'README.md']) && !files.some((f) => f.includes('modules')),
  JSON.stringify(files))
check('dsh-harness 的 exports 有 ./memory', hPkg.exports?.['./memory'] === './lib/modules/memory/memory.js', String(hPkg.exports?.['./memory']))
const buildText = read(path.join(WT, 'tools/harness-manifest/build.mjs'))
const toolFiles = readdirSync(path.join(WT, 'tools/harness-manifest')).filter((f) => statSync(path.join(WT, 'tools/harness-manifest', f)).isFile()).map((f) => read(path.join(WT, 'tools/harness-manifest', f))).join('\n')
check('构建/清单脚本里没有拷贝模块资产（console_api.py / horon.lock.json / web 等）',
  !/console_api\.py|horon\.lock\.json|console_web|cpSync|fs\.cp/.test(toolFiles),
  '')
note('build.mjs 只清 lib/dist，tsdown 只编 TS 入口', `${buildText.includes('fs.rmSync') ? '清 lib/dist' : '?'}；资产缺失见 npm 布局探测`)

// ── 8. 隔离（不碰真 home） ──────────────────────────────────────────────
const srcCorpus = hostFiles.map((f) => read(path.join(WT, `modules/memory/src/host/${f}`))).concat([testText]).join('\n')
check('模块源码/测试里没有硬编码 /home/xirizhi 路径', !/\/home\/xirizhi/.test(srcCorpus), '')
const testFiles = readdirSync(path.join(MOD, 'test')).filter((f) => f.endsWith('.test.mjs'))
const isolates = testFiles.filter((f) => /const env = await isolateHome\(\)/.test(read(path.join(MOD, 'test', f))))
check('全部 10 个测试文件在加载插件前调用 isolateHome()', isolates.length === testFiles.length, `${isolates.length}/${testFiles.length}`)
check('support.isolateHome 同时改 HOME 与 DSH_HOME', /process\.env\.HOME = home/.test(read(path.join(MOD, 'test/support.mjs'))) && /process\.env\.DSH_HOME = dshHome/.test(read(path.join(MOD, 'test/support.mjs'))), '')

const failed = results.filter((r) => !r.ok)
console.log(`\n[static] ${failed.length === 0 ? 'ALL PASS' : `${failed.length} FAIL`}（${results.length - failed.length}/${results.length}）`)
for (const item of failed) console.log(`  FAIL ${item.label} —— ${item.detail}`)
if (failed.length > 0) process.exitCode = 1
