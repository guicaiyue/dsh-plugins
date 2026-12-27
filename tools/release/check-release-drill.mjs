#!/usr/bin/env node
// R3 发布演练（不连真 GitHub；桩只在 127.0.0.1）。
//
// 两段演练：
//   A. 按 Release 地址装：本地 HTTP 桩按 GitHub Release 路径形状提供
//      `…/releases/download/dsh-harness-v0.1.0/{dsh-harness-0.1.0.tgz,dsh-harness.tgz}`；
//      全新隔离 DSH 用真实 `dsh plugin --profile web add <release-url>` 装 0.1.0，起 DSH 核版本；
//      再用 `K13_PACKAGE_SOURCE=<release-url>` 跑整包页面测试。
//   B. 更新链路：隔离 DSH 的 `harness-distribution` 用户层配置把 `apiBase` 指向本地 mock GitHub API；
//      依次验证：mock 返回 500（stale/错误态不崩）→ 资产版本号对不上（更新失败、仍是 0.1.0）→
//      资产 404（更新失败）→ 资产是真正的 0.2.0 tarball（`POST /api/plugin-updater/update` 装成 0.2.0）；
//      重启后 installedVersion 0.2.0、`/context-domains/api/health` 版本 0.2.0、驾驶舱各页仍全开。
//      **升级后 Horon 复验**：`horon` 工具 login/create_concept/read_concept 真跑、技能 `horon-cli`+
//      `horon-project` 真注册且正文来自运行时手册、`/dsh-horon/api/reviews` 真列表、approve / rollback
//      按库里的真快照核对效果、旧静态控制台 `/dsh-horon/` 必须 404。
//
// 坐标（默认值固定，可用环境变量覆盖）：
//   RELEASE_DRILL_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-r2/release-drill
//   RELEASE_DRILL_PORT_A1=13245（演练 A 预检 DSH） RELEASE_DRILL_PORT_A2=13246（K13）
//   RELEASE_DRILL_PORT_B=13247（演练 B）
//
// 用法：node tools/release/check-release-drill.mjs [--only a|b] [--keep-iso] [--skip-pack]
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  DEFAULT_DSH_BIN,
  childEnv,
  httpJson,
  openBrowser,
  openCockpit,
  portInUse,
  readTabs,
  run,
  startDsh,
  startStub,
  sleep,
  tail,
  tokenCookie,
  walkPages,
  waitPortFree,
  assertIsolated,
  COCKPIT_ENTRY,
} from './lib/drill.mjs'
import { DEFAULT_ALLOWED_FAILURES, PAGE_CATALOG, isHoronSubpage } from '../../packages/dsh-harness/tests/pages/page-catalog.mjs'

const UPDATER_PAGE = PAGE_CATALOG.find((entry) => entry.key === 'plugin-updater')
const PLUGIN_UPDATER_LABEL = UPDATER_PAGE.label
const PLUGIN_UPDATER_SELECTOR = UPDATER_PAGE.selector

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const ISO_ROOT = path.resolve(process.env.RELEASE_DRILL_ISO_ROOT ?? '/home/xirizhi/work/tmp/2026-12-23/iso-r2/release-drill')
const PORT_A1 = Number(process.env.RELEASE_DRILL_PORT_A1 ?? '13245')
const PORT_A2 = Number(process.env.RELEASE_DRILL_PORT_A2 ?? '13246')
const PORT_B = Number(process.env.RELEASE_DRILL_PORT_B ?? '13247')
const DSH_BIN = DEFAULT_DSH_BIN

const args = process.argv.slice(2)
const keepIso = args.includes('--keep-iso')
const skipPack = args.includes('--skip-pack')
const only = (() => {
  const index = args.indexOf('--only')
  if (index >= 0) return args[index + 1] ?? 'both'
  return 'both'
})()
if (args.includes('--help') || args.includes('-h')) {
  console.log('用法：node tools/release/check-release-drill.mjs [--only a|b] [--keep-iso] [--skip-pack]')
  process.exit(0)
}

assertIsolated('RELEASE_DRILL_ISO_ROOT', ISO_ROOT)
for (const [name, port] of [['A1', PORT_A1], ['A2', PORT_A2], ['B', PORT_B]]) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error(`端口 ${name} 不合法：${port}`)
}

const checks = []
function check(name, ok, detail = '') {
  checks.push({ name, ok: Boolean(ok), detail })
  const line = `${ok ? 'PASS' : 'FAIL'} ${name}${detail === '' ? '' : ` — ${detail}`}`
  console.log(ok ? line : `\x1b[31m${line}\x1b[0m`)
  return Boolean(ok)
}

function fail(message) {
  console.error(`check-release-drill failed: ${message}`)
  process.exit(1)
}

async function readJson(file) {
  return JSON.parse(await fsp.readFile(file, 'utf8'))
}

function versionOfInstalled(profileDir) {
  const pkgFile = path.join(profileDir, 'node_modules', 'dsh-harness', 'package.json')
  if (!fs.existsSync(pkgFile)) return null
  return JSON.parse(fs.readFileSync(pkgFile, 'utf8')).version
}

// ── 0. 打两份 tarball：0.1.0（现版本）与 0.2.0（临时把 package.json 版本改高再打，随后还原） ──

const PKG_FILE = path.join(ROOT, 'packages', 'dsh-harness', 'package.json')
const ORIGINAL_PKG_TEXT = fs.readFileSync(PKG_FILE, 'utf8')
const BASE_VERSION = JSON.parse(ORIGINAL_PKG_TEXT).version
const NEXT_VERSION = '0.2.0'

async function packTarballs() {
  const tgzDir = path.join(ISO_ROOT, 'tgz')
  const out01 = path.join(tgzDir, '0.1.0')
  const out02 = path.join(tgzDir, '0.2.0')
  const tgz01 = path.join(out01, `dsh-harness-${BASE_VERSION}.tgz`)
  const tgz02 = path.join(out02, `dsh-harness-${NEXT_VERSION}.tgz`)
  if (skipPack && fs.existsSync(tgz01) && fs.existsSync(tgz02)) return { tgz01, tgz02 }
  if (BASE_VERSION !== '0.1.0') throw new Error(`本演练按 0.1.0 → ${NEXT_VERSION} 写：当前版本是 ${BASE_VERSION}`)

  await fsp.mkdir(out01, { recursive: true })
  await fsp.mkdir(out02, { recursive: true })
  console.log(`== 打包 ${BASE_VERSION}（tools/release/pack.mjs --out ${out01}）`)
  const first = await run(process.execPath, [path.join(ROOT, 'tools/release/pack.mjs'), '--out', out01], {
    cwd: ROOT,
    env: process.env,
    timeout: 600_000,
    label: `release:pack ${BASE_VERSION}`,
  })
  if (first.code !== 0) fail(`打 ${BASE_VERSION} tarball 失败：\n${tail(first.stdout, 10)}\n${tail(first.stderr, 20)}`)

  console.log(`== 临时改版本为 ${NEXT_VERSION} 再打一份（随后还原 package.json）`)
  try {
    const bumped = JSON.parse(ORIGINAL_PKG_TEXT)
    bumped.version = NEXT_VERSION
    await fsp.writeFile(PKG_FILE, `${JSON.stringify(bumped, null, 2)}\n`, 'utf8')
    const second = await run(process.execPath, [path.join(ROOT, 'tools/release/pack.mjs'), '--out', out02], {
      cwd: ROOT,
      env: process.env,
      timeout: 600_000,
      label: `release:pack ${NEXT_VERSION}`,
    })
    if (second.code !== 0) fail(`打 ${NEXT_VERSION} tarball 失败：\n${tail(second.stdout, 10)}\n${tail(second.stderr, 20)}`)
  } finally {
    await fsp.writeFile(PKG_FILE, ORIGINAL_PKG_TEXT, 'utf8')
  }
  if (fs.readFileSync(PKG_FILE, 'utf8') !== ORIGINAL_PKG_TEXT) fail('package.json 没有还原（字节不一致）')
  if (!fs.existsSync(tgz01)) fail(`没有产出 ${tgz01}`)
  if (!fs.existsSync(tgz02)) fail(`没有产出 ${tgz02}`)
  return { tgz01, tgz02 }
}

// ── 本地桩：GitHub Release 路径形状的 tarball + mock GitHub Releases API ──────────────

function createStubState({ tgz01, tgz02 }) {
  const bytes01 = fs.readFileSync(tgz01)
  const bytes02 = fs.readFileSync(tgz02)
  const state = {
    // ok = 0.2.0 真资产；mismatch = 0.2.0 资产地址返回 0.1.0 内容；missing = 资产 404；
    // error500 = Releases API 500（降级态）
    mode: 'ok',
    requests: [],
    bytes01,
    bytes02,
  }
  const releases = () => [
    {
      id: 1002,
      tag_name: `dsh-harness-v${NEXT_VERSION}`,
      name: `dsh-harness v${NEXT_VERSION}`,
      draft: false,
      prerelease: false,
      html_url: 'https://github.com/guicaiyue/dsh-plugins/releases/tag/dsh-harness-v0.2.0',
      published_at: '2026-12-24T00:00:00Z',
      created_at: '2026-12-24T00:00:00Z',
      updated_at: '2026-12-24T00:00:00Z',
      assets: [
        {
          name: `dsh-harness-${NEXT_VERSION}.tgz`,
          browser_download_url: `${state.base}/guicaiyue/dsh-plugins/releases/download/dsh-harness-v${NEXT_VERSION}/dsh-harness-${NEXT_VERSION}.tgz`,
          size: bytes02.length,
          updated_at: '2026-12-24T00:00:00Z',
        },
      ],
    },
    {
      id: 1001,
      tag_name: `dsh-harness-v${BASE_VERSION}`,
      name: `dsh-harness v${BASE_VERSION}`,
      draft: false,
      prerelease: false,
      html_url: 'https://github.com/guicaiyue/dsh-plugins/releases/tag/dsh-harness-v0.1.0',
      published_at: '2026-12-20T00:00:00Z',
      created_at: '2026-12-20T00:00:00Z',
      updated_at: '2026-12-20T00:00:00Z',
      assets: [
        {
          name: `dsh-harness-${BASE_VERSION}.tgz`,
          browser_download_url: `${state.base}/guicaiyue/dsh-plugins/releases/download/dsh-harness-v${BASE_VERSION}/dsh-harness-${BASE_VERSION}.tgz`,
          size: bytes01.length,
          updated_at: '2026-12-20T00:00:00Z',
        },
      ],
    },
  ]
  return { state, releases }
}

function serveTarball(res, bytes) {
  res.writeHead(200, {
    'content-type': 'application/octet-stream',
    'content-length': String(bytes.length),
    'accept-ranges': 'none',
  })
  res.end(bytes)
}

// ── 通用：装 0.1.0（Release URL）→ 读 profile ─────────────────────────────────────

async function installFromReleaseUrl({ workDir, releaseUrl, label }) {
  const dshHome = path.join(workDir, 'home')
  const userHome = path.join(workDir, 'home-user')
  await fsp.rm(workDir, { recursive: true, force: true })
  await fsp.mkdir(dshHome, { recursive: true })
  await fsp.mkdir(userHome, { recursive: true })
  const env = childEnv({ dshHome, userHome })
  const install = await run(
    process.execPath,
    [DSH_BIN, 'plugin', '--profile', 'web', 'add', releaseUrl],
    { env, cwd: workDir, timeout: 240_000, label },
  )
  if (install.code !== 0) {
    fail(`${label} 失败（退出码 ${install.code}）：\n${tail(install.stdout, 15)}\n${tail(install.stderr, 25)}`)
  }
  const profileDir = path.join(dshHome, 'profiles', 'web')
  const profile = await readJson(path.join(profileDir, 'package.json'))
  const dep = profile?.dependencies?.['dsh-harness']
  const bundles = profile?.dsh?.profile?.bundles ?? []
  return { dshHome, userHome, profileDir, profile, dependency: dep, bundles, version: versionOfInstalled(profileDir) }
}

// ── 演练 A：按 Release 地址装 + K13 整包页面测试 ─────────────────────────────────────

async function drillA(stub, releaseUrl01) {
  console.log('\n== 演练 A：按 Release 地址装 dsh-harness 0.1.0 → 起 DSH → 整包页面测试')
  const aRoot = path.join(ISO_ROOT, 'a')
  const preflight = await installFromReleaseUrl({ workDir: path.join(aRoot, 'preflight'), releaseUrl: releaseUrl01, label: '演练 A 预检：plugin add <release-url>' })
  check('A1 按 Release 地址装 0.1.0：dsh plugin add 退出码 0', true, releaseUrl01.replace(/127\.0\.0\.1:\d+/, '127.0.0.1:<stub>'))
  check('A2 profile 依赖是 Release 地址（不是 link/本地路径）', preflight.dependency === releaseUrl01, String(preflight.dependency))
  check('A3 profile bundles 启用 dsh-harness', preflight.bundles.includes('dsh-harness'), JSON.stringify(preflight.bundles))
  check('A4 安装版本 0.1.0', preflight.version === '0.1.0', String(preflight.version))

  if (await portInUse(PORT_A1)) fail(`端口 ${PORT_A1} 已被占用`)
  const envA1 = childEnv({ dshHome: preflight.dshHome, userHome: preflight.userHome })
  const dsh = await startDsh({
    dshBin: DSH_BIN,
    port: PORT_A1,
    env: envA1,
    logPath: path.join(aRoot, 'preflight-web.log'),
    label: '演练 A 预检 DSH',
  })
  try {
    const cookie = await tokenCookie(dsh.tokenUrl)
    const health = await httpJson(PORT_A1, cookie, '/context-domains/api/health')
    check('A5 起隔离 DSH：/context-domains/api/health 200', health.status === 200, `status=${health.status}`)
    check('A6 /health.version = 0.1.0', health.json?.value?.version === '0.1.0', String(health.json?.value?.version))
    const log = dsh.log()
    check('A7 启动日志无 did not activate / has been registered', !log.includes('did not activate') && !log.includes('has been registered'))
  } finally {
    await dsh.stop()
  }
  check('A8 预检 DSH 已停、端口释放', await waitPortFree(PORT_A1), `port ${PORT_A1}`)

  // K13 整包页面测试：K13_PACKAGE_SOURCE 覆盖装包来源为 Release 地址（默认行为不变）。
  if (await portInUse(PORT_A2)) fail(`端口 ${PORT_A2} 已被占用`)
  const k13Iso = path.join(aRoot, 'k13')
  const k13Log = path.join(aRoot, 'k13-playwright.log')
  console.log(`== 演练 A：K13 整包页面测试（K13_PACKAGE_SOURCE=<release-url>，端口 ${PORT_A2}）`)
  const k13Env = {
    ...process.env,
    K13_ISO_ROOT: k13Iso,
    K13_PORT: String(PORT_A2),
    K13_DSH_BIN: DSH_BIN,
    K13_PACKAGE_SOURCE: releaseUrl01,
  }
  const k13 = await run('pnpm', ['exec', 'playwright', 'test'], {
    cwd: path.join(ROOT, 'packages', 'dsh-harness'),
    env: k13Env,
    timeout: 900_000,
    label: 'K13 整包页面测试',
  })
  await fsp.writeFile(k13Log, `${k13.stdout}\n${k13.stderr}`, 'utf8').catch(() => {})
  const out = `${k13.stdout}\n${k13.stderr}`
  const expected = Number(/\bRunning (\d+) tests?\b/.exec(out)?.[1] ?? '0')
  const passed = Number(/\b(\d+)\s+passed\b/.exec(out)?.[1] ?? '0')
  check('A9 K13 整包页面测试退出码 0', k13.code === 0, `exit=${k13.code}`)
  check('A10 K13 所有整包页面测试通过', expected >= PAGE_CATALOG.length && passed === expected, `passed=${passed}/${expected}`)
  check('A11 K13 输出没有 failed', !/\b\d+\s+failed\b/.test(out), '')
  check('A12 K13 后端口释放', await waitPortFree(PORT_A2), `port ${PORT_A2}（K13 afterAll 收尾）`)
  await fsp.writeFile(path.join(aRoot, 'k13-summary.txt'), `exit=${k13.code} passed=${passed}\n`, 'utf8')
}

// ── 升级后 Horon 复验（B25–B35）：工具 / 技能 / 审核接口 / approve / rollback / 404 ────────────
//
// 全部对着**升级后的那一份 0.2.0 DSH** 真断言：
//   - HTTP 真打 `/dsh-horon/_dsh/status`、`/dsh-horon/api/reviews`、`/dsh-horon/api/reviews/<id>/{approve,rollback}`、
//     `/dsh-horon/`（旧静态控制台已删，必须 404）；
//   - `horon` 工具与两个 skill 跑**安装包/仓库里的真实模块代码**（子进程只替身 Cordis ctx 的
//     `tools.register` / `skills.registerProvider` 接缝），Horon CLI 与本地运行时、数据库都是真的；
//   - 审核快照用 `node:sqlite` 直接种进隔离库里（Horon 上游只在 remote 模式写快照，这个终端是
//     local 模式），approve / rollback 的效果按库里的真实数据核对。
const HORON_PROBE = `
// 升级后 Horon 复验探针（drill 生成，跑真实模块代码 + 真实 Horon CLI）
import path from 'node:path'
import fsp from 'node:fs/promises'
const ROOT = process.argv[2]
const OUT = process.argv[3]
const NAME = process.argv[4]
const CONTENT = process.argv[5]
const { settings } = await import(path.join(ROOT, 'modules/memory/src/host/config.ts'))
const { localEnv } = await import(path.join(ROOT, 'modules/memory/src/host/local-exec.ts'))
const { registerTool } = await import(path.join(ROOT, 'modules/memory/src/host/tool.ts'))
const { registerSkills } = await import(path.join(ROOT, 'modules/memory/src/host/skills.ts'))
const s = settings({})
const out = {
  runtime: { root: s.root, python: s.python, srcDir: s.local.srcDir, dbFile: s.local.dbFile },
  tools: [],
  toolCalls: {},
  skills: [],
  skillContents: {},
}
const defs = []
registerTool(
  { tools: { register(definition) { defs.push(definition); return () => {} } }, effect: (fn) => fn() },
  { root: s.root, python: s.python, env: localEnv(s.local, {}), project: true, projectDir: s.projectDir, projectMissLog: s.projectMissLog },
)
out.tools = defs.map((definition) => ({
  name: definition.name,
  description: definition.description,
  parameters: definition.parameters,
  output: { schema: definition.output?.schema, render: typeof definition.output?.render },
}))
const definition = defs.find((item) => item.name === 'horon')
const call = async (args) => {
  try { return { ok: true, text: await definition.execute({ args }, undefined) } }
  catch (error) { return { ok: false, error: String(error?.message ?? error) } }
}
out.toolCalls.rejected = await call(['compile'])
out.toolCalls.login = await call(['login'])
out.toolCalls.create = await call(['create_concept', NAME, '--content', CONTENT])
out.toolCalls.read = await call(['read_concept', NAME])
let captured = null
registerSkills(
  { inject: (deps, fn) => { if (deps.includes('skills')) fn({ skills: { registerProvider(get) { captured = get() } } }) } },
  { skills: true, project: true, projectDir: s.projectDir, sourceDir: s.local.srcDir },
)
if (captured !== null) {
  out.skills = (await captured.list({})).map((item) => ({ name: item.name, description: item.description }))
  for (const item of await captured.list({})) {
    out.skillContents[item.name] = String((await captured.get(item, { cwd: ROOT })).content ?? '')
  }
}
await fsp.writeFile(OUT, JSON.stringify(out, null, 2), 'utf8')
`

async function horonAfterUpgrade(installed, cookie, bRoot) {
  console.log('\n== B25–B35：升级到 0.2.0 之后的 Horon 复验（工具 / 技能 / 审核 / 回退 / 404）')
  const probeScript = path.join(bRoot, 'horon-probe.mjs')
  await fsp.writeFile(probeScript, HORON_PROBE, 'utf8')
  const tag = `e2-drill-${Date.now()}`

  // 1) 运行时与审核接口：真 HTTP。
  // 运行时由「第一次真正使用」拉起（工具调用会 wait）；B25 的参数就绪断言放到工具跑过之后。
  const reviewsBefore = await httpJson(PORT_B, cookie, '/dsh-horon/api/reviews')
  check(
    'B26 /dsh-horon/api/reviews 200 且返回待审快照数组',
    reviewsBefore.status === 200 && Array.isArray(reviewsBefore.json),
    `status=${reviewsBefore.status} items=${Array.isArray(reviewsBefore.json) ? reviewsBefore.json.length : 'not-array'}`,
  )
  const consolePage = await httpJson(PORT_B, cookie, '/dsh-horon/')
  check(
    'B27 旧静态控制台 /dsh-horon/ 已删（404，不是 200 的 HTML）',
    consolePage.status === 404 && !consolePage.text.includes('<html'),
    `status=${consolePage.status}`,
  )

  // 2) 工具与技能：跑真实模块代码（子进程只替身 ctx 接缝）。
  const probeOut = path.join(bRoot, 'horon-probe.json')
  const contentText = `e2 drill concept ${tag}`
  const probe = await run(process.execPath, [probeScript, ROOT, probeOut, tag, contentText], {
    env: childEnv({ dshHome: installed.dshHome, userHome: installed.userHome }),
    cwd: ROOT,
    timeout: 300_000,
    label: 'horon 工具/技能探针',
  })
  if (probe.code !== 0) {
    fail(`horon 工具/技能探针失败（退出码 ${probe.code}）：\n${tail(probe.stdout, 15)}\n${tail(probe.stderr, 25)}`)
  }
  const report = await readJson(probeOut)
  const tool = (report.tools ?? []).find((item) => item.name === 'horon')
  check(
    'B28 `horon` 工具定义：名称 / args 必填 / output.schema=string / render 是函数',
    tool !== undefined &&
      JSON.stringify(tool.parameters?.required) === JSON.stringify(['args']) &&
      tool.output.schema?.type === 'string' &&
      tool.output.render === 'function',
    tool === undefined ? 'tool missing' : JSON.stringify(tool.parameters?.required),
  )
  check(
    'B29 工具命令面收敛：维护命令（compile）被拒，正名命令（login/create_concept/read_concept）被接受',
    String(report.toolCalls?.rejected?.error ?? '').includes('Unknown command') &&
      report.toolCalls?.login?.ok === true &&
      report.toolCalls?.create?.ok === true &&
      report.toolCalls?.read?.ok === true,
    `rejected=${String(report.toolCalls?.rejected?.error).slice(0, 80)}`,
  )
  const loginText = String(report.toolCalls?.login?.text ?? '')
  check(
    'B30 `horon` 工具 login 真跑通（有输出、无 Traceback、没把手册正文塞回）',
    loginText.trim().length > 0 && !loginText.includes('Traceback') && !loginText.includes('仅限维护'),
    `${loginText.split('\n')[0].slice(0, 120)}（${loginText.length} chars）`,
  )
  const createText = String(report.toolCalls?.create?.text ?? '')
  const readText = String(report.toolCalls?.read?.text ?? '')
  check(
    'B31 `horon` 工具 create_concept → read_concept 真写读（读回的正文含刚写的哨兵）',
    createText.includes(tag) && readText.includes(contentText),
    `create=${createText.length} chars read=${readText.length} chars`,
  )
  // B25：工具调用触发了首次准备之后，状态路由必须报 ready。
  let status = await httpJson(PORT_B, cookie, '/dsh-horon/_dsh/status')
  const deadline = Date.now() + 180_000
  const waitedFrom = Date.now()
  while (status.json?.local?.ready !== true && Date.now() < deadline) {
    await sleep(2000)
    status = await httpJson(PORT_B, cookie, '/dsh-horon/_dsh/status')
  }
  const local = status.json?.local ?? {}
  check(
    'B25 升级后 Horon 运行时 ready（/dsh-horon/_dsh/status 200 + local.ready）',
    status.status === 200 && local.ready === true && typeof local.dbFile === 'string',
    `status=${status.status} ready=${String(local.ready)} db=${String(local.dbFile)} 等待 ${Math.round((Date.now() - waitedFrom) / 1000)}s`,
  )
  const skillNames = (report.skills ?? []).map((item) => item.name)
  const cliBody = String(report.skillContents?.['horon-cli'] ?? '')
  const projectBody = String(report.skillContents?.['horon-project'] ?? '')
  check(
    'B32 技能 horon-cli + horon-project：两个都注册、正文来自运行时手册（login / project 段在）',
    skillNames.includes('horon-cli') && skillNames.includes('horon-project') && cliBody.includes('login') && projectBody.length > 0,
    `skills=${JSON.stringify(skillNames)} cli=${cliBody.length} chars project=${projectBody.length} chars`,
  )

  // 3) approve / rollback：真快照 → 真接口 → 真库效果（node:sqlite 直读）。
  const { DatabaseSync } = await import('node:sqlite')
  const dbFile = local.dbFile
  const conceptRow = () => {
    const db = new DatabaseSync(dbFile)
    try {
      return db.prepare('SELECT id, name, content FROM concepts WHERE name = ?').get(tag) ?? null
    } finally {
      db.close()
    }
  }
  const seedSnapshot = (concept, originalValue) => {
    const db = new DatabaseSync(dbFile)
    try {
      // 上游只在 remote 模式写快照；这里直接种一条「字段被改过」的快照，等价于审核页看到的待审项。
      db.prepare('DELETE FROM snapshots WHERE concept_id = ?').run(concept.id)
      db.prepare(
        'INSERT INTO snapshots (concept_id, concept_name, field, original_value, is_creation, created_at) VALUES (?, ?, ?, ?, 0, ?)',
      ).run(concept.id, concept.name, 'content', originalValue, new Date().toISOString())
    } finally {
      db.close()
    }
  }
  const reviewsFor = async (conceptId) => {
    const list = await httpJson(PORT_B, cookie, '/dsh-horon/api/reviews')
    const items = Array.isArray(list.json) ? list.json : []
    return { status: list.status, items, hit: items.filter((item) => Number(item?.concept_id ?? item?.conceptId) === conceptId) }
  }

  const concept = conceptRow()
  if (concept === null) fail(`工具 create_concept 之后库里找不到概念 ${tag}（${dbFile}）`)
  seedSnapshot(concept, `seeded-original-${tag}`)
  const seeded = await reviewsFor(concept.id)
  check(
    'B33 种一条待审快照后 /dsh-horon/api/reviews 里出现该概念（真快照 → 真列表）',
    seeded.status === 200 && seeded.hit.length > 0,
    `concept=${concept.id} hits=${seeded.hit.length} total=${seeded.items.length}`,
  )
  const approved = await httpJson(PORT_B, cookie, `/dsh-horon/api/reviews/${concept.id}/approve`, { method: 'POST' })
  const afterApprove = await reviewsFor(concept.id)
  check(
    'B34 approve：POST /reviews/<id>/approve 200 + 消息点名概念 + 该概念从待审列表消失',
    approved.status === 200 &&
      String(approved.json?.message ?? '').includes(tag) &&
      afterApprove.hit.length === 0,
    `status=${approved.status} msg=${String(approved.json?.message ?? '').slice(0, 90)} left=${afterApprove.hit.length}`,
  )
  seedSnapshot(concept, `seeded-original-${tag}`)
  const rolled = await httpJson(PORT_B, cookie, `/dsh-horon/api/reviews/${concept.id}/rollback`, { method: 'POST' })
  const restored = conceptRow()
  check(
    'B35 rollback：POST /reviews/<id>/rollback 200 + 概念正文回到快照 original_value（真回退）',
    rolled.status === 200 &&
      String(restored?.content ?? '') === `seeded-original-${tag}` &&
      afterApprove.hit.length === 0,
    `status=${rolled.status} content=${String(restored?.content ?? '').slice(0, 60)}`,
  )
}

// ── 演练 B：更新器走 mock GitHub API 升到 0.2.0 + 降级态 ─────────────────────────────

async function drillB(stub, releaseUrl01, releaseUrl02) {
  console.log('\n== 演练 B：更新器走本地 mock GitHub API（0.1.0 → 0.2.0），含降级态与失败态')
  const bRoot = path.join(ISO_ROOT, 'b')
  const installed = await installFromReleaseUrl({ workDir: path.join(bRoot, 'install'), releaseUrl: releaseUrl01, label: '演练 B：装 0.1.0' })
  check('B1 初始安装 0.1.0（Release 地址）', installed.version === '0.1.0' && installed.dependency === releaseUrl01, `version=${installed.version}`)

  const patch = [
    '# 演练 B：把 updater 的 apiBase 指向本地 mock GitHub API（只绑 127.0.0.1；不连真 GitHub）。',
    '# credentials 走门面行默认 backend: local（不配连接字段）。',
    '- id: harness-distribution',
    '  name: dsh-harness/distribution',
    '  config:',
    `    apiBase: ${stub.base}`,
    '',
  ].join('\n')
  await fsp.writeFile(path.join(installed.profileDir, 'cordis.patch.yml'), patch, 'utf8')

  if (await portInUse(PORT_B)) fail(`端口 ${PORT_B} 已被占用`)
  const envB = childEnv({ dshHome: installed.dshHome, userHome: installed.userHome })
  const readInstall = () => ({
    dependency: JSON.parse(fs.readFileSync(path.join(installed.profileDir, 'package.json'), 'utf8'))?.dependencies?.['dsh-harness'] ?? null,
    version: versionOfInstalled(installed.profileDir),
  })
  const readState = async (cookie) => httpJson(PORT_B, cookie, '/api/plugin-updater/state?refresh=1')
  const doUpdate = async (cookie) =>
    httpJson(PORT_B, cookie, '/api/plugin-updater/update', { method: 'POST', body: { name: 'dsh-harness', refresh: true } })
  const pkgRow = (state) => state?.json?.value?.packages?.find((item) => item.name === 'dsh-harness') ?? null

  let dsh = await startDsh({
    dshBin: DSH_BIN,
    port: PORT_B,
    env: envB,
    logPath: path.join(bRoot, 'web-1.log'),
    label: '演练 B DSH（0.1.0）',
  })
  let cookie = await tokenCookie(dsh.tokenUrl)
  try {
    // B2–B7：降级态（mock API 500）——状态 200 + stale + 错误，更新干净失败，页面不崩。
    stub.state.mode = 'error500'
    const degraded = await readState(cookie)
    check(
      'B2 mock GitHub API 返回 500：状态仍 200（stale，不崩）',
      degraded.status === 200 && degraded.json?.ok === true && degraded.json.value.stale === true,
      `status=${degraded.status} stale=${String(degraded.json?.value?.stale)}`,
    )
    const errored = Array.isArray(degraded.json?.value?.errors)
      ? degraded.json.value.errors.some((entry) => entry.scope === 'github-releases' && typeof entry.message === 'string')
      : false
    check('B3 降级态带 github-releases 错误（错误被收进状态，不抛 500）', errored)
    const row = pkgRow(degraded)
    check(
      'B4 降级态：没有可安装候选（latest=null、status=unavailable）、已装版本仍 0.1.0',
      row !== null && row.latest === null && row.status === 'unavailable' && row.installedVersion === '0.1.0',
      `latest=${String(row?.latest)} status=${String(row?.status)} installed=${String(row?.installedVersion)}`,
    )
    const degradedUpdate = await doUpdate(cookie)
    check(
      'B5 降级态更新请求干净失败（200 + ok:false + failed，没有 no GitHub Release tarball）',
      degradedUpdate.status === 200 &&
        degradedUpdate.json?.ok === false &&
        degradedUpdate.json.value?.results?.[0]?.status === 'failed' &&
        /no GitHub Release tarball|GitHub API/.test(String(degradedUpdate.json.value?.results?.[0]?.error ?? '')),
      String(degradedUpdate.json?.value?.results?.[0]?.error ?? '').slice(0, 160),
    )
    const afterDegraded = readInstall()
    check('B6 降级态更新不改变安装版本（仍 0.1.0）', afterDegraded.version === '0.1.0' && afterDegraded.dependency === releaseUrl01, `version=${String(afterDegraded.version)}`)

    const browser = await openBrowser()
    try {
      const page = browser.page
      await openCockpit(page, dsh.tokenUrl)
      const rec = { pageErrors: [], consoleErrors: [], failedResponses: [], requestFailures: [] }
      page.on('pageerror', (error) => rec.pageErrors.push(error?.message ?? String(error)))
      page.on('console', (message) => { if (message.type() === 'error') rec.consoleErrors.push(message.text()) })
      page.on('response', (response) => { if (response.status() >= 400) rec.failedResponses.push({ status: response.status(), url: response.url() }) })
      page.on('requestfailed', (request) => rec.requestFailures.push(request.url()))
      const tabs = await readTabs(page)
      const index = tabs.indexOf(PLUGIN_UPDATER_LABEL)
      if (index < 0) throw new Error(`驾驶舱里没有「${PLUGIN_UPDATER_LABEL}」标签：${JSON.stringify(tabs)}`)
      await page.locator(COCKPIT_ENTRY.tab).nth(index).click({ timeout: 10_000 })
      await page.locator(PLUGIN_UPDATER_SELECTOR).first().waitFor({ state: 'visible', timeout: 15_000 })
      await page.waitForTimeout(800)
      check(
        'B7 降级态下「插件更新」页照常渲染（0 未捕获异常 / 0 console error / 0 失败请求）',
        rec.pageErrors.length === 0 && rec.consoleErrors.length === 0 && rec.failedResponses.length === 0 && rec.requestFailures.length === 0,
        JSON.stringify(rec).slice(0, 360),
      )
    } finally {
      await browser.close()
    }

    // B8–B10：资产版本号对不上（Release 说 0.2.0，资产内容是 0.1.0）→ 更新必须失败。
    stub.state.mode = 'mismatch'
    const mismatch = await readState(cookie)
    const mismatchRow = pkgRow(mismatch)
    check(
      'B8 mock API 正常：看到 0.2.0 可更新（latest=0.2.0、status=update）',
      mismatchRow?.latest?.version === '0.2.0' && mismatchRow?.status === 'update' && mismatchRow?.installedVersion === '0.1.0',
      `latest=${String(mismatchRow?.latest?.version)} status=${String(mismatchRow?.status)}`,
    )
    const mismatchUpdate = await doUpdate(cookie)
    check(
      'B9 资产版本号改坏：更新失败（ok:false + failed，报 expected/unexpected-package）',
      mismatchUpdate.status === 200 &&
        mismatchUpdate.json?.ok === false &&
        mismatchUpdate.json.value?.results?.[0]?.status === 'failed' &&
        /expected|unexpected-package|installed where/i.test(String(mismatchUpdate.json.value?.results?.[0]?.error ?? '')),
      JSON.stringify({ status: mismatchUpdate.status, body: mismatchUpdate.json }).slice(0, 300),
    )
    const afterMismatch = readInstall()
    check(
      'B10 反向验证：版本号改坏后仍是 0.1.0、profile 依赖仍是 0.1.0 地址（失败被还原）',
      afterMismatch.version === '0.1.0' && afterMismatch.dependency === releaseUrl01,
      `version=${String(afterMismatch.version)}`,
    )

    // B11–B12：去掉资产（404）→ 更新必须失败。
    stub.state.mode = 'missing'
    const missingState = await readState(cookie)
    check('B11 mock API 仍报 0.2.0（资产地址在，文件 404）', pkgRow(missingState)?.latest?.version === '0.2.0')
    const missingUpdate = await doUpdate(cookie)
    check(
      'B12 资产 404：更新失败（ok:false + failed）',
      missingUpdate.status === 200 && missingUpdate.json?.ok === false && missingUpdate.json.value?.results?.[0]?.status === 'failed',
      JSON.stringify({ status: missingUpdate.status, body: missingUpdate.json }).slice(0, 300),
    )
    const afterMissing = readInstall()
    check('B13 资产 404 后仍是 0.1.0', afterMissing.version === '0.1.0' && afterMissing.dependency === releaseUrl01, `version=${String(afterMissing.version)}`)

    // B14–B17：资产换成真正的 0.2.0 → 更新成功（红 → 绿）。
    stub.state.mode = 'ok'
    const healthy = await readState(cookie)
    check('B14 还原资产：状态看到 0.2.0 可更新', pkgRow(healthy)?.latest?.version === '0.2.0' && pkgRow(healthy)?.status === 'update')
    const updated = await doUpdate(cookie)
    const updatedRow = updated.json?.value?.results?.[0]
    check(
      'B15 POST /api/plugin-updater/update 真下载桩 tarball 并装成 0.2.0',
      updated.status === 200 && updated.json?.ok === true && updatedRow?.status === 'updated' && updatedRow?.to === '0.2.0',
      `status=${updated.status} result=${String(updatedRow?.status)} to=${String(updatedRow?.to)}`,
    )
    const afterUpdate = readInstall()
    check('B16 安装目录版本 0.2.0', afterUpdate.version === '0.2.0', `version=${String(afterUpdate.version)}`)
    check('B17 profile 依赖换成 0.2.0 资产地址', afterUpdate.dependency === releaseUrl02, String(afterUpdate.dependency).replace(/127\.0\.0\.1:\d+/, '127.0.0.1:<stub>'))
  } finally {
    await dsh.stop()
  }
  check('B18 演练 B 第一段 DSH 已停、端口释放', await waitPortFree(PORT_B), `port ${PORT_B}`)

  // B19–B23：重启后版本 0.2.0、12 页仍全开。
  dsh = await startDsh({
    dshBin: DSH_BIN,
    port: PORT_B,
    env: envB,
    logPath: path.join(bRoot, 'web-2.log'),
    label: '演练 B DSH（0.2.0）',
  })
  try {
    cookie = await tokenCookie(dsh.tokenUrl)
    const state = await readState(cookie)
    const row = pkgRow(state)
    check('B19 重启后 installedVersion = 0.2.0', row?.installedVersion === '0.2.0', String(row?.installedVersion))
    check('B20 重启后状态 current（已是最新 0.2.0）', row?.status === 'current', String(row?.status))
    check('B21 重启后 stale=false', state.json?.value?.stale === false)
    const health = await httpJson(PORT_B, cookie, '/context-domains/api/health')
    check('B22 版本路由 /context-domains/api/health 报 0.2.0', health.json?.value?.version === '0.2.0', String(health.json?.value?.version))
    const registry = await httpJson(PORT_B, cookie, '/api/harness/registry')
    const activeRows = Array.isArray(registry.json?.activeRowNames) ? registry.json.activeRowNames : []
    const activeModules = Array.isArray(registry.json?.activeModules) ? registry.json.activeModules : []
    check('B23 8 行 ACTIVE + 6 个模块（升级后装配完整）', activeRows.length === 8 && activeModules.length === 6, `rows=${activeRows.length} modules=${activeModules.length}`)
    const log = dsh.log()
    check('B24 升级后启动日志无 did not activate / has been registered', !log.includes('did not activate') && !log.includes('has been registered'))
    await horonAfterUpgrade(installed, cookie, bRoot)

    const browser = await openBrowser()
    try {
      const page = browser.page
      await openCockpit(page, dsh.tokenUrl)
      const result = await walkPages(page, PAGE_CATALOG, { allowed: DEFAULT_ALLOWED_FAILURES })
      const expectedLabels = PAGE_CATALOG.filter((entry) => !isHoronSubpage(entry)).map((entry) => entry.label)
      check(
        'B36 驾驶舱顶层标签与页面目录一致（顺序 / 标签）',
        JSON.stringify(result.tabs) === JSON.stringify(expectedLabels),
        `tabs=${JSON.stringify(result.tabs)}`,
      )
      check(
        'B37 逐个打开全部页面，核对运行期 key',
        result.opened.length === PAGE_CATALOG.length && result.opened.every((entry, index) => entry.activeKey === PAGE_CATALOG[index].key),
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
        'B38 全部页面无未预期的控制台错误和网络失败',
        bad.length === 0,
        bad.length === 0 ? '' : JSON.stringify(bad).slice(0, 600),
      )
      const slowest = result.opened.reduce((max, entry) => Math.max(max, entry.ms), 0)
      console.log(`   ${PAGE_CATALOG.length} 页打开耗时（最大）：${slowest}ms`)
    } finally {
      await browser.close()
    }
  } finally {
    await dsh.stop()
  }
  check('B39 演练 B 重启后的 DSH 已停、端口释放', await waitPortFree(PORT_B), `port ${PORT_B}`)

  // 更新链路真的走了本地桩（没有别的来源）。
  const paths = stub.state.requests
  check(
    'B40 更新链路走本地 mock GitHub API：请求里有 /repos/guicaiyue/dsh-plugins/releases',
    paths.some((entry) => entry.includes('GET /repos/guicaiyue/dsh-plugins/releases')),
    `requests=${paths.length}`,
  )
  check(
    'B41 下载走桩的 0.2.0 资产地址',
    paths.some((entry) => entry.includes('/releases/download/dsh-harness-v0.2.0/dsh-harness-0.2.0.tgz')),
    paths.filter((entry) => entry.includes('dsh-harness-0.2.0.tgz')).slice(0, 3).join(' | '),
  )
}

// ── 主流程 ──────────────────────────────────────────────────────────────────────────

let stub = null
let fatal = null
try {
  if (!['both', 'a', 'b'].includes(only)) fail(`--only 只能是 a / b / both，实际 [${only}]`)
  for (const port of [PORT_A1, PORT_A2, PORT_B]) {
    if (await portInUse(port)) fail(`端口 ${port} 已被占用（先清掉占用进程）`)
  }
  await fsp.rm(ISO_ROOT, { recursive: true, force: true })
  await fsp.mkdir(ISO_ROOT, { recursive: true })
  const { tgz01, tgz02 } = await packTarballs()
  const { state, releases } = createStubState({ tgz01, tgz02 })
  stub = await startStub((req, res, url) => {
    state.requests.push(`${req.method} ${url.pathname}`)
    if (url.pathname === '/repos/guicaiyue/dsh-plugins/releases') {
      if (state.mode === 'error500') {
        const body = JSON.stringify({ message: 'mock upstream failure' })
        res.writeHead(500, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) })
        res.end(body)
        return
      }
      const body = JSON.stringify(releases())
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) })
      res.end(body)
      return
    }
    const match = /^\/guicaiyue\/dsh-plugins\/releases\/download\/([^/]+)\/([^/]+)$/.exec(url.pathname)
    if (match !== null) {
      const [, tag] = match
      if (tag === `dsh-harness-v${BASE_VERSION}`) {
        serveTarball(res, state.bytes01)
        return
      }
      if (tag === `dsh-harness-v${NEXT_VERSION}`) {
        if (state.mode === 'missing') {
          res.writeHead(404, { 'content-type': 'text/plain' })
          res.end('mock asset missing')
          return
        }
        serveTarball(res, state.mode === 'mismatch' ? state.bytes01 : state.bytes02)
        return
      }
    }
    res.writeHead(404, { 'content-type': 'text/plain' })
    res.end('not found')
  })
  state.base = stub.base
  stub.state = state
  const base = stub.base
  const releaseUrl01 = `${base}/guicaiyue/dsh-plugins/releases/download/dsh-harness-v0.1.0/dsh-harness-0.1.0.tgz`
  const releaseUrl02 = `${base}/guicaiyue/dsh-plugins/releases/download/dsh-harness-v0.2.0/dsh-harness-0.2.0.tgz`

  // 桩自检：版本化资产与稳定别名都按 GitHub Release 路径形状提供，内容一致。
  const aliasRes = await fetch(`${base}/guicaiyue/dsh-plugins/releases/download/dsh-harness-v0.1.0/dsh-harness.tgz`)
  const aliasBytes = Buffer.from(await aliasRes.arrayBuffer())
  check(
    '0 桩：Release 路径形状的版本化资产 + 稳定别名都可下载（内容同样是 0.1.0 tarball）',
    aliasRes.status === 200 && aliasBytes.equals(state.bytes01),
    `alias status=${aliasRes.status} bytes=${aliasBytes.length}/${state.bytes01.length}`,
  )
  const alias02 = await fetch(`${base}/guicaiyue/dsh-plugins/releases/download/dsh-harness-v0.2.0/dsh-harness.tgz`)
  check('0b 桩：0.2.0 稳定别名可下载', alias02.status === 200 && (await alias02.arrayBuffer()).byteLength === state.bytes02.length)

  if (only !== 'b') await drillA(stub, releaseUrl01)
  if (only !== 'a') await drillB(stub, releaseUrl01, releaseUrl02)
} catch (error) {
  fatal = error
  console.error(`\ncheck-release-drill 异常：${error?.stack ?? error}`)
} finally {
  if (stub !== null) await stub.close().catch(() => {})
}

// 收尾：端口全部空闲、无残留桩/演练进程。
const busyPorts = []
for (const port of [PORT_A1, PORT_A2, PORT_B]) {
  if (await portInUse(port)) busyPorts.push(port)
}
check(`收尾：演练端口全部释放（${PORT_A1}/${PORT_A2}/${PORT_B}）`, busyPorts.length === 0, busyPorts.length ? `仍占用：${busyPorts.join(', ')}` : '')
check('收尾：本地桩已关闭', stub === null || !(await portInUse(stub.port)), '')

const failed = checks.filter((entry) => !entry.ok)
const summary = `结果：${checks.length - failed.length} PASS / ${failed.length} FAIL`
console.log(`\n${summary}`)
if (failed.length > 0) console.log(`失败项：\n${failed.map((entry) => `  - ${entry.name}${entry.detail === '' ? '' : ` — ${entry.detail}`}`).join('\n')}`)

await fsp.writeFile(
  path.join(ISO_ROOT, 'release-drill-summary.txt'),
  `${summary}\nfatal=${fatal === null ? 'none' : fatal.message}\n${checks.map((entry) => `${entry.ok ? 'PASS' : 'FAIL'} ${entry.name}${entry.detail === '' ? '' : ` — ${entry.detail}`}`).join('\n')}\n`,
  'utf8',
).catch(() => {})

if (fatal !== null || failed.length > 0) {
  console.log(`隔离目录保留（失败排查）：${ISO_ROOT}`)
  process.exit(1)
}
if (keepIso) {
  console.log(`隔离目录保留（--keep-iso）：${ISO_ROOT}`)
} else {
  await fsp.rm(ISO_ROOT, { recursive: true, force: true })
  console.log(`隔离目录已清理：${ISO_ROOT}（${fs.existsSync(ISO_ROOT) ? '仍存在！' : '已删除'}）`)
}
console.log('release drill 通过（演练 A + 演练 B）')
