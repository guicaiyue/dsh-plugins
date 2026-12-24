#!/usr/bin/env node
// R2 迁移演练：从 main 的旧八包 → dsh-harness，数据都在（「卸掉旧的八个，装上这一个」）。
//
// 在**全新的隔离 DSH_HOME / HOME** 里：
//   1. 从 main 取八个旧包源码（git archive，只读；不碰主工作区），装进隔离 profile；
//      archify 需现构建（main 上没提交 lib/dist），credentials 需要 yaml（从工作树 node_modules 提供）；
//   2. 造旧数据：left-panel.json、context-domains/state.json（含技能预设）、
//      dsh-archify-projects/projects.json + 项目目录、$HOME/.horon/horon.db、
//      $DSH_HOME/.credentials.yaml（旧 ref）+ state/credentials-vaultwarden/state.json；
//   3. 起旧 DSH（本地假 Vaultwarden + 旧 credentials 行配置；updater apiBase 钉到 127.0.0.1:9），
//      断言旧服务/旧页面（10 页）起来、旧数据读得到，并在真实浏览器里写 localStorage；
//   4. 按 docs/migration-from-eight-plugins.md 的步骤迁移：
//      `dsh plugin --profile web remove <旧八包>` → 用户层补丁从旧行改到新行 →
//      `dsh plugin --profile web add <dsh-harness tarball>` → 重启；
//   5. 断言新装配：8 行 ACTIVE / 6 模块 / 12 页全开（浏览器逐个打开、0 未预期 console error）/
//      旧数据仍在且被新模块读到 / localStorage 保留 / 旧行旧页不再出现。
//
// 反向验证：`--reverse <left-panel|context-domains|archify|memory|credentials>` 在迁移前删掉那份旧数据，
// 对应断言必须红；脚本把「预期失败命中」当作通过（exit 0）。
//
// 坐标：MIGRATION_DRILL_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-r2/migration
//       MIGRATION_DRILL_PORT=13245
// 用法：node tools/release/check-migration.mjs [--reverse <key>] [--keep-iso] [--skip-pack]
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import crypto from 'node:crypto'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import {
  DEFAULT_DSH_BIN,
  classifyFailures,
  childEnv,
  httpJson,
  openBrowser,
  openCockpit,
  portInUse,
  readTabs,
  run,
  sleep,
  startDsh,
  stopGroup,
  tail,
  tokenCookie,
  walkPages,
  waitPortFree,
  assertIsolated,
  COCKPIT_ENTRY,
} from './lib/drill.mjs'
import { DEFAULT_ALLOWED_FAILURES, PAGE_CATALOG } from '../../packages/dsh-harness/tests/pages/page-catalog.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const ISO_ROOT = path.resolve(process.env.MIGRATION_DRILL_ISO_ROOT ?? '/home/xirizhi/work/tmp/2026-12-23/iso-r2/migration')
const PORT = Number(process.env.MIGRATION_DRILL_PORT ?? '13245')
const DSH_BIN = DEFAULT_DSH_BIN

const OLD = [
  { dir: 'dsh-cockpit', name: 'dsh-cockpit' },
  { dir: 'dsh-leftpanel', name: '@xirizhi/dsh-leftpanel' },
  { dir: 'dsh-design-system', name: 'dsh-design-system' },
  { dir: 'dsh-context-domains', name: 'dsh-context-domains' },
  { dir: 'dsh-archify-projects', name: 'dsh-archify-projects' },
  { dir: 'dsh-plugin-updater', name: '@xirizhi/dsh-plugin-updater' },
  { dir: 'dsh-horon', name: 'dsh-horon' },
  { dir: 'dsh-credentials-vaultwarden', name: '@xirizhi/dsh-credentials-vaultwarden' },
]
const OLD_ROW_IDS = [
  'dsh-cockpit',
  'left-panel',
  'dsh-design-system',
  'context-domains',
  'dsh-archify-projects',
  'dsh-plugin-updater',
  'dsh-horon',
  'credentials-vaultwarden',
]

const args = process.argv.slice(2)
const keepIso = args.includes('--keep-iso')
const skipPack = args.includes('--skip-pack')
const reverse = (() => {
  const index = args.indexOf('--reverse')
  return index >= 0 ? args[index + 1] ?? '' : null
})()
const REVERSE_CASES = {
  'left-panel': 'D1',
  'context-domains': 'D2',
  archify: 'D3',
  memory: 'D4',
  credentials: 'D5',
}
if (args.includes('--help') || args.includes('-h')) {
  console.log('用法：node tools/release/check-migration.mjs [--reverse left-panel|context-domains|archify|memory|credentials] [--keep-iso] [--skip-pack]')
  process.exit(0)
}
if (reverse !== null && !Object.hasOwn(REVERSE_CASES, reverse)) {
  console.error(`--reverse 只能是 ${Object.keys(REVERSE_CASES).join(' / ')}，实际 [${reverse}]`)
  process.exit(1)
}

assertIsolated('MIGRATION_DRILL_ISO_ROOT', ISO_ROOT)
if (!Number.isInteger(PORT) || PORT < 1024 || PORT > 65535) throw new Error(`MIGRATION_DRILL_PORT 不合法：${PORT}`)

const checks = []
function check(name, ok, detail = '') {
  checks.push({ name, ok: Boolean(ok), detail })
  const line = `${ok ? 'PASS' : 'FAIL'} ${name}${detail === '' ? '' : ` — ${detail}`}`
  console.log(ok ? line : `\x1b[31m${line}\x1b[0m`)
  return Boolean(ok)
}
function fail(message) {
  console.error(`check-migration failed: ${message}`)
  process.exit(1)
}
const readJson = async (file) => JSON.parse(await fsp.readFile(file, 'utf8'))
const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const writeJson = async (file, value) => {
  await fsp.mkdir(path.dirname(file), { recursive: true })
  await fsp.writeFile(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

// ── 隔离目录布局 ────────────────────────────────────────────────────────────────────
const OLD_SRC = path.join(ISO_ROOT, 'old-src')
const DSH_HOME = path.join(ISO_ROOT, 'home')
const USER_HOME = path.join(ISO_ROOT, 'home-user')
const ARTIFACTS = path.join(ISO_ROOT, 'artifacts')
const CERTS = path.join(ISO_ROOT, 'certs')
const BROWSER_PROFILE = path.join(ISO_ROOT, 'browser-profile')
const FIXTURE_REPO = path.join(ISO_ROOT, 'fixture-repo')

// ── 旧包源码（从 main 只读解出） ──────────────────────────────────────────────────────
async function prepareOldSources() {
  await fsp.rm(OLD_SRC, { recursive: true, force: true })
  await fsp.mkdir(OLD_SRC, { recursive: true })
  for (const pkg of OLD) {
    const dest = path.join(OLD_SRC, pkg.dir)
    await fsp.mkdir(dest, { recursive: true })
    const r = await run('bash', ['-c', `git -C "${ROOT}" archive "main:packages/${pkg.dir}" | tar -x -C "${dest}"`], {
      timeout: 120_000,
      label: `git archive main:packages/${pkg.dir}`,
    })
    if (r.code !== 0) fail(`取旧包源码失败（${pkg.dir}）：${tail(r.stderr, 10)}`)
  }
  // archify：main 上没有 lib/dist 产物，现构建（tsdown 浏览器 + tsc 宿主）；node_modules 链回工作树。
  const archify = path.join(OLD_SRC, 'dsh-archify-projects')
  await fsp.symlink(path.join(ROOT, 'node_modules'), path.join(archify, 'node_modules'), 'dir')
  const build = await run(path.join(ROOT, 'node_modules', '.bin', 'tsdown'), [], {
    cwd: archify,
    env: process.env,
    timeout: 300_000,
    label: '构建旧 archify 浏览器产物',
  })
  if (build.code !== 0) fail(`旧 archify tsdown 失败：${tail(`${build.stdout}\n${build.stderr}`, 20)}`)
  const types = await run(path.join(ROOT, 'node_modules', '.bin', 'tsc'), ['-p', 'tsconfig.host.json'], {
    cwd: archify,
    env: process.env,
    timeout: 300_000,
    label: '构建旧 archify 宿主产物',
  })
  if (types.code !== 0) fail(`旧 archify tsc 失败：${tail(`${types.stdout}\n${types.stderr}`, 20)}`)

  // credentials：旧包依赖 `yaml`（main 上装进旧包自己的 node_modules；从工作树 node_modules 提供）。
  const credentials = path.join(OLD_SRC, 'dsh-credentials-vaultwarden')
  await fsp.mkdir(path.join(credentials, 'node_modules'), { recursive: true })
  await fsp.symlink(path.join(ROOT, 'node_modules', 'yaml'), path.join(credentials, 'node_modules', 'yaml'), 'dir')
  console.log('   旧八包源码：git archive main（archify 现构建、credentials 提供 yaml 依赖）')
}

// ── 造旧数据 ────────────────────────────────────────────────────────────────────────
const NOW = Date.now()
const ISO_NOW = new Date(NOW).toISOString()
const LEGACY_YAML = 'version: 1\nrefs:\n  MIGRATION_DEMO_KEY: sk-migration-demo-value\n'

async function seedData() {
  // 1) 左侧面板：隐藏一项 + 「集合」当前指向驾驶舱。
  await writeJson(path.join(DSH_HOME, 'left-panel.json'), {
    version: 1,
    hidden: ['migration-demo-panel'],
    collection: { enabled: true, selectedId: 'cockpit' },
  })
  // 2) context-domains：一个技能预设（v7 文档）。
  await writeJson(path.join(DSH_HOME, 'context-domains', 'state.json'), {
    version: 7,
    compaction: { budgetTokens: 500000 },
    disabledSkills: [],
    disabledPlugins: [],
    providerPlugins: {},
    hiddenPresetSkills: [],
    skillPresets: [
      { id: 'preset-migration', name: '迁移演练预设', description: '迁移演练用的技能预设', keep: ['skill-migration-demo'], at: NOW },
    ],
    sessionPresets: {},
    updatedAt: NOW,
  })
  // 3) archify：一个项目台账 + 项目工作目录。
  await fsp.mkdir(FIXTURE_REPO, { recursive: true })
  await fsp.writeFile(path.join(FIXTURE_REPO, 'README.md'), '# migration fixture repo\n', 'utf8')
  await writeJson(path.join(DSH_HOME, 'dsh-archify-projects', 'projects.json'), {
    version: 2,
    updatedAt: ISO_NOW,
    projects: [
      {
        id: 'proj-migration-1',
        name: '迁移演练项目',
        repoPath: FIXTURE_REPO,
        createdAt: ISO_NOW,
        updatedAt: ISO_NOW,
      },
    ],
  })
  await fsp.mkdir(path.join(DSH_HOME, 'dsh-archify-projects', 'workspace', 'proj-migration-1'), { recursive: true })
  await fsp.writeFile(
    path.join(DSH_HOME, 'dsh-archify-projects', 'workspace', 'proj-migration-1', 'notes.txt'),
    'migration drill workspace file\n',
    'utf8',
  )
  // 4) Horon：默认数据目录是 `~/.horon`（隔离 HOME 下），放一个真的 SQLite 库。
  const horonDir = path.join(USER_HOME, '.horon')
  await fsp.mkdir(horonDir, { recursive: true })
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(path.join(horonDir, 'horon.db'))
  try {
    db.exec('CREATE TABLE IF NOT EXISTS concepts (id INTEGER PRIMARY KEY, name TEXT NOT NULL, body TEXT)')
    db.prepare('INSERT INTO concepts (name, body) VALUES (?, ?)').run('migration-demo', 'migration drill memory row')
  } finally {
    db.close()
  }
  await fsp.writeFile(path.join(horonDir, '.env'), 'HORON_DRILL=1\n', 'utf8')
  // 5) 凭证：旧 ref 的 legacy `.credentials.yaml` + 旧 state 目录（credit format 未迁移过）。
  await fsp.writeFile(path.join(DSH_HOME, '.credentials.yaml'), LEGACY_YAML, 'utf8')
  await writeJson(path.join(DSH_HOME, 'state', 'credentials-vaultwarden', 'state.json'), {
    readOnly: false,
    legacyImported: false,
    legacyImportAt: null,
    credentialFormatVersion: 0,
  })
}

// ── 本地假 Vaultwarden（复用 K13 的 HTTPS 包装 + 凭证模块的 mock） ─────────────────────
async function startMockVault() {
  const env = childEnv({ dshHome: DSH_HOME, userHome: USER_HOME })
  const child = spawn(
    process.execPath,
    [
      path.join(ROOT, 'packages/dsh-harness/tests/pages/mock-vaultwarden.mjs'),
      '--mock-module', path.join(ROOT, 'modules/credentials/test/mock-vault.mjs'),
      '--cert-dir', CERTS,
    ],
    { env, stdio: ['ignore', 'pipe', 'pipe'], detached: true },
  )
  let out = ''
  let err = ''
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', (chunk) => { out += chunk })
  child.stderr.on('data', (chunk) => { err += chunk })
  const ready = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`假 Vaultwarden 60 秒内没有就绪\n${tail(err)}`)), 60_000)
    child.stdout.on('data', () => {
      const line = out.split('\n').find((entry) => entry.startsWith('MOCK_READY '))
      if (line !== undefined) { clearTimeout(timer); resolve(JSON.parse(line.slice('MOCK_READY '.length))) }
    })
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`假 Vaultwarden 提前退出（${code}）\n${tail(err)}`)) })
  })
  const port = Number(new URL(ready.url).port)
  return {
    ...ready,
    port,
    child,
    async stop() {
      const ok = await stopGroup(child, '假 Vaultwarden')
      await waitPortFree(port)
      return ok
    },
  }
}

function userPatchOld(mock) {
  return [
    '# 迁移演练 · 旧态用户层补丁：给旧行 credentials-vaultwarden 配本地假 Vaultwarden。',
    '- id: credentials-vaultwarden',
    "  name: '@xirizhi/dsh-credentials-vaultwarden'",
    '  config:',
    `    serverUrl: ${mock.url}`,
    `    account: ${mock.account}`,
    `    password: ${mock.password}`,
    '',
    '# 旧 updater 的 apiBase 钉到本地关闭端口（测试装配，不连真 GitHub）。',
    '- id: dsh-plugin-updater',
    "  name: '@xirizhi/dsh-plugin-updater'",
    '  config:',
    '    apiBase: http://127.0.0.1:9',
    '',
  ].join('\n')
}

function userPatchNew(mock) {
  return [
    '# 迁移后用户层补丁：旧 credentials-vaultwarden 行 → 新门面行 harness-credentials。',
    '# 新行默认 backend: local；要保留 Vaultwarden 数据就显式写 backend: vaultwarden + 三字段。',
    '# 内置 credentials 行由 dsh-harness 的 bundle 补丁（disableRows）自动停用，用户层不写 disabled。',
    '- id: harness-credentials',
    '  name: dsh-harness/credentials',
    '  config:',
    '    backend: vaultwarden',
    `    serverUrl: ${mock.url}`,
    `    account: ${mock.account}`,
    `    password: ${mock.password}`,
    '',
    '# 旧 updater 行 → 新分发模块行；apiBase 同样钉到本地关闭端口（测试装配，不连真 GitHub）。',
    '- id: harness-distribution',
    '  name: dsh-harness/distribution',
    '  config:',
    '    apiBase: http://127.0.0.1:9',
    '',
  ].join('\n')
}

function ensureTarball() {
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'packages', 'dsh-harness', 'package.json'), 'utf8')).version
  const tgz = path.join(ROOT, 'build', 'release', `dsh-harness-${version}.tgz`)
  if (skipPack && fs.existsSync(tgz)) return tgz
  return null
}

async function packTarball() {
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'packages', 'dsh-harness', 'package.json'), 'utf8')).version
  const tgz = path.join(ROOT, 'build', 'release', `dsh-harness-${version}.tgz`)
  if (skipPack && fs.existsSync(tgz)) return tgz
  console.log(`== 打包 dsh-harness ${version}（tools/release/pack.mjs）`)
  const packed = await run(process.execPath, [path.join(ROOT, 'tools/release/pack.mjs')], {
    cwd: ROOT,
    env: process.env,
    timeout: 600_000,
    label: 'release:pack',
  })
  if (packed.code !== 0) fail(`release:pack 失败：${tail(packed.stdout, 10)}\n${tail(packed.stderr, 20)}`)
  if (!fs.existsSync(tgz)) fail(`没有产出 ${tgz}`)
  return tgz
}

function profileSummary(profile) {
  return {
    bundles: Array.isArray(profile?.dsh?.profile?.bundles) ? profile.dsh.profile.bundles : [],
    dependencies: profile?.dependencies ?? {},
  }
}

async function main() {
  await fsp.rm(ISO_ROOT, { recursive: true, force: true })
  await fsp.mkdir(DSH_HOME, { recursive: true })
  await fsp.mkdir(USER_HOME, { recursive: true })
  await fsp.mkdir(ARTIFACTS, { recursive: true })
  if (await portInUse(PORT)) fail(`端口 ${PORT} 已被占用（先清掉占用进程）`)

  const env = childEnv({ dshHome: DSH_HOME, userHome: USER_HOME })
  const profileDir = path.join(DSH_HOME, 'profiles', 'web')

  console.log('== 1) 准备旧八包源码（main）并装进隔离 profile')
  await prepareOldSources()
  for (const pkg of OLD) {
    const install = await run(process.execPath, [DSH_BIN, 'plugin', '--profile', 'web', 'add', path.join(OLD_SRC, pkg.dir)], {
      env,
      cwd: ISO_ROOT,
      timeout: 240_000,
      label: `装旧包 ${pkg.dir}`,
    })
    if (install.code !== 0) fail(`装旧包 ${pkg.dir} 失败：${tail(`${install.stdout}\n${install.stderr}`, 25)}`)
  }
  const oldProfile = profileSummary(await readJson(path.join(profileDir, 'package.json')))
  check(
    'O1 旧八包全装齐（profile bundles 8 个 + dependencies 8 个、都是 link 本地源码）',
    OLD.every((pkg) => oldProfile.bundles.includes(pkg.name)) &&
      OLD.every((pkg) => typeof oldProfile.dependencies[pkg.name] === 'string') &&
      Object.keys(oldProfile.dependencies).length === 8,
    `bundles=${oldProfile.bundles.length} deps=${Object.keys(oldProfile.dependencies).length}`,
  )

  console.log('== 2) 造旧数据（leftpanel / context-domains / archify / horon / credentials）')
  await seedData()
  const legacyHash = sha256(path.join(DSH_HOME, '.credentials.yaml'))

  const mock = await startMockVault()
  await fsp.writeFile(path.join(profileDir, 'cordis.patch.yml'), userPatchOld(mock), 'utf8')

  console.log('== 3) 起旧 DSH，核对旧服务 / 旧页面 / 旧数据')
  const oldDsh = await startDsh({
    dshBin: DSH_BIN,
    port: PORT,
    env,
    extraEnv: { NODE_EXTRA_CA_CERTS: mock.certPath },
    logPath: path.join(ARTIFACTS, 'old-web.log'),
    label: '迁移前旧 DSH',
  })
  try {
    const cookie = await tokenCookie(oldDsh.tokenUrl)
    const left = await httpJson(PORT, cookie, '/api/left-panel/state')
    check('O2 旧 /api/left-panel/state 200 且读到种子状态', left.status === 200 && (left.json?.value ?? left.json)?.hidden?.includes?.('migration-demo-panel'), `status=${left.status}`)
    const cdHealth = await httpJson(PORT, cookie, '/context-domains/api/health')
    check('O3 旧 /context-domains/api/health 200', cdHealth.status === 200 && cdHealth.json?.ok === true)
    const arch = await httpJson(PORT, cookie, '/dsh-archify-projects/projects')
    const archProjects = arch.json?.value?.projects ?? []
    check('O4 旧 archify 服务读到种子项目', arch.status === 200 && archProjects.some((item) => item.id === 'proj-migration-1'), `projects=${archProjects.length}`)
    const horon = await httpJson(PORT, cookie, '/dsh-horon/_dsh/status')
    check('O5 旧 Horon 状态 200 且数据目录 = 隔离 HOME/.horon', horon.status === 200 && horon.text.includes(path.join(USER_HOME, '.horon')), `status=${horon.status}`)
    const cred = await httpJson(PORT, cookie, '/api/credentials-vaultwarden/state')
    const credValue = cred.json?.value ?? {}
    check(
      'O6 旧凭证服务 ready：legacy ref 迁移进 Vaultwarden（credentialFormatVersion=1，credentials≥1）',
      cred.status === 200 && credValue.state === 'ready' && credValue.credentialFormatVersion === 1 && Number(credValue.counts?.credentials ?? 0) >= 1,
      `state=${String(credValue.state)} fmt=${String(credValue.credentialFormatVersion)} counts=${JSON.stringify(credValue.counts)}`,
    )
    const updater = await httpJson(PORT, cookie, '/api/plugin-updater/state')
    check('O7 旧 updater 状态 200（apiBase 钉在 127.0.0.1:9，不连真 GitHub）', updater.status === 200 && updater.json?.ok === true && updater.json?.value?.stale === true)
    const oldLog = oldDsh.log()
    check('O8 旧 DSH 启动日志无 did not activate', !oldLog.includes('did not activate'))

    const browser = await openBrowser({ userDataDir: BROWSER_PROFILE })
    try {
      const page = browser.page
      await openCockpit(page, oldDsh.tokenUrl)
      const tabs = await readTabs(page)
      check('O9 旧驾驶舱 10 页（旧八包的页面都在）', tabs.length === 10, `tabs=${tabs.length}: ${JSON.stringify(tabs)}`)
      const designIndex = tabs.indexOf('设计系统')
      await page.locator(COCKPIT_ENTRY.tab).nth(designIndex).click({ timeout: 10_000 })
      await page.locator('.dsg-root[data-dsh-design-system]').first().waitFor({ state: 'visible', timeout: 15_000 })
      check('O10 旧「设计系统」页能打开', designIndex >= 0, `index=${designIndex}`)
      // 真正的冻结键名（contract-guard id `storage.horon.theme` 的值）是 `horon:theme`。
      await page.evaluate(() => localStorage.setItem('horon:theme', 'dark'))
      const stored = await page.evaluate(() => localStorage.getItem('horon:theme'))
      check('O11 旧浏览器写入 localStorage horon:theme=dark（冻结键 storage.horon.theme）', stored === 'dark', String(stored))
    } finally {
      await browser.close()
    }
  } finally {
    await oldDsh.stop()
  }
  check('O12 旧 DSH 已停、端口释放', await waitPortFree(PORT), `port ${PORT}`)

  // 反向验证：迁移前删掉一份旧数据（对应断言必须红）。
  if (reverse !== null) {
    const targets = {
      'left-panel': path.join(DSH_HOME, 'left-panel.json'),
      'context-domains': path.join(DSH_HOME, 'context-domains', 'state.json'),
      archify: path.join(DSH_HOME, 'dsh-archify-projects', 'projects.json'),
      memory: path.join(USER_HOME, '.horon', 'horon.db'),
      credentials: path.join(DSH_HOME, '.credentials.yaml'),
    }
    await fsp.rm(targets[reverse], { force: true })
    console.log(`   反向验证：迁移前删掉旧数据 ${targets[reverse]}`)
  }

  console.log('== 4) 按迁移步骤：卸旧八包 → 改用户层补丁 → 装 dsh-harness tarball')
  for (const pkg of OLD) {
    const removed = await run(process.execPath, [DSH_BIN, 'plugin', '--profile', 'web', 'remove', pkg.name], {
      env,
      cwd: ISO_ROOT,
      timeout: 240_000,
      label: `卸旧包 ${pkg.name}`,
    })
    if (removed.code !== 0) fail(`卸旧包 ${pkg.name} 失败：${tail(`${removed.stdout}\n${removed.stderr}`, 20)}`)
  }
  const afterRemove = profileSummary(await readJson(path.join(profileDir, 'package.json')))
  check(
    'M1 旧八包已全部卸掉（dependencies 为空、bundles 只剩 base + web-app）',
    Object.keys(afterRemove.dependencies).length === 0 && afterRemove.bundles.length === 2,
    `deps=${Object.keys(afterRemove.dependencies).length} bundles=${afterRemove.bundles.length}`,
  )

  await fsp.writeFile(path.join(profileDir, 'cordis.patch.yml'), userPatchNew(mock), 'utf8')
  const patchText = await fsp.readFile(path.join(profileDir, 'cordis.patch.yml'), 'utf8')
  check(
    'M2 用户层补丁改到新行（harness-credentials 三字段 + harness-distribution；不写 disabled: true）',
    patchText.includes('- id: harness-credentials') &&
      patchText.includes('backend: vaultwarden') &&
      patchText.includes('- id: harness-distribution') &&
      !patchText.includes('disabled: true') &&
      !patchText.includes('- id: credentials-vaultwarden'),
  )

  const tgz = await packTarball()
  const addNew = await run(process.execPath, [DSH_BIN, 'plugin', '--profile', 'web', 'add', tgz], {
    env,
    cwd: ISO_ROOT,
    timeout: 240_000,
    label: '装 dsh-harness tarball',
  })
  if (addNew.code !== 0) fail(`装 dsh-harness tarball 失败：${tail(`${addNew.stdout}\n${addNew.stderr}`, 25)}`)
  const newProfile = profileSummary(await readJson(path.join(profileDir, 'package.json')))
  const newVersion = JSON.parse(fs.readFileSync(path.join(profileDir, 'node_modules', 'dsh-harness', 'package.json'), 'utf8')).version
  check(
    'M3 新包装上（profile 依赖是 tarball、bundles 启用 dsh-harness、版本 0.1.0）',
    newProfile.bundles.includes('dsh-harness') &&
      String(newProfile.dependencies['dsh-harness'] ?? '').includes('.tgz') &&
      newVersion === '0.1.0',
    `dep=${String(newProfile.dependencies['dsh-harness']).replace(ROOT, '<repo>')} version=${newVersion}`,
  )

  console.log('== 5) 起新 DSH，核对数据都在 + 12 页')
  const newDsh = await startDsh({
    dshBin: DSH_BIN,
    port: PORT,
    env,
    extraEnv: { NODE_EXTRA_CA_CERTS: mock.certPath },
    logPath: path.join(ARTIFACTS, 'new-web.log'),
    label: '迁移后新 DSH',
  })
  try {
    const cookie = await tokenCookie(newDsh.tokenUrl)
    const log = newDsh.log()
    check('M4 新启动日志无 did not activate / has been registered', !log.includes('did not activate') && !log.includes('has been registered'))

    const registry = await httpJson(PORT, cookie, '/api/harness/registry')
    const activeRows = Array.isArray(registry.json?.activeRowNames) ? registry.json.activeRowNames : []
    const activeModules = Array.isArray(registry.json?.activeModules) ? registry.json.activeModules : []
    check('M5 8 行 ACTIVE + 6 个模块', activeRows.length === 8 && activeModules.length === 6, `rows=${activeRows.length} modules=${activeModules.length}`)
    const rowIds = Array.isArray(registry.json?.rows) ? registry.json.rows.map((row) => row.id) : []
    check('M6 旧行 id 不再出现在注册表（旧八行已清）', OLD_ROW_IDS.every((id) => !rowIds.includes(id)), `rows=${rowIds.join(',')}`)

    const health = await httpJson(PORT, cookie, '/context-domains/api/health')
    check('M7 /context-domains/api/health 版本 0.1.0', health.status === 200 && health.json?.value?.version === '0.1.0', String(health.json?.value?.version))
    const updater = await httpJson(PORT, cookie, '/api/plugin-updater/state')
    const pkgRow = (updater.json?.value?.packages ?? []).find((item) => item.name === 'dsh-harness')
    check('M8 /api/plugin-updater/state installedVersion 0.1.0', updater.status === 200 && pkgRow?.installedVersion === '0.1.0', String(pkgRow?.installedVersion))

    // ── 旧数据都还在且被新模块读到 ──
    const left = await httpJson(PORT, cookie, '/api/left-panel/state')
    const leftValue = left.json?.value ?? left.json
    check(
      'D1 旧数据：left-panel.json 原样读（hidden + 集合 selectedId 保留）',
      left.status === 200 &&
        Array.isArray(leftValue?.hidden) &&
        leftValue.hidden.includes('migration-demo-panel') &&
        leftValue?.collection?.selectedId === 'cockpit',
      JSON.stringify(leftValue).slice(0, 180),
    )
    const presets = await httpJson(PORT, cookie, '/context-domains/api/presets')
    const presetList = presets.json?.value?.presets ?? []
    check(
      'D2 旧数据：context-domains 技能预设仍生效（GET /presets 读得到）',
      presets.status === 200 && presetList.some((item) => item.id === 'preset-migration' && item.name === '迁移演练预设'),
      `presets=${presetList.length}`,
    )
    const arch = await httpJson(PORT, cookie, '/dsh-archify-projects/projects')
    const archProjects = arch.json?.value?.projects ?? []
    check(
      'D3 旧数据：archify 项目列表还在（projects.json 原样读）',
      arch.status === 200 && archProjects.some((item) => item.id === 'proj-migration-1' && item.name === '迁移演练项目'),
      `projects=${archProjects.length}`,
    )
    const horon = await httpJson(PORT, cookie, '/dsh-horon/_dsh/status')
    const dbFile = path.join(USER_HOME, '.horon', 'horon.db')
    check(
      'D4 旧数据：Horon 数据目录/数据库原样在（~/.horon/horon.db）',
      horon.status === 200 && horon.text.includes(path.join(USER_HOME, '.horon')) && fs.existsSync(dbFile),
      `db=${fs.existsSync(dbFile)}`,
    )
    const cred = await httpJson(PORT, cookie, '/api/credentials-vaultwarden/state')
    const credValue = cred.json?.value ?? {}
    check(
      'D5 旧数据：凭证读得到（新门面行 backend=vaultwarden ready、Vaultwarden 里旧 ref 迁移的凭证还在、legacy yaml 未变）',
      cred.status === 200 &&
        credValue.backend === 'vaultwarden' &&
        credValue.state === 'ready' &&
        Number(credValue.counts?.credentials ?? 0) >= 1 &&
        fs.existsSync(path.join(DSH_HOME, '.credentials.yaml')) &&
        sha256(path.join(DSH_HOME, '.credentials.yaml')) === legacyHash,
      `backend=${String(credValue.backend)} state=${String(credValue.state)} counts=${JSON.stringify(credValue.counts)}`,
    )
    check(
      'D6 旧文件都还在原路径（不搬数据）',
      ['left-panel.json', 'context-domains/state.json', 'dsh-archify-projects/projects.json', 'state/credentials-vaultwarden/state.json', '.credentials.yaml']
        .every((rel) => fs.existsSync(path.join(DSH_HOME, rel))) && fs.existsSync(dbFile),
    )

    // ── 浏览器：12 页全开 + localStorage 保留 + 旧页不额外出现 ──
    const browser = await openBrowser({ userDataDir: BROWSER_PROFILE })
    try {
      const page = browser.page
      await openCockpit(page, newDsh.tokenUrl)
      const result = await walkPages(page, PAGE_CATALOG, { allowed: DEFAULT_ALLOWED_FAILURES })
      const expectedLabels = PAGE_CATALOG.map((entry) => entry.label)
      check(
        'M9 驾驶舱 12 个标签与页面目录一致（顺序 / 标签；旧 10 页不额外出现）',
        JSON.stringify(result.tabs) === JSON.stringify(expectedLabels),
        `tabs=${JSON.stringify(result.tabs)}`,
      )
      check(
        'M10 12 页逐个打开，运行期 key 逐条对得上',
        result.opened.length === 12 && result.opened.every((entry, index) => entry.activeKey === PAGE_CATALOG[index].key),
        result.opened.map((entry) => `${entry.key}:${String(entry.activeKey)}`).join(' '),
      )
      const bad = result.failures.filter(
        (entry) =>
          entry.pageErrors.length > 0 ||
          entry.unexpectedConsole.length > 0 ||
          entry.unexpectedFailed.length > 0 ||
          entry.unexpectedRequestFailures.length > 0,
      )
      check(
        'M11 12 页 0 未预期 console error / 4xx/5xx / 网络失败（只放行 4 条 horon 503/404）',
        bad.length === 0,
        bad.length === 0 ? '' : JSON.stringify(bad).slice(0, 600),
      )
      const stored = await page.evaluate(() => localStorage.getItem('horon:theme'))
      check('M12 浏览器 localStorage 保留（horon:theme=dark，旧浏览器 profile 原样）', stored === 'dark', String(stored))
    } finally {
      await browser.close()
    }
  } finally {
    await newDsh.stop()
  }
  check('M13 新 DSH 已停、端口释放', await waitPortFree(PORT), `port ${PORT}`)

  await mock.stop()
  check('收尾：假 Vaultwarden 已停、端口释放', !(await portInUse(mock.port)), `port ${mock.port}`)

  // 反向验证结论：对应断言必须红。
  if (reverse !== null) {
    const expected = REVERSE_CASES[reverse]
    const red = checks.some((entry) => entry.name.startsWith(expected) && !entry.ok)
    check(
      `反向验证（--reverse ${reverse}）：删掉旧数据后 ${expected} 断言必须红`,
      red,
      red ? '预期失败已命中（红）' : '断言意外通过（没有红）',
    )
  }
}

let fatal = null
try {
  await main()
} catch (error) {
  fatal = error
  console.error(`\ncheck-migration 异常：${error?.stack ?? error}`)
}

const failed = checks.filter((entry) => !entry.ok)
const reverseCase = reverse === null ? null : REVERSE_CASES[reverse]
const reverseValidated = reverseCase !== null && checks.some((entry) => entry.name.startsWith(reverseCase) && !entry.ok)
const summary = `结果：${checks.length - failed.length} PASS / ${failed.length} FAIL`
console.log(`\n${summary}`)
if (failed.length > 0) console.log(`失败项：\n${failed.map((entry) => `  - ${entry.name}${entry.detail === '' ? '' : ` — ${entry.detail}`}`).join('\n')}`)
if (reverseCase !== null) console.log(`反向验证口径：只要求 ${reverseCase} 断言红（预期：${reverseValidated ? '已命中' : '未命中'}）`)

await fsp.writeFile(
  path.join(ISO_ROOT, 'migration-summary.txt'),
  `${summary}\nfatal=${fatal === null ? 'none' : fatal.message}\nreverse=${reverse ?? 'none'}\n${checks.map((entry) => `${entry.ok ? 'PASS' : 'FAIL'} ${entry.name}${entry.detail === '' ? '' : ` — ${entry.detail}`}`).join('\n')}\n`,
  'utf8',
).catch(() => {})

const passed = fatal === null && (reverseCase === null ? failed.length === 0 : reverseValidated)
if (!passed) {
  console.log(`隔离目录保留（失败排查）：${ISO_ROOT}`)
  process.exit(1)
}
if (keepIso) {
  console.log(`隔离目录保留（--keep-iso）：${ISO_ROOT}`)
} else {
  await fsp.rm(ISO_ROOT, { recursive: true, force: true })
  console.log(`隔离目录已清理：${ISO_ROOT}（${fs.existsSync(ISO_ROOT) ? '仍存在！' : '已删除'}）`)
}
console.log(reverse === null ? 'migration drill 通过（旧八包 → dsh-harness，数据都在）' : `migration drill 反向验证通过（--reverse ${reverse}：${REVERSE_CASES[reverse]} 必须红）`)
