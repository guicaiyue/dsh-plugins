#!/usr/bin/env node
// 发布态真实行为验收（H1 的核心）：把**打好的 tarball**装进全新隔离 DSH，真的准备 Horon 运行时
// （真实 uv + Python 3.12 + `requirements.lock.txt`），然后用真实数据把「装完就能用」逐条验一遍。
//
// 验什么：
//   1. tarball 安装：`dsh plugin --profile web add <tgz>` 之后 profile 依赖是 tarball、bundles 启用；
//   2. 运行时：`POST /dsh-horon/_dsh/prepare` + 轮询 `_dsh/status` 到 `local.ready`（默认 15 分钟上限）；
//   3. `horon` 工具（装好的包里的 `apply`，真 spawn 本地 Python）：`login` / `create_concept` /
//      `read_concept` / `list_tags` / `set … when_to_read`（造出待审快照）；
//   4. skill provider：`horon-cli` + `horon-project`（正文可读，`horon-cli` 是改写后的手册）；
//   5. HTTP：`/dsh-horon/_dsh/{status,graph,maintenance/manual}`、`/dsh-horon/api/{sessions,reviews,
//      concepts/search,concepts/<id>,neighborhood/<id>}`、`POST /dsh-horon/api/{audit,reviews/<id>/
//      approve,reviews/<id>/rollback}` 全 200 且数据正确；**`/dsh-horon/` 404**（旧静态控制台已删）；
//   6. K13：`K13_PACKAGE_SOURCE=<tgz>` 跑整包页面测试。
//
// 坐标（都可覆盖）：端口 13264（K13 用 13265）；隔离根 /home/xirizhi/work/tmp/2026-12-23/iso-h1/runtime。
// 隔离：`DSH_HOME` 与 `HOME` 都钉到隔离目录（脚本自己钉，并核对子进程真的拿到）；不碰 `~/.dsh` /
// `~/.horon`。跑完停进程、清隔离目录（失败时把证据留在 build/release/runtime-evidence/）。
//
// 用法：
//   node tools/release/check-runtime.mjs [--tgz <tarball>] [--port 13264] [--skip-pack] [--skip-k13] [--keep-iso]
import { spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { authenticate, prepareHoronRuntime, runtimeEnv, seedDatabase } from '../../packages/dsh-harness/tests/pages/horon-runtime.mjs'
import { PAGE_CATALOG } from '../../packages/dsh-harness/tests/pages/page-catalog.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
// 隔离根可用环境变量覆盖（并行检查时各用各的目录，避免互删）；默认仍在 /home/xirizhi/work/tmp 下。
const DEFAULT_ISO_ROOT =
  process.env.RUNTIME_DRILL_ISO_ROOT ?? '/home/xirizhi/work/tmp/2026-12-23/iso-h1/runtime'
const K13_ISO_ROOT =
  process.env.RUNTIME_DRILL_K13_ISO_ROOT ?? '/home/xirizhi/work/tmp/2026-12-23/iso-h1/k13'
const DSH_BIN = process.env.K13_DSH_BIN ?? path.join(process.env.HOME ?? '', 'work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js')

function parseArgs(argv) {
  const args = { tgz: null, port: 13264, k13Port: 13265, skipPack: false, skipK13: false, keepIso: false }
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]
    const value = () => {
      const next = argv[i + 1]
      if (next === undefined || next.startsWith('--')) fail(`${flag} 需要一个值`)
      i += 1
      return next
    }
    if (flag === '--tgz') args.tgz = path.resolve(value())
    else if (flag === '--port') args.port = Number(value())
    else if (flag === '--k13-port') args.k13Port = Number(value())
    else if (flag === '--skip-pack') args.skipPack = true
    else if (flag === '--skip-k13') args.skipK13 = true
    else if (flag === '--keep-iso') args.keepIso = true
    else if (flag === '--help' || flag === '-h') {
      console.log('用法：node tools/release/check-runtime.mjs [--tgz <tarball>] [--port 13264] [--skip-pack] [--skip-k13] [--keep-iso]')
      process.exit(0)
    } else fail(`unknown argument ${flag}`)
  }
  return args
}

function fail(message) {
  console.error(`check-runtime failed: ${message}`)
  process.exit(1)
}

const args = parseArgs(process.argv.slice(2))
// 13264–13267 是 H1 的历史坐标；E1 起并行检查用 13310–13313，F1a 用 13330–13333，G1 用 13360–13363，MB3 用 13374–13375
// （仍然只允许隔离端口）。
const ALLOWED_PORTS = [13264, 13265, 13266, 13267, 13310, 13311, 13312, 13313, 13330, 13331, 13332, 13333, 13360, 13361, 13362, 13363, 13374, 13375]
if (!ALLOWED_PORTS.includes(args.port)) fail(`端口必须在 13264–13267、13310–13313、13330–13333、13360–13363 或 13374–13375（实际 ${args.port}）`)
if (!ALLOWED_PORTS.includes(args.k13Port)) fail(`K13 端口必须在 13264–13267、13310–13313、13330–13333、13360–13363 或 13374–13375（实际 ${args.k13Port}）`)
if (args.port === args.k13Port) fail('两个端口不能相同')
if (!/^\/home\/xirizhi\/work\/tmp\//.test(DEFAULT_ISO_ROOT)) fail(`隔离根必须在 /home/xirizhi/work/tmp/ 下（实际 ${DEFAULT_ISO_ROOT}）`)
if (!fs.existsSync(DSH_BIN)) fail(`找不到 DSH：${DSH_BIN}`)

const ISO_ROOT = DEFAULT_ISO_ROOT
const DSH_HOME = path.join(ISO_ROOT, 'home')
const USER_HOME = path.join(ISO_ROOT, 'home-user')
const EVIDENCE = path.join(ISO_ROOT, 'evidence')
process.env.DSH_HOME = DSH_HOME
process.env.HOME = USER_HOME
const childEnv = () => ({ ...process.env, ...runtimeEnv(), DSH_HOME, HOME: USER_HOME })

const failures = []
let passCount = 0
function check(label, condition, detail = '') {
  if (condition) {
    passCount += 1
    console.log(`  PASS ${label}${detail === '' ? '' : ` —— ${detail}`}`)
  } else {
    failures.push(label)
    console.log(`  FAIL ${label}${detail === '' ? '' : ` —— ${detail}`}`)
  }
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function portFree(port) {
  const listing = spawnSync('ss', ['-ltn'], { encoding: 'utf8' }).stdout ?? ''
  return !listing.split('\n').some((line) => line.includes(`:${port} `))
}

let server = null
let serverLog = ''

async function startDsh(port) {
  return new Promise((resolve, reject) => {
    const chunks = []
    const child = spawn(
      process.execPath,
      [DSH_BIN, 'web', '--no-open', '--host', '127.0.0.1', '--port', String(port), '--trusted-host', `127.0.0.1:${port}`],
      { cwd: ROOT, env: childEnv(), detached: true, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    server = child
    const onData = (chunk) => {
      chunks.push(String(chunk))
      serverLog = chunks.join('')
      fs.writeFileSync(path.join(EVIDENCE, 'dsh.log'), serverLog)
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('error', reject)
    const deadline = Date.now() + 60_000
    const timer = setInterval(() => {
      const match = /dsh web: (http:\/\/\S+)/.exec(serverLog)
      if (match) {
        clearInterval(timer)
        resolve({ child, url: match[1] })
      } else if (Date.now() > deadline) {
        clearInterval(timer)
        reject(new Error(`DSH 启动超时；日志：\n${serverLog.slice(0, 2000)}`))
      }
    }, 150)
  })
}

async function stopDsh() {
  if (server === null) return
  try {
    process.kill(-server.pid, 'SIGTERM')
  } catch {
    server.kill('SIGTERM')
  }
  for (let i = 0; i < 60; i += 1) {
    if (portFree(args.port)) break
    await sleep(100)
  }
  server = null
}

function run(label, command, commandArgs, { env = childEnv(), cwd = ROOT, timeout = 900_000 } = {}) {
  console.log(`== ${label}`)
  const result = spawnSync(command, commandArgs, { cwd, env, encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024 })
  if (result.stdout) process.stdout.write(result.stdout)
  if (result.stderr) process.stderr.write(result.stderr)
  return result
}

/**
 * 异步 spawn：受控嵌入端点在**同一个进程**里跑，`spawnSync` 会把事件循环堵死、端点发不出回复。
 * （插件自己的工具路径是异步的；只有「正向对照」那条直接调用上游 CLI 需要这个。）
 */
function runAsync(label, command, commandArgs, { env = childEnv(), cwd = ROOT, timeout = 300_000 } = {}) {
  console.log(`== ${label}`)
  const startedAt = Date.now()
  return new Promise((resolve) => {
    const child = spawn(command, commandArgs, { cwd, env })
    const out = []
    const err = []
    const timer = setTimeout(() => child.kill('SIGTERM'), timeout)
    child.stdout.on('data', (chunk) => out.push(chunk))
    child.stderr.on('data', (chunk) => err.push(chunk))
    child.on('error', () => {})
    child.on('close', (status) => {
      clearTimeout(timer)
      const result = { status, elapsedMs: Date.now() - startedAt, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') }
      if (result.stdout) process.stdout.write(result.stdout)
      if (result.stderr) process.stderr.write(result.stderr)
      resolve(result)
    })
  })
}

/** 受控嵌入端点：OpenAI 形状的 `/v1/embeddings`，返回确定性 1024 维单位向量 + usage。 */
async function startEmbeddings() {
  const requests = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      let body = undefined
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      } catch {
        body = undefined
      }
      requests.push({ url: req.url, authorization: req.headers.authorization ?? null, body })
      const inputs = Array.isArray(body?.input) ? body.input : []
      const reply = {
        object: 'list',
        data: inputs.map((text, index) => ({ object: 'embedding', index, embedding: embeddingVector(text) })),
        model: body?.model ?? 'qwen/qwen3-embedding-8b',
        usage: { prompt_tokens: Math.max(1, inputs.length), total_tokens: Math.max(1, inputs.length), cost: 0 },
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(reply))
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  return {
    url: `http://127.0.0.1:${port}/v1`,
    requests,
    count: () => requests.length,
    reset: () => {
      requests.length = 0
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

/**
 * 受控模型端点（G1）：一条本地监听同时提供 OpenAI 形状的 `/v1/embeddings`、`/v1/chat/completions`
 * 与 Jev 的 `/api/alpha/decisions`，记录每次请求的 url / Authorization / body。
 * 上游 `backend/llm.py` 只认 `HORON_{EMBEDDING,NAMER,JEV}_BASE_URL`，所以不需要 MITM 代理。
 */
async function startModelEndpoints() {
  const requests = []
  const state = { jevYes: 0.9, jevStatus: 200, namerStatus: 200 }
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      let body = undefined
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      } catch {
        body = undefined
      }
      requests.push({ url: req.url, authorization: req.headers.authorization ?? null, body })
      if (req.url === '/v1/embeddings') {
        const inputs = Array.isArray(body?.input) ? body.input : []
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            object: 'list',
            data: inputs.map((text, index) => ({ object: 'embedding', index, embedding: embeddingVector(text) })),
            model: body?.model ?? 'qwen/qwen3-embedding-8b',
            usage: { prompt_tokens: Math.max(1, inputs.length), total_tokens: Math.max(1, inputs.length), cost: 0 },
          }),
        )
        return
      }
      if (req.url === '/v1/chat/completions') {
        if (state.namerStatus !== 200) {
          res.writeHead(state.namerStatus, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ error: { message: `namer boom ${state.namerStatus}` } }))
          return
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            choices: [{ message: { content: 'name: check-runtime 候选名' } }],
            usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0 },
          }),
        )
        return
      }
      if (req.url === '/api/alpha/decisions') {
        if (state.jevStatus !== 200) {
          res.writeHead(state.jevStatus, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ error: { message: `jev boom ${state.jevStatus}` } }))
          return
        }
        const answers = {}
        for (const key of Object.keys(body?.questions ?? {})) {
          // 传感器用 yes/no，audit --concept 用 keep/move。
          answers[key] = {
            probabilities: { yes: state.jevYes, no: 1 - state.jevYes, move: state.jevYes, keep: 1 - state.jevYes },
          }
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ answers, usage: { input_tokens: 10, output_tokens: 2, cost: 0 } }))
        return
      }
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end('{}')
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const base = `http://127.0.0.1:${port}`
  return {
    base,
    embeddingUrl: `${base}/v1`,
    namerUrl: `${base}/v1`,
    jevUrl: `${base}/api/alpha`,
    requests,
    count: (suffix) => requests.filter((request) => request.url.endsWith(suffix)).length,
    reset: () => {
      requests.length = 0
    },
    set: (patch) => Object.assign(state, patch),
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

/** 用准备好的 venv Python 直接查 sqlite：某个合成传感器在某个会话里的命中/提问行数。 */
function sqliteAudit(python, dbFile, conceptName, sessionId) {
  const script = [
    'import json, sqlite3, sys',
    'conn = sqlite3.connect(sys.argv[1])',
    'name, session = sys.argv[2], sys.argv[3]',
    'out = {}',
    'for command in ("sensor_match", "sensor_hit", "jev_check"):',
    '    out[command] = conn.execute("select count(*) from cli_audit_log where command = ? and concept_name = ? and session_id = ?", (command, name, session)).fetchone()[0]',
    'out["jev_check_any_session"] = conn.execute("select count(*) from cli_audit_log where command = \'jev_check\'").fetchone()[0]',
    'print(json.dumps(out))',
  ].join('\n')
  const result = spawnSync(python, ['-c', script, dbFile, conceptName, sessionId], { encoding: 'utf8' })
  if (result.status !== 0) return { error: (result.stderr ?? '').slice(-200) }
  try {
    return JSON.parse(result.stdout)
  } catch {
    return { error: result.stdout }
  }
}

/** 异步 spawn 并写 stdin（网关需要 stdin 的 hook payload）；不打印原文，只回收 stdout/stderr。 */
function runWithInput(label, command, commandArgs, { env = childEnv(), cwd = ROOT, input = '', timeout = 120_000 } = {}) {
  console.log(`== ${label}`)
  return new Promise((resolve) => {
    const child = spawn(command, commandArgs, { cwd, env })
    const out = []
    const err = []
    const timer = setTimeout(() => child.kill('SIGTERM'), timeout)
    child.stdout.on('data', (chunk) => out.push(chunk))
    child.stderr.on('data', (chunk) => err.push(chunk))
    child.on('error', () => {})
    child.on('close', (status) => {
      clearTimeout(timer)
      const result = {
        status,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
      }
      console.log(`   exit=${String(status)} stdout=${result.stdout.trim().slice(0, 240)} stderr=${result.stderr.trim().slice(0, 240)}`)
      resolve(result)
    })
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

/** 宿主代理监听：普通 HTTP 代理（也记 CONNECT），记下绝对 URL 与正文（F1a：off 不得经代理外发）。 */
async function startProxy() {
  const requests = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      requests.push({ method: req.method, url: req.url, body: Buffer.concat(chunks).toString('utf8') })
      res.writeHead(502, { 'content-type': 'text/plain' })
      res.end('captured-by-check-runtime-proxy')
    })
  })
  server.on('connect', (req, socket) => {
    requests.push({ method: 'CONNECT', url: req.url, body: '' })
    socket.destroy()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    requests,
    count: () => requests.length,
    reset: () => {
      requests.length = 0
    },
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.()
        server.close(resolve)
      }),
  }
}

/** 「宿主设了代理、no_proxy 不排除回环」的 env（继承来的 no_proxy 全删掉，代理指向监听端口）。 */
function hostileProxyEnv(proxyUrl) {
  const env = {
    ...childEnv(),
    http_proxy: proxyUrl,
    HTTP_PROXY: proxyUrl,
    https_proxy: proxyUrl,
    HTTPS_PROXY: proxyUrl,
    all_proxy: proxyUrl,
    ALL_PROXY: proxyUrl,
  }
  delete env.no_proxy
  delete env.NO_PROXY
  return env
}

function embeddingVector(text) {
  const digest = crypto.createHash('sha256').update(String(text)).digest()
  const out = []
  for (let i = 0; i < 1024; i += 1) out.push(((digest[i % digest.length] * (i + 1)) % 251) / 251 - 0.5)
  return out
}

/** 用准备好的 venv Python 直接查 sqlite（真实数据库，不是插件的内存态）。 */
function sqliteCounts(python, dbFile) {
  const script = [
    'import json, sqlite3, sys',
    'conn = sqlite3.connect(sys.argv[1])',
    'out = {}',
    'for name in ("concepts", "concept_embeddings"):',
    '    try:',
    '        out[name] = conn.execute("select count(*) from " + name).fetchone()[0]',
    '    except sqlite3.OperationalError:',
    '        out[name] = 0',
    'print(json.dumps(out))',
  ].join('\n')
  const result = spawnSync(python, ['-c', script, dbFile], { encoding: 'utf8' })
  if (result.status !== 0) return { concepts: -1, concept_embeddings: -1, error: (result.stderr ?? '').slice(-200) }
  try {
    return JSON.parse(result.stdout)
  } catch {
    return { concepts: -1, concept_embeddings: -1, error: result.stdout }
  }
}

/** 读驱动脚本写出的结果文件，把所有工具输出的 `out` 拼起来（断言用）。 */
function driverText(file) {
  try {
    const payload = JSON.parse(fs.readFileSync(file, 'utf8'))
    return (payload.results ?? []).map((row) => String(row?.out ?? '')).join('\n')
  } catch {
    return ''
  }
}

async function httpJson(base, cookie, pathname, { method = 'GET', body } = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: { cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    /* 非 JSON */
  }
  return { status: response.status, text, json }
}

// ── 0. 清场 ────────────────────────────────────────────────────────────────
fs.rmSync(ISO_ROOT, { recursive: true, force: true })
fs.mkdirSync(DSH_HOME, { recursive: true })
fs.mkdirSync(USER_HOME, { recursive: true })
fs.mkdirSync(EVIDENCE, { recursive: true })

// ── 1. tarball ────────────────────────────────────────────────────────────
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'packages/dsh-harness/package.json'), 'utf8'))
let tgz = args.tgz ?? path.join(ROOT, 'build/release', `dsh-harness-${pkg.version}.tgz`)
if (args.tgz === null && !args.skipPack) {
  const pack = run('release:pack', process.execPath, [path.join(ROOT, 'tools/release/pack.mjs')])
  if (pack.status !== 0) fail(`release:pack 退出码 ${String(pack.status)}`)
}
if (!fs.existsSync(tgz)) fail(`找不到 tarball ${tgz}（先跑 pnpm -s release:pack 或 --tgz）`)
console.log(`== 安装源 tarball：${tgz}`)
console.log(`== 隔离：DSH_HOME=${DSH_HOME} HOME=${USER_HOME} 端口=${args.port}`)

let exitCode = 0
try {
  // ── 2. 装进隔离 profile ───────────────────────────────────────────────────
  const install = run('安装 tarball 进隔离 profile（dsh plugin add）', process.execPath, [
    DSH_BIN,
    'plugin',
    '--profile',
    'web',
    'add',
    tgz,
  ])
  check('dsh plugin add <tgz> 退出码 0', install.status === 0, `status=${String(install.status)}`)
  const profileDir = path.join(DSH_HOME, 'profiles', 'web')
  const profile = JSON.parse(fs.readFileSync(path.join(profileDir, 'package.json'), 'utf8'))
  check('profile 依赖是这次装的 tarball', typeof profile.dependencies?.['dsh-harness'] === 'string' && /\.tgz$/.test(profile.dependencies['dsh-harness']), String(profile.dependencies?.['dsh-harness']))
  check('profile bundles 启用了 dsh-harness', (profile?.dsh?.profile?.bundles ?? []).includes('dsh-harness'), JSON.stringify(profile?.dsh?.profile?.bundles))
  const installedDir = path.join(profileDir, 'node_modules', 'dsh-harness')
  for (const rel of [
    'lib/modules/memory/assets/horon-src/frontend/cli.py',
    'lib/modules/memory/assets/horon-src/run_gateway.py',
    'lib/modules/memory/assets/horon-src/requirements.lock.txt',
    'lib/modules/memory/assets/horon-src/.agents/skills/horon-cli/SKILL.md',
    'lib/modules/memory/assets/skills/horon-cli/SKILL.md',
  ]) {
    check(`装好的包里有 ${rel}`, fs.existsSync(path.join(installedDir, ...rel.split('/'))))
  }
  // 不连真 GitHub：把 distribution 的 apiBase 钉到本地关闭端口（只影响「插件更新」页）。
  fs.writeFileSync(
    path.join(profileDir, 'cordis.patch.yml'),
    '- id: harness-distribution\n  name: dsh-harness/distribution\n  config:\n    apiBase: http://127.0.0.1:9\n',
  )

  // ── 3. 起 DSH + 换 cookie ─────────────────────────────────────────────────
  const { url } = await startDsh(args.port)
  const base = `http://127.0.0.1:${args.port}`
  const token = new URL(url).searchParams.get('token')
  check('DSH 打印带令牌的地址', typeof token === 'string' && token.length > 0)
  const cookie = await authenticate(url)
  await sleep(500)
  const statusAnon = await fetch(`${base}/dsh-horon/_dsh/status`)
  check('memory 状态路由在认证栅栏后（匿名 401）', statusAnon.status === 401, `status=${statusAnon.status}`)

  // ── 4. 真实运行时 ────────────────────────────────────────────────────────
  const prepared = await prepareHoronRuntime(base, cookie, { log: (line) => console.log(line) })
  fs.writeFileSync(path.join(EVIDENCE, 'horon-status.json'), JSON.stringify(prepared.status, null, 2))
  check('Horon 本地运行时准备好（真实 uv + Python 3.12 + requirements.lock.txt）', prepared.ready, prepared.ready ? `${prepared.seconds}s` : String(prepared.error))
  if (!prepared.ready) throw new Error(`运行时没准备好：${prepared.error ?? 'unknown'}`)
  const localStatus = prepared.status.local ?? {}
  check('运行时用的是随包源码（horon-src 复制到 runtime/local/src）', String(localStatus.sourceDir).includes('horon-src'), String(localStatus.sourceDir))
  const pyVersion = spawnSync(String(localStatus.python), ['-c', 'import sys; print("%d.%d" % sys.version_info[:2])'], {
    encoding: 'utf8',
  })
  check(
    'venv 里的 Python 是 3.12（真实解释器自报版本）',
    pyVersion.status === 0 && (pyVersion.stdout ?? '').trim() === '3.12',
    `${String(localStatus.python)} → ${(pyVersion.stdout ?? '').trim()}${(pyVersion.stderr ?? '').trim() ? ` err=${(pyVersion.stderr ?? '').trim().slice(-200)}` : ''}`,
  )
  const seeded = seedDatabase(prepared.status, { log: (line) => console.log(line) })
  check('建空 Horon 库（backend.db.create_database）', fs.existsSync(String(localStatus.dbFile)), seeded.detail)

  // ── 5. 装好的包里的工具 + skill provider（真 spawn 本地 Python） ─────────────
  const driverFile = path.join(ISO_ROOT, 'tool-driver.mjs')
  const driverOut = path.join(ISO_ROOT, 'tool-driver.json')
  fs.writeFileSync(
    driverFile,
    `import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const pkgDir = process.argv[2]
const memory = await import(pathToFileURL(path.join(pkgDir, 'lib/modules/memory/memory.js')).href)
const tools = new Map()
const providers = []
const handlers = new Map()
const ctx = {
  logger: { warn: () => {}, info: () => {}, error: () => {} },
  tools: { register: (def) => tools.set(def.name, def) },
  systemPrompt: { section: () => {} },
  skills: { registerProvider: (make) => providers.push(make()) },
  webServer: { register: () => {} },
  connection: {},
  effect: (run) => { const stop = run(); return () => stop?.() },
  inject: (_deps, run) => run(ctx),
  get: () => undefined,
  on: (event, fn) => handlers.set(event, [...(handlers.get(event) ?? []), fn]),
  fiber: { entry: { options: { id: 'harness-memory' } } },
}
const overlay = process.argv[5] ? JSON.parse(process.argv[5]) : {}
memory.apply(ctx, { skills: true, project: true, hooks: false, ...overlay })

const skills = []
for (const provider of providers) {
  const listed = await provider.list({})
  for (const candidate of listed) {
    const got = await provider.get(candidate, { cwd: process.cwd() })
    skills.push({ name: candidate.name, provider: candidate.provider, locator: candidate.locator, contentChars: String(got.content ?? '').length, head: String(got.content ?? '').slice(0, 120) })
  }
}
const tool = tools.get('horon')
if (tool === undefined) throw new Error('the packaged module did not register the horon tool')
const results = []
for (const args of JSON.parse(process.argv[3])) {
  const out = await tool.execute({ args }, { agent: { id: 'check-runtime', session: { header: { cwd: process.cwd() } } } })
  results.push({ args, out: String(out).slice(0, 600) })
}
fs.writeFileSync(process.argv[4], JSON.stringify({ skills, results, config: overlay }))
`,
  )
  const driver = run(
    '驱动装好的包里的 horon 工具 / skill provider',
    process.execPath,
    [
      driverFile,
      installedDir,
      JSON.stringify([
        ['login'],
        ['create_concept', 'check-runtime 验收节点', '--when-to-read', '当要核对发布态 Horon 运行时是否可用时', '--content', '发布态验收：这条节点由 tools/release/check-runtime.mjs 通过装好的包创建。'],
        ['set', 'check-runtime 验收节点', 'when_to_read', '当要核对发布态 Horon 运行时是否可用时（已改）'],
        ['list_tags'],
        ['read_concept', 'check-runtime 验收节点'],
      ]),
      driverOut,
    ],
    { env: childEnv(), timeout: 600_000 },
  )
  check('装好的包能驱动 horon 工具（login/create_concept/set/list_tags/read_concept）', driver.status === 0, (driver.stderr ?? '').trim().slice(-400))
  let driven = { skills: [], results: [] }
  try {
    driven = JSON.parse(fs.readFileSync(driverOut, 'utf8'))
    check('工具驱动输出是 JSON（技能 + 工具结果）', Array.isArray(driven.results) && driven.results.length === 5)
  } catch (error) {
    check('工具驱动输出是 JSON（技能 + 工具结果）', false, error instanceof Error ? error.message : String(error))
  }
  fs.writeFileSync(path.join(EVIDENCE, 'tool-driver.json'), JSON.stringify(driven, null, 2))
  const skillNames = driven.skills.map((skill) => skill.name)
  check('技能列表含 horon-cli 与 horon-project', JSON.stringify(skillNames) === JSON.stringify(['horon-cli', 'horon-project']), JSON.stringify(skillNames))
  const cli = driven.skills.find((skill) => skill.name === 'horon-cli')
  check('horon-cli 正文是改写后的手册（有正文，且不带上游「每次新会话先 login」原文）', (cli?.contentChars ?? 0) > 2000 && !String(cli?.head ?? '').includes('每次新会话（包括上下文压缩之后）'), `chars=${String(cli?.contentChars)} head=${String(cli?.head ?? '').slice(0, 60)}`)
  const byCmd = new Map(driven.results.map((row) => [row.args[0], row.out]))
  check('horon login 有输出（不是错误文本）', /boot|记忆|Horon|概念|节点/i.test(String(byCmd.get('login') ?? '')) && !/error|Traceback/i.test(String(byCmd.get('login') ?? '')), String(byCmd.get('login') ?? '').slice(0, 160))
  check('horon create_concept 成功（回显节点名）', String(byCmd.get('create_concept') ?? '').includes('check-runtime 验收节点'), String(byCmd.get('create_concept') ?? '').slice(0, 160))
  // 注意：本机没有 OpenRouter 凭证时，写操作会跟一条 `Post-commit hook failed: … 401`（embedding），
  // 那是环境噪音，成功与否看 cli 的 `Success.` 前缀。
  check('horon set when_to_read 成功（cli 回 Success）', String(byCmd.get('set') ?? '').startsWith('Success.'), String(byCmd.get('set') ?? '').slice(0, 160))
  check('horon list_tags 有 Tag 清单', /记忆入库|boot|Tag/i.test(String(byCmd.get('list_tags') ?? '')), String(byCmd.get('list_tags') ?? '').slice(0, 160))
  check('horon read_concept 读回正文', String(byCmd.get('read_concept') ?? '').includes('发布态验收'), String(byCmd.get('read_concept') ?? '').slice(0, 160))

  // ── 6. HTTP 真实行为 ─────────────────────────────────────────────────────
  const status = await httpJson(base, cookie, '/dsh-horon/_dsh/status')
  check('GET /dsh-horon/_dsh/status 200 且 local.ready', status.status === 200 && status.json?.local?.ready === true, `status=${status.status} ready=${String(status.json?.local?.ready)}`)
  const root404 = await httpJson(base, cookie, '/dsh-horon/')
  check('GET /dsh-horon/ 404（旧静态控制台已删）', root404.status === 404, `status=${root404.status}`)
  const graph = await httpJson(base, cookie, '/dsh-horon/_dsh/graph')
  const nodes = graph.json?.nodes ?? []
  check(
    'GET /dsh-horon/_dsh/graph 200 且含刚建的节点',
    graph.status === 200 && nodes.some((node) => String(node.name ?? '').includes('check-runtime 验收节点')),
    `status=${graph.status} nodes=${nodes.length}`,
  )
  const manual = await httpJson(base, cookie, '/dsh-horon/_dsh/maintenance/manual?name=horon-cli')
  check('GET /dsh-horon/_dsh/maintenance/manual?name=horon-cli 200（手册随包）', manual.status === 200 && String(manual.json?.content ?? '').length > 2000 && String(manual.json?.path ?? '').endsWith(path.join('.agents', 'skills', 'horon-cli', 'SKILL.md')), `status=${manual.status} chars=${String(manual.json?.content ?? '').length}`)
  for (const [pathname, why] of [
    ['/dsh-horon/api/sessions', '解剖页会话列表'],
    ['/dsh-horon/api/reviews', '审核页待审列表'],
  ]) {
    const res = await httpJson(base, cookie, pathname)
    check(`GET ${pathname} 200 且是数组（${why}）`, res.status === 200 && Array.isArray(res.json), `status=${res.status} ${res.text.slice(0, 160)}`)
  }
  const search = await httpJson(base, cookie, `/dsh-horon/api/concepts/search?q=${encodeURIComponent('check-runtime')}`)
  const hits = Array.isArray(search.json) ? search.json : []
  check('GET /dsh-horon/api/concepts/search 200 且搜到刚建的节点', search.status === 200 && hits.length >= 1, `status=${search.status} hits=${hits.length}`)
  const conceptId = Number(hits[0]?.id ?? 0)
  const concept = conceptId > 0 ? await httpJson(base, cookie, `/dsh-horon/api/concepts/${conceptId}`) : { status: 0, text: 'no id' }
  check('GET /dsh-horon/api/concepts/<id> 200', concept.status === 200, `status=${concept.status} id=${conceptId}`)
  const neighborhood = conceptId > 0 ? await httpJson(base, cookie, `/dsh-horon/api/neighborhood/${conceptId}`) : { status: 0, text: 'no id' }
  check('GET /dsh-horon/api/neighborhood/<id> 200（解剖页邻居）', neighborhood.status === 200, `status=${neighborhood.status}`)
  const audit = await httpJson(base, cookie, '/dsh-horon/api/audit', { method: 'POST', body: {} })
  check('POST /dsh-horon/api/audit 200', audit.status === 200, `status=${audit.status} ${audit.text.slice(0, 160)}`)
  const reviews = await httpJson(base, cookie, '/dsh-horon/api/reviews')
  const items = Array.isArray(reviews.json) ? reviews.json : []
  const mine = items.find((item) => String(item?.concept_name ?? '').includes('check-runtime 验收节点'))
  const reviewId = Number(mine?.concept_id ?? 0)
  check(
    '审核列表里出现刚改过的节点（set when_to_read 生成了快照）',
    reviewId > 0,
    `reviewId=${reviewId} items=${items.length} names=${JSON.stringify(items.map((item) => item?.concept_name))}`,
  )
  if (reviewId > 0) {
    const approve = await httpJson(base, cookie, `/dsh-horon/api/reviews/${reviewId}/approve`, { method: 'POST', body: {} })
    check('POST /dsh-horon/api/reviews/<id>/approve 200', approve.status === 200, `status=${approve.status}`)
    // 再造一条快照，验回退。
    const again = run(
      '再改一次节点（造一条可回退的快照）',
      process.execPath,
      [
        driverFile,
        installedDir,
        JSON.stringify([['set', 'check-runtime 验收节点', 'when_to_read', '当要核对发布态 Horon 运行时是否可用时（回退用）']]),
        driverOut,
      ],
      { env: childEnv(), timeout: 300_000 },
    )
    check('第二次 set 退出码 0', again.status === 0, (again.stderr ?? '').trim().slice(-300))
    const reviews2 = await httpJson(base, cookie, '/dsh-horon/api/reviews')
    const items2 = Array.isArray(reviews2.json) ? reviews2.json : []
    const mine2 = items2.find((item) => String(item?.concept_name ?? '').includes('check-runtime 验收节点'))
    const review2 = Number(mine2?.concept_id ?? 0)
    const rollback =
      review2 > 0
        ? await httpJson(base, cookie, `/dsh-horon/api/reviews/${review2}/rollback`, { method: 'POST', body: {} })
        : { status: 0, text: `no pending snapshot: ${JSON.stringify(items2.map((item) => item?.concept_name))}` }
    check('POST /dsh-horon/api/reviews/<id>/rollback 200', rollback.status === 200, `status=${rollback.status} review2=${review2}`)
    const afterRollback = await httpJson(base, cookie, `/dsh-horon/api/concepts/${conceptId}`)
    const whenToRead = String(afterRollback.json?.when_to_read ?? afterRollback.json?.concept?.when_to_read ?? '')
    check(
      '回退后数据回到已批准的版本（when_to_read 是「（已改）」那次）',
      afterRollback.status === 200 && whenToRead.includes('（已改）'),
      `status=${afterRollback.status} when_to_read=${whenToRead.slice(0, 80)}`,
    )
  }

  // ── 6b. 嵌入（向量）策略（E1）：off 零外发 / remote 受控端点真落库 ─────────────────
  // 真实上游（装好的包里未改动的 99ae275e）+ 真实 venv + 真实 sqlite。受控端点是 OpenAI 形状的
  // `/v1/embeddings`，用**上游自己支持的** `HORON_EMBEDDING_BASE_URL` 指过来（不需要 MITM 代理）；
  // 上游 `backend/llm.py::_post_json` 在 key 为空时只是不发 Authorization、照样发请求，所以
  // 「零外发」只能靠插件把地址钉到本机不可达回环（off）来证明，不能靠清 key。
  const embeddings = await startEmbeddings()
  const proxy = await startProxy()
  const liveStatus = (await httpJson(base, cookie, '/dsh-horon/_dsh/status')).json ?? {}
  check(
    'off（默认）：/status 的 embedding 是 mode=off / configured=false / degraded=false / lastError=null',
    liveStatus.embedding?.mode === 'off' &&
      liveStatus.embedding?.configured === false &&
      liveStatus.embedding?.degraded === false &&
      liveStatus.embedding?.lastError === null,
    JSON.stringify(liveStatus.embedding),
  )
  check(
    'off（默认）：/status 的 embedding.suppressed 是数字（本进程没有工具调用时为 0；工具路径的累加在 embedding.test.mjs 断言）',
    typeof liveStatus.embedding?.suppressed === 'number',
    `suppressed=${String(liveStatus.embedding?.suppressed)}`,
  )

  const offOut = path.join(ISO_ROOT, 'tool-driver-off.json')
  embeddings.reset()
  const offDriver = await runAsync(
    '装好的包：off 模式写 when_to_read（宿主环境强行塞 key，地址指向受控端点）',
    process.execPath,
    [
      driverFile,
      installedDir,
      JSON.stringify([
        [
          'create_concept',
          'E1 off 节点',
          '--when-to-read',
          '当要验证 off 模式零外发时',
          '--content',
          'off 模式不写向量。',
        ],
      ]),
      offOut,
      JSON.stringify({ embeddingMode: 'off', HORON_EMBEDDING_BASE_URL: embeddings.url }),
    ],
    { env: { ...hostileProxyEnv(proxy.url), HORON_EMBEDDING_API_KEY: 'leaked-key' }, timeout: 300_000 },
  )
  const offText = driverText(offOut)
  check(
    'off：写操作成功（本地读写不被向量同步拖住）',
    offDriver.status === 0 && offText.includes("Success. Created concept 'E1 off 节点'"),
    offText.slice(0, 160),
  )
  check(
    'off：零外发 —— 受控端点一条请求都没收到（off 下强行塞 key 也发不出去）',
    embeddings.count() === 0,
    `requests=${embeddings.count()}`,
  )
  check(
    'off：零外发 —— 宿主设了 http_proxy/https_proxy/all_proxy 且没有 no_proxy，代理监听 0 条（完整 when_to_read 没出本机）',
    proxy.count() === 0,
    `proxyRequests=${proxy.count()} ${JSON.stringify(proxy.requests).slice(0, 300)}`,
  )
  check(
    'off：零等待 —— 写 when_to_read 的进程 < 15s（钉在非网络 scheme，不建 socket、不等网络）',
    Number(offDriver.elapsedMs ?? 0) > 0 && Number(offDriver.elapsedMs) < 15_000,
    `elapsed=${String(offDriver.elapsedMs)}ms`,
  )
  const offProxyRequests = proxy.count()
  const offRequests = embeddings.count()
  check('off：工具输出里没有上游的 Post-commit hook failed', !/Post-commit hook failed/.test(offText), '')
  check('off：工具输出里没有「向量未写入」（预期内的本地拒绝，不报降级）', !/向量未写入/.test(offText), '')

  // 正向对照：同一份未改动上游、不经过插件时，端点**真的**会收到请求——说明上一条的 0 条是策略挡的。
  embeddings.reset()
  const upstreamRoot = String(localStatus.root ?? localStatus.sourceDir ?? '')
  const upstreamEnv = {
    ...childEnv(),
    HORON_DB: String(localStatus.dbFile),
    HORON_ROOT: upstreamRoot,
    HORON_LOCAL_DIR: path.join(String(localStatus.dataDir), 'local'),
    PYTHONPATH: [upstreamRoot, path.join(upstreamRoot, 'vendor')].join(path.delimiter),
    HORON_EMBEDDING_BASE_URL: embeddings.url,
    HORON_EMBEDDING_API_KEY: 'control-key',
  }
  const control = await runAsync(
    '反向对照：直接调用未改动的上游 CLI（不经过插件）',
    String(localStatus.python),
    [
      path.join(upstreamRoot, 'frontend', 'cli.py'),
      'create_concept',
      'E1 正向对照节点',
      '--when-to-read',
      '当要确认未改动的上游会真的外发时',
      '--content',
      '正向对照：不经过插件时请求会真的发出去。',
    ],
    { env: upstreamEnv, cwd: upstreamRoot },
  )
  check(
    '反向对照：同一份未改动上游，不经过插件时受控端点真的收到请求',
    embeddings.count() >= 1 && (control.stdout ?? '').includes('Success'),
    `requests=${embeddings.count()} exit=${String(control.status)} err=${(control.stderr ?? '').trim().slice(-300)}`,
  )
  check(
    '反向对照：请求带上了上游读的 HORON_EMBEDDING_API_KEY',
    embeddings.requests.some((request) => request.authorization === 'Bearer control-key'),
    JSON.stringify(embeddings.requests.map((request) => request.authorization)),
  )
  const controlRequests = embeddings.count()

  // 反向对照 2（缺陷复现）：**旧**的「本机回环」钉子 + 宿主代理（没有 no_proxy）→ 请求以绝对 URL
  // 进代理，完整 when_to_read 出本机。这是 F1a 修掉的缺陷，留着当监听器有效的对照。
  proxy.reset()
  const legacyControl = await runAsync(
    '反向对照（真实上游）：旧回环钉子 http://127.0.0.1:1 + 宿主代理且无 no_proxy → 完整文本进代理',
    String(localStatus.python),
    [
      path.join(upstreamRoot, 'frontend', 'cli.py'),
      'create_concept',
      'E1 代理复现对照节点',
      '--when-to-read',
      '当要确认旧的回环钉子会经宿主代理外发时',
      '--content',
      '缺陷复现对照：这是 F1a 修之前的 off 配置。',
    ],
    {
      env: {
        ...hostileProxyEnv(proxy.url),
        HORON_DB: String(localStatus.dbFile),
        HORON_ROOT: upstreamRoot,
        HORON_LOCAL_DIR: path.join(String(localStatus.dataDir), 'local'),
        PYTHONPATH: [upstreamRoot, path.join(upstreamRoot, 'vendor')].join(path.delimiter),
        HORON_EMBEDDING_BASE_URL: 'http://127.0.0.1:1',
        HORON_EMBEDDING_API_KEY: '',
      },
      cwd: upstreamRoot,
    },
  )
  check(
    '反向对照：旧回环钉子 + 宿主代理 → 代理真的收到 1 条，正文里是完整 when_to_read（缺陷可复现、监听器有效）',
    proxy.count() >= 1 &&
      proxy.requests.some((request) => request.body.includes('当要确认旧的回环钉子会经宿主代理外发时')) &&
      (legacyControl.stdout ?? '').includes('Success'),
    `requests=${proxy.count()} exit=${String(legacyControl.status)} err=${(legacyControl.stderr ?? '').trim().slice(-200)}`,
  )
  const legacyProxyRequests = proxy.count()

  // 反向对照 3（修后的机制）：非网络 scheme `off://embedding.invalid` + 同样的宿主代理 →
  // urlopen 在 unknown url type 处立刻抛错，**没建 socket、没过代理**。
  proxy.reset()
  const schemeControl = await runAsync(
    '反向对照（真实上游）：off 的非网络 scheme + 宿主代理 → 代理 0 条，失败在 unknown url type',
    String(localStatus.python),
    [
      path.join(upstreamRoot, 'frontend', 'cli.py'),
      'create_concept',
      'E1 off scheme 对照节点',
      '--when-to-read',
      '当要确认 off 的非网络 scheme 不经代理时',
      '--content',
      '对照：off 的非网络 scheme 不建连接。',
    ],
    {
      env: {
        ...hostileProxyEnv(proxy.url),
        HORON_DB: String(localStatus.dbFile),
        HORON_ROOT: upstreamRoot,
        HORON_LOCAL_DIR: path.join(String(localStatus.dataDir), 'local'),
        PYTHONPATH: [upstreamRoot, path.join(upstreamRoot, 'vendor')].join(path.delimiter),
        HORON_EMBEDDING_BASE_URL: 'off://embedding.invalid',
        HORON_EMBEDDING_API_KEY: '',
      },
      cwd: upstreamRoot,
    },
  )
  const schemeErr = String(schemeControl.stderr ?? '')
  check(
    '反向对照：off scheme + 宿主代理 → 代理 0 条、写操作仍成功',
    proxy.count() === 0 && (schemeControl.stdout ?? '').includes('Success'),
    `requests=${proxy.count()} exit=${String(schemeControl.status)}`,
  )
  check(
    '反向对照：off scheme 的失败是 unknown url type（不建 socket，不是端口拒绝）',
    /unknown url type: off/.test(schemeErr) && !/Errno 111|Connection refused|127\.0\.0\.1:1/.test(schemeErr),
    schemeErr.trim().slice(-200),
  )
  const offSchemeProxyRequests = proxy.count()

  // remote（显式开启）：把配置的地址/key 交给上游，向量真的写进 concept_embeddings。
  const remoteOut = path.join(ISO_ROOT, 'tool-driver-remote.json')
  embeddings.reset()
  proxy.reset()
  const remoteDriver = await runAsync(
    '装好的包：remote 模式（受控端点）写 when_to_read',
    process.execPath,
    [
      driverFile,
      installedDir,
      JSON.stringify([
        [
          'create_concept',
          'E1 remote 节点',
          '--when-to-read',
          '当要验证 remote 模式向量真落库时',
          '--content',
          'remote 模式会写向量。',
        ],
        ['search_semantic', '当要验证 remote 模式向量真落库时'],
      ]),
      remoteOut,
      JSON.stringify({
        embeddingMode: 'remote',
        embeddingApiKey: 'check-runtime-key',
        HORON_EMBEDDING_BASE_URL: embeddings.url,
        HORON_EMBEDDING_MODEL: 'qwen/qwen3-embedding-8b',
      }),
    ],
    { env: { ...hostileProxyEnv(proxy.url), HORON_EMBEDDING_API_KEY: 'check-runtime-key' }, timeout: 300_000 },
  )
  const remoteText = driverText(remoteOut)
  check(
    'remote：受控端点收到请求（未改动的上游真的发出去）',
    embeddings.count() >= 1,
    `requests=${embeddings.count()}`,
  )
  check(
    'remote：请求带上了显式配置的 key',
    embeddings.requests.some((request) => request.authorization === 'Bearer check-runtime-key'),
    JSON.stringify(embeddings.requests.map((request) => request.authorization)),
  )
  check(
    'remote：本地回环端点不被宿主代理劫持（宿主有代理、没 no_proxy，代理仍 0 条，端点直连收到）',
    proxy.count() === 0,
    `proxyRequests=${proxy.count()} ${JSON.stringify(proxy.requests).slice(0, 300)}`,
  )
  const remoteRequests = embeddings.count()
  const remoteProxyRequests = proxy.count()
  const countsAfterRemote = sqliteCounts(String(localStatus.python), String(localStatus.dbFile))
  check(
    'remote：向量真落库（concept_embeddings 计数 > 0，真实 sqlite）',
    Number(countsAfterRemote.concept_embeddings ?? 0) > 0,
    JSON.stringify(countsAfterRemote),
  )
  check(
    'remote：语义检索命中刚写的节点（向量可用，不是只写不读）',
    remoteDriver.status === 0 && /SEMANTIC|E1 remote 节点/.test(remoteText) && remoteText.includes('E1 remote 节点'),
    remoteText.slice(0, 240),
  )
  check('remote：工具输出里没有「向量未写入」（成功路径不报降级）', !/向量未写入/.test(remoteText), '')

  // remote 失败：端点不可达 → 写操作仍成功，但必须报「向量未写入 + 原因」。
  const failOut = path.join(ISO_ROOT, 'tool-driver-remote-fail.json')
  proxy.reset()
  const failDriver = await runAsync(
    '装好的包：remote 模式但端点不可达（验降级呈现）',
    process.execPath,
    [
      driverFile,
      installedDir,
      JSON.stringify([
        ['create_concept', 'E1 remote 失败节点', '--when-to-read', '当要验证 remote 失败呈现时', '--content', '写操作仍然成功。'],
      ]),
      failOut,
      JSON.stringify({ embeddingMode: 'remote', embeddingApiKey: 'check-runtime-key', HORON_EMBEDDING_BASE_URL: 'http://127.0.0.1:1' }),
    ],
    { env: { ...hostileProxyEnv(proxy.url), HORON_EMBEDDING_API_KEY: 'check-runtime-key' }, timeout: 300_000 },
  )
  const failText = driverText(failOut)
  check(
    'remote 失败：写操作仍成功（本地读写不被阻塞）',
    failDriver.status === 0 && failText.includes("Success. Created concept 'E1 remote 失败节点'"),
    failText.slice(0, 160),
  )
  check('remote 失败：输出报「向量未写入 + 原因」', /向量未写入：/.test(failText), failText.slice(0, 240))
  check('remote 失败：原始上游 warning 行被收走（不直接吐给模型）', !/Post-commit hook failed/.test(failText), '')
  check(
    'remote 失败：本地回环端点走直连（宿主有代理、没 no_proxy，代理 0 条）',
    proxy.count() === 0,
    `proxyRequests=${proxy.count()}`,
  )
  const remoteFailProxyRequests = proxy.count()

  await embeddings.close()
  await proxy.close()
  fs.writeFileSync(
    path.join(EVIDENCE, 'embedding-requests.json'),
    JSON.stringify(
      {
        offModeRequests: offRequests,
        offModeProxyRequests: offProxyRequests,
        upstreamControlRequests: controlRequests,
        legacyLoopbackProxyControlRequests: legacyProxyRequests,
        offSchemeProxyControlRequests: offSchemeProxyRequests,
        remoteModeRequests: remoteRequests,
        remoteModeProxyRequests: remoteProxyRequests,
        remoteFailProxyRequests,
      },
      null,
      2,
    ),
  )
  check(
    '工具输出里没有 Post-commit hook failed（off 的钩子失败被收走；remote 成功路径也没有）— 只查模型可见的输出（反向对照直接调上游的 stderr 不算）',
    !/Post-commit hook failed/.test([offText, remoteText, failText].join('\n')),
    '',
  )

  // ── 6c. 三模型服务统一外发策略（G1）── 真实上游 + 真实 sqlite + 受控模型端点 ─────────────
  // 维护页默认 off：suggest_name / audit --concept 不 spawn、返回「已关闭」提示；整库 audit 仍可用。
  // 网关：合成旧库（隔离 DB 里的带 --jev 题 sensor_hook）+ 假事件，走装好的包里的网关包装脚本
  // （`lib/modules/memory/assets/dsh_gateway.py`）→ 未改动的上游 backend/hook_gateway.py。
  const models = await startModelEndpoints()
  const gwProxy = await startProxy()
  const g1Status = (await httpJson(base, cookie, '/dsh-horon/_dsh/status')).json ?? {}
  check(
    '/status 有 outbound（embedding / namer / jev 各 {mode,configured,degraded,lastError,suppressed}），并保留 embedding 兼容字段',
    ['embedding', 'namer', 'jev'].every(
      (id) =>
        g1Status.outbound?.[id] !== undefined &&
        ['mode', 'configured', 'degraded', 'lastError', 'suppressed'].every((key) => key in g1Status.outbound[id]),
    ) &&
      JSON.stringify(g1Status.outbound?.embedding ?? null) === JSON.stringify(g1Status.embedding ?? null) &&
      g1Status.outbound?.namer?.mode === 'off' &&
      g1Status.outbound?.jev?.mode === 'off',
    JSON.stringify({ outbound: g1Status.outbound, embedding: g1Status.embedding }).slice(0, 400),
  )

  models.reset()
  const maintSuggest = await httpJson(base, cookie, '/dsh-horon/_dsh/maintenance/run', {
    method: 'POST',
    body: { command: 'suggest_name', args: ['check-runtime 验收节点'] },
  })
  check(
    '维护页 suggest_name（默认 off）：skipped 提示「Namer 已关闭（默认）」、不 spawn、不发请求',
    maintSuggest.status === 200 &&
      maintSuggest.json?.skipped === true &&
      /Namer（起名）已关闭（默认）/.test(String(maintSuggest.json?.notice ?? '')) &&
      /未发送/.test(String(maintSuggest.json?.notice ?? '')) &&
      models.count('/chat/completions') === 0,
    `status=${maintSuggest.status} ${JSON.stringify(maintSuggest.json).slice(0, 240)} namer=${models.count('/chat/completions')}`,
  )
  const maintAuditConcept = await httpJson(base, cookie, '/dsh-horon/_dsh/maintenance/run', {
    method: 'POST',
    body: { command: 'audit', args: ['--concept', 'check-runtime 验收节点'] },
  })
  check(
    '维护页 audit --concept（默认 off）：Jev + Namer 已关闭提示、skipped、不 spawn',
    maintAuditConcept.status === 200 &&
      maintAuditConcept.json?.skipped === true &&
      /Jev（语义判定）已关闭（默认）/.test(String(maintAuditConcept.json?.notice ?? '')) &&
      /Namer（起名）已关闭（默认）/.test(String(maintAuditConcept.json?.notice ?? '')) &&
      models.count('/decisions') === 0 &&
      models.count('/chat/completions') === 0,
    `status=${maintAuditConcept.status} ${JSON.stringify(maintAuditConcept.json).slice(0, 300)}`,
  )
  const maintAuditAll = await httpJson(base, cookie, '/dsh-horon/_dsh/maintenance/run', {
    method: 'POST',
    body: { command: 'audit', args: [] },
  })
  check(
    '维护页整库 audit（不调模型）仍可用：不要 skipped、ok:true',
    maintAuditAll.status === 200 && maintAuditAll.json?.ok === true && maintAuditAll.json?.skipped === undefined,
    `status=${maintAuditAll.status} ${JSON.stringify(maintAuditAll.json).slice(0, 200)}`,
  )

  // 合成旧库：真实 CLI 建两个 sensor（一个带 --jev 题、一个纯正则），都用 session 寿命。
  const gatewaySetupEnv = {
    ...upstreamEnv,
    HORON_EMBEDDING_BASE_URL: 'off://embedding.invalid',
    HORON_EMBEDDING_API_KEY: '',
    HORON_NAMER_BASE_URL: 'off://namer.invalid',
    HORON_NAMER_API_KEY: '',
    HORON_JEV_BASE_URL: 'off://jev.invalid',
    HORON_JEV_API_KEY: '',
    OPENROUTER_API_KEY: '',
  }
  const setupCli = (args) =>
    run(`合成旧库：真实上游 CLI ${args[0]}`, String(localStatus.python), [path.join(upstreamRoot, 'frontend', 'cli.py'), ...args], {
      env: gatewaySetupEnv,
      cwd: upstreamRoot,
      timeout: 300_000,
    })
  const createdJev = setupCli([
    'create_concept',
    'G1 Jev 传感器',
    '--when-to-read',
    '当要验证网关 Jev off 不按正则单独激活时',
    '--content',
    '合成旧库传感器：带 --jev 题。',
  ])
  const roleJev = setupCli(['set', 'G1 Jev 传感器', 'role', 'sensor', '--lifespan', 'session'])
  const hookJev = setupCli([
    'set',
    'G1 Jev 传感器',
    'sensor_hook',
    'user_message',
    '--match-pattern',
    'g1 deploy now',
    '--jev',
    '这是批准吗？',
    '--jev',
    '需要马上处理吗？',
    '--jev-threshold',
    '0.5',
  ])
  const fireJev = setupCli(['set', 'G1 Jev 传感器', 'on_fire', '{"notify":"G1 Jev 传感器命中：去看 read_hook。"}'])
  const createdRegex = setupCli([
    'create_concept',
    'G1 正则传感器',
    '--when-to-read',
    '当要验证纯正则传感器照旧时',
    '--content',
    '合成旧库传感器：纯正则。',
  ])
  const roleRegex = setupCli(['set', 'G1 正则传感器', 'role', 'sensor', '--lifespan', 'session'])
  const hookRegex = setupCli(['set', 'G1 正则传感器', 'sensor_hook', 'user_message', '--match-pattern', 'g1 always hit'])
  const fireRegex = setupCli(['set', 'G1 正则传感器', 'on_fire', '{"notify":"G1 正则传感器命中。"}'])
  check(
    '合成旧库：真实上游建出带 --jev 题的 sensor_hook + 纯正则 sensor_hook（隔离 DB）',
    [createdJev, roleJev, hookJev, fireJev, createdRegex, roleRegex, hookRegex, fireRegex].every(
      (result) => result.status === 0,
    ) &&
      /Success\. Created concept 'G1 Jev 传感器'/.test(createdJev.stdout ?? '') &&
      /Success\. Created concept 'G1 正则传感器'/.test(createdRegex.stdout ?? ''),
    `jev=${String(createdJev.status)}/${String(roleJev.status)}/${String(hookJev.status)}/${String(fireJev.status)} regex=${String(createdRegex.status)}/${String(roleRegex.status)}/${String(hookRegex.status)}/${String(fireRegex.status)} ${(hookJev.stderr ?? '').trim().slice(-160)}`,
  )

  const gatewayScript = path.join(installedDir, 'lib', 'modules', 'memory', 'assets', 'dsh_gateway.py')
  check('装好的包里有网关包装脚本 lib/modules/memory/assets/dsh_gateway.py', fs.existsSync(gatewayScript))
  const hostileOffEnv = {
    ...gatewaySetupEnv,
    http_proxy: gwProxy.url,
    HTTP_PROXY: gwProxy.url,
    https_proxy: gwProxy.url,
    HTTPS_PROXY: gwProxy.url,
    all_proxy: gwProxy.url,
    ALL_PROXY: gwProxy.url,
    DSH_HORON_EMBEDDING_MODE: 'off',
    DSH_HORON_NAMER_MODE: 'off',
    DSH_HORON_JEV_MODE: 'off',
  }
  delete hostileOffEnv.no_proxy
  delete hostileOffEnv.NO_PROXY
  const jevOnEnv = (patch = {}) => ({
    ...gatewaySetupEnv,
    http_proxy: gwProxy.url,
    HTTP_PROXY: gwProxy.url,
    https_proxy: gwProxy.url,
    HTTPS_PROXY: gwProxy.url,
    all_proxy: gwProxy.url,
    ALL_PROXY: gwProxy.url,
    no_proxy: '127.0.0.1',
    NO_PROXY: '127.0.0.1',
    DSH_HORON_EMBEDDING_MODE: 'off',
    DSH_HORON_NAMER_MODE: 'off',
    DSH_HORON_JEV_MODE: 'remote',
    HORON_JEV_BASE_URL: models.jevUrl,
    HORON_JEV_API_KEY: 'g1-jev-key',
    ...patch,
  })
  const gatewayJson = (result) => {
    try {
      return JSON.parse(String(result.stdout ?? '').trim())
    } catch {
      return {}
    }
  }
  const saveGateway = (name, result) => {
    fs.writeFileSync(
      path.join(EVIDENCE, `gateway-${name}.json`),
      JSON.stringify({ exit: result.status, stdout: result.stdout, stderr: result.stderr }, null, 2),
    )
  }
  const prompt = (session, text) =>
    JSON.stringify({ session_id: session, prompt: text })

  // (1) 全 off（默认）：包装脚本 → 真实上游。Jev 端点 0、代理 0，传感器不按正则激活、不写 jev_check。
  models.set({ jevYes: 0.9, jevStatus: 200 })
  models.reset()
  gwProxy.reset()
  const gwOff = await runWithInput(
    '网关包装（真实上游）：Jev off + 带 --jev 题的旧传感器 + 宿主代理',
    String(localStatus.python),
    [gatewayScript, 'UserPromptSubmit', '--adapter', 'dsh'],
    { env: hostileOffEnv, cwd: upstreamRoot, input: prompt('g1-off', 'g1 deploy now') },
  )
  saveGateway('off', gwOff)
  const gwOffContext = String(gatewayJson(gwOff).context ?? '')
  check(
    '网关 Jev off：显式提示「Jev 已关闭：带 Jev 题的传感器未做语义判定（按未命中处理）」',
    /Jev 已关闭：带 Jev 题的传感器未做语义判定（按未命中处理）/.test(gwOffContext),
    gwOffContext.slice(0, 400),
  )
  check(
    '网关 Jev off：带 Jev 题的传感器不被正则单独激活（无 notify、无 sensor_hit、无 jev_check、无上游失败提示）',
    !/notify from/.test(gwOffContext) &&
      !/These sensors fired on their regex alone/.test(gwOffContext) &&
      !/Jev call failed/.test(gwOffContext) &&
      /DSH_HORON_JEV_OFF: 2/.test(String(gwOff.stderr ?? '')),
    `context=${gwOffContext.slice(0, 200)} stderr=${String(gwOff.stderr ?? '').trim().slice(0, 160)}`,
  )
  const offAudit = sqliteAudit(String(localStatus.python), String(localStatus.dbFile), 'G1 Jev 传感器', 'g1-off')
  check(
    '网关 Jev off（真实 sqlite）：G1 Jev 传感器 sensor_hit=0 / jev_check=0 / sensor_match=1',
    offAudit.sensor_hit === 0 && offAudit.jev_check === 0 && offAudit.sensor_match === 1,
    JSON.stringify(offAudit),
  )
  check(
    '网关 Jev off：Jev 端点 0 请求、宿主代理 0 条（不经代理外发）',
    models.count('/decisions') === 0 && gwProxy.count() === 0,
    `decisions=${models.count('/decisions')} proxy=${gwProxy.count()}`,
  )
  const gwOffDecisions = models.count('/decisions')
  const gwOffProxy = gwProxy.count()

  // (2) 纯正则传感器照旧：无 Jev 题 → 直接点火，不出现 Jev 关闭提示。
  models.reset()
  const gwRegex = await runWithInput(
    '网关包装（真实上游）：纯正则传感器（无 Jev 题）照旧',
    String(localStatus.python),
    [gatewayScript, 'UserPromptSubmit', '--adapter', 'dsh'],
    { env: hostileOffEnv, cwd: upstreamRoot, input: prompt('g1-regex', 'g1 always hit') },
  )
  saveGateway('regex', gwRegex)
  const gwRegexContext = String(gatewayJson(gwRegex).context ?? '')
  const regexAudit = sqliteAudit(String(localStatus.python), String(localStatus.dbFile), 'G1 正则传感器', 'g1-regex')
  check(
    '网关 Jev off：纯正则传感器照旧点火（notify from + sensor_hit=1），且不出现 Jev 关闭提示',
    /notify from/.test(gwRegexContext) &&
      gwRegexContext.includes('G1 正则传感器') &&
      !/Jev 已关闭/.test(gwRegexContext) &&
      regexAudit.sensor_hit === 1 &&
      regexAudit.sensor_match === 0 &&
      models.count('/decisions') === 0,
    `context=${gwRegexContext.slice(0, 240)} ${JSON.stringify(regexAudit)}`,
  )

  // (3) 反向对照（真实上游，不走包装脚本）：同样的 Jev off 环境 → 上游「失败→正则单独激活」。
  models.reset()
  const gwRaw = await runWithInput(
    '反向对照（真实上游，不走包装脚本）：Jev off 环境 → 上游按正则单独激活带 Jev 题的传感器',
    String(localStatus.python),
    [path.join(upstreamRoot, 'run_gateway.py'), 'UserPromptSubmit', '--adapter', 'dsh'],
    { env: hostileOffEnv, cwd: upstreamRoot, input: prompt('g1-raw', 'g1 deploy now') },
  )
  saveGateway('raw-control', gwRaw)
  const gwRawContext = String(gatewayJson(gwRaw).context ?? '')
  const rawAudit = sqliteAudit(String(localStatus.python), String(localStatus.dbFile), 'G1 Jev 传感器', 'g1-raw')
  check(
    '反向对照：上游 Jev 失败 → 「These sensors fired on their regex alone, without Jev」+ notify + sensor_hit=1（包装脚本挡掉的正是这条分支）',
    /Jev call failed:/.test(gwRawContext) &&
      /These sensors fired on their regex alone, without Jev: G1 Jev 传感器/.test(gwRawContext) &&
      /notify from/.test(gwRawContext) &&
      rawAudit.sensor_hit === 1 &&
      rawAudit.jev_check === 0 &&
      models.count('/decisions') === 0,
    `context=${gwRawContext.slice(0, 300)} ${JSON.stringify(rawAudit)}`,
  )

  // (4) Jev 显式开启（本地受控端点）：按阈值命中 → notify + jev_check；Jev 请求真的到达。
  models.set({ jevYes: 0.9, jevStatus: 200 })
  models.reset()
  const gwOnHit = await runWithInput(
    '网关包装（真实上游）：Jev 显式开启 + 本地端点，0.90 ≥ 阈值 0.50 → 命中',
    String(localStatus.python),
    [gatewayScript, 'UserPromptSubmit', '--adapter', 'dsh'],
    { env: jevOnEnv(), cwd: upstreamRoot, input: prompt('g1-on-hit', 'g1 deploy now') },
  )
  saveGateway('on-hit', gwOnHit)
  const gwOnHitContext = String(gatewayJson(gwOnHit).context ?? '')
  const hitAudit = sqliteAudit(String(localStatus.python), String(localStatus.dbFile), 'G1 Jev 传感器', 'g1-on-hit')
  const hitDecisions = models.requests.filter((request) => request.url.endsWith('/decisions'))
  check(
    '网关 Jev on：Jev 端点收到 1 条 /decisions（带显式 key），传感器命中并写 jev_check（2 题）+ sensor_hit',
      models.count('/decisions') === 1 &&
      hitDecisions[0]?.authorization === 'Bearer g1-jev-key' &&
      /notify from/.test(gwOnHitContext) &&
      /Jev yes 0\.90 ≥ threshold 0\.5/.test(gwOnHitContext) &&
      hitAudit.jev_check === 2 &&
      hitAudit.sensor_hit === 1 &&
      !/Jev 已关闭/.test(gwOnHitContext),
    `decisions=${models.count('/decisions')} auth=${String(hitDecisions[0]?.authorization)} audit=${JSON.stringify(hitAudit)} context=${gwOnHitContext.slice(0, 200)}`,
  )
  const gwOnHitDecisions = models.count('/decisions')

  // (5) Jev 显式开启但不命中：0.10 < 0.50 → 不 notify，jev_check 仍写。
  models.set({ jevYes: 0.1 })
  models.reset()
  const gwOnMiss = await runWithInput(
    '网关包装（真实上游）：Jev 显式开启，0.10 < 阈值 0.50 → 不命中',
    String(localStatus.python),
    [gatewayScript, 'UserPromptSubmit', '--adapter', 'dsh'],
    { env: jevOnEnv(), cwd: upstreamRoot, input: prompt('g1-on-miss', 'g1 deploy now') },
  )
  saveGateway('on-miss', gwOnMiss)
  const gwOnMissContext = String(gatewayJson(gwOnMiss).context ?? '')
  const missAudit = sqliteAudit(String(localStatus.python), String(localStatus.dbFile), 'G1 Jev 传感器', 'g1-on-miss')
  const gwOnMissDecisions = models.count('/decisions')
  check(
    '网关 Jev on：低于阈值不点火（无 notify、sensor_hit=0），但 jev_check 仍写 2 行、Jev 请求到达',
    gwOnMissDecisions === 1 &&
      !/notify from/.test(gwOnMissContext) &&
      missAudit.jev_check === 2 &&
      missAudit.sensor_hit === 0,
    `decisions=${models.count('/decisions')} ${JSON.stringify(missAudit)} context=${gwOnMissContext.slice(0, 160)}`,
  )

  // (6) Jev 显式开启但调用失败：上游语义（失败可见 + 正则单独激活）+ stderr 失败信号（宿主记 degraded）。
  models.set({ jevYes: 0.9, jevStatus: 500 })
  models.reset()
  const gwOnFail = await runWithInput(
    '网关包装（真实上游）：Jev 显式开启但端点 500 → 上游失败语义 + stderr 失败信号',
    String(localStatus.python),
    [gatewayScript, 'UserPromptSubmit', '--adapter', 'dsh'],
    { env: jevOnEnv(), cwd: upstreamRoot, input: prompt('g1-on-fail', 'g1 deploy now') },
  )
  saveGateway('on-fail', gwOnFail)
  const gwOnFailContext = String(gatewayJson(gwOnFail).context ?? '')
  const failAudit = sqliteAudit(String(localStatus.python), String(localStatus.dbFile), 'G1 Jev 传感器', 'g1-on-fail')
  const gwOnFailDecisions = models.count('/decisions')
  check(
    '网关 Jev on 失败：提示「Jev call failed」可见、按上游语义正则单独激活、stderr 带 DSH_HORON_JEV_FAILED',
    gwOnFailDecisions === 1 &&
      /Jev call failed:/.test(gwOnFailContext) &&
      /These sensors fired on their regex alone, without Jev: G1 Jev 传感器/.test(gwOnFailContext) &&
      failAudit.sensor_hit === 1 &&
      /DSH_HORON_JEV_FAILED:.*500/.test(String(gwOnFail.stderr ?? '')),
    `decisions=${models.count('/decisions')} stderr=${String(gwOnFail.stderr ?? '').trim().slice(0, 160)} ${JSON.stringify(failAudit)}`,
  )

  fs.writeFileSync(
    path.join(EVIDENCE, 'outbound-evidence.json'),
    JSON.stringify(
      {
        maintenanceSuggestSkipped: maintSuggest.json?.skipped === true,
        maintenanceAuditConceptSkipped: maintAuditConcept.json?.skipped === true,
        maintenanceAuditAllOk: maintAuditAll.json?.ok === true,
        gatewayOffDecisions: gwOffDecisions,
        gatewayOffProxy: gwOffProxy,
        gatewayRawControlSensorHits: rawAudit.sensor_hit,
        gatewayOnHitDecisions: gwOnHitDecisions,
        gatewayOnMissDecisions: gwOnMissDecisions,
        gatewayOnFailDecisions: gwOnFailDecisions,
        gatewayOnHitJevChecks: hitAudit.jev_check,
        gatewayOnMissJevChecks: missAudit.jev_check,
        gatewayOnFailSensorHits: failAudit.sensor_hit,
      },
      null,
      2,
    ),
  )
  await models.close()
  await gwProxy.close()

  await stopDsh()
  check(`端口 ${args.port} 已释放`, portFree(args.port))

  // ── 7. K13：发布态整包页面测试（白名单 0 条） ─────────────────────────────
  if (!args.skipK13) {
    const k13 = run(
      'K13 发布态页面测试（K13_PACKAGE_SOURCE=<tgz>）',
      path.join(ROOT, 'node_modules', '.bin', 'playwright'),
      ['test'],
      {
        cwd: path.join(ROOT, 'packages/dsh-harness'),
        env: {
          ...childEnv(),
          K13_PACKAGE_SOURCE: tgz,
          K13_PORT: String(args.k13Port),
          K13_ISO_ROOT,
          K13_CHROME: process.env.K13_CHROME ?? '/usr/bin/google-chrome-stable',
        },
        timeout: 1_800_000,
      },
    )
    const expected = Number(/\bRunning (\d+) tests?\b/.exec(k13.stdout ?? '')?.[1] ?? '0')
    const passed = Number(/\b(\d+) passed\b/.exec(k13.stdout ?? '')?.[1] ?? '0')
    check('K13 发布态所有整包页面测试通过', k13.status === 0 && expected >= PAGE_CATALOG.length && passed === expected, `passed=${passed}/${expected}`)
    check(`K13 端口 ${args.k13Port} 已释放`, portFree(args.k13Port))
  }
} catch (error) {
  console.error(`check-runtime 异常：${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
  exitCode = 1
} finally {
  await stopDsh().catch(() => {})
  if (failures.length > 0) exitCode = 1
  const keep = path.join(ROOT, 'build/release/runtime-evidence')
  if (fs.existsSync(EVIDENCE)) {
    fs.rmSync(keep, { recursive: true, force: true })
    fs.mkdirSync(keep, { recursive: true })
    fs.cpSync(EVIDENCE, keep, { recursive: true })
    console.log(`   证据留档：${keep}`)
  }
  if (!args.keepIso) {
    fs.rmSync(ISO_ROOT, { recursive: true, force: true })
    console.log(`   隔离目录已清理：${ISO_ROOT}（${fs.existsSync(ISO_ROOT) ? '仍存在！' : '已删除'}）`)
  }
  console.log(`\n结果：${passCount} PASS / ${failures.length} FAIL`)
  for (const failure of failures) console.error(`  - ${failure}`)
  if (exitCode === 0) console.log('发布态 Horon 运行时验收通过')
  process.exit(exitCode)
}
