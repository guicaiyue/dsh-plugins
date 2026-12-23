#!/usr/bin/env node
// CR1 检查用的隔离 DSH 实测（端口 13225，独立于开发 13218 的脚本）。
// 三个 phase：
//   A. 默认装配（只装 dsh-harness，无用户层补丁）：看内置 credentials 行与门面行是否自洽。
//   B. 用户层补丁停用内置 credentials 行：local → vaultwarden（mock）→ local → 坏配置，
//      看门面服务、9 方法、volatile 切换（行 fiber 不变）、换 record 空间、降级、浏览器控制台。
//   C. 冷启动 backend=vaultwarden 缺配置：服务仍在、调用给 CREDENTIALS_NO_BACKEND、web 是否就绪。
// 隔离：脚本开头无条件 export DSH_HOME/HOME 到 chk-cr1 的隔离目录，并让子进程复核。
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const CHECK_DIR = path.dirname(fileURLToPath(import.meta.url))
const CHK_ROOT = process.env.CHK_ROOT ?? '/home/xirizhi/work/tmp/2026-12-23/chk-cr1'
const ISO_ROOT = path.join(CHK_ROOT, 'iso')
const ISO_HOME = path.join(ISO_ROOT, 'home')
const USER_HOME = path.join(ISO_ROOT, 'user-home')
const EVIDENCE = path.join(CHK_ROOT, 'evidence')
const REPO = process.env.CHK_REPO ?? path.resolve(CHECK_DIR, '../../../../..')
const PORT = 13225
const DSH_BIN = '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const HARNESS_DIR = path.join(CHK_ROOT, 'pkg', 'dsh-harness')
const PROBE_DIR = path.join(CHK_ROOT, 'probe')
const PROBE_OUT = path.join(EVIDENCE, 'probe.json')
const PROBE_CMD = path.join(EVIDENCE, 'probe-cmd.jsonl')
const MOCK_WRAPPER = path.join(REPO, 'packages/dsh-harness/tests/pages/mock-vaultwarden.mjs')
const MOCK_MODULE = path.join(REPO, 'packages/dsh-credentials-vaultwarden/test/mock-vault.mjs')

process.env.DSH_HOME = ISO_HOME
process.env.HOME = USER_HOME

function refuse(where) {
  if (process.env.DSH_HOME !== ISO_HOME || !ISO_ROOT.startsWith('/home/xirizhi/work/tmp/')) {
    console.error(`REFUSE ${where}: DSH_HOME 不是隔离目录：${process.env.DSH_HOME}`)
    process.exit(2)
  }
  const probe = spawnSync(process.execPath, ['-e', 'process.stdout.write(process.env.DSH_HOME ?? "")'], {
    env: { ...process.env, DSH_HOME: ISO_HOME },
    encoding: 'utf8',
  })
  if ((probe.stdout ?? '') !== ISO_HOME) {
    console.error(`REFUSE ${where}: 子进程 DSH_HOME=${probe.stdout}`)
    process.exit(2)
  }
}

const failures = []
const gaps = []
let passCount = 0
function gap(label, detail = '') {
  gaps.push(label)
  console.log(`   GAP  ${label}${detail === '' ? '' : ` —— ${detail}`}`)
}
function check(label, ok, detail = '') {
  if (ok) passCount += 1
  else failures.push(label)
  console.log(`   ${ok ? 'PASS' : 'FAIL'} ${label}${detail === '' ? '' : ` —— ${detail}`}`)
}
const note = (label, detail = '') => console.log(`    .. ${label}${detail === '' ? '' : ` —— ${detail}`}`)
const section = (t) => console.log(`\n== ${t}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function runDsh(args, { timeoutMs = 180000 } = {}) {
  refuse(`dsh ${args.join(' ')}`)
  const result = spawnSync(process.execPath, [DSH_BIN, ...args], {
    cwd: CHK_ROOT,
    env: { ...process.env, DSH_HOME: ISO_HOME, HOME: USER_HOME },
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
  })
  return { status: result.status ?? -1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

let server = null
let serverLog = ''
function startServer(logFile, extraEnv = {}) {
  refuse('startServer')
  serverLog = ''
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [DSH_BIN, 'web', '--no-open', '--host', '127.0.0.1', '--port', String(PORT), '--trusted-host', `127.0.0.1:${PORT}`],
      { cwd: CHK_ROOT, env: { ...process.env, DSH_HOME: ISO_HOME, HOME: USER_HOME, ...extraEnv }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    server = child
    const onData = (chunk) => {
      serverLog += String(chunk)
      fs.writeFileSync(logFile, serverLog)
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('error', reject)
    const deadline = Date.now() + 60000
    const timer = setInterval(() => {
      const match = serverLog.match(/dsh web: (http:\/\/\S+)/)
      if (match) {
        clearInterval(timer)
        resolve({ child, url: match[1] })
      } else if (Date.now() > deadline) {
        clearInterval(timer)
        resolve(null) // 不 reject：冷启动坏配置时 web 可能不进入就绪，我们要记录这个事实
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
  } catch {}
  const exited = await Promise.race([new Promise((r) => child.once('exit', () => r(true))), sleep(5000).then(() => false)])
  if (!exited) {
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {}
  }
  for (let i = 0; i < 80; i += 1) {
    const r = spawnSync('ss', ['-ltn'], { encoding: 'utf8' })
    if (!(r.stdout ?? '').split('\n').some((l) => l.includes(`:${PORT} `))) break
    await sleep(100)
  }
}

let mock = null
function startMock(certDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [MOCK_WRAPPER, '--mock-module', MOCK_MODULE, '--cert-dir', certDir], {
      cwd: REPO,
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    })
    mock = child
    let out = ''
    child.stdout.on('data', (c) => {
      out += String(c)
      const m = out.match(/MOCK_READY (\{.*\})/)
      if (m) resolve(JSON.parse(m[1]))
    })
    child.stderr.on('data', () => {})
    child.on('error', reject)
    setTimeout(() => reject(new Error(`mock vault 未就绪: ${out.slice(0, 300)}`)), 30000)
  })
}
async function stopMock() {
  if (mock === null) return
  const child = mock
  mock = null
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {}
  await sleep(300)
}

function writePatch(body) {
  const dir = path.join(ISO_HOME, 'profiles', 'web')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'cordis.patch.yml'), body)
}
function patchWith({ backend, creds, disableBuiltin = true }) {
  const lines = ['# chk-cr1 隔离 profile 用户层补丁（不是仓库产物）。']
  if (disableBuiltin) lines.push('- id: credentials', '  disabled: true', '')
  lines.push('- id: harness-credentials', '  name: dsh-harness/credentials', '  config:', `    backend: ${backend}`)
  if (creds) lines.push(`    serverUrl: '${creds.url}'`, `    account: '${creds.account}'`, `    password: '${creds.password}'`)
  lines.push('')
  return lines.join('\n')
}

const readProbe = () => {
  try {
    return JSON.parse(fs.readFileSync(PROBE_OUT, 'utf8'))
  } catch {
    return null
  }
}
const stepOf = (p, name) => p?.steps?.find((s) => s.name === name)?.value
const rowOf = (rows, id) => (Array.isArray(rows) ? rows.find((r) => r.id === id) : undefined)

async function waitFor(predicate, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const p = readProbe()
    if (p !== null && predicate(p)) return p
    if (Date.now() > deadline) {
      note(`等待超时：${label}`, `已有步骤：${(p?.steps ?? []).map((s) => s.name).join(', ')}`)
      return p
    }
    await sleep(200)
  }
}
function sendCmd(obj) {
  fs.appendFileSync(PROBE_CMD, `${JSON.stringify(obj)}\n`)
}

/** 反复发 status 命令直到 predicate 成立（后端切换是异步的，单次快照会拍到旧状态）。 */
async function statusUntil(predicate, label, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs
  let n = 0
  let last = null
  while (Date.now() < deadline) {
    const id = `${label}-${n}`
    n += 1
    sendCmd({ id, op: 'status' })
    const p = await waitFor((q) => stepOf(q, id) !== undefined, 4000, id)
    last = stepOf(p, id)
    if (last !== null && last !== undefined && predicate(last)) return last
    await sleep(300)
  }
  note(`statusUntil 超时 ${label}`, JSON.stringify(last))
  return last
}

async function openBrowser(url, evidenceName) {
  let chromium
  try {
    ;({ chromium } = await import('playwright'))
  } catch (e) {
    note('playwright 不可用，跳过浏览器控制台检查', String(e).slice(0, 120))
    return null
  }
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(`pageerror: ${String(e)}`))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`)
  })
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(6000)
  const title = await page.title()
  await page.close()
  await browser.close()
  fs.writeFileSync(path.join(EVIDENCE, evidenceName), `${JSON.stringify({ title, errors }, null, 2)}\n`)
  return { title, errors }
}

/* ──────────────────────────────────────────────────────────────────────── */
section('0. 准备隔离目录与 profile')
fs.rmSync(ISO_ROOT, { recursive: true, force: true })
fs.mkdirSync(ISO_HOME, { recursive: true })
fs.mkdirSync(USER_HOME, { recursive: true })
fs.mkdirSync(EVIDENCE, { recursive: true })
refuse('准备')
fs.writeFileSync(path.join(ISO_HOME, '.credentials.yaml'), 'version: 1\nrefs:\n  CHECK_SEED: chk-seed-secret\nrecords: {}\n', { mode: 0o600 })
fs.chmodSync(path.join(ISO_HOME, '.credentials.yaml'), 0o600)
fs.writeFileSync(PROBE_CMD, '')

const add1 = runDsh(['plugin', '--profile', 'web', 'add', HARNESS_DIR])
check('plugin add dsh-harness 退出码 0', add1.status === 0, `exit=${add1.status} ${add1.stderr.slice(0, 160)}`)
const add2 = runDsh(['plugin', '--profile', 'web', 'add', PROBE_DIR])
check('plugin add chk 观察者包退出码 0', add2.status === 0, `exit=${add2.status} ${add2.stderr.slice(0, 160)}`)
const profilePkg = JSON.parse(fs.readFileSync(path.join(ISO_HOME, 'profiles', 'web', 'package.json'), 'utf8'))
check(
  'profile 只装 dsh-harness + 观察者（不装旧凭证包）',
  profilePkg.dependencies?.['dsh-harness'] !== undefined &&
    profilePkg.dependencies?.['cr1-chk-probe'] !== undefined &&
    profilePkg.dependencies?.['@xirizhi/dsh-credentials-vaultwarden'] === undefined,
  JSON.stringify(Object.keys(profilePkg.dependencies ?? {})),
)

/* ── Phase A：默认装配（只装 dsh-harness，无用户层补丁） ───────────────────── */
section('A. 默认装配（只装 dsh-harness、无用户层补丁）')
fs.rmSync(path.join(ISO_HOME, 'profiles', 'web', 'cordis.patch.yml'), { force: true })
fs.rmSync(PROBE_OUT, { force: true })
const dumpA = runDsh(['--profile', 'web', '--dump-config'])
fs.writeFileSync(path.join(EVIDENCE, 'dump-default.txt'), dumpA.stdout)
check('--dump-config 退出码 0', dumpA.status === 0, `exit=${dumpA.status}`)
const dumpCredRows = dumpA.stdout.split('\n').filter((l) => /^- id: (credentials|harness-credentials)$/.test(l))
check('dump-config 里同时有内置 credentials 行与 harness-credentials 行', dumpCredRows.length === 2, JSON.stringify(dumpCredRows))
const builtinDisabledInDump = /- id: credentials\n\s+name: ['"]?@deepseek-ai\/dsh-credentials-local['"]?\n\s+disabled: true/.test(dumpA.stdout)
if (builtinDisabledInDump === false) gap('默认装配不自洽：dump-config 里内置 credentials 行没有被停用（模块补丁只 insert，没有 disable 能力）', 'disabled=false')
else check('默认装配：built-in credentials 行已停用', true)

let bootA = null
try {
  bootA = await startServer(path.join(EVIDENCE, 'boot-default.log.txt'), { CHK_PROBE_OUT: PROBE_OUT })
} catch (e) {
  note('启动异常', String(e).slice(0, 300))
}
check('默认装配：DSH web 仍打印带 token 的地址', bootA !== null && /[?&]token=/.test(bootA.url ?? ''), bootA?.url?.replace(/token=[^\s]+/, 'token=<redacted>') ?? '未就绪')
const probeA = await waitFor((p) => p?.done === true, 30000, '默认装配 probe')
check('默认装配：credentials 服务由门面提供（有 harnessStatus）', stepOf(probeA, 'service')?.isFacade === true, JSON.stringify(stepOf(probeA, 'service')?.status))
check('默认装配：门面 9 个方法齐全', stepOf(probeA, 'service')?.methods?.length === 9, JSON.stringify(stepOf(probeA, 'service')?.methods))
const rowsA = stepOf(probeA, 'loaderRows.boot')
if (rowOf(rowsA, 'credentials')?.disabled === false) gap('默认装配：内置 credentials 行没被停用、fiber=' + (rowOf(rowsA, 'credentials')?.fiber ?? '?') + '（与门面抢服务名失败）', JSON.stringify(rowOf(rowsA, 'credentials')))
else check('默认装配：内置 credentials 行已停用', true)
check('默认装配：harness-credentials 行 ACTIVE（fiber=2）', rowOf(rowsA, 'harness-credentials')?.fiber === 2 && rowOf(rowsA, 'harness-credentials')?.disabled === false, JSON.stringify(rowOf(rowsA, 'harness-credentials')))
check('默认装配：门面后端是 local、读到种子值', stepOf(probeA, 'service')?.status?.backend === 'local' && stepOf(probeA, 'resolve.SEED')?.value === 'chk-seed-secret', JSON.stringify(stepOf(probeA, 'resolve.SEED')))
const bootErrA = /service "credentials" has been registered/.test(serverLog)
const bootWarnA = /did not activate/.test(serverLog)
if (bootErrA) gap('默认装配启动日志有 credentials 服务冲突报错', (serverLog.match(/credentials .*: Error: .*/g) ?? []).join(' | ').slice(0, 220))
else check('默认装配启动日志没有 credentials 服务冲突报错', true)
if (bootWarnA) gap('默认装配启动日志有 "did not activate" 警告（有行没激活）', (serverLog.match(/dsh: warning: .*/g) ?? []).join(' | '))
else check('默认装配启动日志没有 did not activate 警告', true)
const browserA = bootA === null ? null : await openBrowser(bootA.url, 'browser-default.json')
if (browserA !== null) check('默认装配：浏览器控制台 0 error', browserA.errors.length === 0, JSON.stringify(browserA.errors.slice(0, 3)))
fs.writeFileSync(path.join(EVIDENCE, 'probe-default.json'), JSON.stringify(probeA, null, 2))
await stopServer()

/* ── Phase B：用户层补丁停用内置 credentials 行，切后端 ────────────────────── */
section(`B. 用户层补丁停用内置 credentials 行：local → vaultwarden → local → 坏配置（端口 ${PORT}）`)
const vault = await startMock(path.join(ISO_ROOT, 'certs'))
check('假 Vaultwarden 就绪（https 自签）', /^https:\/\/127\.0\.0\.1:\d+$/.test(vault.url), vault.url)
const creds = { url: vault.url, account: vault.account, password: vault.password }
writePatch(patchWith({ backend: 'local' }))
fs.rmSync(PROBE_OUT, { force: true })
fs.writeFileSync(PROBE_CMD, '')
const dshEnv = { NODE_EXTRA_CA_CERTS: vault.certPath, CHK_PROBE_OUT: PROBE_OUT, CHK_PROBE_CMD: PROBE_CMD }
let bootB = null
try {
  bootB = await startServer(path.join(EVIDENCE, 'boot-patched.log.txt'), dshEnv)
} catch (e) {
  note('启动异常', String(e).slice(0, 300))
}
check('打补丁后 DSH web 就绪（带 token 地址）', bootB !== null && /[?&]token=/.test(bootB.url ?? ''))
const browserB = bootB === null ? null : await openBrowser(bootB.url, 'browser-patched.json')
if (browserB !== null) check('打补丁后：浏览器控制台 0 error', browserB.errors.length === 0, JSON.stringify(browserB.errors.slice(0, 3)))

let pb = await waitFor((p) => stepOf(p, 'service') !== undefined, 30000, 'service')
check('credentials 服务由门面提供（9 方法、backend=local、generation=1）',
  stepOf(pb, 'service')?.isFacade === true && stepOf(pb, 'service')?.methods?.length === 9 &&
    stepOf(pb, 'service')?.status?.backend === 'local' && stepOf(pb, 'service')?.status?.generation === 1,
  JSON.stringify(stepOf(pb, 'service')?.status))
const rowsB = stepOf(pb, 'loaderRows.boot')
check('loader：内置 credentials 行 disabled=true、harness-credentials 行 ACTIVE（fiber=2）',
  rowOf(rowsB, 'credentials')?.disabled === true && rowOf(rowsB, 'harness-credentials')?.fiber === 2,
  JSON.stringify(rowsB))

sendCmd({ id: 'seed', op: 'resolve', ref: 'CHECK_SEED' })
pb = await waitFor((p) => stepOf(p, 'seed') !== undefined, 15000, 'seed')
check('local 后端读到 .credentials.yaml 种子值（source=file）', stepOf(pb, 'seed')?.value === 'chk-seed-secret', JSON.stringify(stepOf(pb, 'seed')))

sendCmd({ id: 'set', op: 'set', ref: 'CHK_WRITE', value: 'chk-local-write' })
sendCmd({ id: 'readWrite', op: 'resolve', ref: 'CHK_WRITE' })
sendCmd({ id: 'unset', op: 'unset', ref: 'CHK_WRITE' })
sendCmd({ id: 'readUnset', op: 'resolve', ref: 'CHK_WRITE' })
pb = await waitFor((p) => stepOf(p, 'readUnset') !== undefined, 20000, 'set/unset')
check('set → resolve 走通、unset 后 resolve 为空', stepOf(pb, 'readWrite')?.value === 'chk-local-write' && stepOf(pb, 'readUnset') === null, JSON.stringify({ readWrite: stepOf(pb, 'readWrite'), readUnset: stepOf(pb, 'readUnset') }))

// 切到 vaultwarden
writePatch(patchWith({ backend: 'vaultwarden', creds }))
const stVault = await statusUntil((s) => s.backend === 'vaultwarden' && s.generation === 2, 'toVault')
check('切到 vaultwarden：volatile 原地切换（backend=vaultwarden，generation=2）', stVault?.backend === 'vaultwarden' && stVault?.generation === 2, JSON.stringify(stVault))
sendCmd({ id: 'rowsVault', op: 'rows' })
pb = await waitFor((p) => stepOf(p, 'rowsVault') !== undefined, 15000, 'rowsVault')
check('切后端后门面行不重启（fiber 仍 2、未停用）', rowOf(stepOf(pb, 'rowsVault'), 'harness-credentials')?.fiber === 2 && rowOf(stepOf(pb, 'rowsVault'), 'harness-credentials')?.disabled === false, JSON.stringify(rowOf(stepOf(pb, 'rowsVault'), 'harness-credentials')))
sendCmd({ id: 'vaultSet', op: 'set', ref: 'CHK_VAULT_KEY', value: 'chk-vault-secret' })
sendCmd({ id: 'vaultRead', op: 'resolve', ref: 'CHK_VAULT_KEY' })
sendCmd({ id: 'vaultRec', op: 'set', ref: 'CHK_REC_MARKER', value: 'x' })
pb = await waitFor((p) => stepOf(p, 'vaultRead') !== undefined, 30000, 'vault write/read')
check('vaultwarden 后端 set + resolve 走通', stepOf(pb, 'vaultRead')?.value === 'chk-vault-secret', JSON.stringify(stepOf(pb, 'vaultRead')))

// 切回 local
writePatch(patchWith({ backend: 'local' }))
const stLocal = await statusUntil((s) => s.backend === 'local' && s.generation === 3, 'toLocal')
check('切回 local（generation=3）', stLocal?.backend === 'local' && stLocal?.generation === 3, JSON.stringify(stLocal))
sendCmd({ id: 'localSeedAgain', op: 'resolve', ref: 'CHECK_SEED' })
sendCmd({ id: 'localVaultKey', op: 'resolve', ref: 'CHK_VAULT_KEY' })
pb = await waitFor((p) => stepOf(p, 'localVaultKey') !== undefined, 20000, 'local reads')
check('切回 local：local 种子值读得到', stepOf(pb, 'localSeedAgain')?.value === 'chk-seed-secret', JSON.stringify(stepOf(pb, 'localSeedAgain')))
check('切回 local：vaultwarden 写的 ref 读不到（换 record 空间）', stepOf(pb, 'localVaultKey') === null, JSON.stringify(stepOf(pb, 'localVaultKey')))

// 坏配置：vaultwarden 缺 password → 保留 local
writePatch(patchWith({ backend: 'vaultwarden' }))
const stDeg = await statusUntil((s) => s.backend === 'local' && typeof s.backendError === 'string', 'degrade')
check('坏配置不换委托指针：仍保留 local + backendError 说明缺什么', stDeg?.backend === 'local' && /needs serverUrl, account and password/.test(String(stDeg?.backendError ?? '')), JSON.stringify(stDeg))
sendCmd({ id: 'degradeRead', op: 'resolve', ref: 'CHECK_SEED' })
sendCmd({ id: 'rowsFinal', op: 'rows' })
sendCmd({ id: 'done', op: 'done' })
pb = await waitFor((p) => p?.done === true, 30000, 'done')
check('降级后仍读得到 local 值（无空窗）', stepOf(pb, 'degradeRead')?.value === 'chk-seed-secret', JSON.stringify(stepOf(pb, 'degradeRead')))
const rowsFinal = stepOf(pb, 'rowsFinal')
check('收尾 loader：credentials 行仍停用、门面行仍 ACTIVE（fiber=2）', rowOf(rowsFinal, 'credentials')?.disabled === true && rowOf(rowsFinal, 'harness-credentials')?.fiber === 2, JSON.stringify(rowsFinal))
check('DSH 日志里没有 credentials 相关激活失败', !/did not activate/.test(serverLog) && !/service "credentials" has been registered/.test(serverLog), (serverLog.match(/(did not activate|has been registered)[^\n]*/g) ?? []).join(' | ').slice(0, 200))
fs.writeFileSync(path.join(EVIDENCE, 'probe-patched.json'), JSON.stringify(pb, null, 2))
await stopServer()

/* ── Phase C：冷启动 backend=vaultwarden 缺配置 ───────────────────────────── */
section('C. 冷启动 backend=vaultwarden 且缺配置')
writePatch(patchWith({ backend: 'vaultwarden' }))
fs.rmSync(PROBE_OUT, { force: true })
fs.writeFileSync(PROBE_CMD, '')
let bootC = null
try {
  bootC = await startServer(path.join(EVIDENCE, 'boot-coldstart.log.txt'), { NODE_EXTRA_CA_CERTS: vault.certPath, CHK_PROBE_OUT: PROBE_OUT })
} catch (e) {
  note('启动异常', String(e).slice(0, 300))
}
const probeC = await waitFor((p) => p?.done === true, 30000, 'cold start')
check('冷启动坏配置：门面仍提供 credentials 服务（9 方法）', stepOf(probeC, 'service')?.isFacade === true && stepOf(probeC, 'service')?.methods?.length === 9, JSON.stringify(stepOf(probeC, 'service')?.status))
check('冷启动坏配置：backend=null + backendError 可读', stepOf(probeC, 'service')?.status?.backend === null && /needs serverUrl, account and password/.test(String(stepOf(probeC, 'service')?.status?.backendError ?? '')), JSON.stringify(stepOf(probeC, 'service')?.status))
const cold = stepOf(probeC, 'resolve.SEED')
check('冷启动坏配置：resolve 给 CREDENTIALS_NO_BACKEND 明确错误（不静默回退）', cold?.code === 'CREDENTIALS_NO_BACKEND' && /no backend is active/.test(String(cold?.error ?? cold?.message ?? '')), JSON.stringify(cold))
const rowsC = stepOf(probeC, 'loaderRows.boot')
check('冷启动坏配置：门面行 ACTIVE、内置 credentials 行停用', rowOf(rowsC, 'harness-credentials')?.fiber === 2 && rowOf(rowsC, 'credentials')?.disabled === true, JSON.stringify(rowsC))
note('冷启动坏配置：web 是否就绪', bootC !== null ? '是（打印了带 token 的地址）' : '否（web 未进入就绪）')
check('（事实记录）冷启动坏配置会拦住 DSH web 就绪（V6 限定条件 2）', bootC === null)
fs.writeFileSync(path.join(EVIDENCE, 'probe-coldstart.json'), JSON.stringify(probeC, null, 2))
await stopServer()
await stopMock()

/* ── 收尾：隔离与残留 ─────────────────────────────────────────────────────── */
section('收尾')
const ss = spawnSync('ss', ['-ltn'], { encoding: 'utf8' })
check(`端口 ${PORT} 已释放`, !(ss.stdout ?? '').split('\n').some((l) => l.includes(`:${PORT} `)))
const leftover = spawnSync('bash', ['-c', `pgrep -af "dsh/lib/bin.js web" | grep "port ${PORT}" | grep -v pgrep || true`], { encoding: 'utf8' })
check('没有本次实测的残留 DSH 进程', (leftover.stdout ?? '').trim() === '', (leftover.stdout ?? '').trim().slice(0, 200))
const isolatedState = fs.existsSync(path.join(ISO_HOME, 'state', 'credentials-vaultwarden'))
note('隔离 home 里是否生成了 vaultwarden 状态目录（不落 ~/.dsh）', String(isolatedState))

console.log(`\nSUMMARY: ${passCount} 通过 / ${failures.length} 失败 / ${gaps.length} 限定（GAP）`)
if (failures.length > 0) {
  for (const f of failures) console.log(`  FAILED: ${f}`)
  process.exit(1)
}
console.log('SUMMARY: 隔离 DSH 实测断言通过（GAP 是真实缺陷/限定条件，见上）')
