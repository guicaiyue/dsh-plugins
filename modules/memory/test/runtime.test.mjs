// Runtime preparation boundaries: the plugin's own routes/tool/hooks stay real; Python is a
// configured interpreter we can point at a fixture (or at a missing path) to see the "runtime not
// found" errors and the fail-open degradation. The managed-uv branch is exercised with a fake
// `uv` executable that fails locally, so no uv download and no network are ever attempted.
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import { after, test } from 'node:test'
import {
  API,
  cleanupTempDirs,
  findPython,
  isolateHome,
  makePlugin,
  makeRuntimeSource,
  tempDir,
} from './support.mjs'

/** 模块根：`modules/memory`（发布组装的内置源码 `horon-src/` 就落在这里）。 */
const moduleDir = path.resolve(import.meta.dirname, '..')
const env = await isolateHome()
const python = findPython()
assert.ok(python, 'python is required for the local runtime fixture')

let local
after(async () => {
  await cleanupTempDirs()
})

function loadLocal() {
  if (local === undefined) local = import('../src/host/local.ts')
  return local
}

test('localSettings derives every path from the given temp dataDir', async () => {
  const { localSettings } = await loadLocal()
  const source = await makeRuntimeSource()
  const dataDir = await tempDir('dsh-horon-paths-')
  const s = localSettings({ root: source, python, dataDir })
  assert.equal(s.dataDir, dataDir)
  assert.equal(s.root, source)
  assert.equal(s.srcDir, source)
  assert.equal(s.sourceDir, source)
  assert.equal(s.sourceBundled, false)
  assert.equal(s.sourceAvailable, true)
  assert.equal(s.managed, false)
  assert.equal(s.python, python)
  assert.equal(s.dbFile, path.join(dataDir, 'horon.db'))
  assert.equal(s.envFile, path.join(dataDir, '.env'))
  assert.equal(s.localDir, path.join(dataDir, 'local'))
  assert.equal(s.tagPluginsDir, path.join(dataDir, 'tag_plugins'))
  assert.equal(s.venvDir, path.join(dataDir, 'runtime', 'local', 'venv'))
  assert.equal(s.lockPath, path.join(path.resolve(import.meta.dirname, '..'), 'requirements.lock.txt'))
  assert.match(s.commit, /^[0-9a-f]{40}$/)

  const defaults = localSettings({ root: source, python })
  assert.equal(defaults.dataDir, path.join(env.home, '.horon'), 'no dataDir falls back to the temp home')

  const managed = localSettings({ root: source, dataDir })
  assert.equal(managed.managed, true, 'without python the runtime is uv-managed')
  assert.equal(managed.python, path.join(dataDir, 'runtime', 'local', 'venv', 'bin', 'python'))
})

test('ensureLocalRuntime prepares the fixture runtime inside the temp dataDir', async () => {
  const { ensureLocalRuntime, localSettings, localStatus } = await loadLocal()
  const source = await makeRuntimeSource()
  const dataDir = await tempDir('dsh-horon-prepare-')
  const s = localSettings({ root: source, python, dataDir })
  const state = await ensureLocalRuntime(s, { HORON_EMBEDDING_BASE_URL: 'http://localhost:11434/v1' }, () => {})
  assert.equal(state.ready, true)
  assert.equal(state.root, source)
  assert.equal(state.python, python)
  assert.equal(state.env.HORON_DB, path.join(dataDir, 'horon.db'))
  assert.equal(state.env.HORON_EMBEDDING_BASE_URL, 'http://localhost:11434/v1')
  const status = localStatus(s)
  assert.equal(status.ready, true)
  assert.equal(status.sourceReady, true)
  assert.equal(status.pythonReady, true)
  assert.equal(status.managed, false)
  assert.equal(status.state, 'ready')
  assert.equal(status.dataDir, dataDir)
  assert.equal(status.dbFile, path.join(dataDir, 'horon.db'))
  assert.ok(fs.existsSync(path.join(dataDir, '.env')), 'the data dir .env is seeded from env.example')
  assert.match(fs.readFileSync(path.join(dataDir, '.env'), 'utf8'), /HORON_NAMER_API_KEY=/, 'the seeded .env starts from env.example')
  assert.match(
    fs.readFileSync(path.join(source, '.env'), 'utf8'),
    new RegExp(`HORON_DB=${path.join(dataDir, 'horon.db').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`),
  )
  assert.ok(fs.existsSync(path.join(dataDir, 'tag_plugins', '记忆入库.py')), 'bundled tag plugin is copied')
  assert.ok(
    fs.existsSync(path.join(source, 'backend', 'tag_plugins', '记忆入库.py')),
    'tag plugin is mirrored into the runtime tree',
  )
  assert.ok(!fs.existsSync(path.join(env.home, '.horon', 'horon.db')), 'nothing leaked into the default data dir')
})

// 注意：`modules/memory/horon-src/` 是发布组装（assemble-horon.mjs）的生成物，`.gitignore`。
// 发布树（跑过组装）里「源码缺失」这个状态不存在——内置源码就是兜底；源码 checkout 里才有。
// 所以下面两条降级测试先按 `bundledSourceAvailable()` 分支：有内置源码时断言内置源码接管，
// 没有时跑原来的降级断言（两条路径都断言，不是跳过）。
test('ensureLocalRuntime reports a missing runtime source without throwing', async () => {
  const { ensureLocalRuntime, bundledSourceAvailable, localSettings, localStatus } = await loadLocal()
  const base = await tempDir('dsh-horon-missing-src-')
  const missingRoot = path.join(base, 'no-horon-checkout')
  const dataDir = path.join(await tempDir('dsh-horon-missing-data-'), 'data')
  const s = localSettings({ root: missingRoot, python, dataDir })
  if (bundledSourceAvailable()) {
    // 发布组装过的树：配置的 root 不存在时退回随包源码（这就是「只装一个包」的运行时来源）。
    assert.equal(s.sourceAvailable, true)
    assert.equal(s.sourceBundled, true)
    assert.ok(fs.existsSync(path.join(s.sourceDir, 'frontend', 'cli.py')), '内置源码有 frontend/cli.py')
    assert.ok(s.sourceDir.startsWith(path.join(moduleDir, 'horon-src')), `内置源码路径：${s.sourceDir}`)
    return
  }
  assert.equal(s.sourceAvailable, false)
  const state = await ensureLocalRuntime(s, {}, () => {})
  assert.equal(state.ready, false)
  assert.match(state.notReady, /Horon 运行时源码不存在/)
  assert.ok(state.notReady.includes(missingRoot), 'the error names the directory it looked in')
  const status = localStatus(s)
  assert.equal(status.available, false)
  assert.equal(status.ready, false)
  assert.equal(status.sourceReady, false)
  assert.equal(status.state, 'failed')
  assert.equal(status.error, `Horon runtime source not found: ${missingRoot}`)
  assert.ok(!fs.existsSync(dataDir), 'a missing source does not create the data dir')
})

test('a missing runtime source degrades status, routes, the tool and the hooks', async () => {
  const base = await tempDir('dsh-horon-nosrc-')
  const missingRoot = path.join(base, 'gone')
  const dataDir = await tempDir('dsh-horon-nosrc-data-')
  const plugin = await makePlugin({
    source: missingRoot,
    python,
    dataDir,
    wait: false,
    hooks: true,
    project: false,
    skills: false,
  })

  const status = await call(plugin, 'GET', `${API}/status`)
  assert.equal(status.status, 200)
  const statusBody = JSON.parse(status.text)
  assert.equal(statusBody.mode, 'local')
  if (statusBody.local.available === true) {
    // 发布组装过的树：内置源码接管（sourceBundled），不再是降级态。
    assert.equal(statusBody.local.sourceDir.startsWith(path.join(moduleDir, 'horon-src')), true, statusBody.local.sourceDir)
    // 内置源码会真的走一遍准备（复制 + .env + tag 插件播种）：等它落定再结束，别把后台准备留给下一条用例。
    const { ensureLocalRuntime } = await loadLocal()
    const settled = await ensureLocalRuntime(plugin.settings, {}, () => {}, { wait: true })
    assert.equal(settled.ready, true, '内置源码（或配置的 python）能准备好')
    return
  }
  assert.equal(statusBody.local.available, false)
  assert.equal(statusBody.local.ready, false)

  const maintenance = await call(plugin, 'POST', `${API}/maintenance/run`, { command: 'audit', args: [] })
  assert.equal(maintenance.status, 503)
  const maintenanceBody = JSON.parse(maintenance.text)
  assert.match(maintenanceBody.error, /Horon 运行时源码不存在/)
  assert.equal(maintenanceBody.local.available, false)
  assert.equal(maintenanceBody.local.ready, false)

  const graph = await call(plugin, 'GET', `${API}/graph`)
  assert.equal(graph.status, 503)
  assert.match(JSON.parse(graph.text).error, /Horon 运行时源码不存在/)

  const sessions = await call(plugin, 'GET', '/dsh-horon/api/sessions')
  assert.equal(sessions.status, 503)
  assert.deepEqual(JSON.parse(sessions.text), { detail: 'Horon runtime is not ready' })

  const pre = plugin.handlers.get('tools/pre-execute')?.[0]
  assert.ok(pre, 'hooks are registered even when the runtime is unavailable')
  const allowed = await pre(
    { agent: { id: 'r-missing' }, name: 'bash', arguments: { command: 'ls' } },
    async () => ({ kind: 'ok' }),
  )
  assert.deepEqual(allowed, { kind: 'ok' }, 'the guard chain fails open')

  const statusAfter = JSON.parse((await call(plugin, 'GET', `${API}/status`)).text)
  assert.equal(statusAfter.hooks.calls, 1, 'the failed gateway attempt is counted')
  assert.equal(statusAfter.hooks.failed, 0, 'a not-ready runtime is not a gateway failure')
  assert.equal(statusAfter.hooks.degraded, false)

  const tool = plugin.tools.get('horon')
  const out = await tool.execute({ args: ['login'] }, { agent: { id: 'r-missing', session: { header: { cwd: process.cwd() } } } })
  assert.equal(typeof out, 'string')
  assert.match(out, /Horon 运行时源码不存在/, 'the tool degrades to a readable message instead of throwing')
})

test('a missing interpreter degrades tool, routes and hooks with readable errors', async () => {
  const source = await makeRuntimeSource()
  const dataDir = await tempDir('dsh-horon-badpy-data-')
  const badPython = path.join(await tempDir('dsh-horon-badpy-bin-'), 'no-such-python')
  const plugin = await makePlugin({
    source,
    python: badPython,
    dataDir,
    wait: true,
    hooks: true,
    project: false,
    skills: false,
  })
  assert.equal(plugin.local.ready, true, 'the runtime reports ready while the interpreter path is wrong')

  const tool = plugin.tools.get('horon')
  await assert.rejects(
    () =>
      tool.execute(
        { args: ['login'] },
        { agent: { id: 'r-badpy', session: { header: { cwd: process.cwd() } } } },
      ),
    /ENOENT|spawn/,
    'the tool surfaces the spawn error',
  )

  const maintenance = await call(plugin, 'POST', `${API}/maintenance/run`, { command: 'audit', args: [] })
  assert.equal(maintenance.status, 500)
  assert.match(JSON.parse(maintenance.text).error, /ENOENT|spawn/)

  const graph = await call(plugin, 'GET', `${API}/graph`)
  assert.equal(graph.status, 500)
  assert.match(JSON.parse(graph.text).error, /ENOENT|spawn/)

  const sessions = await call(plugin, 'GET', '/dsh-horon/api/sessions')
  assert.equal(sessions.status, 500)
  assert.match(JSON.parse(sessions.text).detail, /ENOENT|spawn/)

  const pre = plugin.handlers.get('tools/pre-execute')?.[0]
  const allowed = await pre(
    { agent: { id: 'r-badpy-hooks' }, name: 'bash', arguments: { command: 'ls' } },
    async () => ({ kind: 'ok' }),
  )
  assert.deepEqual(allowed, { kind: 'ok' }, 'a dead interpreter fails open')

  const status = JSON.parse((await call(plugin, 'GET', `${API}/status`)).text)
  assert.ok(status.hooks.failed >= 1, 'the failed gateway attempt is counted')
  assert.equal(status.hooks.degraded, true, 'the failure degrades the guard chain')

  const preStep = plugin.handlers.get('agent/pre-step')?.[0]
  const userMessage = { source: { kind: 'user' }, content: 'hi' }
  const result = await preStep(
    { agent: { id: 'r-badpy-hooks', session: { header: { cwd: process.cwd() } } }, messages: [userMessage] },
    async () => ({ kind: 'enter', messages: [userMessage] }),
  )
  const texts = (result.messages ?? [])
    .flatMap((m) => (Array.isArray(m.content) ? m.content : []))
    .map((block) => block?.text ?? '')
    .join('\n')
  assert.match(texts, /运行时提醒与拦截暂时不可用/, 'the model is told the guard chain is down')
})

test('a managed runtime with a failing uv reports the failure and degrades without network', async () => {
  const source = await makeRuntimeSource()
  const dataDir = await tempDir('dsh-horon-uv-')
  const binDir = path.join(dataDir, 'runtime', 'local', 'bin')
  fs.mkdirSync(binDir, { recursive: true })
  const fakeUv = path.join(binDir, process.platform === 'win32' ? 'uv.exe' : 'uv')
  const marker = path.join(dataDir, 'uv-called.txt')
  // `findUv` picks this executable before PATH or the download path; it fails locally and leaves
  // a marker so the test can prove which branch ran.
  fs.writeFileSync(
    fakeUv,
    `#!/bin/sh\necho STUB_UV_FAIL >&2\nprintf '%s\\n' "$@" > '${marker}'\nexit 2\n`,
    { mode: 0o755 },
  )
  // No `python`: localSettings treats the runtime as uv-managed.
  const plugin = await makePlugin({
    source,
    python: undefined,
    dataDir,
    wait: false,
    hooks: false,
    project: false,
    skills: false,
  })
  assert.equal(plugin.settings.managed, true)
  // `apply` 在后台启动了准备；这里 await 同一个 promise（wait:true）再读状态，避免用轮询和
  // 其它用例留下的全局准备状态抢时序（同进程里 local-state 是模块级单例）。
  const { ensureLocalRuntime, localStatus } = await loadLocal()
  const state = await ensureLocalRuntime(plugin.settings, {}, () => {}, { wait: true })
  assert.equal(state.ready, false, 'the uv failure does not leave the runtime ready')
  const status = localStatus(plugin.settings)
  assert.equal(status.state, 'failed', `expected the uv failure to settle, got ${JSON.stringify(status)}`)
  assert.equal(status.available, true)
  assert.equal(status.managed, true)
  assert.equal(status.ready, false)
  assert.match(status.error, /STUB_UV_FAIL|exited with code 2/)
  assert.ok(fs.existsSync(marker), 'the local fake uv ran instead of the download path')
  const uvArgs = fs.readFileSync(marker, 'utf8').trim().split('\n')
  assert.equal(uvArgs[0], 'venv', 'uv was asked to create the venv')
  assert.ok(uvArgs.includes('--managed-python'))
  assert.ok(!fs.existsSync(plugin.settings.venvPython), 'no venv was created')
  assert.ok(!fs.existsSync(plugin.settings.envFile), 'the env sync step is not reached')

  const statusRoute = await call(plugin, 'GET', `${API}/status`)
  assert.equal(statusRoute.status, 200)
  const statusBody = JSON.parse(statusRoute.text)
  assert.equal(statusBody.local.state, 'failed')
  assert.equal(statusBody.local.ready, false)
  assert.equal(statusBody.local.available, true)
  assert.equal(statusBody.local.managed, true)
  assert.match(statusBody.local.error, /STUB_UV_FAIL|exited with code 2/)

  const maintenance = await call(plugin, 'POST', `${API}/maintenance/run`, { command: 'audit', args: [] })
  assert.equal(maintenance.status, 503)
  const maintenanceBody = JSON.parse(maintenance.text)
  assert.match(maintenanceBody.error, /Horon 运行时初始化失败/)
  assert.match(maintenanceBody.error, /STUB_UV_FAIL|exited with code 2/)
  assert.equal(maintenanceBody.local.state, 'failed')

  const graph = await call(plugin, 'GET', `${API}/graph`)
  assert.equal(graph.status, 503)
  assert.match(JSON.parse(graph.text).error, /Horon 运行时初始化失败/)

  const sessions = await call(plugin, 'GET', '/dsh-horon/api/sessions')
  assert.equal(sessions.status, 503)
  assert.deepEqual(JSON.parse(sessions.text), { detail: 'Horon runtime is not ready' })

  const tool = plugin.tools.get('horon')
  const out = await tool.execute(
    { args: ['login'] },
    { agent: { id: 'r-uv', session: { header: { cwd: process.cwd() } } } },
  )
  assert.equal(typeof out, 'string')
  assert.match(out, /Horon 运行时初始化失败/)
})

async function call(plugin, method, url, body) {
  const { callRoute } = await import('./support.mjs')
  return callRoute(plugin, { method, url, body })
}
