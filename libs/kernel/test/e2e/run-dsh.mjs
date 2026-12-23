#!/usr/bin/env node
/**
 * K5 验收 2 的端到端验证：**真的起一个隔离的 DSH**，装一个用 `libs/kernel` 埋点的最小插件，
 * 然后逐条核任务书里的要求。
 *
 * 只写两个地方：
 *   /home/xirizhi/work/tmp/2026-12-23/iso-k5/   （隔离 DSH_HOME、日志、证据）
 *   本文件所在的 `libs/kernel/test/e2e/`（插件与脚本本身）
 *
 * 地界（与 M0 的 V5 run.sh 同规矩）：
 *   - 开头**无条件**把 `DSH_HOME` 钉到隔离目录，并让子进程回报它实际拿到的值；不是隔离目录就 exit 3；
 *   - 只监听 `127.0.0.1:13188`；不碰 `~/.dsh`、不碰 dsh-dev、不访问 13080 / 3080；
 *   - 结束前杀掉 DSH，并核对端口已释放。
 *
 * 用法：
 *   pnpm -s nx run kernel:e2e
 *   node libs/kernel/test/e2e/run-dsh.mjs            # 同上
 *   node libs/kernel/test/e2e/run-dsh.mjs --keep     # 保留隔离目录（默认清掉）
 *
 * 退出码：0 = 全部断言通过；1 = 有断言没过；3 = 环境不隔离 / 起不来。
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const WORKTREE_ROOT = path.resolve(HERE, '../../../..')
const PLUGIN_DIR = path.join(HERE, 'plugin')

// 三个都可以用环境变量覆盖（独立检查 F7）：CI 上没有本机 DSH，所以这个门禁只能手动跑。
//   K5_DSH_BIN       本机 DSH 的 bin.js
//   K5_E2E_PORT      监听端口（默认 13188，K5 任务书指定的那个）
//   K5_E2E_ISO_ROOT  隔离根目录（DSH_HOME=<root>/home，HOME=<root>/home-user，日志在 <root>/out）
const ISO_ROOT = process.env.K5_E2E_ISO_ROOT ?? '/home/xirizhi/work/tmp/2026-12-23/iso-k5'
const ISO_DSH_HOME = path.join(ISO_ROOT, 'home')
const ISO_USER_HOME = path.join(ISO_ROOT, 'home-user')
const ISO_OUT = path.join(ISO_ROOT, 'out')
const SPANS_FILE = path.join(ISO_DSH_HOME, 'dsh-harness', 'spans.jsonl')

const DSH_BIN =
  process.env.K5_DSH_BIN ?? '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const HOST = '127.0.0.1'
const PORT = Number(process.env.K5_E2E_PORT ?? 13188)
const PROFILE = 'web'
if (!Number.isInteger(PORT) || PORT <= 0 || PORT > 65535) {
  process.stderr.write(`拒绝运行：K5_E2E_PORT=[${String(process.env.K5_E2E_PORT)}] 不是合法端口\n`)
  process.exit(3)
}
const BASE = `http://${HOST}:${PORT}`

const KEEP = process.argv.includes('--keep')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const tail = (text, lines = 25) => String(text ?? '').trimEnd().split('\n').slice(-lines).join('\n')

// ── 隔离检查（任何写操作之前）───────────────────────────────────────────────
// 无条件赋值，绝不 `${DSH_HOME:-…}` 沿用外层继承的 ~/.dsh。
const pinned = ISO_DSH_HOME
process.env.DSH_HOME = pinned
process.env.HOME = ISO_USER_HOME
if (process.env.DSH_HOME !== pinned || path.resolve(process.env.DSH_HOME) !== pinned) {
  process.stderr.write(`拒绝运行：DSH_HOME=[${process.env.DSH_HOME}] 不是隔离目录 ${pinned}\n`)
  process.exit(3)
}
function assertIsolatedHome() {
  const probe = spawnSync(process.execPath, ['-e', 'process.stdout.write(process.env.DSH_HOME ?? "")'], {
    env: { ...process.env, DSH_HOME: pinned },
    encoding: 'utf8',
  })
  const seen = probe.stdout ?? ''
  if (seen !== pinned) {
    throw new Error(`拒绝运行：子进程拿到的 DSH_HOME=[${seen}]，不是 ${pinned}`)
  }
  return seen
}

// ── 断言收集器（照 M0 检查侧 run-check.sh 的形状）────────────────────────────
let PASS = 0
let FAIL = 0
const FAILED = []
const say = (line = '') => process.stdout.write(`${line}\n`)
const rule = (title) => say(`\n===== ${title} =====`)
function check(id, description, run) {
  return Promise.resolve()
    .then(run)
    .then((detail) => {
      PASS += 1
      say(`PASS [${id}] ${description}${detail === undefined ? '' : `\n       ${detail}`}`)
      return true
    })
    .catch((error) => {
      FAIL += 1
      FAILED.push(id)
      say(`FAIL [${id}] ${description}\n       ${error instanceof Error ? error.message : String(error)}`)
      return false
    })
}
function expect(condition, message) {
  if (!condition) throw new Error(message)
}

// ── 进程/端口工具 ───────────────────────────────────────────────────────────
function childEnv(extra = {}) {
  return { ...process.env, DSH_HOME: pinned, HOME: ISO_USER_HOME, ...extra }
}

function portInUse(port = PORT, host = HOST) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host })
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(value)
    }
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
    socket.setTimeout(500, () => finish(false))
  })
}

function ss() {
  return spawnSync('ss', ['-ltnpH'], { encoding: 'utf8' }).stdout ?? ''
}

function listeningPid(port = PORT) {
  const match = new RegExp(`:${String(port)}\\s.*pid=(\\d+)`, 'u').exec(ss())
  return match === null ? null : Number(match[1])
}

async function waitPortFree(port = PORT, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!(await portInUse(port)) && listeningPid(port) === null) return true
    await sleep(100)
  }
  return false
}

async function stopDsh(state, label = 'DSH') {
  if (state === null || state.child === undefined) return
  const child = state.child
  if (child.exitCode !== null || child.signalCode !== null) return
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {
    try {
      child.kill('SIGTERM')
    } catch {
      /* already gone */
    }
  }
  const exited = await Promise.race([
    new Promise((resolve) => child.once('exit', () => resolve(true))),
    sleep(8000).then(() => false),
  ])
  if (!exited) {
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {
      /* already gone */
    }
    await Promise.race([new Promise((resolve) => child.once('exit', resolve)), sleep(3000)])
  }
  if (!(await waitPortFree())) throw new Error(`${label} 停了但端口 ${String(PORT)} 还被占着`)
}

// ── 主体 ────────────────────────────────────────────────────────────────────
const tokenUrlOf = (log) => {
  const match = /=?dsh web: (http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_-]+)/u.exec(log)
  return match === null ? null : match[1]
}

async function resetIso() {
  await rm(ISO_DSH_HOME, { recursive: true, force: true })
  await rm(ISO_USER_HOME, { recursive: true, force: true })
  await rm(ISO_OUT, { recursive: true, force: true })
  await mkdir(ISO_DSH_HOME, { recursive: true })
  await mkdir(ISO_USER_HOME, { recursive: true })
  await mkdir(ISO_OUT, { recursive: true })
}

function installPlugin() {
  const result = spawnSync(process.execPath, [DSH_BIN, 'plugin', '--profile', PROFILE, 'add', PLUGIN_DIR], {
    cwd: ISO_ROOT,
    env: childEnv(),
    encoding: 'utf8',
    timeout: 240_000,
  })
  if (result.status !== 0) {
    throw new Error(`装插件失败（退出码 ${String(result.status)}）\n${tail(`${result.stdout ?? ''}${result.stderr ?? ''}`)}`)
  }
  return tail(`${result.stdout ?? ''}${result.stderr ?? ''}`, 6)
}

async function startDsh() {
  const logPath = path.join(ISO_OUT, 'dsh-web.log')
  const child = spawn(
    process.execPath,
    [DSH_BIN, 'web', '--no-open', '--host', HOST, '--port', String(PORT), '--trusted-host', `${HOST}:${String(PORT)}`],
    { cwd: ISO_ROOT, env: childEnv(), stdio: ['ignore', 'pipe', 'pipe'], detached: true },
  )
  let log = ''
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  const collect = (chunk) => {
    log += chunk
  }
  child.stdout.on('data', collect)
  child.stderr.on('data', collect)

  const state = { child, logPath, log: () => log }
  let tokenUrl = null
  const deadline = Date.now() + 120_000
  while (Date.now() < deadline) {
    tokenUrl = tokenUrlOf(log)
    if (tokenUrl !== null) break
    if (child.exitCode !== null) {
      await writeFile(logPath, log, 'utf8').catch(() => {})
      throw new Error(`DSH 提前退出（${String(child.exitCode)}）：\n${tail(log, 40)}`)
    }
    await sleep(100)
  }
  if (tokenUrl === null) {
    await writeFile(logPath, log, 'utf8').catch(() => {})
    throw new Error(`DSH 120 秒内没打印带令牌的地址：\n${tail(log, 40)}`)
  }
  state.tokenUrl = tokenUrl
  await writeFile(logPath, log, 'utf8').catch(() => {})
  return state
}

/** 用入口 URL 换 cookie（303 + set-cookie），返回后续请求要带的 Cookie 头。 */
async function login(tokenUrl) {
  const response = await fetch(tokenUrl, { redirect: 'manual' })
  const cookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : []
  const pairs = cookies.map((entry) => String(entry).split(';')[0]).filter((entry) => entry.includes('='))
  if (response.status !== 303 && response.status !== 200) {
    throw new Error(`登录失败：入口 URL 返回 ${String(response.status)}`)
  }
  if (pairs.length === 0) throw new Error('登录失败：没有拿到 set-cookie')
  return pairs.join('; ')
}

async function api(pathname, { cookie, init = {} } = {}) {
  const headers = { ...(init.headers ?? {}) }
  if (cookie !== undefined) headers.cookie = cookie
  const response = await fetch(`${BASE}${pathname}`, { ...init, headers, redirect: 'manual' })
  const text = await response.text()
  let body = null
  try {
    body = JSON.parse(text)
  } catch {
    body = null
  }
  return { status: response.status, headers: response.headers, text, body }
}

async function readSpans() {
  try {
    const text = await readFile(SPANS_FILE, 'utf8')
    return text
      .split('\n')
      .filter((line) => line.trim() !== '')
      .map((line) => {
        try {
          return JSON.parse(line)
        } catch {
          return { __malformed: line }
        }
      })
  } catch {
    return []
  }
}

/** 后台采样该进程的 socket（与请求重叠执行；自检看有没有抓到 ESTAB）。 */
function startSocketSampler(pid, outFile) {
  const script = [
    '#!/usr/bin/env bash',
    `out=${JSON.stringify(outFile)}`,
    `pid=${String(pid)}`,
    ': > "$out"',
    'for _ in $(seq 250); do',
    '  ss -tanup 2>/dev/null | grep -E "pid=${pid}(,|\\))" >> "$out"',
    '  sleep 0.01',
    'done',
  ].join('\n')
  const scriptPath = path.join(ISO_OUT, 'sample-sockets.sh')
  return writeFile(scriptPath, `${script}\n`, 'utf8').then(() => {
    const child = spawn('bash', [scriptPath], { stdio: 'ignore', detached: true })
    return child
  })
}

async function analyzeSockets(outFile) {
  const text = await readFile(outFile, 'utf8').catch(() => '')
  const lines = text.split('\n').filter((line) => line.trim() !== '')
  const estab = lines.filter((line) => line.includes('ESTAB'))
  const nonLoopback = new Set()
  for (const line of lines) {
    const fields = line.trim().split(/\s+/u)
    const peer = fields[5] ?? ''
    if (peer === '') continue
    if (/^(\[::1\]|\[::\]|127\.0\.0\.1|0\.0\.0\.0|\*):/u.test(peer)) continue
    nonLoopback.add(peer)
  }
  return { samples: lines.length, estab: estab.length, nonLoopback: [...nonLoopback] }
}

async function main() {
  say(`K5 e2e · ${new Date().toISOString()}`)
  say(`worktree=${WORKTREE_ROOT}`)
  say(`iso=${ISO_ROOT}  port=${PORT}`)
  const childHome = assertIsolatedHome()
  say(`DSH_HOME=${pinned}（子进程回报：${childHome}）`)

  if (!existsSync(DSH_BIN)) {
    say(`找不到 DSH：${DSH_BIN}`)
    return 3
  }
  if (await portInUse()) {
    say(`端口 ${String(PORT)} 已被占用，拒绝运行：ss -ltnp | grep ${String(PORT)}`)
    return 3
  }

  let state = null
  let sampler = null
  try {
    rule('0. 准备：清隔离目录、装插件、起 DSH')
    await resetIso()
    const installLog = installPlugin()
    say(`  装插件：${PLUGIN_DIR}`)
    say(`  ${installLog.split('\n').join('\n  ')}`)

    state = await startDsh()
    say(`  DSH pid=${String(state.child.pid)} 入口 ${state.tokenUrl.replace(/token=[^&]+/u, 'token=<redacted>')}`)

    // DSH 进程自己拿到的 DSH_HOME 必须是隔离目录（看 /proc，不看命令行）。
    let procHome = null
    try {
      const environ = await readFile(`/proc/${String(state.child.pid)}/environ`, 'utf8')
      procHome = environ.split('\0').find((entry) => entry.startsWith('DSH_HOME='))?.slice('DSH_HOME='.length) ?? null
    } catch (error) {
      throw new Error(`读不到 DSH 进程的 /proc environ：${String(error.message ?? error)}`)
    }
    await check('0a', 'DSH 进程自己的 DSH_HOME 是隔离目录（读 /proc/<pid>/environ）', () => {
      expect(procHome === pinned, `实际 [${String(procHome)}]，期望 [${pinned}]`)
      return procHome
    })

    const cookie = await login(state.tokenUrl)
    say(`  登录：拿到 cookie（${cookie.split(';').length} 项）`)

    rule('1. 诊断入口：匿名可读但只报「有没有问题」，内容只给 owner 侧（F3）')
    const noCookiePing = await api('/api/k5/ping')
    await check('1b', '埋点路由不带 cookie 是 401（connection 通道本来就在 owner 闸后）', () => {
      expect(noCookiePing.status === 401, `状态码 ${String(noCookiePing.status)}`)
      return '401'
    })

    // 先制造一条带秘密串的 span（工具属性 `harness.tool.args` 里有 K5_SECRET），再看匿名口会不会带出去。
    const secret = process.env.K5_SECRET ?? 'TOPSECRET-K5-9f3a'
    const secretResponse = await api('/api/k5/secret', { cookie })
    await api('/api/k5/mode', { cookie })
    const anonymous = await api('/api/harness/diagnostics')
    await check('1a', '不带 cookie 也能读到诊断入口（auth: anonymous，浏览器可读）', () => {
      expect(anonymous.status === 200, `状态码 ${String(anonymous.status)}，body=${anonymous.text.slice(0, 200)}`)
      expect(anonymous.body?.ok === true, `body.ok=${String(anonymous.body?.ok)}`)
      const value = anonymous.body?.value
      expect(value?.tracing?.fileLabel === 'spans.jsonl', `tracing.fileLabel=${String(value?.tracing?.fileLabel)}`)
      expect(anonymous.text.includes(ISO_ROOT) === false, '匿名响应里出现了隔离目录的绝对路径')
      expect(value?.spans?.lines >= 1, `spans.lines=${String(value?.spans?.lines)}`)
      expect(value?.selfChecks?.modules?.some((module) => module.id === 'kernel' && module.ok === true), '匿名摘要里没有 kernel 模块或它不是 ok')
      return `200 · ok=${String(value?.ok)} · fileLabel=${String(value?.tracing?.fileLabel)} · spans.lines=${String(value?.spans?.lines)} · 不含绝对路径`
    })
    await check('1c', '匿名诊断不带 span 内容与 selfCheck detail：秘密串一个字都没出去（F3）', () => {
      expect(secretResponse.status === 200, `秘密路由状态码 ${String(secretResponse.status)}`)
      expect(anonymous.text.includes(secret) === false, `匿名响应里出现了秘密串 ${secret}`)
      const value = anonymous.body?.value
      expect(
        !('spans' in (value?.spans ?? {})),
        `匿名摘要里居然有 spans 记录数组；spans 键=${JSON.stringify(Object.keys(value?.spans ?? {}))}`,
      )
      expect(
        !(value?.selfChecks?.modules ?? []).some((module) => 'items' in module || 'detail' in module),
        '匿名摘要里居然有 selfCheck items/detail',
      )
      expect(String(value?.selfChecks?.modules?.[0]?.itemCount ?? '').length > 0, '匿名摘要连 itemCount 都没有')
      return `匿名 body ${String(anonymous.text.length)} 字节，不含 ${secret}，没有 spans 记录 / detail`
    })
    const fullDiagnostics = await api('/api/k5/diagnostics-full', { cookie })
    await check('1d', 'owner 侧完整诊断（工具同款）拿得到 selfCheck detail、span 记录与绝对路径（F3 的另一半）', () => {
      expect(fullDiagnostics.status === 200, `状态码 ${String(fullDiagnostics.status)}`)
      const value = fullDiagnostics.body?.value
      expect(Array.isArray(value?.spans?.spans), '完整诊断里没有 span 记录数组')
      expect(fullDiagnostics.text.includes(secret), '完整诊断里反而看不到秘密串（对照失败）')
      expect(typeof value?.tracing?.absoluteFile === 'string', 'owner 侧应当带绝对路径')
      const kernelModule = (value?.selfChecks?.modules ?? []).find((module) => module.id === 'kernel')
      expect((kernelModule?.items ?? []).length > 0, '完整诊断里 kernel 自检没有条目')
      return `spans.spans ${String(value?.spans?.spans?.length)} 条 · absoluteFile=${String(value?.tracing?.absoluteFile)} · 含秘密串（owner 侧）`
    })

    rule('2. 路由埋点：3 次请求 → 文件里 3 条 span')
    const pingStatuses = []
    for (let index = 0; index < 3; index += 1) {
      const response = await api('/api/k5/ping', { cookie })
      pingStatuses.push(response.status)
    }
    const mode1 = await api('/api/k5/mode', { cookie })
    await check('2a', 'ping ×3 都是 200', () => {
      expect(pingStatuses.every((status) => status === 200), `状态码 ${JSON.stringify(pingStatuses)}`)
      return JSON.stringify(pingStatuses)
    })
    await check('2b', 'span 文件里有 3 条 http /api/k5/ping，路由名/方法/状态码/耗时都在', async () => {
      const spans = await readSpans()
      const ping = spans.filter((span) => span.name === 'http /api/k5/ping')
      expect(ping.length === 3, `实际 ${String(ping.length)} 条（文件共 ${String(spans.length)} 条）`)
      for (const span of ping) {
        expect(span.attributes?.['http.route'] === '/api/k5/ping', `http.route=${String(span.attributes?.['http.route'])}`)
        expect(span.attributes?.['http.request.method'] === 'GET', `method=${String(span.attributes?.['http.request.method'])}`)
        expect(span.attributes?.['http.response.status_code'] === 200, `status=${String(span.attributes?.['http.response.status_code'])}`)
        expect(span.status?.code === 1, `status.code=${String(span.status?.code)}`)
        expect(typeof span.durationMicros === 'number', 'durationMicros 不是数字')
        expect(/^\d{19}$/u.test(span.startTimeUnixNano ?? ''), `startTimeUnixNano=${String(span.startTimeUnixNano)}`)
      }
      return `3 条 · 状态码 ${String(ping[0]?.attributes?.['http.response.status_code'])} · durationMicros=${String(ping[0]?.durationMicros)} · startNs=${String(ping[0]?.startTimeUnixNano)}`
    })

    rule('3. 抛错路由：span 记 ERROR + exception，进程还活着')
    const boom = await api('/api/k5/boom', { cookie })
    const afterBoom = await api('/api/k5/ping', { cookie })
    // 定时导出是 1s，断言之前先 forceFlush（控制口 /api/k5/mode 就是干这个的，它自己不记 span）
    await api('/api/k5/mode', { cookie })
    await check('3a', 'boom 路由回 500（异常被路由层 catch 住，没穿透框架）', () => {
      expect(boom.status === 500, `状态码 ${String(boom.status)}`)
      return `500 · ${String(boom.body?.error?.message)}`
    })
    await check('3b', 'boom 之后 DSH 还活着（再打 ping 得 200）', () => {
      expect(afterBoom.status === 200, `状态码 ${String(afterBoom.status)}`)
      return '200'
    })
    await check('3c', 'boom 的 span 状态是 ERROR(2) 且带 exception 事件与 500 属性', async () => {
      const spans = await readSpans()
      const error = spans.filter((span) => span.name === 'http /api/k5/boom')
      expect(error.length === 1, `boom span 实际 ${String(error.length)} 条`)
      const span = error[0]
      expect(span.status?.code === 2, `status.code=${String(span.status?.code)}`)
      expect(String(span.status?.message ?? '').includes('injected failure'), `status.message=${String(span.status?.message)}`)
      expect(span.attributes?.['http.response.status_code'] === 500, `http.response.status_code=${String(span.attributes?.['http.response.status_code'])}`)
      expect((span.events ?? []).some((event) => event.name === 'exception'), '没有 exception 事件')
      return `status=${JSON.stringify(span.status)} · exception 事件 ${String((span.events ?? []).length)} 条`
    })

    rule('4. 工具埋点：成功一次 + 失败一次都记了 span')
    const tool = await api('/api/k5/tool', { cookie })
    await api('/api/k5/mode', { cookie })
    await check('4a', '工具调用成功与失败都被包住（返回值 42 / failed=true）', () => {
      expect(tool.body?.doubled === 42, `doubled=${String(tool.body?.doubled)}`)
      expect(tool.body?.failed === true, `failed=${String(tool.body?.failed)}`)
      return JSON.stringify(tool.body)
    })
    await check('4b', 'span 文件里 tool double（ok=true）与 tool explode（ok=false）各一条', async () => {
      const spans = await readSpans()
      const double = spans.find((span) => span.name === 'tool double')
      const explode = spans.find((span) => span.name === 'tool explode')
      expect(double !== undefined, '没有 tool double 的 span')
      expect(explode !== undefined, '没有 tool explode 的 span')
      expect(double.attributes?.['harness.tool.ok'] === true, `double ok=${String(double.attributes?.['harness.tool.ok'])}`)
      expect(explode.attributes?.['harness.tool.ok'] === false, `explode ok=${String(explode.attributes?.['harness.tool.ok'])}`)
      expect(explode.status?.code === 2, `explode status=${String(explode.status?.code)}`)
      return `double.ok=true · explode.ok=false · explode.status=ERROR`
    })

    rule('5. 不注册全局：全局 provider 还是 ProxyTracerProvider，span 不录制')
    await check('5a', 'mode 报表里全局 provider 是 ProxyTracerProvider、全局 span 不录制', () => {
      const body = mode1.body
      expect(body?.globalProvider === 'ProxyTracerProvider', `globalProvider=${String(body?.globalProvider)}`)
      expect(body?.globalSpanRecording === false, `globalSpanRecording=${String(body?.globalSpanRecording)}`)
      expect(body?.globalProviderFromApi === 'ProxyTracerProvider', `stats.globalProvider=${String(body?.globalProviderFromApi)}`)
      return `globalProvider=${String(body?.globalProvider)} · globalSpanRecording=${String(body?.globalSpanRecording)}`
    })
    await check('5b', '导出器只有文件一种，没有丢 span、没有导出失败、还没轮转过', () => {
      const body = mode1.body
      expect(body?.exporterKind === 'file', `exporterKind=${String(body?.exporterKind)}`)
      expect(body?.droppedSpans === 0, `droppedSpans=${String(body?.droppedSpans)}`)
      expect(body?.exportErrors === 0, `exportErrors=${String(body?.exportErrors)}`)
      expect(body?.rotations === 0, `rotations=${String(body?.rotations)}`)
      expect(body?.file === SPANS_FILE, `file=${String(body?.file)}`)
      return `exporterKind=file · dropped=0 · exportErrors=0 · file=${SPANS_FILE}`
    })

    rule('6. 自检：匿名摘要说「全绿」，owner 侧完整诊断里能看到每一条')
    const anonymousNow = await api('/api/harness/diagnostics')
    const fullNow = await api('/api/k5/diagnostics-full', { cookie })
    await check('6a', '匿名摘要：ok=true，kernel / k5-e2e 两个模块都 ok，且只给条目数', () => {
      const value = anonymousNow.body?.value
      expect(value?.ok === true, `value.ok=${String(value?.ok)}；failureCount=${String(value?.selfChecks?.failureCount)}`)
      const modules = value?.selfChecks?.modules ?? []
      expect(modules.map((module) => module.id).sort().join(',') === 'k5-e2e,kernel', `modules=${JSON.stringify(modules.map((m) => m.id))}`)
      expect(modules.every((module) => module.ok === true), `有模块不 ok：${JSON.stringify(modules)}`)
      expect(modules.every((module) => module.itemCount > 0), '有模块一条自检都没跑')
      return `ok=true · modules=${modules.map((module) => `${module.id}(${module.itemCount})`).join(',')}`
    })
    await check('6b', 'owner 侧完整诊断：kernel 的 tracer-not-global 通过（内容只在 owner 侧）', () => {
      const value = fullNow.body?.value
      const kernelModule = (value?.selfChecks?.modules ?? []).find((module) => module.id === 'kernel')
      expect(kernelModule !== undefined, '完整诊断里没有 kernel 模块')
      const notGlobal = (kernelModule.items ?? []).find((entry) => entry.name === 'tracer-not-global')
      expect(notGlobal?.ok === true, `tracer-not-global=${JSON.stringify(notGlobal)}`)
      const names = (kernelModule.items ?? []).map((entry) => entry.name)
      expect(names.includes('tracer-no-write-failures'), `自检里没有 tracer-no-write-failures：${JSON.stringify(names)}`)
      return `items=${names.length} · tracer-not-global ok · 含 tracer-no-write-failures`
    })

    rule('7. 没有对外网络连接（采样与请求重叠）')
    sampler = await startSocketSampler(state.child.pid, path.join(ISO_OUT, 'sockets.txt'))
    for (let index = 0; index < 50; index += 1) await api('/api/k5/ping', { cookie })
    await sleep(600)
    try {
      sampler.kill('SIGTERM')
    } catch {
      /* already gone */
    }
    sampler = null
    const sockets = await analyzeSockets(path.join(ISO_OUT, 'sockets.txt'))
    await check('7a', '采样窗口与请求真的重叠（抓到了 ESTAB 连接，证明采样器没失灵）', () => {
      expect(sockets.estab > 0, `采样 ${String(sockets.samples)} 条，ESTAB 0 条`)
      return `采样 ${String(sockets.samples)} 条，ESTAB ${String(sockets.estab)} 条`
    })
    await check('7b', '请求期间 DSH 进程没有任何非回环 TCP/UDP 对端', () => {
      expect(sockets.nonLoopback.length === 0, `非回环对端：${JSON.stringify(sockets.nonLoopback)}`)
      return `非回环对端 0 个`
    })
    await check('7c', '依赖树里只有 api/sdk-trace 这一类，没有任何 otlp / exporter 导出器包', async () => {
      // 本仓 nodeLinker: hoisted，顶层 node_modules/@opentelemetry 就是可解析到的全部；
      // .pnpm 里若也有条目也一起算（不同链接器下两处分布不同）。
      const topDir = path.join(WORKTREE_ROOT, 'node_modules', '@opentelemetry')
      const top = await readdir(topDir).catch(() => [])
      const pnpmEntries = await readdir(path.join(WORKTREE_ROOT, 'node_modules', '.pnpm')).catch(() => [])
      const fromPnpm = pnpmEntries
        .filter((name) => name.startsWith('@opentelemetry+'))
        .map((name) => name.slice('@opentelemetry+'.length).split('@')[0])
      const packages = [...new Set([...top, ...fromPnpm])].sort()
      expect(packages.includes('api'), `可解析的 @opentelemetry 包里没有 api：${JSON.stringify(packages)}`)
      expect(packages.includes('sdk-trace'), `可解析的 @opentelemetry 包里没有 sdk-trace：${JSON.stringify(packages)}`)
      const exporters = packages.filter((name) => /otlp|exporter/u.test(name))
      expect(exporters.length === 0, `发现导出器包：${JSON.stringify(exporters)}`)
      return `@opentelemetry 包：${packages.join(' ')} · 带 otlp/exporter 的 0 个`
    })
    await check('7d', '内核与插件源码都不引用网络模块（node:http/https/net/tls/dgram）', async () => {
      const files = [path.join(WORKTREE_ROOT, 'libs/kernel/src/tracing.ts'), path.join(WORKTREE_ROOT, 'libs/kernel/src/span-file.ts'), path.join(PLUGIN_DIR, 'index.js')]
      const offenders = []
      for (const file of files) {
        const text = await readFile(file, 'utf8')
        for (const match of text.matchAll(/from\s+'node:(http|https|net|tls|dgram|dns)'/gu)) offenders.push(`${path.basename(file)}: ${String(match[0])}`)
      }
      expect(offenders.length === 0, offenders.join('; '))
      return `检查 ${String(files.length)} 个文件，0 处网络模块引用`
    })

    rule('8. 停 DSH：span 全部落盘、端口释放')
    const beforeStop = (await readSpans()).length
    await stopDsh(state)
    // 停用日志是 SIGTERM 时写出来的，必须在 stop 之后再取。
    const logAfterStop = state.log()
    const afterStop = await readSpans()
    await check('8a', '停 DSH 后 span 条数不减少（shutdown 把队列刷干净了）', () => {
      expect(afterStop.length > beforeStop, `停之前 ${String(beforeStop)} 条，停之后 ${String(afterStop.length)} 条（应当更多：队列里的 span 被 flush 出来）`)
      const malformed = afterStop.filter((span) => span.__malformed !== undefined).length
      expect(malformed === 0, `有 ${String(malformed)} 行解析不出来`)
      return `${String(beforeStop)} → ${String(afterStop.length)} 条，无坏行`
    })
    await check('8b', '插件停用日志里有 shutdownTracing 的结果行（导出器已关）', () => {
      expect(/\[k5\] shutdownTracing done: exported=\d+ dropped=0/u.test(logAfterStop), '日志里没有 shutdownTracing done 行')
      const line = logAfterStop.split('\n').find((entry) => entry.includes('shutdownTracing done')) ?? ''
      return line.trim()
    })
    await check('8c', '端口 13188 已释放（ss -ltnp 里没有它）', () => {
      const listing = ss()
      const hit = listing.split('\n').find((line) => line.includes(`:${String(PORT)}`)) ?? ''
      expect(hit === '', `还在监听：${hit}`)
      expect(listeningPid() === null, `还有进程监听 ${String(PORT)}`)
      return 'ss 与 connect 都为空'
    })
  } catch (error) {
    FAIL += 1
    FAILED.push('fatal')
    say(`\nFATAL ${error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error)}`)
    if (state !== null) say(`DSH 日志末尾：\n${tail(state.log(), 30)}`)
  } finally {
    if (sampler !== null) {
      try {
        sampler.kill('SIGTERM')
      } catch {
        /* already gone */
      }
    }
    try {
      await stopDsh(state)
    } catch (error) {
      FAIL += 1
      FAILED.push('cleanup')
      say(`\n清理失败：${String(error.message ?? error)}`)
    }
    if (!KEEP) {
      await rm(ISO_DSH_HOME, { recursive: true, force: true }).catch(() => {})
      await rm(ISO_USER_HOME, { recursive: true, force: true }).catch(() => {})
    } else {
      say(`\n保留隔离目录：${ISO_ROOT}`)
    }
  }

  rule('汇总')
  const listing = ss().split('\n').filter((line) => line.includes(`:${String(PORT)}`))
  say(`PASS=${String(PASS)}  FAIL=${String(FAIL)}`)
  say(`ss -ltnp | grep ${String(PORT)}：${listing.length === 0 ? '(空)' : listing.join(' | ')}`)
  if (FAILED.length > 0) say(`没过：${FAILED.join(' ')}`)
  if (FAIL === 0) {
    say('结论：全部通过（真实 DSH 进程里 kernel 埋点按预期工作，且没有注册全局、没有对外连接）')
    return 0
  }
  say('结论：有断言没过（见上）')
  return 1
}

process.exitCode = await main()
