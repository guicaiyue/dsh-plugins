// modules/shell/test/gitnexus-watch.test.mjs —— GitNexus 文件监听页的宿主侧后端单测。
//
// 覆盖：
//   - GitNexus 本地注册表严格读取（唯一白名单；损坏/缺失/非法行绝不报成干净空列表）；
//   - `$DSH_HOME/gitnexus-watch.json` 的 opt-in 持久化（原子写、0600、坏文件降级）；
//   - 控制器：默认关闭、启用时 argv 直传 `gitnexus analyze <canonical> --watch`、就绪/刷新/
//     失败输出识别、失败详情保留到恢复、非零退出、spawn 失败、只停自有 child、宿主启动恢复、
//     stale/非 Git 仓库清理、禁用/重启用竞态、停止超时保留所有权；
//   - HTTP 路由：auth required + owner 闸、`{ok,value}` 信封、400/403/404/405/413/422/503、
//     GET 遇坏注册表 200 + warning、PUT 返回最新完整快照。
//
// 所有用例只用临时目录 + 假子进程；不启动真实 gitnexus，不碰真实 ~/.gitnexus 或 DSH_HOME。
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, isAbsolute, join, relative } from 'node:path'
import test from 'node:test'
import { resolveGitNexus } from '../src/host/gitnexus-watch/environment.ts'

import {
  GitNexusWatchError,
  MAX_BODY_BYTES,
  ROUTE_EFFECT_LABEL,
  ROUTE_PATH,
  STATE_FILE_NAME,
  STATE_VERSION,
  WATCHERS_EFFECT_LABEL,
  attachGitNexusWatchRoutes,
  createGitNexusWatchController,
  isOwnerPeer,
  readGitNexusRegistry,
  readWatchState,
  resolveGitNexusHome,
  resolveRegistryFile,
  resolveWatchStateFile,
  writeWatchState,
} from '../src/host/gitnexus-watch/index.ts'

const OWNER = { principal: { kind: 'owner' } }
const SESSION = { principal: { kind: 'session' } }

class FakeChild extends EventEmitter {
  constructor({ onKill } = {}) {
    super()
    this.pid = 4000 + Math.floor(Math.random() * 1000)
    this.stdout = new EventEmitter()
    this.stderr = new EventEmitter()
    this.kills = []
    this.exited = false
    this.onKill = onKill
  }

  kill(signal) {
    this.kills.push(signal)
    if (typeof this.onKill === 'function') return this.onKill(signal, this)
    this.exit(null, signal)
    return true
  }

  exit(code = null, signal = null) {
    if (this.exited) return
    this.exited = true
    this.emit('exit', code, signal)
  }

  output(text, stream = 'stderr') {
    this[stream].emit('data', Buffer.from(text))
  }
}

function makeSpawner({ createChild, throwError } = {}) {
  const calls = []
  const children = []
  return {
    calls,
    children,
    spawnProcess(command, args, options) {
      calls.push({ command, args: [...args], options })
      if (throwError !== undefined) throw throwError
      const child =
        typeof createChild === 'function'
          ? createChild(calls.length - 1, args, options)
          : new FakeChild()
      children.push(child)
      return child
    },
  }
}

async function makeRepo(root, name, { git = true } = {}) {
  const path = join(root, name)
  await mkdir(path, { recursive: true })
  if (git) await mkdir(join(path, '.git'), { recursive: true })
  return realpath(path)
}

async function writeRegistry(gitnexusHome, entries) {
  await mkdir(gitnexusHome, { recursive: true })
  const body = typeof entries === 'string' ? entries : JSON.stringify(entries, null, 2)
  await writeFile(resolveRegistryFile(gitnexusHome), body, 'utf8')
}

async function makeFixture({
  repoNames = ['alpha', 'beta'],
  registry = true,
  registryEntries,
  state,
} = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'gnx-watch-')))
  const dshHome = join(root, 'dsh')
  const gitnexusHome = join(root, 'gitnexus')
  await mkdir(dshHome, { recursive: true })
  await mkdir(gitnexusHome, { recursive: true })
  const repos = {}
  for (const name of repoNames) repos[name] = await makeRepo(root, name)
  if (registryEntries !== undefined) {
    await writeRegistry(gitnexusHome, registryEntries)
  } else if (registry) {
    await writeRegistry(
      gitnexusHome,
      repoNames.map((name) => ({
        name,
        path: repos[name],
        storagePath: join(repos[name], '.gitnexus'),
      })),
    )
  }
  if (state !== undefined) {
    const body = typeof state === 'string' ? state : JSON.stringify(state, null, 2)
    await writeFile(resolveWatchStateFile(dshHome), body, 'utf8')
  }
  return {
    root,
    dshHome,
    gitnexusHome,
    repos,
    stateFile: resolveWatchStateFile(dshHome),
    cleanup: () => rm(root, { recursive: true, force: true }),
  }
}

function controllerOf(fixture, spawner, extra = {}) {
  return createGitNexusWatchController({
    gitnexusBin: 'gitnexus',
    dshHome: fixture.dshHome,
    gitnexusHome: fixture.gitnexusHome,
    spawnProcess: spawner.spawnProcess,
    stopTimeoutMs: 20,
    ...extra,
  })
}

async function withController(fixture, spawner, run, extra = {}) {
  const controller = controllerOf(fixture, spawner, extra)
  try {
    await controller.ready
    await run(controller)
  } finally {
    await controller.dispose()
    await fixture.cleanup()
  }
}

function capture() {
  const captured = { status: 0, headers: {}, body: '' }
  return {
    captured,
    res: {
      writeHead(status, headers) {
        captured.status = status
        captured.headers = headers
      },
      end(body) {
        captured.body = body ?? ''
      },
    },
  }
}

function jsonOf(captured) {
  return JSON.parse(captured.body)
}

function request(method, body, { asyncIterator = false, headers = { 'content-type': 'application/json' } } = {}) {
  const req = { method, url: `http://local${ROUTE_PATH}`, headers }
  if (body !== undefined) {
    if (asyncIterator) {
      const text = typeof body === 'string' ? body : JSON.stringify(body)
      req[Symbol.asyncIterator] = async function* () {
        yield text.slice(0, 5)
        yield text.slice(5)
      }
    } else {
      req.text = async () => (typeof body === 'string' ? body : JSON.stringify(body))
    }
  }
  return req
}

async function send(route, method, body, peer, options = {}) {
  // 显式传 undefined 才算「没有 peer」；省略第 4 参才默认 owner。
  const effectivePeer = arguments.length >= 4 ? peer : OWNER
  const { res, captured } = capture()
  await route.handler(request(method, body, options), res, effectivePeer)
  return captured
}

function makeCtx() {
  const routes = []
  const effects = []
  const warnings = []
  const ctx = {
    webServer: {
      register(route) {
        routes.push(route)
        return () => {
          route.__disposed = true
        }
      },
    },
    effect(factory, label) {
      const dispose = factory()
      effects.push({ label, dispose })
      return () => {
        if (typeof dispose === 'function') dispose()
      }
    },
    logger: { warn: (message) => warnings.push(message) },
  }
  return { ctx, routes, effects, warnings }
}

async function attach(fixture, spawner, extra = {}) {
  const { ctx, routes, effects, warnings } = makeCtx()
  const handle = attachGitNexusWatchRoutes(ctx, {
    gitnexusBin: 'gitnexus',
    dshHome: fixture.dshHome,
    gitnexusHome: fixture.gitnexusHome,
    spawnProcess: spawner.spawnProcess,
    stopTimeoutMs: 20,
    ...extra,
  })
  await handle.controller.ready
  return { handle, ctx, routes, effects, warnings }
}

// ─── 注册表（唯一白名单）────────────────────────────────────────────────────

test('resolveGitNexusHome 与上游一致：GITNEXUS_HOME 优先，否则 ~/.gitnexus', () => {
  assert.equal(resolveGitNexusHome({ env: {}, home: '/home/u' }), '/home/u/.gitnexus')
  assert.equal(resolveGitNexusHome({ env: { GITNEXUS_HOME: '/data/gnx' }, home: '/home/u' }), '/data/gnx')
  assert.equal(resolveGitNexusHome({ env: { GITNEXUS_HOME: '  ' }, home: '/home/u' }), '/home/u/.gitnexus')
  assert.equal(resolveRegistryFile('/data/gnx'), '/data/gnx/registry.json')
})

test('注册表缺失：state=missing，带 warning，不当作干净空列表', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gnx-reg-'))
  try {
    const result = await readGitNexusRegistry({ gitnexusHome: join(root, 'absent') })
    assert.equal(result.state, 'missing')
    assert.deepEqual(result.repositories, [])
    assert.match(result.warning, /not found/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('注册表损坏/非数组/任一行非法：整份拒绝并带 warning', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gnx-reg-'))
  const gitnexusHome = join(root, 'gnx')
  const repo = await makeRepo(root, 'repo')
  try {
    await writeRegistry(gitnexusHome, '{not json')
    let result = await readGitNexusRegistry({ gitnexusHome })
    assert.equal(result.state, 'unreadable')
    assert.deepEqual(result.repositories, [])
    assert.match(result.warning, /malformed.*invalid JSON/)

    await writeRegistry(gitnexusHome, { name: 'repo', path: repo })
    result = await readGitNexusRegistry({ gitnexusHome })
    assert.equal(result.state, 'unreadable')
    assert.match(result.warning, /not a JSON array/)

    await writeRegistry(gitnexusHome, [{ name: '', path: repo }])
    result = await readGitNexusRegistry({ gitnexusHome })
    assert.equal(result.state, 'unreadable')
    assert.match(result.warning, /entry 0 has no name/)

    await writeRegistry(gitnexusHome, [{ name: 'repo', path: 'relative/path' }])
    result = await readGitNexusRegistry({ gitnexusHome })
    assert.equal(result.state, 'unreadable')
    assert.match(result.warning, /not absolute/)

    await writeRegistry(gitnexusHome, [{ name: 'repo', path: repo, storagePath: '' }])
    result = await readGitNexusRegistry({ gitnexusHome })
    assert.equal(result.state, 'unreadable')
    assert.match(result.warning, /storagePath is invalid/)

    // 一条好 + 一条坏：整份拒绝，绝不把坏行过滤掉后报干净。
    await writeRegistry(gitnexusHome, [
      { name: 'repo', path: repo },
      { name: 'broken', path: join(root, 'x'), storagePath: 42 },
    ])
    result = await readGitNexusRegistry({ gitnexusHome })
    assert.equal(result.state, 'unreadable')
    assert.deepEqual(result.repositories, [])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('注册表合法：realpath 规范化、Git 根校验、重复 canonical 去重', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gnx-reg-'))
  const gitnexusHome = join(root, 'gnx')
  try {
    const repo = await makeRepo(root, 'repo')
    const nonGit = await makeRepo(root, 'plain', { git: false })
    const missing = join(root, 'gone')
    const link = join(root, 'link-to-repo')
    await symlink(repo, link, 'dir')
    await writeRegistry(gitnexusHome, [
      { name: 'repo', path: link, storagePath: join(repo, '.gitnexus') },
      { name: 'repo-dup', path: repo, storagePath: join(repo, '.gitnexus') },
      { name: 'plain', path: nonGit },
      { name: 'gone', path: missing },
    ])
    const result = await readGitNexusRegistry({ gitnexusHome })
    assert.equal(result.state, 'ok')
    assert.equal(result.warning, undefined)
    assert.equal(result.repositories.length, 3)
    const [first, second, third] = result.repositories
    assert.equal(first.name, 'repo')
    assert.equal(first.path, repo, '符号链接被 realpath 成 canonical 路径')
    assert.equal(first.isGitRoot, true)
    assert.equal(second.name, 'plain')
    assert.equal(second.isGitRoot, false)
    assert.match(second.detail, /missing \.git/)
    assert.equal(third.name, 'gone')
    assert.equal(third.isGitRoot, false)
    assert.match(third.detail, /does not exist/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

// ─── 持久化状态 ────────────────────────────────────────────────────────────

test('状态文件：缺失为空集；写入原子、排序、0600；损坏文件带 warning 降级', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gnx-state-'))
  const file = resolveWatchStateFile(root)
  try {
    let read = await readWatchState(file)
    assert.equal(read.enabled.size, 0)
    assert.equal(read.warning, undefined)

    await writeWatchState(file, new Set(['/b/repo', '/a/repo']))
    const parsed = JSON.parse(await readFile(file, 'utf8'))
    assert.deepEqual(parsed, { version: STATE_VERSION, enabled: ['/a/repo', '/b/repo'] })
    assert.equal((await stat(file)).mode & 0o777, 0o600)
    assert.deepEqual(await readdir(root), [STATE_FILE_NAME], '不留临时文件')
    read = await readWatchState(file)
    assert.deepEqual([...read.enabled].sort(), ['/a/repo', '/b/repo'])
    assert.equal(read.warning, undefined)

    await writeFile(file, '{broken', 'utf8')
    read = await readWatchState(file)
    assert.equal(read.enabled.size, 0)
    assert.match(read.warning, /unreadable|malformed/)

    await writeFile(file, JSON.stringify({ version: 1, enabled: ['/ok', 42, 'relative'] }), 'utf8')
    read = await readWatchState(file)
    assert.deepEqual([...read.enabled], ['/ok'])
    assert.match(read.warning, /2 invalid enabled path/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

// ─── 控制器 ────────────────────────────────────────────────────────────────

test('控制器默认全关：列出注册表仓库为 stopped，不 spawn', async () => {
  const fixture = await makeFixture()
  const spawner = makeSpawner()
  await withController(fixture, spawner, async (controller) => {
    const snapshot = await controller.snapshot()
    assert.equal(snapshot.warning, undefined)
    assert.deepEqual(
      snapshot.repositories.map((repo) => ({
        name: repo.name,
        path: repo.path,
        enabled: repo.enabled,
        status: repo.status,
      })),
      [
        { name: 'alpha', path: fixture.repos.alpha, enabled: false, status: 'stopped' },
        { name: 'beta', path: fixture.repos.beta, enabled: false, status: 'stopped' },
      ],
    )
    assert.equal(spawner.calls.length, 0)
    assert.equal(spawner.children.length, 0)
  })
})

test('默认全关时 restore 不依赖注册表；首次已认证快照才读注册表并报告坏注册表', async () => {
  const fixture = await makeFixture()
  await writeRegistry(fixture.gitnexusHome, '{broken')
  const spawner = makeSpawner()
  await withController(fixture, spawner, async (controller) => {
    assert.equal(spawner.calls.length, 0)
    const snapshot = await controller.snapshot()
    assert.deepEqual(snapshot.repositories, [])
    assert.match(snapshot.warning, /malformed.*invalid JSON/)
  })
})

test('启用：argv 直传 analyze <canonical> --watch，shell=false；就绪/刷新/失败输出识别', async () => {
  const fixture = await makeFixture()
  const spawner = makeSpawner()
  await withController(fixture, spawner, async (controller) => {
    const enabled = await controller.setEnabled(fixture.repos.alpha, true)
    assert.equal(spawner.calls.length, 1)
    const call = spawner.calls[0]
    assert.equal(call.command, 'gitnexus')
    assert.deepEqual(call.args, ['analyze', fixture.repos.alpha, '--watch'])
    assert.ok(!call.args.includes('--index-only'), '上游 --watch 拒绝 --index-only，不能传')
    assert.equal(call.options.shell, false)
    assert.equal(call.options.cwd, fixture.repos.alpha)
    assert.equal(call.options.env.GITNEXUS_HOME, fixture.gitnexusHome)
    assert.deepEqual(call.options.stdio, ['ignore', 'pipe', 'pipe'])

    let repo = enabled.repositories.find((item) => item.path === fixture.repos.alpha)
    assert.equal(repo.enabled, true)
    assert.equal(repo.status, 'starting')
    assert.match(repo.updatedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    const state = JSON.parse(await readFile(fixture.stateFile, 'utf8'))
    assert.deepEqual(state, { version: STATE_VERSION, enabled: [fixture.repos.alpha] })

    const child = spawner.children[0]
    child.output(`Watching ${fixture.repos.alpha}; initial index ready in 2699ms.\n`)
    let snapshot = await controller.snapshot()
    repo = snapshot.repositories.find((item) => item.path === fixture.repos.alpha)
    assert.equal(repo.status, 'watching')
    assert.equal(repo.detail, 'initial index ready in 2699ms')

    // GitNexus 同时写纯文本行和 pino JSON 行；两种都要认，且不能重复起进程。
    child.output(
      `${JSON.stringify({
        level: 30,
        msg: 'Refresh complete: 1 changed, 1 re-parsed, 0 affected dependent(s), 12ms, incremental; last success 2026-12-30T07:44:56.549Z',
      })}\n`,
    )
    snapshot = await controller.snapshot()
    repo = snapshot.repositories.find((item) => item.path === fixture.repos.alpha)
    assert.equal(repo.status, 'watching')
    assert.equal(repo.detail, 'last refresh complete; last success 2026-12-30T07:44:56.549Z')
    assert.equal(spawner.calls.length, 1)

    child.output(
      'Refresh failed (1 queued path(s)): boom. Retry scheduled; last success 2026-12-30T07:44:56.549Z.\n',
    )
    snapshot = await controller.snapshot()
    repo = snapshot.repositories.find((item) => item.path === fixture.repos.alpha)
    assert.equal(repo.status, 'error')
    assert.match(repo.detail, /Refresh failed.*Retry scheduled/)
    assert.equal(repo.enabled, true, '非致命刷新失败仍保留 enabled 与进程')

    // 恢复后 detail 才被成功刷新覆盖。
    child.output(
      'Refresh complete: 2 changed, 1 re-parsed, 0 affected dependent(s), 20ms, incremental; last success 2026-12-30T07:50:00.000Z\n',
    )
    snapshot = await controller.snapshot()
    repo = snapshot.repositories.find((item) => item.path === fixture.repos.alpha)
    assert.equal(repo.status, 'watching')
    assert.equal(repo.detail, 'last refresh complete; last success 2026-12-30T07:50:00.000Z')

    // `index is up to date.` 也是就绪输出；不把它翻译成「查询新鲜」。
    await controller.setEnabled(fixture.repos.beta, true)
    const betaChild = spawner.children[1]
    betaChild.output(`Watching ${fixture.repos.beta}; index is up to date.\n`)
    snapshot = await controller.snapshot()
    const beta = snapshot.repositories.find((item) => item.path === fixture.repos.beta)
    assert.equal(beta.status, 'watching')
    assert.equal(beta.detail, 'watching (initial check found no changes)')
  })
})

test('仓库路径含空格/分号也只作为 argv 元素传入，不经 shell', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'gnx-path-')))
  try {
    const name = 'repo space;touch pwned'
    const repo = await makeRepo(root, name)
    const gitnexusHome = join(root, 'gnx')
    const dshHome = join(root, 'dsh')
    await mkdir(dshHome, { recursive: true })
    await writeRegistry(gitnexusHome, [{ name: 'weird', path: repo }])
    const spawner = makeSpawner()
    const controller = createGitNexusWatchController({
      gitnexusBin: 'gitnexus',
      dshHome,
      gitnexusHome,
      spawnProcess: spawner.spawnProcess,
      stopTimeoutMs: 20,
    })
    try {
      await controller.ready
      await controller.setEnabled(repo, true)
      assert.equal(spawner.calls.length, 1)
      assert.deepEqual(spawner.calls[0].args, ['analyze', repo, '--watch'])
      assert.equal(spawner.calls[0].options.shell, false)
    } finally {
      await controller.dispose()
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('相对的 GITNEXUS_HOME / 注入 gitnexusHome 只解析一次为绝对路径，读取与 spawn 用同一目录', async () => {
  const fixture = await makeFixture({ repoNames: ['alpha'] })
  const relativeHome = relative(process.cwd(), fixture.gitnexusHome)
  assert.equal(isAbsolute(relativeHome), false)
  try {
    // 注入选项：相对路径 → 控制器内 resolve → 读取注册表与子进程 env 都用绝对路径。
    const spawner = makeSpawner()
    const injected = createGitNexusWatchController({
      gitnexusBin: 'gitnexus',
      dshHome: fixture.dshHome,
      gitnexusHome: relativeHome,
      spawnProcess: spawner.spawnProcess,
      stopTimeoutMs: 20,
    })
    try {
      await injected.ready
      assert.equal(injected.gitnexusHome, fixture.gitnexusHome)
      const snapshot = await injected.snapshot()
      assert.equal(snapshot.warning, undefined)
      assert.equal(snapshot.repositories.length, 1)
      await injected.setEnabled(fixture.repos.alpha, true)
      assert.equal(spawner.calls.length, 1)
      assert.equal(spawner.calls[0].options.env.GITNEXUS_HOME, fixture.gitnexusHome)
      assert.equal(spawner.calls[0].options.cwd, fixture.repos.alpha)
    } finally {
      await injected.dispose()
    }

    // 环境变量：GITNEXUS_HOME 是相对路径时也不能让子进程在 repo cwd 下读另一个注册表。
    const previous = process.env.GITNEXUS_HOME
    process.env.GITNEXUS_HOME = relativeHome
    const envSpawner = makeSpawner()
    const fromEnv = createGitNexusWatchController({
      gitnexusBin: 'gitnexus',
      dshHome: fixture.dshHome,
      spawnProcess: envSpawner.spawnProcess,
      stopTimeoutMs: 20,
    })
    try {
      await fromEnv.ready
      assert.equal(fromEnv.gitnexusHome, fixture.gitnexusHome)
      await fromEnv.setEnabled(fixture.repos.alpha, true)
      assert.equal(envSpawner.calls.length, 1)
      assert.equal(envSpawner.calls[0].options.env.GITNEXUS_HOME, fixture.gitnexusHome)
    } finally {
      await fromEnv.dispose()
      if (previous === undefined) delete process.env.GITNEXUS_HOME
      else process.env.GITNEXUS_HOME = previous
    }
  } finally {
    await fixture.cleanup()
  }
})

test('子进程异常退出/spawn 失败都会落到快照 error；再次启用会重新拉起', async () => {
  const fixture = await makeFixture()
  const spawner = makeSpawner()
  await withController(fixture, spawner, async (controller) => {
    await controller.setEnabled(fixture.repos.alpha, true)
    const child = spawner.children[0]
    child.output(`Watching ${fixture.repos.alpha}; initial index ready in 5ms.\n`)
    child.exit(1, null)
    let snapshot = await controller.snapshot()
    let repo = snapshot.repositories.find((item) => item.path === fixture.repos.alpha)
    assert.equal(repo.status, 'error')
    assert.match(repo.detail, /exited with code 1/)
    assert.equal(repo.enabled, true, '进程挂了不等于用户关掉了开关')
    assert.equal(spawner.calls.length, 1)

    // 重新 PUT enabled=true：因为已无 child，允许重新拉起。
    snapshot = await controller.setEnabled(fixture.repos.alpha, true)
    repo = snapshot.repositories.find((item) => item.path === fixture.repos.alpha)
    assert.equal(repo.status, 'starting')
    assert.equal(spawner.calls.length, 2)
  })
})

test('spawn 同步抛错：不抛出 HTTP 错误，快照 status=error 且持久化仍保留 enabled', async () => {
  const fixture = await makeFixture()
  const spawner = makeSpawner({ throwError: new Error('ENOENT gitnexus') })
  await withController(fixture, spawner, async (controller) => {
    const snapshot = await controller.setEnabled(fixture.repos.alpha, true)
    const repo = snapshot.repositories.find((item) => item.path === fixture.repos.alpha)
    assert.equal(repo.enabled, true)
    assert.equal(repo.status, 'error')
    assert.match(repo.detail, /failed to start gitnexus: ENOENT gitnexus/)
    const state = JSON.parse(await readFile(fixture.stateFile, 'utf8'))
    assert.deepEqual(state.enabled, [fixture.repos.alpha])
  })
})

test('禁用只停自己拥有的那个 child，不影响其他仓库；重复禁用幂等', async () => {
  const fixture = await makeFixture()
  const spawner = makeSpawner()
  await withController(fixture, spawner, async (controller) => {
    await controller.setEnabled(fixture.repos.alpha, true)
    await controller.setEnabled(fixture.repos.beta, true)
    const alphaChild = spawner.children[0]
    const betaChild = spawner.children[1]
    alphaChild.output(`Watching ${fixture.repos.alpha}; initial index ready in 5ms.\n`)
    betaChild.output(`Watching ${fixture.repos.beta}; initial index ready in 5ms.\n`)

    let snapshot = await controller.setEnabled(fixture.repos.alpha, false)
    assert.deepEqual(alphaChild.kills, ['SIGTERM'])
    assert.deepEqual(betaChild.kills, [], '其他仓库的 child 不能被误杀')
    let alpha = snapshot.repositories.find((item) => item.path === fixture.repos.alpha)
    let beta = snapshot.repositories.find((item) => item.path === fixture.repos.beta)
    assert.equal(alpha.enabled, false)
    assert.equal(alpha.status, 'stopped')
    assert.equal(alpha.detail, undefined)
    assert.equal(beta.enabled, true)
    assert.equal(beta.status, 'watching')
    let state = JSON.parse(await readFile(fixture.stateFile, 'utf8'))
    assert.deepEqual(state.enabled, [fixture.repos.beta])

    // 再关一次：没有 child 可杀，幂等 200。
    snapshot = await controller.setEnabled(fixture.repos.alpha, false)
    assert.deepEqual(alphaChild.kills, ['SIGTERM'])
    assert.equal(spawner.calls.length, 2)
  })
})

test('宿主启动恢复：只启动持久化 enabled 的注册表 Git 根', async () => {
  const fixture = await makeFixture({
    state: { version: STATE_VERSION, enabled: [] },
  })
  // 写一个 enabled 集合（路径在注册表里）。
  await writeWatchState(fixture.stateFile, new Set([fixture.repos.alpha]))
  const spawner = makeSpawner()
  const controller = controllerOf(fixture, spawner)
  try {
    await controller.ready
    assert.equal(spawner.calls.length, 1)
    assert.deepEqual(spawner.calls[0].args, ['analyze', fixture.repos.alpha, '--watch'])
    const snapshot = await controller.snapshot()
    const alpha = snapshot.repositories.find((item) => item.path === fixture.repos.alpha)
    const beta = snapshot.repositories.find((item) => item.path === fixture.repos.beta)
    assert.equal(alpha.enabled, true)
    assert.equal(alpha.status, 'starting')
    assert.equal(beta.enabled, false)
    assert.equal(beta.status, 'stopped')
  } finally {
    await controller.dispose()
    await fixture.cleanup()
  }
})

test('注册表损坏：GET 快照 200 + warning + 空仓库；启用失败关闭 503；不误杀运行中的 child', async () => {
  const fixture = await makeFixture()
  const spawner = makeSpawner()
  await withController(fixture, spawner, async (controller) => {
    await controller.setEnabled(fixture.repos.alpha, true)
    const child = spawner.children[0]
    child.output(`Watching ${fixture.repos.alpha}; initial index ready in 5ms.\n`)
    await writeRegistry(fixture.gitnexusHome, '{broken')
    const snapshot = await controller.snapshot()
    assert.deepEqual(snapshot.repositories, [])
    assert.match(snapshot.warning, /malformed.*invalid JSON/)
    assert.deepEqual(child.kills, [], '注册表暂时读不到不能当成「仓库已注销」去杀 child')

    await assert.rejects(
      () => controller.setEnabled(fixture.repos.alpha, true),
      (error) =>
        error instanceof GitNexusWatchError &&
        error.status === 503 &&
        error.code === 'registry-unavailable',
    )
    assert.equal(spawner.calls.length, 1)
  })
})

test('注册表缺失：启用返回 404，不启动任何进程', async () => {
  const fixture = await makeFixture({ registry: false })
  const spawner = makeSpawner()
  await withController(fixture, spawner, async (controller) => {
    const snapshot = await controller.snapshot()
    assert.deepEqual(snapshot.repositories, [])
    assert.match(snapshot.warning, /not found/)
    await assert.rejects(
      () => controller.setEnabled(fixture.repos.alpha, true),
      (error) => error instanceof GitNexusWatchError && error.status === 404,
    )
    assert.equal(spawner.calls.length, 0)
  })
})

test('注册表里的非 Git 目录：列 error、启用 422', async () => {
  const fixture = await makeFixture({ repoNames: ['alpha'] })
  const plain = await makeRepo(fixture.root, 'plain', { git: false })
  await writeRegistry(fixture.gitnexusHome, [{ name: 'plain', path: plain }])
  const spawner = makeSpawner()
  await withController(fixture, spawner, async (controller) => {
    const snapshot = await controller.snapshot()
    assert.equal(snapshot.repositories.length, 1)
    const repo = snapshot.repositories[0]
    assert.equal(repo.name, 'plain')
    assert.equal(repo.enabled, false)
    assert.equal(repo.status, 'error')
    assert.match(repo.detail, /missing \.git/)
    await assert.rejects(
      () => controller.setEnabled(plain, true),
      (error) =>
        error instanceof GitNexusWatchError &&
        error.status === 422 &&
        error.code === 'not-a-git-repository',
    )
    assert.equal(spawner.calls.length, 0)
  })
})

test('canonical 化：符号链接输入匹配注册表真实路径；未注册路径 404', async () => {
  const fixture = await makeFixture({ repoNames: ['alpha'] })
  const link = join(fixture.root, 'alpha-link')
  await symlink(fixture.repos.alpha, link, 'dir')
  const spawner = makeSpawner()
  await withController(fixture, spawner, async (controller) => {
    const snapshot = await controller.setEnabled(link, true)
    const repo = snapshot.repositories.find((item) => item.path === fixture.repos.alpha)
    assert.equal(repo.enabled, true)
    assert.deepEqual(spawner.calls[0].args, ['analyze', fixture.repos.alpha, '--watch'])

    const other = await makeRepo(fixture.root, 'other')
    await assert.rejects(
      () => controller.setEnabled(other, true),
      (error) => error instanceof GitNexusWatchError && error.status === 404,
    )
  })
})

test('stale enabled：注册表移除仓库后停掉自有 child、保留 enabled 行、owner 可禁用', async () => {
  const fixture = await makeFixture({ repoNames: ['alpha'] })
  const spawner = makeSpawner()
  await withController(fixture, spawner, async (controller) => {
    await controller.setEnabled(fixture.repos.alpha, true)
    const child = spawner.children[0]
    child.output(`Watching ${fixture.repos.alpha}; initial index ready in 5ms.\n`)
    // 注册表里把 alpha 删掉（仓库目录还在，但不再是 allowlist）。
    await writeRegistry(fixture.gitnexusHome, [])
    let snapshot = await controller.snapshot()
    assert.deepEqual(child.kills, ['SIGTERM'], '注册表确认移除后必须停掉自有 child')
    assert.equal(snapshot.repositories.length, 1)
    const stale = snapshot.repositories[0]
    assert.equal(stale.name, basename(fixture.repos.alpha))
    assert.equal(stale.path, fixture.repos.alpha)
    assert.equal(stale.enabled, true)
    assert.equal(stale.status, 'error')
    assert.equal(stale.detail, 'not in GitNexus registry')
    assert.match(snapshot.warning, /not in GitNexus registry/)
    assert.deepEqual(
      JSON.parse(await readFile(fixture.stateFile, 'utf8')).enabled,
      [fixture.repos.alpha],
      '保留用户选择，等 owner 决定',
    )

    // owner 仍能关掉它。
    snapshot = await controller.setEnabled(fixture.repos.alpha, false)
    assert.deepEqual(snapshot.repositories, [])
    assert.deepEqual(JSON.parse(await readFile(fixture.stateFile, 'utf8')).enabled, [])
  })
})

test('已启用仓库变成非 Git 根：停 child、标 error；恢复成 Git 根后重新启动', async () => {
  const fixture = await makeFixture({ repoNames: ['alpha'] })
  const spawner = makeSpawner()
  await withController(fixture, spawner, async (controller) => {
    await controller.setEnabled(fixture.repos.alpha, true)
    const child = spawner.children[0]
    child.output(`Watching ${fixture.repos.alpha}; initial index ready in 5ms.\n`)
    await rm(join(fixture.repos.alpha, '.git'), { recursive: true, force: true })
    let snapshot = await controller.snapshot()
    let repo = snapshot.repositories.find((item) => item.path === fixture.repos.alpha)
    assert.deepEqual(child.kills, ['SIGTERM'])
    assert.equal(repo.enabled, true)
    assert.equal(repo.status, 'error')
    assert.match(repo.detail, /missing \.git/)

    await mkdir(join(fixture.repos.alpha, '.git'), { recursive: true })
    snapshot = await controller.snapshot()
    repo = snapshot.repositories.find((item) => item.path === fixture.repos.alpha)
    assert.equal(repo.status, 'starting')
    assert.equal(spawner.calls.length, 2, '注册表重新有效后恢复已启用监听')
  })
})

test('启动时注册表不可读：不丢 enabled；注册表恢复后由快照重试启动', async () => {
  const fixture = await makeFixture()
  await writeWatchState(fixture.stateFile, new Set([fixture.repos.alpha]))
  await writeRegistry(fixture.gitnexusHome, '{broken')
  const spawner = makeSpawner()
  const controller = controllerOf(fixture, spawner)
  try {
    await controller.ready
    assert.equal(spawner.calls.length, 0)
    let snapshot = await controller.snapshot()
    assert.deepEqual(snapshot.repositories, [])
    assert.match(snapshot.warning, /malformed/)

    await writeRegistry(
      fixture.gitnexusHome,
      [{ name: 'alpha', path: fixture.repos.alpha }],
    )
    snapshot = await controller.snapshot()
    assert.equal(spawner.calls.length, 1)
    const alpha = snapshot.repositories.find((item) => item.path === fixture.repos.alpha)
    assert.equal(alpha.enabled, true)
    assert.equal(alpha.status, 'starting')
  } finally {
    await controller.dispose()
    await fixture.cleanup()
  }
})

test('停止超时：先 SIGTERM 再 SIGKILL；仍不退出时保留 child 所有权、不谎报 stopped', async () => {
  const fixture = await makeFixture({ repoNames: ['alpha'] })
  let escalate = false
  const spawner = makeSpawner({
    createChild: () =>
      new FakeChild({
        onKill(signal, child) {
          if (signal === 'SIGKILL' && escalate) child.exit(null, signal)
          return true
        },
      }),
  })
  await withController(
    fixture,
    spawner,
    async (controller) => {
      await controller.setEnabled(fixture.repos.alpha, true)
      const child = spawner.children[0]
      child.output(`Watching ${fixture.repos.alpha}; initial index ready in 5ms.\n`)

      // 第一次 SIGKILL 后仍不退出：禁用必须超时返回、保留 child 引用并标 error。
      let snapshot = await controller.setEnabled(fixture.repos.alpha, false)
      assert.deepEqual(child.kills, ['SIGTERM', 'SIGKILL'])
      let repo = snapshot.repositories.find((item) => item.path === fixture.repos.alpha)
      assert.equal(repo.enabled, false)
      assert.equal(repo.status, 'error')
      assert.match(repo.detail, /did not exit/)
      assert.equal(child.exited, false)

      // 第二次（dispose 或再次 disable）还会重试，而不是把 child 引用丢掉。
      escalate = true
      await controller.dispose()
      assert.deepEqual(child.kills, ['SIGTERM', 'SIGKILL', 'SIGTERM', 'SIGKILL'])
      assert.equal(child.exited, true)
    },
    { stopTimeoutMs: 5 },
  )
})

test('停止升级：SIGTERM 不退出时在超时后 SIGKILL，成功后快照 stopped', async () => {
  const fixture = await makeFixture({ repoNames: ['alpha'] })
  const spawner = makeSpawner({
    createChild: () =>
      new FakeChild({
        onKill(signal, child) {
          if (signal === 'SIGKILL') child.exit(null, signal)
          return true
        },
      }),
  })
  await withController(
    fixture,
    spawner,
    async (controller) => {
      await controller.setEnabled(fixture.repos.alpha, true)
      const child = spawner.children[0]
      child.output(`Watching ${fixture.repos.alpha}; initial index ready in 5ms.\n`)
      const snapshot = await controller.setEnabled(fixture.repos.alpha, false)
      assert.deepEqual(child.kills, ['SIGTERM', 'SIGKILL'])
      const repo = snapshot.repositories.find((item) => item.path === fixture.repos.alpha)
      assert.equal(repo.enabled, false)
      assert.equal(repo.status, 'stopped')
    },
    { stopTimeoutMs: 5 },
  )
})

// ─── HTTP 路由 ─────────────────────────────────────────────────────────────

test('环境路由：owner 限制、拒绝自定义安装参数、缺 npm、已安装时复用 PATH', async t => {
  const fixture = await makeFixture()
  t.after(fixture.cleanup)
  const options = { dshHome: fixture.dshHome, searchPath: fixture.dshHome }
  const { routes, handle } = await attach(fixture, makeSpawner(), options)
  t.after(() => handle.dispose())
  const route = routes[1]
  assert.equal((await send(route, 'GET', undefined, undefined)).status, 401)
  assert.equal((await send(route, 'GET', undefined, SESSION)).status, 403)
  assert.equal((await send(route, 'POST', {}, SESSION)).status, 403)
  for (const headers of [{}, { 'content-type': 'text/plain' }]) {
    assert.equal((await send(route, 'POST', {}, OWNER, { headers })).status, 415)
  }
  assert.equal((await send(route, 'PUT', {})).status, 405)
  assert.equal((await send(route, 'POST', { command: 'other' })).status, 400)
  assert.equal((await send(route, 'POST', {})).status, 503)
  assert.equal(jsonOf(await send(route, 'GET')).value.canInstall, false)
  const path = join(options.searchPath, 'gitnexus')
  await writeFile(path, '#!/bin/sh\necho 1.6.11\n', { mode: 0o700 })
  assert.equal(await resolveGitNexus(options), path)
  assert.deepEqual(jsonOf(await send(route, 'POST', {})).value, {
    installed: true, version: '1.6.11', path, source: 'path', installing: false, canInstall: false,
  })
  await handle.dispose()
  assert.equal((await send(route, 'POST', {})).status, 503)
})

test('私有安装：失败不发布、并发合并、复验后通知且恢复监听，后续仓库共用绝对路径', async t => {
  const fixture = await makeFixture()
  t.after(fixture.cleanup)
  const spawner = makeSpawner()
  const notified = []
  const options = {
    dshHome: fixture.dshHome, searchPath: fixture.root, gitnexusBin: undefined,
    registry: 'https://mirror.test',
  }
  const { routes, handle } = await attach(fixture, spawner, {
    ...options, onInstalled: bin => notified.push(bin),
    integrations: async bin => ({ tools: ['query'], skills: [bin] }),
  })
  t.after(() => handle.dispose())
  const route = routes[1]
  const npm = join(fixture.root, 'npm')
  const script = `#!/bin/sh
set -eu
if [ "$1" = --version ]; then echo 11.0.0; exit 0; fi
[ "$1" = install ] && [ "$2" = --prefix ] && [ "$3" = "$PWD" ] || exit 1
[ "$HOME" = "$PWD/.install-home" ] && [ "$npm_config_userconfig" = "$HOME/.npmrc" ] || exit 3
[ -z "\${DSH_HOME:-}" ] || exit 4
[ "\${9}" = gitnexus@1.6.12 ] || exit 2
[ "\${npm_config_registry:-}" = "https://mirror.test" ] || exit 5
sleep 0.3
mkdir -p node_modules/.bin
printf '#!/bin/sh\\necho 1.6.12\\n' > node_modules/.bin/gitnexus
chmod +x node_modules/.bin/gitnexus
`
  await writeFile(npm, script + 'echo secret >&2; exit 1\n', { mode: 0o700 })
  assert.equal(jsonOf(await send(route, 'GET')).value.canInstall, true)
  const failed = await send(route, 'POST', {})
  assert.equal(failed.status, 502)
  assert.doesNotMatch(failed.body, /secret/)
  assert.equal(await resolveGitNexus(options), undefined)
  assert.deepEqual(notified, [])
  await handle.controller.setEnabled(fixture.repos.alpha, true)
  assert.equal(spawner.calls.length, 0)
  await writeFile(npm, script + 'echo run >> ../runs\n')
  const firstPending = send(route, 'POST', {})
  await new Promise(resolve => setTimeout(resolve, 100))
  const during = jsonOf(await send(route, 'GET')).value
  assert.equal(during.installing, true)
  assert.equal(during.phase, 'installing')
  assert.equal(typeof during.startedAt, 'string')
  assert.equal(Number.isNaN(Date.parse(during.startedAt)), false)
  assert.deepEqual(during.registry, { url: 'https://mirror.test', label: 'mirror.test' })
  const second = await send(route, 'POST', {})
  const first = await firstPending
  assert.equal(first.status, 200, first.body)
  assert.deepEqual(jsonOf(first), jsonOf(second))
  const result = jsonOf(first).value
  assert.equal(result.source, 'managed')
  assert.deepEqual(result.registry, { url: 'https://mirror.test', label: 'mirror.test' })
  assert.deepEqual(result.tools, ['query'])
  assert.deepEqual(result.skills, [result.path])
  assert.ok(result.path.startsWith(fixture.dshHome + '/'))
  assert.equal(result.path, await resolveGitNexus(options))
  assert.equal((await send(route, 'POST', {})).status, 200)
  assert.equal(await readFile(join(fixture.dshHome, 'gitnexus-cli', 'runs'), 'utf8'), 'run\n')
  assert.deepEqual(notified, [result.path])
  await handle.controller.setEnabled(fixture.repos.beta, true)
  assert.deepEqual(spawner.calls.map(call => call.command), [result.path, result.path])
})

test('私有安装自动测速选更快的 npm 源', async t => {
  const fixture = await makeFixture()
  t.after(fixture.cleanup)
  const probed = []
  // 清掉外部 npm 源配置，避免宿主 ~/.npmrc / pnpm 环境让测速分支被跳过。
  const saved = ['GITNEXUS_NPM_REGISTRY', 'npm_config_registry', 'NPM_CONFIG_REGISTRY']
    .map(name => [name, process.env[name]])
  for (const [name] of saved) delete process.env[name]
  t.after(() => {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  })
  const { routes, handle } = await attach(fixture, makeSpawner(), {
    dshHome: fixture.dshHome,
    searchPath: fixture.root,
    probeSpeed: async (url) => {
      probed.push(url)
      return url.includes('npmmirror') ? 200 : 20
    },
  })
  t.after(() => handle.dispose())
  const npm = join(fixture.root, 'npm')
  const script = `#!/bin/sh
set -eu
if [ "$1" = --version ]; then echo 11.0.0; exit 0; fi
[ "$1" = install ] && [ "$2" = --prefix ] && [ "$3" = "$PWD" ] || exit 1
[ "\${npm_config_registry:-}" = "https://registry.npmmirror.com" ] || exit 6
mkdir -p node_modules/.bin
printf '#!/bin/sh\\necho 1.6.12\\n' > node_modules/.bin/gitnexus
chmod +x node_modules/.bin/gitnexus
`
  await writeFile(npm, script, { mode: 0o700 })
  const result = jsonOf(await send(routes[1], 'POST', {})).value
  assert.equal(result.source, 'managed')
  assert.deepEqual(result.registry, { url: 'https://registry.npmmirror.com', label: '淘宝镜像' })
  assert.ok(probed.includes('https://registry.npmmirror.com'))
  assert.ok(probed.includes('https://registry.npmjs.org'))
})

test('attach：注册 exact 路由（auth required）与两个 effect；handle.dispose 撤销并停自有 child', async () => {
  const fixture = await makeFixture()
  const spawner = makeSpawner()
  try {
    const { handle, routes, effects } = await attach(fixture, spawner)
    assert.equal(routes.length, 2)
    assert.equal(routes[1].path, `${ROUTE_PATH}/environment`)
    assert.equal(routes[1].auth, 'required')
    const route = routes[0]
    assert.equal(route.kind, 'exact')
    assert.equal(route.path, ROUTE_PATH)
    assert.equal(route.path, '/api/harness/gitnexus-watch')
    assert.equal(route.auth, 'required')
    assert.equal(typeof route.handler, 'function')
    assert.deepEqual(
      effects.map((effect) => effect.label),
      [ROUTE_EFFECT_LABEL, WATCHERS_EFFECT_LABEL],
    )
    assert.equal(handle.route, route)

    await handle.controller.setEnabled(fixture.repos.alpha, true)
    const child = spawner.children[0]
    await handle.dispose()
    assert.deepEqual(child.kills, ['SIGTERM'])
    assert.equal(route.__disposed, true)
    assert.equal(routes[1].__disposed, true)
    // 幂等。
    await handle.dispose()
    assert.deepEqual(child.kills, ['SIGTERM'])
  } finally {
    await fixture.cleanup()
  }
})

test('attach 注册失败：立即 dispose 控制器，不遗留孤儿 watcher；effect 失败会撤销已注册路由', async () => {
  const fixture = await makeFixture({ repoNames: ['alpha'] })
  await writeWatchState(fixture.stateFile, new Set([fixture.repos.alpha]))
  const spawner = makeSpawner()
  try {
    const broken = makeCtx()
    broken.ctx.webServer.register = () => {
      throw new Error('route register failed')
    }
    assert.throws(
      () =>
        attachGitNexusWatchRoutes(broken.ctx, {
          dshHome: fixture.dshHome,
          gitnexusHome: fixture.gitnexusHome,
          spawnProcess: spawner.spawnProcess,
          stopTimeoutMs: 20,
        }),
      /route register failed/,
    )
    await new Promise((resolve) => setTimeout(resolve, 25))
    assert.equal(spawner.calls.length, 0, '路由注册失败后 restore 不能再启动 child')

    const second = makeCtx()
    const originalEffect = second.ctx.effect
    let effectCalls = 0
    second.ctx.effect = (factory, label) => {
      effectCalls += 1
      if (label === WATCHERS_EFFECT_LABEL) throw new Error('watcher effect failed')
      return originalEffect(factory, label)
    }
    assert.throws(
      () =>
        attachGitNexusWatchRoutes(second.ctx, {
          dshHome: fixture.dshHome,
          gitnexusHome: fixture.gitnexusHome,
          spawnProcess: spawner.spawnProcess,
          stopTimeoutMs: 20,
        }),
      /watcher effect failed/,
    )
    await new Promise((resolve) => setTimeout(resolve, 25))
    assert.equal(effectCalls, 2)
    assert.equal(second.routes.length, 2)
    assert.equal(second.routes[1].__disposed, true)
    assert.equal(second.routes[0].__disposed, true, '后续 effect 失败要撤销已注册路由')
    assert.equal(spawner.calls.length, 0, 'effect 失败同样不能遗留自有 child')
  } finally {
    await fixture.cleanup()
  }
})

test('鉴权：无 peer 401；已认证非 owner 403 owner-required；owner 可 GET', async () => {
  const fixture = await makeFixture()
  const spawner = makeSpawner()
  try {
    const { handle, routes } = await attach(fixture, spawner)
    const route = routes[0]
    const anonymous = await send(route, 'GET', undefined, undefined)
    assert.equal(anonymous.status, 401)
    assert.equal(anonymous.body, 'unauthorized')
    assert.equal(anonymous.headers['cache-control'], 'no-store')

    const session = await send(route, 'GET', undefined, SESSION)
    assert.equal(session.status, 403)
    assert.deepEqual(jsonOf(session), {
      ok: false,
      error: { code: 'owner-required', message: '只有宿主所有者可以管理 GitNexus 文件监听。' },
    })

    const putSession = await send(route, 'PUT', { path: fixture.repos.alpha, enabled: true }, SESSION)
    assert.equal(putSession.status, 403)
    assert.equal(spawner.calls.length, 0)

    const owner = await send(route, 'GET', undefined, OWNER)
    assert.equal(owner.status, 200)
    assert.equal(owner.headers['content-type'], 'application/json; charset=utf-8')
    assert.equal(owner.headers['cache-control'], 'no-store')
    const body = jsonOf(owner)
    assert.equal(body.ok, true)
    assert.equal(body.value.repositories.length, 2)
    assert.equal(body.value.warning, undefined)
    assert.equal(isOwnerPeer(OWNER), true)
    assert.equal(isOwnerPeer(SESSION), false)
    assert.equal(isOwnerPeer(undefined), false)
    assert.equal(isOwnerPeer({}), false)
  } finally {
    await fixture.cleanup()
  }
})

test('PUT 成功返回最新完整快照；GET 反映状态；禁用后状态 stopped', async () => {
  const fixture = await makeFixture()
  const spawner = makeSpawner()
  try {
    const { handle, routes } = await attach(fixture, spawner)
    const route = routes[0]
    const put = await send(route, 'PUT', { path: fixture.repos.alpha, enabled: true })
    assert.equal(put.status, 200)
    const putBody = jsonOf(put)
    assert.equal(putBody.ok, true)
    let alpha = putBody.value.repositories.find((item) => item.path === fixture.repos.alpha)
    assert.equal(alpha.enabled, true)
    assert.equal(alpha.status, 'starting')
    assert.equal(spawner.calls.length, 1)

    spawner.children[0].output(`Watching ${fixture.repos.alpha}; initial index ready in 7ms.\n`)
    const get = await send(route, 'GET')
    const getBody = jsonOf(get)
    alpha = getBody.value.repositories.find((item) => item.path === fixture.repos.alpha)
    assert.equal(alpha.status, 'watching')
    assert.equal(alpha.detail, 'initial index ready in 7ms')
    assert.match(alpha.updatedAt, /^\d{4}-\d{2}-\d{2}T/)

    const disable = await send(route, 'PUT', { path: fixture.repos.alpha, enabled: false })
    assert.equal(disable.status, 200)
    alpha = jsonOf(disable).value.repositories.find((item) => item.path === fixture.repos.alpha)
    assert.equal(alpha.enabled, false)
    assert.equal(alpha.status, 'stopped')
    assert.deepEqual(spawner.children[0].kills, ['SIGTERM'])
    await handle.dispose()
  } finally {
    await fixture.cleanup()
  }
})

test('PUT 校验：空体/坏 JSON/数组/缺字段/相对路径/非布尔 → 400；过大 → 413；方法 → 405', async () => {
  const fixture = await makeFixture()
  const spawner = makeSpawner()
  try {
    const { handle, routes } = await attach(fixture, spawner)
    const route = routes[0]
    const cases = [
      [undefined, 'invalid-body'],
      ['', 'invalid-body'],
      ['{bad', 'invalid-body'],
      ['[]', 'invalid-body'],
      ['"text"', 'invalid-body'],
      [{ enabled: true }, 'invalid-field'],
      [{ path: 42, enabled: true }, 'invalid-field'],
      [{ path: 'relative/path', enabled: true }, 'invalid-field'],
      [{ path: fixture.repos.alpha }, 'invalid-field'],
      [{ path: fixture.repos.alpha, enabled: 'true' }, 'invalid-field'],
    ]
    for (const [body, code] of cases) {
      const response = await send(route, 'PUT', body)
      assert.equal(response.status, 400, `body=${JSON.stringify(body)}`)
      const parsed = jsonOf(response)
      assert.equal(parsed.ok, false)
      assert.equal(parsed.error.code, code)
      assert.equal(typeof parsed.error.message, 'string')
    }
    assert.equal(spawner.calls.length, 0)

    const tooLarge = await send(route, 'PUT', 'x'.repeat(MAX_BODY_BYTES + 1))
    assert.equal(tooLarge.status, 413)
    assert.equal(jsonOf(tooLarge).error.code, 'body-too-large')

    const method = await send(route, 'POST', { path: fixture.repos.alpha, enabled: true })
    assert.equal(method.status, 405)
    assert.equal(method.headers.allow, 'GET, PUT')
    assert.equal(jsonOf(method).error.code, 'method-not-allowed')
    assert.equal(spawner.calls.length, 0)
    await handle.dispose()
  } finally {
    await fixture.cleanup()
  }
})

test('PUT 可经 async iterable 读请求体', async () => {
  const fixture = await makeFixture()
  const spawner = makeSpawner()
  try {
    const { handle, routes } = await attach(fixture, spawner)
    const response = await send(
      routes[0],
      'PUT',
      { path: fixture.repos.alpha, enabled: true },
      OWNER,
      { asyncIterator: true },
    )
    assert.equal(response.status, 200)
    assert.equal(spawner.calls.length, 1)
    await handle.dispose()
  } finally {
    await fixture.cleanup()
  }
})

test('PUT 错误映射：未注册 404、非 Git 422、注册表损坏 503；GET 损坏仍 200 + warning', async () => {
  const fixture = await makeFixture({ repoNames: ['alpha'] })
  const other = await makeRepo(fixture.root, 'other')
  const spawner = makeSpawner()
  try {
    const { handle, routes } = await attach(fixture, spawner)
    const route = routes[0]
    const notFound = await send(route, 'PUT', { path: other, enabled: true })
    assert.equal(notFound.status, 404)
    assert.equal(jsonOf(notFound).error.code, 'repo-not-found')

    const plain = await makeRepo(fixture.root, 'plain', { git: false })
    await writeRegistry(fixture.gitnexusHome, [
      { name: 'alpha', path: fixture.repos.alpha },
      { name: 'plain', path: plain },
    ])
    const notGit = await send(route, 'PUT', { path: plain, enabled: true })
    assert.equal(notGit.status, 422)
    assert.equal(jsonOf(notGit).error.code, 'not-a-git-repository')

    await writeRegistry(fixture.gitnexusHome, '{broken')
    const get = await send(route, 'GET')
    assert.equal(get.status, 200)
    const getBody = jsonOf(get)
    assert.equal(getBody.ok, true)
    assert.deepEqual(getBody.value.repositories, [])
    assert.match(getBody.value.warning, /malformed.*invalid JSON/)

    const unavailable = await send(route, 'PUT', { path: fixture.repos.alpha, enabled: true })
    assert.equal(unavailable.status, 503)
    assert.equal(jsonOf(unavailable).error.code, 'registry-unavailable')
    await handle.dispose()
  } finally {
    await fixture.cleanup()
  }
})

test('注册表损坏时仍能禁用已持久化启用的路径并停掉自有 child', async () => {
  const fixture = await makeFixture({ repoNames: ['alpha'] })
  const spawner = makeSpawner()
  try {
    const { handle, routes } = await attach(fixture, spawner)
    const route = routes[0]
    await send(route, 'PUT', { path: fixture.repos.alpha, enabled: true })
    const child = spawner.children[0]
    child.output(`Watching ${fixture.repos.alpha}; initial index ready in 5ms.\n`)
    await writeRegistry(fixture.gitnexusHome, '{broken')

    const disable = await send(route, 'PUT', { path: fixture.repos.alpha, enabled: false })
    assert.equal(disable.status, 200)
    const body = jsonOf(disable)
    assert.equal(body.ok, true)
    assert.deepEqual(body.value.repositories, [])
    assert.match(body.value.warning, /malformed/)
    assert.deepEqual(child.kills, ['SIGTERM'])
    assert.deepEqual(JSON.parse(await readFile(fixture.stateFile, 'utf8')).enabled, [])
    await handle.dispose()
  } finally {
    await fixture.cleanup()
  }
})

test('宿主行 dispose 后 PUT 返回 503 disposed；GET 仍可读当前快照', async () => {
  const fixture = await makeFixture({ repoNames: ['alpha'] })
  const spawner = makeSpawner()
  try {
    const { handle, routes } = await attach(fixture, spawner)
    const route = routes[0]
    await handle.dispose()
    const put = await send(route, 'PUT', { path: fixture.repos.alpha, enabled: true })
    assert.equal(put.status, 503)
    assert.equal(jsonOf(put).error.code, 'disposed')
    const get = await send(route, 'GET')
    assert.equal(get.status, 200)
    assert.equal(jsonOf(get).ok, true)
  } finally {
    await fixture.cleanup()
  }
})
