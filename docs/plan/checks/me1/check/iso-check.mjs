#!/usr/bin/env node
/**
 * ME1 检查轮 · 隔离 DSH 实测（检查方自写，不复用开发脚本 isolated-dsh.mjs）。
 *
 * 坐标：端口 13213；DSH_HOME /home/xirizhi/work/tmp/2026-12-23/chk-me1/iso/home；
 *      HOME     /home/xirizhi/work/tmp/2026-12-23/chk-me1/home；
 *      TMPDIR   /home/xirizhi/work/tmp/2026-12-23/chk-me1/tmp。
 * 开头无条件钉住这三个变量并让子进程回报，不是隔离目录就 REFUSE exit 2。
 * 只装 dsh-harness（不装旧 dsh-horon）。
 *
 * 断言：
 *   1. stage 构建成功（lib/modules/memory/memory.js 等）；
 *   2. profile 依赖只有 dsh-harness；DSH 进程 /proc/<pid>/environ 的 DSH_HOME 是隔离目录；
 *   3. 注册表有 harness-memory 且 ACTIVE、memory 在 activeModules，harness-archify 也在；
 *   4. /api/harness/registry 匿名可读（root 行），/dsh-horon 匿名 401 → cookie 200；
 *   5. 实测 webServer 路由表（探针读 ctx.webServer.prefixes/exact）：/dsh-horon 在 prefixes，
 *      /api/harness/memory/info 不在 exact（证明真 DSH 走的是真实宿主分支，不是 kernel 夹具分支）；
 *      shell 的 /api/harness/shell/info 在 exact 且 200（证明探针有效）；
 *   6. 探针从真实 ctx.tools.layers 读到 horon 工具定义（name/parameters/output）并打印 schema；
 *   7. prepare 就绪；.env、tag_plugins 落在隔离 dataDir；隔离 HOME 下没有 .horon；
 *   8. maintenance/run 经本地 Python 真跑；非法参数 400；
 *   9. GET /_dsh/graph 返回 nodes/links；非法 session 400；
 *  10. 控制台 /dsh-horon/ 200、0 console error / 0 未捕获异常 / 0 失败请求；
 *  11. 收尾：DSH 退出、端口 13213 释放。
 *
 * 说明：为了读真实服务内部表，stage 里的 modules/memory/src/host/index.ts 是**副本**，只在
 * CHK_ME1_TOOL_PROBE 环境变量存在时追加只读探针（写两个 JSON 到 artifacts），不带任何路由/工具；
 * 正常路径行为不变。若探针字段拿不到，会如实记 FAIL 并附原因。
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const TEMP_ROOT = '/home/xirizhi/work/tmp/2026-12-23/chk-me1'
const ISO_ROOT = path.join(TEMP_ROOT, 'iso')
const ISO_HOME = path.join(ISO_ROOT, 'home')
const ISO_USER_HOME = path.join(TEMP_ROOT, 'home')
const ISO_TMP = path.join(TEMP_ROOT, 'tmp')
const ISO_DATA = path.join(ISO_HOME, 'horon-data')
const STAGE_ROOT = path.join(ISO_ROOT, 'stage', 'harness-root')
const STAGE_HARNESS = path.join(STAGE_ROOT, 'packages', 'dsh-harness')
const ARTIFACTS = path.join(ISO_ROOT, 'artifacts')
const DSH_BIN = process.env.ME1_DSH_BIN ?? '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const CHROME = process.env.ME1_CHROME ?? '/usr/bin/google-chrome-stable'
const HOST = '127.0.0.1'
const PORT = 13213
const PROFILE = 'web'
const REPO = path.resolve(HERE, '../../../../..')

// 无条件钉住隔离变量。
process.env.DSH_HOME = ISO_HOME
process.env.HOME = ISO_USER_HOME
process.env.TMPDIR = ISO_TMP
process.env.TMP = ISO_TMP
process.env.TEMP = ISO_TMP

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const tail = (text, lines = 30) => String(text ?? '').trimEnd().split('\n').slice(-lines).join('\n')

function refuse(message) {
  console.error(`REFUSE: ${message}`)
  process.exit(2)
}

function requireIsolation() {
  const checks = [
    [process.env.DSH_HOME, ISO_HOME, 'DSH_HOME'],
    [process.env.HOME, ISO_USER_HOME, 'HOME'],
    [process.env.TMPDIR, ISO_TMP, 'TMPDIR'],
  ]
  for (const [actual, expected, name] of checks) {
    if (actual !== expected) refuse(`${name} 不是当前隔离目录（实际 ${actual ?? '<未设>'}，期望 ${expected}）`)
    if (path.resolve(actual).startsWith('/home/xirizhi/.dsh')) refuse(`${name} 指向真实 ~/.dsh`)
  }
  if (!ISO_HOME.startsWith(TEMP_ROOT) || !ISO_DATA.startsWith(TEMP_ROOT)) refuse('隔离目录不在 chk-me1 下')
  const probe = spawnSync(
    process.execPath,
    ['-e', 'process.stdout.write(JSON.stringify([process.env.DSH_HOME,process.env.HOME,process.env.TMPDIR]))'],
    { env: process.env, encoding: 'utf8' },
  )
  const seen = probe.stdout ?? ''
  if (seen !== JSON.stringify([ISO_HOME, ISO_USER_HOME, ISO_TMP])) refuse(`子进程拿到的隔离变量不对：${seen}`)
}
requireIsolation()

const results = []
function check(label, condition, detail = '') {
  results.push({ label, ok: Boolean(condition), detail })
  console.log(`   ${condition ? 'PASS' : 'FAIL'} ${label}${detail === '' ? '' : ` —— ${detail}`}`)
}
function note(label, detail = '') {
  console.log(`    .. ${label}${detail === '' ? '' : ` —— ${detail}`}`)
}
function section(title) {
  console.log(`\n== ${title}`)
}

function portInUse(port = PORT) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: HOST })
    let settled = false
    const done = (value) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(value)
    }
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
    socket.setTimeout(500, () => done(false))
  })
}

function run(cmd, args, { cwd = REPO, timeout = 300_000, label } = {}) {
  const result = spawnSync(cmd, args, {
    env: process.env,
    cwd,
    encoding: 'utf8',
    timeout,
    maxBuffer: 64 * 1024 * 1024,
  })
  if (result.error) throw new Error(`${label ?? cmd} 失败：${result.error.message}`)
  if (result.status !== 0) {
    throw new Error(
      `${label ?? cmd} 退出码 ${result.status}\n--- stdout ---\n${tail(result.stdout)}\n--- stderr ---\n${tail(result.stderr)}`,
    )
  }
  return result
}

const PROBE_IMPORTS =
  "// chk-me1 probe imports (instrumented copy only)\n"
  + "import { writeFileSync } from 'node:fs'\n"
  + "import nodePath from 'node:path'\n"

const PROBE_FN = `// chk-me1 probe (instrumented copy only): reads the live webServer route table and the
// registered horon tool from the real DSH services when CHK_ME1_TOOL_PROBE is set; no-op otherwise.
function probeRuntime(ctx: HostCtx): void {
  const dir = process.env.CHK_ME1_TOOL_PROBE
  if (!dir) return
  ctx.inject?.(['webServer'], (web: any) => {
    setTimeout(() => {
      try {
        const table = web.webServer
        writeFileSync(nodePath.join(dir, 'routes.json'), JSON.stringify({
          exact: [...(table?.exact?.keys?.() ?? [])],
          prefixes: [...(table?.prefixes?.keys?.() ?? [])],
        }, null, 2))
      } catch (error) {
        writeFileSync(nodePath.join(dir, 'routes.json'), JSON.stringify({ error: String(error) }, null, 2))
      }
    }, 1200)
  })
  ctx.inject?.(['tools'], (tc: any) => {
    let tries = 0
    const timer = setInterval(() => {
      tries += 1
      try {
        const layers: any[] = []
        const fields = tc.tools?.layers
        if (fields?.global) layers.push(fields.global)
        if (fields?.scoped?.values) for (const layer of fields.scoped.values()) layers.push(layer)
        let found: any
        for (const layer of layers) {
          const hit = layer?.tools?.get?.('horon')
          if (hit) found = hit
        }
        if (found || tries >= 24) {
          clearInterval(timer)
          writeFileSync(nodePath.join(dir, 'horon-tool.json'), JSON.stringify(
            found === undefined
              ? { found: null, layers: layers.length, tries }
              : { found: { name: found.name, description: found.description, parameters: found.parameters, output: { schema: found.output?.schema, renderType: typeof found.output?.render } }, layers: layers.length, tries },
            null,
            2,
          ))
        }
      } catch (error) {
        clearInterval(timer)
        writeFileSync(nodePath.join(dir, 'horon-tool.json'), JSON.stringify({ error: String(error) }, null, 2))
      }
    }, 250)
  })
}

`

function instrumentMemoryHost(file) {
  const source = readFileSync(file, 'utf8')
  const anchor = "import type { HarnessConfig, HostCtx, MemoryConfig } from './types.ts'\n"
  if (!source.includes(anchor)) throw new Error('statics: 找不到 index.ts 的 import 锚点，源码可能变了')
  let text = source.replace(anchor, anchor + PROBE_IMPORTS, 1)
  const applyAnchor = 'export function apply(ctx: HostCtx, config?: MemoryConfig | undefined): void {'
  if (!text.includes(applyAnchor)) throw new Error('statics: 找不到 apply 锚点')
  text = text.replace(applyAnchor, `${PROBE_FN}${applyAnchor}`, 1)
  if (!text.includes('  applyHarness(ctx, harnessConfig)\n')) throw new Error('statics: 找不到 applyHarness 调用')
  text = text.replace('  applyHarness(ctx, harnessConfig)\n', '  applyHarness(ctx, harnessConfig)\n  probeRuntime(ctx)\n', 1)
  text = `${text.trimEnd()}\n\n// chk-me1 probe exports (instrumented copy only)\nexport { moduleDirCandidates, moduleFile } from './paths.ts'\n`
  if (text === source) throw new Error('statics: 探针未生效')
  return text
}

async function buildStage() {
  await fs.rm(STAGE_ROOT, { recursive: true, force: true })
  await fs.mkdir(path.join(STAGE_ROOT, 'packages'), { recursive: true })
  await fs.mkdir(path.join(STAGE_ROOT, 'tools'), { recursive: true })
  for (const dir of ['modules', 'libs', path.join('tools', 'harness-manifest')]) {
    await fs.cp(path.join(REPO, dir), path.join(STAGE_ROOT, dir), { recursive: true })
  }
  for (const file of ['tsconfig.base.json', 'tsconfig.harness.json', 'package.json']) {
    await fs.copyFile(path.join(REPO, file), path.join(STAGE_ROOT, file))
  }
  await fs.cp(path.join(REPO, 'packages', 'dsh-harness'), STAGE_HARNESS, { recursive: true })
  for (const dir of ['node_modules', 'lib', 'dist', 'test-results']) {
    await fs.rm(path.join(STAGE_HARNESS, dir), { recursive: true, force: true })
  }
  const indexFile = path.join(STAGE_ROOT, 'modules', 'memory', 'src', 'host', 'index.ts')
  await fs.writeFile(indexFile, instrumentMemoryHost(indexFile), 'utf8')
  await fs.symlink(path.join(REPO, 'node_modules'), path.join(STAGE_ROOT, 'node_modules'), 'dir')
  run(process.execPath, [path.join(STAGE_ROOT, 'tools', 'harness-manifest', 'build.mjs')], {
    cwd: STAGE_ROOT,
    label: '构建 dsh-harness stage',
  })
  for (const file of [
    'lib/index.js',
    'dist/client.js',
    'lib/modules/memory/memory.js',
    'lib/modules/archify/archify.js',
    'lib/modules/shell/shell.js',
  ]) {
    if (!existsSync(path.join(STAGE_HARNESS, file))) throw new Error(`stage 缺少 ${file}`)
  }
  const built = readFileSync(path.join(STAGE_HARNESS, 'lib/modules/memory/memory.js'), 'utf8')
  if (!built.includes('probeRuntime') || !built.includes('moduleDirCandidates')) {
    throw new Error('stage 的 memory 产物里没有探针/候选导出（instrument 没进包）')
  }
}

async function prepareRuntimeFixture() {
  const support = await import(path.join(REPO, 'modules/memory/test/support.mjs'))
  const source = await support.makeRuntimeSource()
  if (!source.startsWith(ISO_TMP) && !source.startsWith(TEMP_ROOT)) {
    throw new Error(`runtime fixture 没落在隔离 TMPDIR：${source}`)
  }
  const python = support.findPython()
  if (!python) throw new Error('找不到 python3')
  return { source, python }
}

async function writeProfilePatch(runtimeSource, python) {
  const profileDir = path.join(ISO_HOME, 'profiles', PROFILE)
  await fs.mkdir(profileDir, { recursive: true })
  await fs.writeFile(
    path.join(profileDir, 'cordis.patch.yml'),
    [
      '# ME1 检查轮：memory 宿主行配置（隔离数据目录 + Python 桩运行时）',
      '- id: harness-memory',
      '  name: dsh-harness/memory',
      '  config:',
      `    dataDir: ${ISO_DATA}`,
      `    root: ${runtimeSource}`,
      `    python: ${python}`,
      '    hooks: true',
      '    skills: true',
      '    project: true',
      '',
    ].join('\n'),
    'utf8',
  )
}

async function installHarness() {
  run(process.execPath, [DSH_BIN, 'plugin', '--profile', PROFILE, 'add', STAGE_HARNESS], {
    label: 'plugin add dsh-harness',
    timeout: 240_000,
  })
  const profilePkg = JSON.parse(
    await fs.readFile(path.join(ISO_HOME, 'profiles', PROFILE, 'package.json'), 'utf8'),
  )
  const deps = Object.keys(profilePkg.dependencies ?? {})
  if (!deps.includes('dsh-harness')) throw new Error(`profile 没有 dsh-harness：${JSON.stringify(deps)}`)
  if (deps.includes('dsh-horon')) throw new Error(`隔离 profile 装了旧包 dsh-horon：${JSON.stringify(deps)}`)
  return deps
}

async function startDsh() {
  const child = spawn(
    process.execPath,
    [DSH_BIN, 'web', '--no-open', '--host', HOST, '--port', String(PORT), '--trusted-host', `${HOST}:${PORT}`],
    {
      env: { ...process.env, CHK_ME1_TOOL_PROBE: ARTIFACTS },
      cwd: ISO_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    },
  )
  let log = ''
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', (chunk) => { log += chunk })
  child.stderr.on('data', (chunk) => { log += chunk })
  let bootUrl = null
  const deadline = Date.now() + 120_000
  while (Date.now() < deadline) {
    const match = new RegExp(`dsh web: (http://${HOST.replaceAll('.', '\\.')}:${PORT}/\\?token=[A-Za-z0-9_-]+)`).exec(log)
    if (match !== null) {
      bootUrl = match[1]
      break
    }
    if (child.exitCode !== null) {
      await fs.writeFile(path.join(ARTIFACTS, 'boot.log'), log, 'utf8').catch(() => {})
      throw new Error(`DSH 提前退出（${child.exitCode}）：\n${tail(log, 60)}`)
    }
    await sleep(150)
  }
  await fs.writeFile(path.join(ARTIFACTS, 'boot.log'), log, 'utf8')
  if (bootUrl === null) throw new Error(`DSH 120s 内没打印地址：\n${tail(log, 60)}`)
  return { child, bootUrl, log: () => log }
}

async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  try { process.kill(-child.pid, 'SIGTERM') } catch { try { child.kill('SIGTERM') } catch { /* gone */ } }
  for (let i = 0; i < 100; i += 1) {
    if (child.exitCode !== null || child.signalCode !== null) return
    await sleep(100)
  }
  try { process.kill(-child.pid, 'SIGKILL') } catch { try { child.kill('SIGKILL') } catch { /* gone */ } }
  await sleep(500)
  if (child.exitCode === null && child.signalCode === null) throw new Error('DSH 没有退出')
}

async function waitForFile(file, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (existsSync(file)) return true
    await sleep(200)
  }
  return false
}

async function main() {
  await fs.mkdir(ISO_ROOT, { recursive: true })
  await fs.mkdir(ISO_USER_HOME, { recursive: true })
  await fs.mkdir(ISO_TMP, { recursive: true })
  await fs.mkdir(ARTIFACTS, { recursive: true })
  await fs.mkdir(ISO_DATA, { recursive: true })

  if (await portInUse()) refuse(`端口 ${PORT} 已被占用（先 ss -ltnp | grep ${PORT} 看清是谁）`)
  if (!existsSync(DSH_BIN)) throw new Error(`找不到 DSH：${DSH_BIN}`)
  if (!existsSync(CHROME)) throw new Error(`找不到 Chrome：${CHROME}`)

  section('1. stage 构建（检查方副本 + 只读探针）')
  await buildStage()
  check('stage 构建成功，lib/modules/memory/memory.js 存在', true, STAGE_HARNESS)

  const { source: runtimeSource, python } = await prepareRuntimeFixture()
  note('运行时桩 source', runtimeSource)
  note('python', python)

  section('2. 只装 dsh-harness（不装旧 dsh-horon）')
  await writeProfilePatch(runtimeSource, python)
  const deps = await installHarness()
  check('profile 依赖只有 dsh-harness（无旧包 dsh-horon）', deps.length === 1 && deps[0] === 'dsh-harness', JSON.stringify(deps))

  let dsh = null
  let browser = null
  try {
    section('3. 启动隔离 DSH（端口 13213）')
    dsh = await startDsh()
    let procHome = null
    try {
      const environ = readFileSync(`/proc/${dsh.child.pid}/environ`, 'utf8')
      procHome = environ.split('\0').find((e) => e.startsWith('DSH_HOME='))?.slice('DSH_HOME='.length) ?? null
    } catch (error) {
      throw new Error(`读不到 /proc/${dsh.child.pid}/environ：${error.message}`)
    }
    check('DSH 进程 DSH_HOME 是隔离目录', procHome === ISO_HOME, String(procHome))
    note('DSH 已起', dsh.bootUrl.replace(/token=[^&]+/, 'token=<hidden>'))

    const token = new URL(dsh.bootUrl).searchParams.get('token') ?? ''
    const cookieRes = await fetch(`http://${HOST}:${PORT}/?token=${encodeURIComponent(token)}`, { redirect: 'manual' })
    const setCookies = typeof cookieRes.headers.getSetCookie === 'function' ? cookieRes.headers.getSetCookie() : []
    const cookies = setCookies.map((item) => {
      const [pair] = item.split(';')
      const idx = pair.indexOf('=')
      return { name: pair.slice(0, idx), value: pair.slice(idx + 1) }
    })
    const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join('; ')
    check('令牌换到浏览器会话 cookie', cookies.length > 0, `cookies=${cookies.length}`)

    const call = async (pathname, { method = 'GET', body, withCookie = true } = {}) => {
      const headers = {}
      if (withCookie && cookieHeader) headers.cookie = cookieHeader
      if (body !== undefined) headers['content-type'] = 'application/json'
      const response = await fetch(`http://${HOST}:${PORT}/dsh-horon/_dsh${pathname}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const text = await response.text()
      let json = null
      try { json = JSON.parse(text) } catch { /* not json */ }
      return { status: response.status, text, json }
    }
    const get = async (pathname, withCookie = true) => {
      const response = await fetch(`http://${HOST}:${PORT}${pathname}`, {
        headers: withCookie && cookieHeader ? { cookie: cookieHeader } : {},
        redirect: 'manual',
      })
      const text = await response.text()
      let json = null
      try { json = JSON.parse(text) } catch { /* not json */ }
      return { status: response.status, text, json, contentType: response.headers.get('content-type') }
    }

    section('4. 装配（/api/harness/registry）')
    const registryRes = await fetch(`http://${HOST}:${PORT}/api/harness/registry`, {
      headers: cookieHeader ? { cookie: cookieHeader } : {},
    })
    const registryText = await registryRes.text()
    let registry = null
    try { registry = JSON.parse(registryText) } catch { /* not json */ }
    await fs.writeFile(path.join(ARTIFACTS, 'registry.json'), registryText, 'utf8')
    const rows = registry?.rows ?? []
    const memRow = rows.find((r) => r.id === 'harness-memory')
    const archRow = rows.find((r) => r.id === 'harness-archify')
    note('registry rows', rows.map((r) => `${r.id}:${r.name}:${r.active}`).join(', '))
    check('注册表有 harness-memory 行（name dsh-harness/memory）', memRow !== undefined && memRow.name === 'dsh-harness/memory', JSON.stringify(memRow))
    check('harness-memory 行 ACTIVE 且 active', memRow?.fiberState === 'ACTIVE' && memRow?.active === true, `fiberState=${memRow?.fiberState}`)
    check('memory 在 activeModules 里', (registry?.activeModules ?? []).includes('memory'), JSON.stringify(registry?.activeModules))
    check('harness-archify 行也在且 ACTIVE', archRow !== undefined && archRow?.fiberState === 'ACTIVE', JSON.stringify(archRow))
    check('activeModules 同时含 archify/shell/distribution', ['archify', 'shell', 'distribution'].every((m) => (registry?.activeModules ?? []).includes(m)), JSON.stringify(registry?.activeModules))

    section('5. 鉴权：匿名 401 → cookie 200')
    const anonStatus = await call('/status', { withCookie: false })
    const anonPage = await get('/dsh-horon/', false)
    const anonApi = await get('/dsh-horon/api/sessions', false)
    const authedStatus = await call('/status')
    const authedConfig = await call('/config')
    const authedPage = await get('/dsh-horon/')
    note('匿名状态码', `${anonStatus.status} / ${anonPage.status} / ${anonApi.status}`)
    check('匿名 GET /_dsh/status → 401', anonStatus.status === 401, `status=${anonStatus.status}`)
    check('匿名 GET /dsh-horon/ → 401', anonPage.status === 401, `status=${anonPage.status}`)
    check('匿名 GET /dsh-horon/api/sessions → 401', anonApi.status === 401, `status=${anonApi.status}`)
    check('cookie GET /_dsh/status → 200 mode=local', authedStatus.status === 200 && authedStatus.json?.mode === 'local', `status=${authedStatus.status}`)
    check('cookie GET /_dsh/config → 200 且 editable 是布尔', authedConfig.status === 200 && typeof authedConfig.json?.editable === 'boolean', `editable=${authedConfig.json?.editable}`)
    check('cookie GET /dsh-horon/ → 200 html', authedPage.status === 200 && (authedPage.contentType ?? '').includes('text/html'), `ct=${authedPage.contentType}`)
    check('status.local.dataDir 指向隔离数据目录', authedStatus.json?.local?.dataDir === ISO_DATA, String(authedStatus.json?.local?.dataDir))

    section('6. 真实路由表探针（ctx.webServer.prefixes / exact）')
    const routesFile = path.join(ARTIFACTS, 'routes.json')
    if (!(await waitForFile(routesFile))) throw new Error('routes.json 探针没写出来')
    const routeTable = JSON.parse(readFileSync(routesFile, 'utf8'))
    note('prefixes', JSON.stringify(routeTable.prefixes))
    note('exact', JSON.stringify(routeTable.exact))
    check('真实 prefix 路由含 /dsh-horon', (routeTable.prefixes ?? []).includes('/dsh-horon'), JSON.stringify(routeTable.prefixes))
    const memInfoInExact = (routeTable.exact ?? []).includes('/api/harness/memory/info')
    check('真实 exact 路由**不含** /api/harness/memory/info（说明走了真实分支，不是 kernel 夹具分支）', !memInfoInExact, memInfoInExact ? 'memory info 出现在 exact 里' : '')
    const shellInfoInExact = (routeTable.exact ?? []).includes('/api/harness/shell/info')
    check('探针有效性：exact 含 shell 的 /api/harness/shell/info', shellInfoInExact, shellInfoInExact ? '' : JSON.stringify(routeTable.exact))
    const shellInfo = await get('/api/harness/shell/info', false)
    check('匿名 GET /api/harness/shell/info → 200（对照壳行）', shellInfo.status === 200 && shellInfo.json?.module === 'shell', `status=${shellInfo.status} body=${shellInfo.text.slice(0, 80)}`)
    const memInfo = await get('/api/harness/memory/info', false)
    note('匿名 GET /api/harness/memory/info（预期不是那条匿名 JSON 路由）', `status=${memInfo.status} ct=${memInfo.contentType} body=${memInfo.text.slice(0, 60)}`)

    section('7. 真实 ctx.tools 探针（读 ToolService 各层登记表）')
    const toolFile = path.join(ARTIFACTS, 'horon-tool.json')
    let toolProbe = null
    if (await waitForFile(toolFile)) toolProbe = JSON.parse(readFileSync(toolFile, 'utf8'))
    else note('horon-tool.json 未生成', '')
    note('tool probe', JSON.stringify(toolProbe?.error ?? { layers: toolProbe?.layers, tries: toolProbe?.tries, found: toolProbe?.found?.name }))
    const tool = toolProbe?.found ?? null
    check('ctx.tools 里读到 horon 工具（真实 DSH 服务登记表）', tool !== null && tool.name === 'horon', tool === null ? 'found=null' : tool.name)
    if (tool !== null) {
      const params = tool.parameters ?? {}
      const argsProp = params.properties?.args ?? {}
      check('horon 工具参数：args 为 string[]、required=[args]、封闭对象',
        argsProp.type === 'array' && argsProp.items?.type === 'string'
          && Array.isArray(params.required) && params.required.includes('args')
          && params.additionalProperties === false,
        JSON.stringify(params))
      check('horon 工具描述含正常命令面（非维护面）',
        typeof tool.description === 'string'
          && tool.description.includes('Horon memory commands')
          && tool.description.includes('horon-cli skill')
          && tool.description.includes('horon-project skill'),
        String(tool.description).slice(0, 140))
      check('horon 工具 output.schema=string / render 是函数', tool.output?.schema?.type === 'string' && tool.output?.renderType === 'function', JSON.stringify(tool.output))
      await fs.writeFile(path.join(ARTIFACTS, 'horon-tool-schema.json'), JSON.stringify(tool.parameters, null, 2), 'utf8')
      note('schema', JSON.stringify(tool.parameters))
    }

    section('8. prepare / 数据落盘（隔离目录）')
    const prepare = await call('/prepare', { method: 'POST', body: {} })
    check('POST /_dsh/prepare → 200', prepare.status === 200, `status=${prepare.status}`)
    let ready = false
    let lastStatus = null
    const readyDeadline = Date.now() + 20_000
    while (Date.now() < readyDeadline) {
      lastStatus = await call('/status')
      if (lastStatus.json?.local?.ready === true) { ready = true; break }
      await sleep(300)
    }
    check('本地运行时 ready（本地 Python 桩真跑起来）', ready, JSON.stringify({ ready: lastStatus?.json?.local?.ready, state: lastStatus?.json?.local?.state, error: lastStatus?.json?.local?.error }))
    check('.env 播种到隔离 dataDir', existsSync(path.join(ISO_DATA, '.env')))
    check('内置 tag 插件 seed 到隔离 dataDir', existsSync(path.join(ISO_DATA, 'tag_plugins', '记忆入库.py')))
    check('隔离 HOME 下没有 .horon（dataDir 用的是显式隔离配置）', !existsSync(path.join(ISO_USER_HOME, '.horon')))
    note('dataDir 内容', (await fs.readdir(ISO_DATA)).join(', '))

    section('9. maintenance/run 与 graph（经本地 Python 真跑）')
    const maintenance = await call('/maintenance/run', { method: 'POST', body: { command: 'list_tags', args: [] } })
    note('maintenance list_tags', JSON.stringify(maintenance.json).slice(0, 200))
    check('maintenance/run list_tags → ok:true 且 stdout 有 TAG', maintenance.status === 200 && maintenance.json?.ok === true && /TAG:/.test(maintenance.json?.stdout ?? ''), `status=${maintenance.status}`)
    const rejected = await call('/maintenance/run', { method: 'POST', body: { command: 'set', args: ['alpha', 'role', 'plain', '--bogus', 'x'] } })
    check('非法维护参数被拒（400）', rejected.status === 400, `status=${rejected.status}`)
    await fs.writeFile(path.join(ISO_DATA, 'horon.db'), 'stub-db', 'utf8')
    const graph = await call('/graph')
    check('GET /_dsh/graph → 200 且有 nodes/links 数组', graph.status === 200 && Array.isArray(graph.json?.nodes) && Array.isArray(graph.json?.links), `status=${graph.status} keys=${Object.keys(graph.json ?? {}).join(',')}`)
    const badSession = await call('/graph?session=../../etc')
    check('GET /_dsh/graph 非法 session → 400', badSession.status === 400, `status=${badSession.status}`)
    const sessions = await get('/dsh-horon/api/sessions')
    check('GET /dsh-horon/api/sessions → 200 JSON 数组', sessions.status === 200 && Array.isArray(sessions.json), `status=${sessions.status}`)

    section('10. 控制台页面（headless chromium）')
    const playwright = await import('playwright')
    browser = await playwright.chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] })
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' })
    await context.addCookies(cookies.map((c) => ({ ...c, url: `http://${HOST}:${PORT}` })))
    const page = await context.newPage()
    const rec = { consoleErrors: [], pageErrors: [], failedResponses: [], requestFailures: [] }
    page.on('console', (message) => { if (message.type() === 'error') rec.consoleErrors.push(message.text()) })
    page.on('pageerror', (error) => rec.pageErrors.push(error?.message ?? String(error)))
    page.on('response', (response) => {
      if (response.status() >= 400) rec.failedResponses.push(`${response.request().method()} ${response.status()} ${response.url()}`)
    })
    page.on('requestfailed', (request) => rec.requestFailures.push(`${request.url()} ${request.failure()?.errorText ?? ''}`))
    const response = await page.goto(`http://${HOST}:${PORT}/dsh-horon/`, { waitUntil: 'domcontentloaded', timeout: 30_000 })
    await sleep(2500)
    const title = await page.title()
    await page.screenshot({ path: path.join(ARTIFACTS, 'console.png'), fullPage: true }).catch(() => {})
    await fs.writeFile(path.join(ARTIFACTS, 'console-errors.json'), JSON.stringify({ ...rec, title }, null, 2), 'utf8')
    note('console title', title)
    note('console errors', JSON.stringify(rec).slice(0, 400))
    check('控制台页面 HTTP 200 且标题含 Horon', response?.status() === 200 && /Horon/.test(title), `status=${response?.status()} title=${title}`)
    check('控制台 0 console error / 0 pageerror', rec.consoleErrors.length === 0 && rec.pageErrors.length === 0, JSON.stringify([...rec.consoleErrors, ...rec.pageErrors].slice(0, 4)))
    check('控制台 0 失败请求 / 0 requestfailed', rec.failedResponses.length === 0 && rec.requestFailures.length === 0, JSON.stringify([...rec.failedResponses, ...rec.requestFailures].slice(0, 4)))
    await context.close()
    await browser.close()
    browser = null
  } finally {
    if (browser !== null) await browser.close().catch(() => {})
    if (dsh !== null) await stop(dsh.child)
    for (let i = 0; i < 100; i += 1) {
      if (!(await portInUse())) break
      await sleep(100)
    }
    if (dsh !== null) await fs.writeFile(path.join(ARTIFACTS, 'boot.log'), dsh.log(), 'utf8').catch(() => {})
    await fs.writeFile(path.join(ISO_ROOT, 'summary.json'), JSON.stringify(results, null, 2), 'utf8').catch(() => {})
  }

  section('11. 收尾')
  check('端口 13213 已释放', !(await portInUse()))
  check('DSH 进程已退出', dsh === null || dsh.child.exitCode !== null || dsh.child.signalCode !== null, `exit=${dsh?.child.exitCode} signal=${dsh?.child.signalCode}`)

  const failed = results.filter((r) => !r.ok)
  console.log(`\n[iso] ${failed.length === 0 ? 'ALL PASS' : `${failed.length} FAIL`}（${results.length - failed.length}/${results.length}）`)
  if (failed.length > 0) {
    for (const item of failed) console.log(`  FAIL ${item.label} —— ${item.detail}`)
    process.exitCode = 1
  }
}

await main()
