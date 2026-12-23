#!/usr/bin/env node
// CT1 隔离 DSH 实测：环境调控宿主行（`harness-context`）在真 DSH 0.3 上走通宿主能力。
//
// 规矩：脚本开头无条件把 DSH_HOME 钉到隔离目录 /home/xirizhi/work/tmp/2026-12-23/iso-ct1/home，
// 每次起子进程前复核（继承来的 DSH_HOME=/home/xirizhi/.dsh 会被覆盖并核对）；非隔离直接拒绝。
// 端口 13204；只装 `packages/dsh-harness`（不装旧包 dsh-context-domains，路由会撞）。
//
// 核对（需求 5）：
//   A. 装配：只装 dsh-harness → 行 `harness-context` / `dsh-harness/context` 在注册表里 ACTIVE；
//   B. 鉴权：`/context-domains/api/*` 不带凭据 401，带 cookie 才 200（整棵树在 DSH 认证栅栏里）；
//   C. 老数据可读：预置 v7 state.json（$DSH_HOME/context-domains/state.json）→ /health 与 /catalog 认出它；
//   D. 阈值计数：POST /compaction {tokens:4} → budgetTokens 400000，落盘到 state.json（位置正确）；
//   E. skill 目录搬运：POST /skills/toggle 关 → 目录进 disabled/dsh/、state 记录；开 → 搬回；
//   F. 技能预设 + 会话预设：save / session-preset / presets?sessionId / delete（清会话选择）；
//   G. 预设级软隐藏：preset-skills/toggle → state.hiddenPresetSkills + /catalog 的 presetMask；
//   H. 插件启停：pluginManager.setPluginEnabled 真走通（records disabledPlugins，再打开清掉）；
//   I. 页面控制台 0 error（headless chromium 打开首页，不点驾驶舱）；
//   J. 落盘位置：只有 $DSH_HOME/context-domains/，没有 $DSH_HOME/dsh-harness/modules/context-domains/。
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const PORT = 13204
const ISO_ROOT = '/home/xirizhi/work/tmp/2026-12-23/iso-ct1'
const ISO_HOME = path.join(ISO_ROOT, 'home')
const EVIDENCE_DIR = path.join(ISO_ROOT, 'evidence')
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')
const DSH_BIN = '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const HARNESS_DIR = path.join(REPO, 'packages', 'dsh-harness')
const API = `http://127.0.0.1:${PORT}/context-domains/api`

process.env.DSH_HOME = ISO_HOME

function requireIsolatedHome(where) {
  if (process.env.DSH_HOME !== ISO_HOME) {
    console.error(`REFUSE ${where}: DSH_HOME 不是当前隔离目录（实际 ${process.env.DSH_HOME ?? '<未设>'}）`)
    process.exit(2)
  }
  if (!ISO_HOME.startsWith(ISO_ROOT)) {
    console.error(`REFUSE ${where}: 隔离目录不在 ${ISO_ROOT} 下（${ISO_HOME}）`)
    process.exit(2)
  }
  const probe = spawnSync(process.execPath, ['-e', 'process.stdout.write(process.env.DSH_HOME ?? "")'], {
    env: process.env,
    encoding: 'utf8',
  })
  if ((probe.stdout ?? '') !== ISO_HOME) {
    console.error(`REFUSE ${where}: 子进程拿到的 DSH_HOME 不是隔离目录（${probe.stdout ?? ''}）`)
    process.exit(2)
  }
}
requireIsolatedHome('startup')

const failures = []
let passCount = 0
function check(label, condition, detail = '') {
  if (condition) {
    passCount += 1
    console.log(`   PASS ${label}${detail === '' ? '' : ` —— ${detail}`}`)
  } else {
    failures.push(label)
    console.log(`   FAIL ${label}${detail === '' ? '' : ` —— ${detail}`}`)
  }
}
function note(label, detail = '') {
  console.log(`    .. ${label}${detail === '' ? '' : ` —— ${detail}`}`)
}
function section(title) {
  console.log(`\n== ${title}`)
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function portListening() {
  const result = spawnSync('ss', ['-ltn'], { encoding: 'utf8' })
  return (result.stdout ?? '').split('\n').some((line) => line.includes(`:${PORT} `))
}

let server = null

function runDsh(args, { timeoutMs = 120000 } = {}) {
  requireIsolatedHome(`dsh ${args.join(' ')}`)
  const result = spawnSync(process.execPath, [DSH_BIN, ...args], {
    cwd: REPO,
    env: { ...process.env, DSH_HOME: ISO_HOME },
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
  })
  return { status: result.status ?? -1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

function startServer(logFile) {
  requireIsolatedHome('startServer')
  return new Promise((resolve, reject) => {
    const chunks = []
    const child = spawn(
      process.execPath,
      [DSH_BIN, 'web', '--no-open', '--host', '127.0.0.1', '--port', String(PORT), '--trusted-host', `127.0.0.1:${PORT}`],
      { cwd: REPO, env: { ...process.env, DSH_HOME: ISO_HOME }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    server = child
    const onData = (chunk) => {
      chunks.push(String(chunk))
      fs.writeFileSync(logFile, chunks.join(''))
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('error', reject)
    const deadline = Date.now() + 90000
    const timer = setInterval(() => {
      const text = chunks.join('')
      const match = text.match(/dsh web: (http:\/\/\S+)/)
      if (match) {
        clearInterval(timer)
        resolve({ child, url: match[1] })
      } else if (Date.now() > deadline) {
        clearInterval(timer)
        reject(new Error(`DSH 启动超时；日志：\n${text.slice(0, 3000)}`))
      }
    }, 150)
  })
}

async function stopServer() {
  if (server === null) return
  const child = server
  server = null
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {
    /* 已退出 */
  }
  const exited = await Promise.race([
    new Promise((resolve) => child.once('exit', () => resolve(true))),
    sleep(5000).then(() => false),
  ])
  if (!exited) {
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {
      /* 已退出 */
    }
  }
  const deadline = Date.now() + 10000
  while (Date.now() < deadline && portListening()) await sleep(100)
}

/** 用启动令牌换浏览器会话 cookie（`GET /?token=…` 的 Set-Cookie），之后带 cookie 调 API。 */
async function mintCookie(base, token) {
  const res = await fetch(`${base}/?token=${encodeURIComponent(token)}`, { redirect: 'manual' })
  const cookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : []
  return cookies.map((item) => item.split(';')[0]).join('; ')
}

async function api(pathname, { method = 'GET', body, cookie } = {}) {
  const headers = {}
  if (cookie !== undefined && cookie !== '') headers.cookie = cookie
  if (body !== undefined) headers['content-type'] = 'application/json'
  const response = await fetch(`${API}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    /* 非 JSON（401 文本等） */
  }
  return { status: response.status, headers: response.headers, text, json }
}

const stateFile = path.join(ISO_HOME, 'context-domains', 'state.json')
const readState = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'))

const WELCOME_PATCH = [
  '- id: ui-settings-general',
  '  name: "@deepseek-ai/dsh-client-ui-settings-general"',
  '  config:',
  '    welcomeNoticeVersion: 2026-09-28.1',
  '',
].join('\n')

// ── 准备隔离 home ───────────────────────────────────────────────────────────
section('0. 准备隔离 home（老数据可读性 + 用户 skill 目录）')
fs.rmSync(ISO_ROOT, { recursive: true, force: true })
fs.mkdirSync(ISO_HOME, { recursive: true })
fs.mkdirSync(EVIDENCE_DIR, { recursive: true })
fs.mkdirSync(path.join(ISO_HOME, 'profiles', 'web'), { recursive: true })
fs.writeFileSync(path.join(ISO_HOME, 'profiles', 'web', 'cordis.patch.yml'), WELCOME_PATCH)
// 老文件：v7 文档（v5 的 hidden 字段也留一条，证明旧名读作 keep）
fs.mkdirSync(path.join(ISO_HOME, 'context-domains'), { recursive: true })
fs.writeFileSync(
  stateFile,
  `${JSON.stringify(
    {
      version: 7,
      compaction: { budgetTokens: 300000, at: 1 },
      disabledSkills: [],
      disabledPlugins: [],
      providerPlugins: {},
      hiddenPresetSkills: ['dsh-doc'],
      skillPresets: [{ id: 'p-old', name: '老预设', hidden: ['imgurl'], at: 2 }],
      sessionPresets: { 's-old': 'p-old' },
      updatedAt: 1,
    },
    null,
    2,
  )}\n`,
)
// 用户 skill：关=搬进 disabled/dsh/，开=搬回
fs.mkdirSync(path.join(ISO_HOME, 'skills', 'demo-skill'), { recursive: true })
fs.writeFileSync(path.join(ISO_HOME, 'skills', 'demo-skill', 'SKILL.md'), '---\nname: demo-skill\n---\n\nhi\n')

// ── 装包（只装 dsh-harness）────────────────────────────────────────────────────
section('1. 只装 packages/dsh-harness（不装旧包 dsh-context-domains）')
const add = runDsh(['plugin', '--profile', 'web', 'add', HARNESS_DIR])
check('plugin add packages/dsh-harness 退出码 0', add.status === 0, `exit=${add.status} ${(add.stderr ?? '').slice(0, 300)}`)
const profilePkg = JSON.parse(fs.readFileSync(path.join(ISO_HOME, 'profiles', 'web', 'package.json'), 'utf8'))
fs.writeFileSync(path.join(EVIDENCE_DIR, 'profile-package-after-add.json'), `${JSON.stringify(profilePkg, null, 2)}\n`)
check('profile 依赖里只有 dsh-harness，没有旧包 dsh-context-domains',
  profilePkg.dependencies?.['dsh-harness'] !== undefined && profilePkg.dependencies?.['dsh-context-domains'] === undefined,
  JSON.stringify(Object.keys(profilePkg.dependencies ?? {})))
check('profile bundles 里有 dsh-harness', (profilePkg.dsh?.profile?.bundles ?? []).includes('dsh-harness'))
const profilePatch = fs.readFileSync(path.join(ISO_HOME, 'profiles', 'web', 'cordis.patch.yml'), 'utf8')
check('用户层补丁没被写进插件行（装配由 bundle 的 cordis.patch.yml 提供）', !profilePatch.includes('harness-context'))

// ── 起 DSH ──────────────────────────────────────────────────────────────────
section('2. 起隔离 DSH（端口 13204）')
const boot = await startServer(path.join(EVIDENCE_DIR, 'boot.log'))
const token = new URL(boot.url).searchParams.get('token')
note(`地址：${boot.url.replace(/token=[^\s]+/, 'token=<redacted>')}`)
check('DSH 打印带令牌的地址', typeof token === 'string' && token.length > 0)
await sleep(800)

let browser = null
try {
  const cookie = await mintCookie(`http://127.0.0.1:${PORT}`, token)
  check('令牌换到会话 cookie', cookie.length > 0)

  // ── A. 装配：行在注册表里 ACTIVE ─────────────────────────────────────────
  section('A. 装配：行 harness-context / dsh-harness/context 在注册表里 ACTIVE')
  const registry = await fetch(`http://127.0.0.1:${PORT}/api/harness/registry`)
  const registryJson = JSON.parse(await registry.text())
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'registry.json'), JSON.stringify(registryJson, null, 2))
  const row = (registryJson.rows ?? []).find((item) => item.id === 'harness-context')
  note('注册表行', JSON.stringify(row))
  check('注册表有行 harness-context', row !== undefined)
  check('行名是 dsh-harness/context', row?.name === 'dsh-harness/context', String(row?.name))
  check('行 fiberState=ACTIVE 且 active', row?.fiberState === 'ACTIVE' && row?.active === true)
  check('模块 context-domains 在 activeModules 里', (registryJson.activeModules ?? []).includes('context-domains'))

  // ── B. 鉴权：不带凭据 401，带 cookie 200 ────────────────────────────────
  section('B. 鉴权级别 required：不带凭据 401，带 cookie 200')
  const anonymous = await api('/health')
  const authed = await api('/health', { cookie })
  note('匿名请求', `${anonymous.status} ${anonymous.text.slice(0, 80)}`)
  check('不带凭据 GET /health → 401', anonymous.status === 401, `status=${anonymous.status}`)
  check('带 cookie GET /health → 200 且 ok:true', authed.status === 200 && authed.json?.ok === true)
  check('响应带 cache-control: no-store', authed.headers.get('cache-control') === 'no-store')
  check('content-type 是 application/json', (authed.headers.get('content-type') ?? '').includes('application/json'))

  // ── C. 老数据可读 ───────────────────────────────────────────────────────
  section('C. 老 state.json 可读（v7 + 旧字段 hidden 读作 keep）')
  const health = authed.json?.value
  note('/health', JSON.stringify(health))
  check('/health plugin=context-domains', health?.plugin === 'context-domains')
  check('/health stateFile 指向 $DSH_HOME/context-domains/state.json', health?.stateFile === stateFile, String(health?.stateFile))
  check('/health 版本的影子存在（字符串）', typeof health?.version === 'string')
  check('/health 认出老预算 300000', health?.compaction?.budgetTokens === 300000, JSON.stringify(health?.compaction?.budgetTokens))

  const catalog = await api('/catalog', { cookie })
  const value = catalog.json?.value
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'catalog.json'), JSON.stringify(value ?? catalog.json, null, 2))
  check('GET /catalog 200 且 ok:true', catalog.status === 200 && catalog.json?.ok === true)
  check('/catalog 认出老技能预设（hidden 读作 keep）', value?.skillPresets?.[0]?.keep?.[0] === 'imgurl', JSON.stringify(value?.skillPresets))
  check('/catalog 认出老隐藏名单', value?.hiddenPresetSkills?.some((item) => item.name === 'dsh-doc'))
  check('/catalog 的 compaction 预算 300000', value?.compaction?.budgetTokens === 300000)
  note('skillsAvailable / discoverComplete', `${value?.skillsAvailable} / ${value?.discoverComplete}`)
  note('pluginGroups / plugins 数', `${(value?.pluginGroups ?? []).length} / ${(value?.plugins ?? []).length}`)

  // ── D. 压缩阈值计数 ──────────────────────────────────────────────────────
  section('D. 压缩阈值计数：POST /compaction {tokens:4} → 400000，落盘到 state.json')
  const setBudget = await api('/compaction', { method: 'POST', cookie, body: { tokens: 4 } })
  note('响应', JSON.stringify(setBudget.json?.value ?? setBudget.json))
  check('POST /compaction 200', setBudget.status === 200 && setBudget.json?.ok === true)
  check('budgetTokens=400000 / tokens=4 / stepTokens=100000',
    setBudget.json?.value?.budgetTokens === 400000 &&
      setBudget.json?.value?.tokens === 4 &&
      setBudget.json?.value?.stepTokens === 100000,
    JSON.stringify(setBudget.json?.value?.budgetTokens))
  check('预算写进 $DSH_HOME/context-domains/state.json', readState().compaction?.budgetTokens === 400000)
  const clamped = await api('/compaction', { method: 'POST', cookie, body: { budgetTokens: 1 } })
  check('低于下限被夹到 200000', clamped.json?.value?.budgetTokens === 200000, String(clamped.json?.value?.budgetTokens))
  const restored = await api('/compaction', { method: 'POST', cookie, body: { budgetTokens: 300000 } })
  check('再写回 300000', restored.json?.value?.budgetTokens === 300000)
  const missing = await api('/compaction', { method: 'POST', cookie, body: {} })
  check('缺 tokens/budgetTokens → 400 bad-request', missing.status === 400 && missing.json?.error?.code === 'bad-request')

  // ── E. 用户 skill 目录搬运 ───────────────────────────────────────────────
  section('E. skill 目录搬运：关 → disabled/dsh/，开 → 搬回')
  const off = await api('/skills/toggle', { method: 'POST', cookie, body: { root: 'dsh', name: 'demo-skill', enabled: false } })
  check('关 skill 200', off.status === 200 && off.json?.value?.enabled === false)
  const disabledPath = path.join(ISO_HOME, 'context-domains', 'disabled', 'dsh', 'demo-skill')
  check('目录搬到 $DSH_HOME/context-domains/disabled/dsh/demo-skill', fs.existsSync(path.join(disabledPath, 'SKILL.md')))
  check('原位置不再有它', !fs.existsSync(path.join(ISO_HOME, 'skills', 'demo-skill')))
  check('state.disabledSkills 记了一行', readState().disabledSkills?.some((item) => item.root === 'dsh' && item.name === 'demo-skill'))
  const on = await api('/skills/toggle', { method: 'POST', cookie, body: { root: 'dsh', name: 'demo-skill', enabled: true } })
  check('开 skill 200', on.status === 200 && on.json?.value?.enabled === true)
  check('目录搬回 $DSH_HOME/skills/demo-skill', fs.existsSync(path.join(ISO_HOME, 'skills', 'demo-skill', 'SKILL.md')))
  check('state.disabledSkills 清掉', !readState().disabledSkills?.some((item) => item.name === 'demo-skill'))
  const bad = await api('/skills/toggle', { method: 'POST', cookie, body: { root: 'dsh', name: '../escape', enabled: false } })
  check('越界 skill 名被拒绝（400/404 都算拒绝，且不能搬文件）', bad.status === 400 || bad.status === 404, `status=${bad.status}`)
  check('越界请求没在 $DSH_HOME 外留东西', !fs.existsSync(path.join(ISO_HOME, 'escape')))

  // ── F. 技能预设 + 会话预设 ───────────────────────────────────────────────
  section('F. 技能预设：save / session-preset / presets?sessionId / delete')
  const saved = await api('/presets/save', { method: 'POST', cookie, body: { name: '只留 imgurl', description: '测试', keep: ['imgurl'] } })
  const presetId = saved.json?.value?.preset?.id
  note('新预设', JSON.stringify(saved.json?.value?.preset))
  check('新建预设 200 且有 id', saved.status === 200 && typeof presetId === 'string' && presetId !== '')
  check('state.skillPresets 多一条', readState().skillPresets?.some((item) => item.id === presetId))
  const linked = await api('/session-preset', { method: 'POST', cookie, body: { sessionId: 's-old', presetId } })
  check('会话选择 200', linked.status === 200 && linked.json?.value?.presetId === presetId)
  check('state.sessionPresets 记下 s-old', readState().sessionPresets?.['s-old'] === presetId)
  const listed = await api('/presets?sessionId=s-old', { cookie })
  const selected = listed.json?.value?.selected
  check('GET /presets?sessionId 返回 selected', selected === presetId, String(selected))
  check('/presets 带回每条预设的 keep 与 at', Array.isArray(listed.json?.value?.presets) && listed.json.value.presets.every((item) => Array.isArray(item.keep)))
  const clash = await api('/presets/save', { method: 'POST', cookie, body: { name: '只留 imgurl', keep: [] } })
  check('同名预设 409', clash.status === 409 && clash.json?.error?.code === 'bad-request')
  const notFound = await api('/session-preset', { method: 'POST', cookie, body: { sessionId: 's-old', presetId: 'nope' } })
  check('选不存在的预设 404 preset-not-found', notFound.status === 404 && notFound.json?.error?.code === 'preset-not-found')
  const deleted = await api('/presets/delete', { method: 'POST', cookie, body: { id: presetId } })
  check('删预设 200 且 removedSessions=1', deleted.status === 200 && deleted.json?.value?.removedSessions === 1, JSON.stringify(deleted.json?.value))
  check('会话选择被一并清掉', readState().sessionPresets?.['s-old'] === undefined)

  // ── G. 预设级软隐藏 ──────────────────────────────────────────────────────
  section('G. 预设级 skill 软隐藏（不搬文件，只记名单 + 遮罩）')
  const hide = await api('/preset-skills/toggle', { method: 'POST', cookie, body: { name: 'dsh-upgrade-plugin', enabled: false } })
  check('隐藏 200 且带 mask 状态', hide.status === 200 && hide.json?.value?.mask !== undefined)
  check('state.hiddenPresetSkills 记下', readState().hiddenPresetSkills?.includes('dsh-upgrade-plugin'))
  const shown = await api('/preset-skills/toggle', { method: 'POST', cookie, body: { name: 'dsh-upgrade-plugin', enabled: true } })
  check('恢复 200', shown.status === 200)
  check('state.hiddenPresetSkills 清掉', !readState().hiddenPresetSkills?.includes('dsh-upgrade-plugin'))
  const illegal = await api('/preset-skills/toggle', { method: 'POST', cookie, body: { name: 'Not_Kebab', enabled: false } })
  check('非 kebab-case 名字 400', illegal.status === 400 && illegal.json?.error?.code === 'bad-request')

  // ── H. 插件启停（pluginManager.setPluginEnabled）───────────────────────────
  section('H. 插件启停：pluginManager.setPluginEnabled 真走通')
  const managerList = (await api('/catalog', { cookie })).json?.value?.plugins ?? []
  // 只挑「可寻址」的行（readOnlyReason 为空）：unaddressable 的行插件管理器本来就会拒绝。
  const candidate =
    managerList.find((item) => item.moduleName === 'dsh-harness/memory' && item.enabled === true) ??
    managerList.find((item) => item.enabled === true && item.readOnlyReason === undefined && item.entryId !== 'harness-context')
  note('候选插件行', JSON.stringify(candidate))
  check('/catalog 的 plugins 列表非空（pluginManager 可见）', managerList.length > 0, `count=${managerList.length}`)
  if (candidate !== undefined) {
    const provider = candidate.moduleName ?? candidate.entryId
    const toggled = await api('/plugins/toggle', {
      method: 'POST',
      cookie,
      body: { provider, entryId: candidate.entryId, moduleName: candidate.moduleName, enabled: false },
    })
    note('关插件响应', JSON.stringify(toggled.json?.value ?? toggled.json))
    check('关插件 200 且 application 有值', toggled.status === 200 && typeof toggled.json?.value?.application === 'string')
    check('state.disabledPlugins 记下 provider', readState().disabledPlugins?.some((item) => item.provider === provider))
    const back = await api('/plugins/toggle', {
      method: 'POST',
      cookie,
      body: { provider, entryId: candidate.entryId, moduleName: candidate.moduleName, enabled: true },
    })
    note('开插件响应', JSON.stringify(back.json?.value ?? back.json))
    check('开插件 200', back.status === 200 && back.json?.value?.enabled === true)
    check('state.disabledPlugins 清掉 provider', !readState().disabledPlugins?.some((item) => item.provider === provider))
  }
  const linkBad = await api('/plugins/link', { method: 'POST', cookie, body: { provider: 'x', entryId: '' } })
  check('手工解绑 200', linkBad.status === 200)

  // ── I. 控制台 0 error ────────────────────────────────────────────────────
  section('I. 页面控制台 0 error（headless chromium 打开首页）')
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${String(error)}`))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  await page.goto(`http://127.0.0.1:${PORT}/?token=${token}`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(3500)
  // 欢迎提示可能在隔离 home 里挡路：按 Escape / 「继续」关掉
  for (let index = 0; index < 5; index += 1) {
    const dialog = page.locator('[role="dialog"]').first()
    if ((await dialog.count()) === 0) break
    await dialog.getByRole('button', { name: '继续', exact: true }).click().catch(() => {})
    await page.keyboard.press('Escape').catch(() => {})
    await page.waitForTimeout(400)
  }
  await page.waitForTimeout(1500)
  const consoleErrors = errors.filter((item) => !item.includes('/context-domains/api'))
  fs.writeFileSync(
    path.join(EVIDENCE_DIR, 'console.json'),
    `${JSON.stringify({ errors, consoleErrors }, null, 2)}\n`,
  )
  check('控制台 0 error', errors.length === 0, JSON.stringify(errors))
  check('没有 /context-domains/api 的失败请求（页面没打坏）', consoleErrors.length === 0)
  await page.close()

  // ── J. 落盘位置 ──────────────────────────────────────────────────────────
  section('J. 落盘位置：只有 $DSH_HOME/context-domains/，没有内核默认模块目录')
  const finalState = readState()
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'state-final.json'), `${JSON.stringify(finalState, null, 2)}\n`)
  check('state.json 版本还是 7', finalState.version === 7)
  check('没有生成 $DSH_HOME/dsh-harness/modules/context-domains/',
    !fs.existsSync(path.join(ISO_HOME, 'dsh-harness', 'modules', 'context-domains')))
  check('disabled 目录没有残留（搬回后清空）', !fs.existsSync(path.join(ISO_HOME, 'context-domains', 'disabled', 'dsh', 'demo-skill')))
} catch (error) {
  failures.push(`异常：${String(error?.message ?? error)}`)
  console.log(`\n!! 异常：${String(error?.stack ?? error)}`)
} finally {
  if (browser !== null) await browser.close().catch(() => {})
  await stopServer()
  section('收尾')
  check(`端口 ${PORT} 已释放`, !portListening(), `listening=${portListening()}`)
  const leftover = spawnSync('bash', ['-c', `ss -ltnp | grep :${PORT} || true`], { encoding: 'utf8' })
  console.log(`    .. ss -ltnp | grep ${PORT} → ${JSON.stringify((leftover.stdout ?? '').trim())}`)
}

console.log(`\n== 结果：${passCount} PASS / ${failures.length} FAIL`)
if (failures.length > 0) {
  for (const item of failures) console.log(`   FAIL ${item}`)
  process.exit(1)
}
