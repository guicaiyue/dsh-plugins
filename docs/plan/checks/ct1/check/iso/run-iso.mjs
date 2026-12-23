#!/usr/bin/env node
// CT1 独立隔离 DSH 实测（检查方自己的脚本）：端口 13208、隔离 home /home/xirizhi/work/tmp/2026-12-23/chk-ct1/iso/home。
// 规矩：开头无条件把 DSH_HOME 钉到隔离目录并拒绝非隔离；只装 packages/dsh-harness。
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const PORT = 13208
const CHK_TMP = process.env.CHK_TMP ?? '/home/xirizhi/work/tmp/2026-12-23/chk-ct1'
const ISO_ROOT = path.join(CHK_TMP, 'iso')
const ISO_HOME = path.join(ISO_ROOT, 'home')
const EVIDENCE = path.join(CHK_TMP, 'evidence')
const REPO = process.env.CHK_REPO ?? '/home/xirizhi/work/worktrees/dsh-plugins/ct1'
const DSH_BIN = '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const HARNESS_DIR = process.env.CHK_HARNESS_DIR ?? path.join(REPO, 'packages', 'dsh-harness')
const API = `http://127.0.0.1:${PORT}/context-domains/api`
const require = createRequire(path.join(REPO, 'package.json'))

process.env.DSH_HOME = ISO_HOME

function requireIsolatedHome(where) {
  if (process.env.DSH_HOME !== ISO_HOME) { console.error(`REFUSE ${where}: DSH_HOME=${process.env.DSH_HOME}`); process.exit(2) }
  if (!ISO_HOME.startsWith(`${CHK_TMP}/`)) { console.error(`REFUSE ${where}: 不在 chk-ct1 下`); process.exit(2) }
  const probe = spawnSync(process.execPath, ['-e', 'process.stdout.write(process.env.DSH_HOME ?? "")'], { env: process.env, encoding: 'utf8' })
  if ((probe.stdout ?? '') !== ISO_HOME) { console.error(`REFUSE ${where}: 子进程 DSH_HOME=${probe.stdout}`); process.exit(2) }
}
requireIsolatedHome('startup')

const failures = []
let pass = 0
const check = (label, cond, detail = '') => {
  if (cond) { pass += 1; console.log(`   PASS ${label}${detail ? ` —— ${detail}` : ''}`) }
  else { failures.push(label); console.log(`   FAIL ${label}${detail ? ` —— ${detail}` : ''}`) }
}
const note = (label, detail = '') => console.log(`    .. ${label}${detail ? ` —— ${detail}` : ''}`)
const section = (t) => console.log(`\n== ${t}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const portListening = () => (spawnSync('ss', ['-ltn'], { encoding: 'utf8' }).stdout ?? '').split('\n').some((l) => l.includes(`:${PORT} `))
let server = null
function runDsh(args) {
  requireIsolatedHome(`dsh ${args.join(' ')}`)
  const r = spawnSync(process.execPath, [DSH_BIN, ...args], { cwd: REPO, env: { ...process.env, DSH_HOME: ISO_HOME }, encoding: 'utf8', timeout: 180000, maxBuffer: 32 * 1024 * 1024 })
  return { status: r.status ?? -1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' }
}
function startServer(logFile) {
  requireIsolatedHome('startServer')
  return new Promise((resolve, reject) => {
    const chunks = []
    const child = spawn(process.execPath, [DSH_BIN, 'web', '--no-open', '--host', '127.0.0.1', '--port', String(PORT), '--trusted-host', `127.0.0.1:${PORT}`], { cwd: REPO, env: { ...process.env, DSH_HOME: ISO_HOME }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    server = child
    const onData = (c) => { chunks.push(String(c)); fs.writeFileSync(logFile, chunks.join('')) }
    child.stdout.on('data', onData); child.stderr.on('data', onData); child.on('error', reject)
    const deadline = Date.now() + 90000
    const timer = setInterval(() => {
      const m = chunks.join('').match(/dsh web: (http:\/\/\S+)/)
      if (m) { clearInterval(timer); resolve({ child, url: m[1] }) }
      else if (Date.now() > deadline) { clearInterval(timer); reject(new Error(`DSH 启动超时：\n${chunks.join('').slice(0, 2000)}`)) }
    }, 150)
  })
}
async function stopServer() {
  if (server === null) return
  const child = server; server = null
  try { process.kill(-child.pid, 'SIGTERM') } catch {}
  const exited = await Promise.race([new Promise((r) => child.once('exit', () => r(true))), sleep(5000).then(() => false)])
  if (!exited) { try { process.kill(-child.pid, 'SIGKILL') } catch {} }
  const deadline = Date.now() + 10000
  while (Date.now() < deadline && portListening()) await sleep(100)
}
async function mintCookie(base, token) {
  const res = await fetch(`${base}/?token=${encodeURIComponent(token)}`, { redirect: 'manual' })
  const cookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : []
  return cookies.map((c) => c.split(';')[0]).join('; ')
}
async function api(pathname, { method = 'GET', body, cookie } = {}) {
  const headers = {}
  if (cookie) headers.cookie = cookie
  if (body !== undefined) headers['content-type'] = 'application/json'
  const response = await fetch(`${API}${pathname}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await response.text()
  let json = null
  try { json = JSON.parse(text) } catch {}
  return { status: response.status, headers: response.headers, text, json }
}
const stateFile = path.join(ISO_HOME, 'context-domains', 'state.json')
const readState = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'))
const evidence = {}

// ── 0. 准备隔离 home ──────────────────────────────────────────────
section('0 准备隔离 home（端口 13208）')
fs.rmSync(ISO_HOME, { recursive: true, force: true })
fs.rmSync(EVIDENCE, { recursive: true, force: true })
fs.mkdirSync(ISO_HOME, { recursive: true }); fs.mkdirSync(EVIDENCE, { recursive: true })
fs.mkdirSync(path.join(ISO_HOME, 'profiles', 'web'), { recursive: true })
fs.writeFileSync(path.join(ISO_HOME, 'profiles', 'web', 'cordis.patch.yml'), '- id: ui-settings-general\n  name: "@deepseek-ai/dsh-client-ui-settings-general"\n  config:\n    welcomeNoticeVersion: 2026-09-28.1\n')
fs.mkdirSync(path.join(ISO_HOME, 'context-domains'), { recursive: true })
fs.writeFileSync(stateFile, `${JSON.stringify({
  version: 7, compaction: { budgetTokens: 300000, at: 1 }, disabledSkills: [], disabledPlugins: {}, providerPlugins: {},
  hiddenPresetSkills: ['dsh-doc'],
  skillPresets: [{ id: 'p-old', name: '老预设', hidden: ['imgurl'], at: 2 }],
  sessionPresets: { 's-old': 'p-old' }, updatedAt: 1,
}, null, 2)}\n`, { mode: 0o600 })
fs.mkdirSync(path.join(ISO_HOME, 'skills', 'demo-skill'), { recursive: true })
fs.writeFileSync(path.join(ISO_HOME, 'skills', 'demo-skill', 'SKILL.md'), '---\nname: demo-skill\n---\n\nhi\n')

// ── 1. 只装 dsh-harness ──────────────────────────────────────────
section('1 只装 packages/dsh-harness（不装旧包 dsh-context-domains）')
const add = runDsh(['plugin', '--profile', 'web', 'add', HARNESS_DIR])
note('安装的 bundle 目录', HARNESS_DIR)
check('plugin add packages/dsh-harness 退出码 0', add.status === 0, `exit=${add.status} ${(add.stderr ?? '').slice(0, 200)}`)
const profilePkg = JSON.parse(fs.readFileSync(path.join(ISO_HOME, 'profiles', 'web', 'package.json'), 'utf8'))
check('profile 依赖只有 dsh-harness（无旧包 dsh-context-domains）', profilePkg.dependencies?.['dsh-harness'] !== undefined && profilePkg.dependencies?.['dsh-context-domains'] === undefined, JSON.stringify(Object.keys(profilePkg.dependencies ?? {})))
check('profile bundles 有 dsh-harness', (profilePkg.dsh?.profile?.bundles ?? []).includes('dsh-harness'))

// ── 2. 起 DSH ───────────────────────────────────────────────────
section('2 起隔离 DSH（13208）')
const bootLog = path.join(EVIDENCE, 'boot.log')
const boot = await startServer(bootLog)
const token = new URL(boot.url).searchParams.get('token')
note('地址', boot.url.replace(/token=[^\s]+/, 'token=<redacted>'))
check('DSH 打印带令牌地址', typeof token === 'string' && token.length > 0)
await sleep(800)

let browser = null
try {
  const cookie = await mintCookie(`http://127.0.0.1:${PORT}`, token)
  check('令牌换到会话 cookie', cookie.length > 0)

  // ── A. 装配 ────────────────────────────────────────────────
  section('A 装配：harness-context 行 ACTIVE、context-domains 在 activeModules')
  const registryRes = await fetch(`http://127.0.0.1:${PORT}/api/harness/registry`)
  const registry = await registryRes.json()
  evidence.registry = registry
  const row = (registry.rows ?? []).find((r) => r.id === 'harness-context')
  note('注册表行', JSON.stringify(row))
  check('注册表有行 harness-context', row !== undefined)
  check('行名 dsh-harness/context', row?.name === 'dsh-harness/context', String(row?.name))
  check('fiberState=ACTIVE 且 active', row?.fiberState === 'ACTIVE' && row?.active === true, JSON.stringify({ fiberState: row?.fiberState, active: row?.active }))
  check('activeModules 含 context-domains', (registry.activeModules ?? []).includes('context-domains'))

  // ── B. 鉴权 ────────────────────────────────────────────────
  section('B 鉴权：无凭据 401、带 cookie 200、响应头')
  const anon = await api('/health')
  evidence.anon = { status: anon.status, headers: Object.fromEntries(anon.headers), text: anon.text.slice(0, 300) }
  note('匿名请求', `${anon.status} body=${JSON.stringify(anon.text.slice(0, 80))} content-type=${anon.headers.get('content-type')}`)
  check('无凭据 GET /health → 401', anon.status === 401, `status=${anon.status}`)
  const authed = await api('/health', { cookie })
  const health = authed.json?.value
  evidence.health = health
  note('/health', JSON.stringify(health))
  check('带 cookie GET /health → 200 ok:true', authed.status === 200 && authed.json?.ok === true)
  check('cache-control: no-store', authed.headers.get('cache-control') === 'no-store')
  check('content-type application/json', (authed.headers.get('content-type') ?? '').includes('application/json'))
  check('health.plugin=context-domains', health?.plugin === 'context-domains')
  check('health.stateFile 在隔离目录下', health?.stateFile === stateFile, String(health?.stateFile))
  note('health.version（新模块读包版本）', String(health?.version))
  check('health.compaction 认出老预算 300000', health?.compaction?.budgetTokens === 300000)

  // ── C. 老数据 / 目录 ────────────────────────────────────────
  section('C 老数据可读：v7 + hidden 读作 keep')
  const catalog = await api('/catalog', { cookie })
  const value = catalog.json?.value
  evidence.catalog = { skills: value?.skills, pluginGroups: value?.pluginGroups, skillPresets: value?.skillPresets, hiddenPresetSkills: value?.hiddenPresetSkills, compaction: value?.compaction, skillsAvailable: value?.skillsAvailable, discoverComplete: value?.discoverComplete, pluginsCount: value?.plugins?.length }
  check('GET /catalog 200', catalog.status === 200 && catalog.json?.ok === true)
  check('老预设 hidden 读作 keep', value?.skillPresets?.[0]?.keep?.[0] === 'imgurl', JSON.stringify(value?.skillPresets))
  check('老隐藏名单在', value?.hiddenPresetSkills?.some((x) => x.name === 'dsh-doc'))
  check('真 DSH 的 skill 条目都带 description/whenToUse/path/provider', (value?.skills ?? []).every((s) => 'description' in s && 'whenToUse' in s && 'path' in s && 'provider' in s), `n=${(value?.skills ?? []).length}`)
  check('compaction 预算 300000', value?.compaction?.budgetTokens === 300000)

  // ── D. 压缩阈值 ────────────────────────────────────────────
  section('D 压缩阈值：POST /compaction')
  const setB = await api('/compaction', { method: 'POST', cookie, body: { tokens: 4 } })
  check('tokens=4 → budgetTokens=400000', setB.status === 200 && setB.json?.value?.budgetTokens === 400000, JSON.stringify(setB.json?.value?.budgetTokens))
  check('落盘 state.json 预算 400000', readState().compaction?.budgetTokens === 400000)
  const low = await api('/compaction', { method: 'POST', cookie, body: { budgetTokens: 1 } })
  check('低于下限夹到 200000', low.json?.value?.budgetTokens === 200000, String(low.json?.value?.budgetTokens))
  const missing = await api('/compaction', { method: 'POST', cookie, body: {} })
  check('缺字段 → 400 bad-request', missing.status === 400 && missing.json?.error?.code === 'bad-request')
  await api('/compaction', { method: 'POST', cookie, body: { budgetTokens: 300000 } })

  // ── E. skill 目录搬运 ──────────────────────────────────────
  section('E skill 目录搬运：关 → disabled/dsh/，开 → 搬回')
  const off = await api('/skills/toggle', { method: 'POST', cookie, body: { root: 'dsh', name: 'demo-skill', enabled: false } })
  const disabledPath = path.join(ISO_HOME, 'context-domains', 'disabled', 'dsh', 'demo-skill')
  check('关 200', off.status === 200 && off.json?.value?.enabled === false)
  check('搬到 $DSH_HOME/context-domains/disabled/dsh/demo-skill', fs.existsSync(path.join(disabledPath, 'SKILL.md')))
  check('原位置没了', !fs.existsSync(path.join(ISO_HOME, 'skills', 'demo-skill')))
  check('state.disabledSkills 记账', readState().disabledSkills?.some((x) => x.root === 'dsh' && x.name === 'demo-skill'))
  const on = await api('/skills/toggle', { method: 'POST', cookie, body: { root: 'dsh', name: 'demo-skill', enabled: true } })
  check('开 200 且搬回', on.status === 200 && fs.existsSync(path.join(ISO_HOME, 'skills', 'demo-skill', 'SKILL.md')))
  check('state.disabledSkills 清掉', !readState().disabledSkills?.some((x) => x.name === 'demo-skill'))
  const escape = await api('/skills/toggle', { method: 'POST', cookie, body: { root: 'dsh', name: '../escape', enabled: false } })
  check('越界名被拒（400/404）且无残留', (escape.status === 400 || escape.status === 404) && !fs.existsSync(path.join(ISO_HOME, 'escape')), `status=${escape.status}`)

  // ── F. 技能预设 / 会话预设 ─────────────────────────────────
  section('F 技能预设 + 会话预设')
  const saved = await api('/presets/save', { method: 'POST', cookie, body: { name: '只留 imgurl', description: '检查方', keep: ['imgurl'] } })
  const presetId = saved.json?.value?.preset?.id
  check('新建预设 200 有 id', saved.status === 200 && typeof presetId === 'string' && presetId !== '')
  check('state.skillPresets 多一条', readState().skillPresets?.some((x) => x.id === presetId))
  const link = await api('/session-preset', { method: 'POST', cookie, body: { sessionId: 's-old', presetId } })
  check('会话选择 200 且落盘', link.status === 200 && readState().sessionPresets?.['s-old'] === presetId)
  const listed = await api('/presets?sessionId=s-old', { cookie })
  check('GET /presets?sessionId 返回 selected', listed.json?.value?.selected === presetId)
  const clash = await api('/presets/save', { method: 'POST', cookie, body: { name: '只留 imgurl', keep: [] } })
  check('同名预设 409', clash.status === 409 && clash.json?.error?.code === 'bad-request', `status=${clash.status} code=${clash.json?.error?.code}`)
  const nf = await api('/session-preset', { method: 'POST', cookie, body: { sessionId: 's-old', presetId: 'nope' } })
  check('选不存在预设 404 preset-not-found', nf.status === 404 && nf.json?.error?.code === 'preset-not-found')

  // ── G. 预设级软隐藏 ────────────────────────────────────────
  section('G 预设级软隐藏')
  const hide = await api('/preset-skills/toggle', { method: 'POST', cookie, body: { name: 'dsh-upgrade-plugin', enabled: false } })
  check('隐藏 200 且带 mask', hide.status === 200 && hide.json?.value?.mask !== undefined)
  check('state.hiddenPresetSkills 记下', readState().hiddenPresetSkills?.includes('dsh-upgrade-plugin'))
  const show = await api('/preset-skills/toggle', { method: 'POST', cookie, body: { name: 'dsh-upgrade-plugin', enabled: true } })
  check('恢复 200 且清掉', show.status === 200 && !readState().hiddenPresetSkills?.includes('dsh-upgrade-plugin'))
  const illegal = await api('/preset-skills/toggle', { method: 'POST', cookie, body: { name: 'Not_Kebab', enabled: false } })
  check('非 kebab 名 400', illegal.status === 400 && illegal.json?.error?.code === 'bad-request')

  // ── H. 插件启停 ────────────────────────────────────────────
  section('H 插件启停（pluginManager.setPluginEnabled）')
  const plugins = value?.plugins ?? []
  const cand = plugins.find((p) => p.moduleName === 'dsh-harness/memory' && p.enabled === true) ?? plugins.find((p) => p.enabled === true && p.readOnlyReason === undefined && p.entryId !== 'harness-context')
  note('候选行', JSON.stringify(cand))
  check('/catalog plugins 非空', plugins.length > 0, `count=${plugins.length}`)
  if (cand !== undefined) {
    const provider = cand.moduleName ?? cand.entryId
    const t = await api('/plugins/toggle', { method: 'POST', cookie, body: { provider, entryId: cand.entryId, moduleName: cand.moduleName, enabled: false } })
    note('关响应', JSON.stringify(t.json?.value ?? t.json).slice(0, 300))
    check('关插件 200 application 有值', t.status === 200 && typeof t.json?.value?.application === 'string')
    check('state.disabledPlugins 记下', readState().disabledPlugins?.some((x) => x.provider === provider))
    const back = await api('/plugins/toggle', { method: 'POST', cookie, body: { provider, entryId: cand.entryId, moduleName: cand.moduleName, enabled: true } })
    check('开插件 200 且清掉', back.status === 200 && !readState().disabledPlugins?.some((x) => x.provider === provider))
  }
  const unlink = await api('/plugins/link', { method: 'POST', cookie, body: { provider: 'x', entryId: '' } })
  check('手工解绑 200', unlink.status === 200)

  // ── I. 控制台 ─────────────────────────────────────────────
  section('I 控制台 0 error')
  const { chromium } = require('playwright')
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(`pageerror: ${String(e)}`))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`) })
  await page.goto(`http://127.0.0.1:${PORT}/?token=${token}`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(3500)
  for (let i = 0; i < 5; i += 1) {
    const dialog = page.locator('[role="dialog"]').first()
    if ((await dialog.count()) === 0) break
    await dialog.getByRole('button', { name: '继续', exact: true }).click().catch(() => {})
    await page.keyboard.press('Escape').catch(() => {})
    await page.waitForTimeout(400)
  }
  await page.waitForTimeout(1500)
  evidence.console = errors
  check('控制台 0 error', errors.length === 0, JSON.stringify(errors))
  await page.close()

  // ── J. 落盘位置与形状 ─────────────────────────────────────
  section('J 落盘位置与 state.json 形状')
  const finalState = readState()
  const stat = fs.statSync(stateFile)
  evidence.stateFinal = finalState
  check('state.json 版本 7', finalState.version === 7)
  check('state.json 权限 0600', (stat.mode & 0o777).toString(8) === '600', (stat.mode & 0o777).toString(8))
  check('没有 $DSH_HOME/dsh-harness/modules/context-domains/', !fs.existsSync(path.join(ISO_HOME, 'dsh-harness', 'modules', 'context-domains')))
  check('disabled 目录无残留', !fs.existsSync(path.join(ISO_HOME, 'context-domains', 'disabled', 'dsh', 'demo-skill')))
  note('state.json key 顺序', JSON.stringify(Object.keys(finalState)))
  evidence.stateKeys = Object.keys(finalState)
} catch (error) {
  failures.push(`异常：${String(error?.message ?? error)}`)
  console.log(`\n!! 异常：${String(error?.stack ?? error)}`)
} finally {
  if (browser !== null) await browser.close().catch(() => {})
  await stopServer()
  section('收尾')
  check(`端口 ${PORT} 已释放`, !portListening(), `listening=${portListening()}`)
  const bootText = fs.existsSync(bootLog) ? fs.readFileSync(bootLog, 'utf8') : ''
  evidence.bootLogTail = bootText.split('\n').slice(-40).join('\n')
  evidence.bootWarnings = bootText.split('\n').filter((l) => /context-domains|harness-context|not inject|connection|error|warn/i.test(l)).slice(0, 40)
  note('启动日志里和 context-domains/connection/warn/error 相关的行', JSON.stringify(evidence.bootWarnings?.slice(0, 12)))
  const ss = spawnSync('bash', ['-c', `ss -ltnp | grep :${PORT}`], { encoding: 'utf8' })
  console.log(`    .. ss -ltnp | grep ${PORT} → ${JSON.stringify((ss.stdout ?? '').trim())}`)
  console.log(`\n== 结果：${pass} PASS / ${failures.length} FAIL`)
  for (const f of failures) console.log(`   FAIL ${f}`)
  fs.writeFileSync(path.join(EVIDENCE, 'iso-summary.json'), JSON.stringify({ pass, failures, evidence }, null, 2))
  process.exit(failures.length > 0 ? 1 : 0)
}
