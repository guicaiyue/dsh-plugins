#!/usr/bin/env node
// CR1 隔离 DSH 实测：凭证门面行（harness-credentials）在真 DSH 0.3 上的行为。
//
// 规矩：脚本开头无条件把 DSH_HOME 钉到隔离目录（`/home/xirizhi/work/tmp/2026-12-23/iso-cr1/home`），
// 每次起子进程前复核；非隔离直接拒绝。端口 13218。不读/写 ~/.dsh，不碰 dsh-dev，不访问 13080/3080。
//
// 只装 `packages/dsh-harness`（**不装**旧包 `dsh-credentials-vaultwarden`）加一个只在本目录里的
// 观察者包 `probe/`（cr1-probe）。两轮：
//   1. `backend: local` 起，用户层补丁依次改成 vaultwarden → local → vaultwarden（缺 password）：
//      验证 credentials 服务由门面提供、9 方法齐全、读写走通、切换后端换 record 空间、
//      坏配置保留旧后端并记 backendError、事件计数、loader 行状态（内置 credentials 行停用、
//      harness-credentials 行 ACTIVE）。
//   2. `backend: vaultwarden` 且缺配置冷启动：行 ACTIVE、服务仍在、resolve 给 CREDENTIALS_NO_BACKEND
//      明确错误（不静默回退到启动环境）；同时记录 web 是否进入就绪（V6 限定条件 2 的观测）。
//
// 假 Vaultwarden：复用 `packages/dsh-harness/tests/pages/mock-vaultwarden.mjs`（它内部用旧包只读路径
// `packages/dsh-credentials-vaultwarden/test/mock-vault.mjs`，本工作包不动那些文件）。
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PORT = 13218
const ISO_ROOT = '/home/xirizhi/work/tmp/2026-12-23/iso-cr1'
const ISO_HOME = path.join(ISO_ROOT, 'home')
const ISO_USER_HOME = path.join(ISO_ROOT, 'user-home')
const EVIDENCE_DIR = path.join(ISO_ROOT, 'evidence')
const PROBE_OUT = path.join(EVIDENCE_DIR, 'probe.json')
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')
const DSH_BIN = '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const HARNESS_DIR = path.join(REPO, 'packages', 'dsh-harness')
const PROBE_DIR = path.join(REPO, 'docs', 'plan', 'worklog', 'cr1', 'probe')
const MOCK_WRAPPER = path.join(REPO, 'packages', 'dsh-harness', 'tests', 'pages', 'mock-vaultwarden.mjs')
const MOCK_MODULE = path.join(REPO, 'packages', 'dsh-credentials-vaultwarden', 'test', 'mock-vault.mjs')

// 无条件 export：继承来的 DSH_HOME（主工作区 / ~/.dsh）不许留在这个脚本的任何子进程里。
process.env.DSH_HOME = ISO_HOME

function requireIsolatedHome(where, home) {
  if (process.env.DSH_HOME !== home || !home.startsWith(`${ISO_ROOT}/`)) {
    console.error(`REFUSE ${where}: DSH_HOME 不是隔离目录（实际 ${process.env.DSH_HOME ?? '<未设>'}，期望 ${home}）`)
    process.exit(2)
  }
  const probe = spawnSync(process.execPath, ['-e', 'process.stdout.write(process.env.DSH_HOME ?? "")'], {
    env: { ...process.env, DSH_HOME: home },
    encoding: 'utf8',
  })
  if ((probe.stdout ?? '') !== home) {
    console.error(`REFUSE ${where}: 子进程拿到的 DSH_HOME 不是隔离目录（${probe.stdout ?? ''}）`)
    process.exit(2)
  }
}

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
const note = (label, detail = '') => console.log(`    .. ${label}${detail === '' ? '' : ` —— ${detail}`}`)
const section = (title) => console.log(`\n== ${title}`)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** 端口属于本次隔离实测的 DSH；残留就按 ss 里的 pid 收掉（只碰 13218）。 */
function killPortHolders() {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const result = spawnSync('ss', ['-ltnp'], { encoding: 'utf8' })
    const line = (result.stdout ?? '').split('\n').find((entry) => entry.includes(`:${PORT} `))
    if (line === undefined) return
    const match = /pid=(\d+)/.exec(line)
    if (match === null) return
    try {
      process.kill(Number(match[1]), attempt === 0 ? 'SIGTERM' : 'SIGKILL')
    } catch {
      /* 已退出 */
    }
    spawnSync('sleep', ['1'])
  }
}

function portListening() {
  const result = spawnSync('ss', ['-ltn'], { encoding: 'utf8' })
  return (result.stdout ?? '').split('\n').some((line) => line.includes(`:${PORT} `))
}

function runDsh(home, args, { timeoutMs = 180000 } = {}) {
  process.env.DSH_HOME = home
  requireIsolatedHome(`dsh ${args.join(' ')}`, home)
  const result = spawnSync(process.execPath, [DSH_BIN, ...args], {
    cwd: REPO,
    env: { ...process.env, DSH_HOME: home, HOME: ISO_USER_HOME },
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
  })
  return { status: result.status ?? -1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

let server = null
let serverLog = ''

function startServer(home, logFile, extraEnv = {}) {
  process.env.DSH_HOME = home
  requireIsolatedHome('startServer', home)
  serverLog = ''
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [DSH_BIN, 'web', '--no-open', '--host', '127.0.0.1', '--port', String(PORT), '--trusted-host', `127.0.0.1:${PORT}`],
      {
        cwd: REPO,
        env: { ...process.env, DSH_HOME: home, HOME: ISO_USER_HOME, ...extraEnv },
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )
    server = child
    const onData = (chunk) => {
      serverLog += String(chunk)
      fs.writeFileSync(logFile, serverLog)
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('error', reject)
    const deadline = Date.now() + 120000
    const timer = setInterval(() => {
      const match = serverLog.match(/dsh web: (http:\/\/\S+)/)
      if (match) {
        clearInterval(timer)
        resolve({ child, url: match[1] })
      } else if (Date.now() > deadline) {
        clearInterval(timer)
        reject(new Error(`DSH 启动超时；日志：\n${serverLog.slice(0, 4000)}`))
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
  killPortHolders()
}

let mock = null
function startMock(certDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [MOCK_WRAPPER, '--mock-module', MOCK_MODULE, '--cert-dir', certDir],
      { cwd: REPO, env: { ...process.env }, stdio: ['ignore', 'pipe', 'pipe'], detached: true },
    )
    mock = child
    let out = ''
    let err = ''
    child.stdout.on('data', (chunk) => {
      out += String(chunk)
      const match = out.match(/MOCK_READY (\{.*\})/)
      if (match) resolve(JSON.parse(match[1]))
    })
    child.stderr.on('data', (chunk) => {
      err += String(chunk)
    })
    child.on('error', reject)
    child.on('exit', (code) => {
      if (code !== 0) reject(new Error(`mock vaultwarden 退出 code=${code}: ${err.slice(0, 500)}`))
    })
    setTimeout(() => reject(new Error(`mock vaultwarden 未就绪：${out.slice(0, 500)} ${err.slice(0, 500)}`)), 30000)
  })
}

async function stopMock() {
  if (mock === null) return
  const child = mock
  mock = null
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {
    /* 已退出 */
  }
  await sleep(300)
}

function writeProfilePatch(body) {
  const dir = path.join(ISO_HOME, 'profiles', 'web')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'cordis.patch.yml'), body)
}

/** 用户层补丁：内置 credentials 行停用 + 门面行配置。 */
function profilePatch({ backend, creds }) {
  const lines = [
    '# CR1 隔离 profile 用户层补丁（不是仓库产物）。',
    '# 内置 `credentials` 行必须停用：门面行 harness-credentials 占同一个服务名（两个 provider 会撞）。',
    '- id: credentials',
    '  disabled: true',
    '',
    '- id: harness-credentials',
    '  name: dsh-harness/credentials',
    '  config:',
    `    backend: ${backend}`,
  ]
  if (creds !== undefined) {
    lines.push(`    serverUrl: '${creds.url}'`, `    account: '${creds.account}'`, `    password: '${creds.password}'`)
  }
  lines.push('')
  return lines.join('\n')
}

// 上一轮残留（不该有，但实测里踩过）先收掉，避免 EADDRINUSE 把结论搅浑。
killPortHolders()

const readProbe = () => {
  try {
    return JSON.parse(fs.readFileSync(PROBE_OUT, 'utf8'))
  } catch {
    return null
  }
}
const probeStep = (probe, name) => probe?.steps?.find((entry) => entry.name === name)?.value
const rowOf = (rows, id) => (Array.isArray(rows) ? rows.find((row) => row.id === id) : undefined)

async function waitForProbe(predicate, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const probe = readProbe()
    if (probe !== null && predicate(probe)) return probe
    if (Date.now() > deadline) {
      note(`等待 probe 超时：${label}`, `已记录步骤：${(probe?.steps ?? []).map((s) => s.name).join(', ')}`)
      return probe
    }
    await sleep(250)
  }
}

/* ---------------------------------------------------------------------- 主流程 */

section('0. 准备隔离 home / 观察者包')
fs.rmSync(ISO_ROOT, { recursive: true, force: true })
fs.mkdirSync(ISO_HOME, { recursive: true })
fs.mkdirSync(ISO_USER_HOME, { recursive: true })
fs.mkdirSync(EVIDENCE_DIR, { recursive: true })
requireIsolatedHome('主流程', ISO_HOME)

// 种子：内置 local 凭证文件（$DSH_HOME/.credentials.yaml），验证 local 后端读到它。
// 内置 local provider 只接受 0600 的文件（`assertOwnerOnly`），所以种子文件要按它的要求落盘。
fs.writeFileSync(
  path.join(ISO_HOME, '.credentials.yaml'),
  'version: 1\nrefs:\n  CR1_KEY: cr1-local-secret\nrecords: {}\n',
  { mode: 0o600 },
)
fs.chmodSync(path.join(ISO_HOME, '.credentials.yaml'), 0o600)
writeProfilePatch(profilePatch({ backend: 'local' }))

const addHarness = runDsh(ISO_HOME, ['plugin', '--profile', 'web', 'add', HARNESS_DIR])
check('plugin add packages/dsh-harness 退出码 0', addHarness.status === 0, `exit=${addHarness.status} ${(addHarness.stderr ?? '').slice(0, 200)}`)
const addProbe = runDsh(ISO_HOME, ['plugin', '--profile', 'web', 'add', PROBE_DIR])
check('plugin add cr1-probe（观察者包，只在隔离目录）退出码 0', addProbe.status === 0, `exit=${addProbe.status} ${(addProbe.stderr ?? '').slice(0, 200)}`)
const profilePkg = JSON.parse(fs.readFileSync(path.join(ISO_HOME, 'profiles', 'web', 'package.json'), 'utf8'))
fs.writeFileSync(path.join(EVIDENCE_DIR, 'profile-package.json'), `${JSON.stringify(profilePkg, null, 2)}\n`)
check(
  'profile 依赖里只有 dsh-harness 与 cr1-probe，没有旧包 dsh-credentials-vaultwarden',
  profilePkg.dependencies?.['dsh-harness'] !== undefined
    && profilePkg.dependencies?.['cr1-probe'] !== undefined
    && profilePkg.dependencies?.['@xirizhi/dsh-credentials-vaultwarden'] === undefined,
  JSON.stringify(Object.keys(profilePkg.dependencies ?? {})),
)

// 合并后的配置（--dump-config）：门面行在、内置 credentials 行停用。
const dump = runDsh(ISO_HOME, ['--profile', 'web', '--dump-config'])
fs.writeFileSync(path.join(EVIDENCE_DIR, 'dump-config.txt'), dump.stdout)
check('--dump-config 退出码 0', dump.status === 0, `exit=${dump.status}`)
check('--dump-config 里有 harness-credentials 行', /id: harness-credentials/.test(dump.stdout))
check(
  '--dump-config 里内置 credentials 行是 disabled',
  /- id: credentials\n\s+name: ['"]?@deepseek-ai\/dsh-credentials-local['"]?\n\s+disabled: true/.test(dump.stdout),
)

section('1. 起假 Vaultwarden（HTTPS 包装，复用 K13 的 wrapper + 旧包 mock 模块只读路径）')
const vault = await startMock(path.join(ISO_ROOT, 'certs'))
fs.writeFileSync(path.join(EVIDENCE_DIR, 'mock-vault.json'), `${JSON.stringify({ url: vault.url, certPath: vault.certPath }, null, 2)}\n`)
check('假 Vaultwarden 就绪（https + 自签证书）', /^https:\/\/127\.0\.0\.1:\d+$/.test(vault.url), vault.url)
check('旧包 test/mock-vault.mjs 仍在原位', fs.existsSync(MOCK_MODULE))

const dshEnv = { NODE_EXTRA_CA_CERTS: vault.certPath, CR1_PROBE_OUT: PROBE_OUT }
const creds = { url: vault.url, account: vault.account, password: vault.password }

section(`2. 第一轮：backend=local 起，端口 ${PORT}，依次切 vaultwarden → local → 坏配置`)
let boot = null
try {
  boot = await startServer(ISO_HOME, path.join(EVIDENCE_DIR, 'boot-run1.log'), dshEnv)
} catch (error) {
  note('DSH 第一轮没起来', String(error).slice(0, 1200))
}
check('DSH 打印带令牌的地址（web 就绪）', boot !== null && /[?&]token=/.test(boot.url))

if (boot !== null) {
  let probe = await waitForProbe((p) => probeStep(p, 'local.resolve.CR1_WRITE.afterUnset') !== undefined, 60000, 'local 阶段')
  const service = probeStep(probe, 'service')
  check('credentials 服务由门面提供（harnessStatus 存在、9 个方法齐全）', service?.hasHarnessStatus === true && service?.methods?.length === 9, JSON.stringify(service?.methods))
  check('启动后当前后端是 local', service?.status?.backend === 'local', JSON.stringify(service?.status))
  const rowsBoot = probeStep(probe, 'loaderRows.boot')
  check('loader：内置 credentials 行已停用', rowOf(rowsBoot, 'credentials')?.disabled === true, JSON.stringify(rowOf(rowsBoot, 'credentials')))
  check(
    'loader：harness-credentials 行 ACTIVE（fiber=2，未停用）',
    rowOf(rowsBoot, 'harness-credentials')?.disabled === false && rowOf(rowsBoot, 'harness-credentials')?.fiber === 2,
    JSON.stringify(rowOf(rowsBoot, 'harness-credentials')),
  )
  check('local 后端读到种子值（source=file）', probeStep(probe, 'local.resolve.CR1_KEY')?.value === 'cr1-local-secret', JSON.stringify(probeStep(probe, 'local.resolve.CR1_KEY')))
  check('set + resolve 走通', probeStep(probe, 'local.resolve.CR1_WRITE')?.value === 'cr1-local-write', JSON.stringify(probeStep(probe, 'local.resolve.CR1_WRITE')))
  check('unset 后 resolve 为空', probeStep(probe, 'local.resolve.CR1_WRITE.afterUnset') === null)
  const eventsLocal = probeStep(probe, 'events.afterLocalWrites')
  check('写事件扇出（reference-updated 计数 ≥ 2）', (eventsLocal?.ref ?? 0) >= 2, JSON.stringify(eventsLocal))

  // 切到 vaultwarden（用户层补丁改 config：config 整体替换，四个字段一起写）。
  writeProfilePatch(profilePatch({ backend: 'vaultwarden', creds }))
  probe = await waitForProbe((p) => probeStep(p, 'vault.readRecord') !== undefined, 90000, 'vaultwarden 阶段')
  const waitVault = probeStep(probe, 'wait.vaultwarden')
  check('切到 vaultwarden 成功（volatile 原地更新，不重启门面行）', waitVault?.ok === true && waitVault?.status?.backend === 'vaultwarden', JSON.stringify(waitVault?.status))
  // 旧 .credentials.yaml 是只读回退：vaultwarden 后端首次就绪时会把里面的 refs 导入（旧包迁移语义），
  // 所以 CR1_KEY 在 vaultwarden 里读得到、来源是 file；而「只在 local 存储里」的 ref 读不到。
  check('旧 .credentials.yaml 的 ref 在 vaultwarden 后端仍可读（首次导入语义）', probeStep(probe, 'vault.resolve.CR1_KEY')?.value === 'cr1-local-secret', JSON.stringify(probeStep(probe, 'vault.resolve.CR1_KEY')))
  // local 后端写的正是 `$DSH_HOME/.credentials.yaml`，而 vaultwarden 后端把这个文件当 legacy 只读源：
  // 首次进就绪时会把里面的 refs 导入 Vaultwarden（旧包 README 的迁移语义，本工作包不许改）。
  // 所以这个方向天然是通的；「换空间」体现在反方向（vaultwarden 写的东西 local 读不到，见下）。
  check(
    'local 的 .credentials.yaml 就是 vaultwarden 后端的 legacy 源：首次切过去时被导入（旧迁移语义）',
    probeStep(probe, 'vault.resolve.CR1_LOCAL_ONLY')?.value === 'cr1-local-only',
    JSON.stringify(probeStep(probe, 'vault.resolve.CR1_LOCAL_ONLY')),
  )
  check('vaultwarden 后端 set + resolve 走通', probeStep(probe, 'vault.resolve.CR1_VAULT_KEY')?.value === 'cr1-vault-secret', JSON.stringify(probeStep(probe, 'vault.resolve.CR1_VAULT_KEY')))
  check('vaultwarden 后端 modifyRecord/readRecord 走通', probeStep(probe, 'vault.readRecord')?.kind === 'api-key' && probeStep(probe, 'vault.readRecord')?.key === 'probe-key', JSON.stringify(probeStep(probe, 'vault.readRecord')))
  const listed = probeStep(probe, 'vault.listRecords')
  check('vaultwarden 后端 listRecords 列出刚写的 record', Array.isArray(listed) && listed.some((row) => row.key === 'cr1-probe/sample'), JSON.stringify(listed))
  const eventsVault = probeStep(probe, 'events.afterVaultWrites')
  check('record 事件扇出（record-updated 计数 ≥ 2）', (eventsVault?.record ?? 0) >= 2, JSON.stringify(eventsVault))

  // 切回 local。
  writeProfilePatch(profilePatch({ backend: 'local' }))
  probe = await waitForProbe((p) => probeStep(p, 'wait.local') !== undefined && probeStep(p, 'local.resolve.CR1_KEY.again') !== undefined, 90000, '切回 local')
  const waitLocal = probeStep(probe, 'wait.local')
  check('切回 local 成功', waitLocal?.ok === true && waitLocal?.status?.backend === 'local', JSON.stringify(waitLocal?.status))
  check('切回 local 后原 local 值回来了', probeStep(probe, 'local.resolve.CR1_KEY.again')?.value === 'cr1-local-secret', JSON.stringify(probeStep(probe, 'local.resolve.CR1_KEY.again')))
  check('切回 local 后 vaultwarden 的 ref 读不到', probeStep(probe, 'local.resolve.CR1_VAULT_KEY') === null, JSON.stringify(probeStep(probe, 'local.resolve.CR1_VAULT_KEY')))
  check('切回 local 后 local 专有 ref 又读得到', probeStep(probe, 'local.resolve.CR1_LOCAL_ONLY.again')?.value === 'cr1-local-only', JSON.stringify(probeStep(probe, 'local.resolve.CR1_LOCAL_ONLY.again')))

  // 坏配置：vaultwarden 缺 password → 保留 local 并记 backendError。
  writeProfilePatch(profilePatch({ backend: 'vaultwarden' }))
  probe = await waitForProbe((p) => p?.done === true, 90000, '降级阶段')
  const waitDegrade = probeStep(probe, 'wait.degrade')
  check('坏配置不换委托指针：仍保留 local 后端', waitDegrade?.ok === true && waitDegrade?.status?.backend === 'local', JSON.stringify(waitDegrade?.status))
  check('backendError 说明缺什么', /needs serverUrl, account and password/.test(String(waitDegrade?.status?.backendError ?? '')), String(waitDegrade?.status?.backendError ?? ''))
  check('降级后仍能从 local 读到值（无空窗）', probeStep(probe, 'degrade.resolve.CR1_KEY')?.value === 'cr1-local-secret', JSON.stringify(probeStep(probe, 'degrade.resolve.CR1_KEY')))
  check('probe 走完全部阶段（done=true，无错误）', probe?.done === true && (probe?.errors?.length ?? 0) === 0, JSON.stringify(probe?.errors ?? []))
  const rowsFinal = probeStep(probe, 'loaderRows.final')
  check('loader（切换之后）：credentials 行仍停用、门面行仍 ACTIVE', rowOf(rowsFinal, 'credentials')?.disabled === true && rowOf(rowsFinal, 'harness-credentials')?.fiber === 2, JSON.stringify(rowsFinal))
  check('DSH 日志里没有 credentials 相关的激活失败', !/did not activate/.test(serverLog) && !/no backend is active/.test(serverLog), (serverLog.match(/did not activate[^\n]*/g) ?? []).join(' | '))
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'probe-run1.json'), JSON.stringify(probe, null, 2))
}
await stopServer()
check('第一轮 DSH 退出后端口 13218 释放', !portListening())

section('3. 第二轮：backend=vaultwarden 且缺配置的冷启动（降级语义）')
fs.rmSync(PROBE_OUT, { force: true })
writeProfilePatch(profilePatch({ backend: 'vaultwarden' }))
let boot2 = null
try {
  boot2 = await startServer(ISO_HOME, path.join(EVIDENCE_DIR, 'boot-run2.log'), dshEnv)
} catch (error) {
  note('DSH 第二轮 web 没进入就绪', String(error).slice(0, 600))
}
const probe2 = await waitForProbe((p) => p?.done === true, 60000, '冷启动降级')
const service2 = probeStep(probe2, 'service')
check('冷启动坏配置：门面仍提供 credentials 服务', service2?.hasHarnessStatus === true && service2?.methods?.length === 9)
check('冷启动坏配置：没有后端（backend=null）', service2?.status?.backend === null, JSON.stringify(service2?.status))
check('冷启动坏配置：backendError 可读', /needs serverUrl, account and password/.test(String(service2?.status?.backendError ?? '')), String(service2?.status?.backendError ?? ''))
const cold = probeStep(probe2, 'coldStart.resolve')
check('冷启动坏配置：resolve 给 CREDENTIALS_NO_BACKEND 明确错误（不静默回退到启动环境）', cold?.code === 'CREDENTIALS_NO_BACKEND' && /no backend is active/.test(String(cold?.message ?? '')), JSON.stringify(cold))
const rows2 = probeStep(probe2, 'loaderRows.boot')
check('冷启动坏配置：门面行 ACTIVE、内置 credentials 行停用', rowOf(rows2, 'harness-credentials')?.fiber === 2 && rowOf(rows2, 'credentials')?.disabled === true, JSON.stringify(rows2))
note('第二轮 web 是否就绪（V6 限定条件 2 的观测）', boot2 !== null ? '是（打印了带 token 的地址）' : '否（web 未进入就绪；与旧包「首次启动要求 Vaultwarden 可达」同性质）')
check('冷启动坏配置：DSH 日志记录了 no backend 的原因', /no backend is active|did not activate/.test(serverLog), (serverLog.match(/(no backend is active|did not activate)[^\n]*/g) ?? []).slice(0, 2).join(' | '))
fs.writeFileSync(path.join(EVIDENCE_DIR, 'probe-run2.json'), JSON.stringify(probe2, null, 2))
await stopServer()
await stopMock()
check('第二轮 DSH 退出后端口 13218 释放', !portListening())

await stopServer()
await stopMock()
killPortHolders()
check('收尾：端口 13218 已释放、没有本次实测的残留进程', !portListening())

console.log(`\nSUMMARY: ${passCount} 通过 / ${failures.length} 失败`)
if (failures.length > 0) {
  for (const label of failures) console.log(`  FAILED: ${label}`)
  process.exit(1)
}
console.log('SUMMARY: 全部断言通过')
