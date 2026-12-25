// memory 模块宿主自检（`modules/memory/src/host/self-check.ts`）：
// 三条只读检查的 ok / fail / skipped 语义，以及登记入口（`registerHarnessSelfCheck` + `apply` 接线）。
//
// 全部路径都在 `os.tmpdir()` 下、`after()` 里清掉；不读写用户 home 的 `~/.horon` 或 `~/.dsh`。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'

import { registerHarnessSelfCheck } from '@dsh-harness/kernel'
import { apply } from '../src/host/index.ts'
import { localSettings } from '../src/host/local-files.ts'
import { createMemorySelfCheck, memorySelfCheck } from '../src/host/self-check.ts'

const DIRS = []

function tempDir(prefix) {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix))
  DIRS.push(dir)
  return dir
}

after(() => {
  for (const dir of DIRS.splice(0)) {
    try {
      chmodSync(dir, 0o755)
    } catch {
      /* 已经删了 / 不是目录 */
    }
    rmSync(dir, { recursive: true, force: true })
  }
})

function putFile(file, body = '') {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, body)
  return file
}

/** 假 Horon 源码树：`frontend/cli.py` 是 `sourceFor` 的判定物，锁文件是 venv 哈希的输入。 */
function makeSource(prefix = 'dsh-horon-selfcheck-src-') {
  const dir = tempDir(prefix)
  putFile(path.join(dir, 'frontend', 'cli.py'), 'print("horon")\n')
  putFile(path.join(dir, 'requirements.lock.txt'), 'requests==2.0.0\n')
  return dir
}

/** 在临时 dataDir 里造一个可读的 `horon.db`。 */
function makeDb(dataDir) {
  return putFile(path.join(dataDir, 'horon.db'), `SQLite format 3\u0000${'x'.repeat(32)}`)
}

// G1：自检从「只覆盖 embedding」扩到三个模型服务（embedding / namer / jev 各一条模式检查）。
const ITEM_NAMES = ['bundled-source', 'local-runtime', 'local-db', 'embedding-mode', 'namer-mode', 'jev-mode']

/** kernel 形状：`{ ok, items: [{ name, ok, detail, skipped? }] }`。 */
function assertShape(result) {
  assert.equal(typeof result.ok, 'boolean')
  assert.ok(Array.isArray(result.items), 'items 是数组')
  assert.deepEqual(
    result.items.map((entry) => entry.name),
    ITEM_NAMES,
  )
  for (const entry of result.items) {
    assert.equal(typeof entry.ok, 'boolean')
    assert.equal(typeof entry.detail, 'string')
    assert.ok(entry.detail.length > 0, `${entry.name} 的 detail 非空`)
    if ('skipped' in entry) assert.equal(entry.skipped, true, 'skipped 只能是 true')
  }
}

function byName(result, name) {
  const found = result.items.find((entry) => entry.name === name)
  assert.ok(found, `自检结果里缺 ${name}`)
  return found
}

/** 在 `HORON_PYTHON` 不捣乱的前提下跑一段（managed venv 场景）。 */
function withoutHoronPython(run) {
  const saved = process.env.HORON_PYTHON
  delete process.env.HORON_PYTHON
  try {
    return run()
  } finally {
    if (saved !== undefined) process.env.HORON_PYTHON = saved
  }
}

test('三条都通过：源码可解析 + uv venv 就绪 + horon.db 可读', () => {
  const dataDir = tempDir('dsh-horon-selfcheck-ok-')
  const source = makeSource()
  makeDb(dataDir)
  withoutHoronPython(() => {
    const s = localSettings({ dataDir, root: source })
    assert.equal(s.managed, true, '没有配置 python 时走 uv 管理的 venv')
    // 造一个「uv 管理的 venv」：venv python 在 + 锁文件哈希一致。
    putFile(s.venvPython, '')
    putFile(
      path.join(s.venvDir, '.horon-lock-hash'),
      createHash('sha256').update(readFileSync(s.lockPath)).digest('hex'),
    )

    const result = createMemorySelfCheck({ config: { dataDir, root: source } }).check()
    assertShape(result)
    assert.equal(result.ok, true)

    const sourceItem = byName(result, 'bundled-source')
    assert.equal(sourceItem.ok, true)
    assert.match(sourceItem.detail, /Horon 源码可解析/)

    const runtimeItem = byName(result, 'local-runtime')
    assert.equal(runtimeItem.ok, true)
    assert.match(runtimeItem.detail, /venv 就绪/)

    const dbItem = byName(result, 'local-db')
    assert.equal(dbItem.ok, true)
    assert.match(dbItem.detail, /数据库可读/)
    assert.match(dbItem.detail, /horon\.db/)
  })
})

test('配置了 python 时不要求 venv：local-runtime 直接用配置的解释器', () => {
  const dataDir = tempDir('dsh-horon-selfcheck-python-')
  const source = makeSource()
  makeDb(dataDir)
  const result = createMemorySelfCheck({
    config: { dataDir, root: source, python: process.execPath },
  }).check()
  assertShape(result)
  assert.equal(result.ok, true)
  const runtime = byName(result, 'local-runtime')
  assert.equal(runtime.ok, true)
  assert.match(runtime.detail, /配置的 Python/)
})

test('数据库还没建：local-db 失败并说明「还没建」（不抛错）', () => {
  const dataDir = tempDir('dsh-horon-selfcheck-nodb-')
  const source = makeSource()
  const result = createMemorySelfCheck({
    config: { dataDir, root: source, python: process.execPath },
  }).check()
  assertShape(result)
  assert.equal(result.ok, false)
  const db = byName(result, 'local-db')
  assert.equal(db.ok, false)
  assert.match(db.detail, /还没建/)
  assert.match(db.detail, /horon\.db/)
  assert.equal(db.detail.includes(os.homedir()), false, 'detail 不带用户家目录的绝对路径')
  // 其它两项照常通过
  assert.equal(byName(result, 'bundled-source').ok, true)
  assert.equal(byName(result, 'local-runtime').ok, true)
})

test('数据库不可读：同名路径是目录时 local-db 失败且给出短原因', () => {
  const dataDir = tempDir('dsh-horon-selfcheck-dbd-')
  const source = makeSource()
  mkdirSync(path.join(dataDir, 'horon.db'), { recursive: true })
  const result = createMemorySelfCheck({
    config: { dataDir, root: source, python: process.execPath },
  }).check()
  assertShape(result)
  const db = byName(result, 'local-db')
  assert.equal(db.ok, false)
  assert.match(db.detail, /数据库不可读/)
  assert.equal(db.detail.includes(dataDir), false, 'detail 不带临时目录的绝对路径')
})

test('数据库权限不足：0 权限时 local-db 失败（root 下读权限不生效，跳过）', (t) => {
  if (typeof process.getuid === 'function' && process.getuid() === 0) {
    t.skip('root 身份下 chmod 000 仍可读，无法构造 EACCES')
    return
  }
  const dataDir = tempDir('dsh-horon-selfcheck-dbperm-')
  const source = makeSource()
  const dbFile = makeDb(dataDir)
  chmodSync(dbFile, 0o000)
  try {
    const result = createMemorySelfCheck({
      config: { dataDir, root: source, python: process.execPath },
    }).check()
    const db = byName(result, 'local-db')
    assert.equal(db.ok, false)
    assert.match(db.detail, /数据库不可读/)
    assert.match(db.detail, /权限不足|EACCES/)
  } finally {
    chmodSync(dbFile, 0o600)
  }
})

test('源码缺失：bundled-source 失败，运行时 / 数据库两项 skipped（不算失败）', () => {
  const dataDir = tempDir('dsh-horon-selfcheck-nosrc-')
  const missing = path.join(dataDir, 'no-horon-src')
  const settings = localSettings({ dataDir, root: missing })
  const broken = {
    ...settings,
    sourceAvailable: false,
    sourceBundled: false,
    sourceDir: missing,
    root: missing,
    srcDir: missing,
  }
  const result = createMemorySelfCheck({
    config: { dataDir, root: missing, python: process.execPath },
    settings: () => broken,
  }).check()
  assertShape(result)

  const sourceItem = byName(result, 'bundled-source')
  assert.equal(sourceItem.ok, false)
  assert.match(sourceItem.detail, /找不到 Horon 源码/)
  assert.equal(sourceItem.detail.includes(os.homedir()), false, 'detail 不带用户家目录的绝对路径')
  assert.equal('skipped' in sourceItem, false, '失败项不带 skipped')

  for (const name of ['local-runtime', 'local-db']) {
    const item = byName(result, name)
    assert.equal(item.skipped, true, `${name} 这次不适用`)
    assert.equal(item.ok, true)
  }
  // 有非 skipped 的失败 → 整体失败（skipped 本身不算失败）。
  assert.equal(result.ok, false)
  const failed = result.items.filter((entry) => entry.skipped !== true && entry.ok !== true)
  assert.deepEqual(
    failed.map((entry) => entry.name),
    ['bundled-source'],
  )
})

test('venv 未就绪：managed 但没有 venv python，local-runtime 失败并说明缺什么', () => {
  const dataDir = tempDir('dsh-horon-selfcheck-novenv-')
  const source = makeSource()
  makeDb(dataDir)
  withoutHoronPython(() => {
    const result = createMemorySelfCheck({ config: { dataDir, root: source } }).check()
    assertShape(result)
    assert.equal(result.ok, false)
    const runtime = byName(result, 'local-runtime')
    assert.equal(runtime.ok, false)
    assert.match(runtime.detail, /venv 未就绪/)
    assert.match(runtime.detail, /缺 .*python/)
    assert.equal(byName(result, 'bundled-source').ok, true)
    assert.equal(byName(result, 'local-db').ok, true)
  })
})

test('venv 哈希不匹配：venv 在但锁文件变了，local-runtime 失败并说明哈希', () => {
  const dataDir = tempDir('dsh-horon-selfcheck-stale-')
  const source = makeSource()
  makeDb(dataDir)
  withoutHoronPython(() => {
    const s = localSettings({ dataDir, root: source })
    putFile(s.venvPython, '')
    putFile(path.join(s.venvDir, '.horon-lock-hash'), 'deadbeef')
    const result = createMemorySelfCheck({ config: { dataDir, root: source } }).check()
    const runtime = byName(result, 'local-runtime')
    assert.equal(runtime.ok, false)
    assert.match(runtime.detail, /venv 未就绪/)
    assert.match(runtime.detail, /哈希不匹配/)
  })
})

test('配置的 python 不存在：local-runtime 失败且只给短路径', () => {
  const dataDir = tempDir('dsh-horon-selfcheck-badpy-')
  const source = makeSource()
  const missingPython = path.join(dataDir, 'bin', 'not-a-python')
  const result = createMemorySelfCheck({
    config: { dataDir, root: source, python: missingPython },
  }).check()
  const runtime = byName(result, 'local-runtime')
  assert.equal(runtime.ok, false)
  assert.match(runtime.detail, /配置的 Python 不存在/)
  assert.equal(runtime.detail.includes(dataDir), false, 'detail 不带临时目录的绝对路径')
})

test('登记入口：memorySelfCheck 的贡献者 id/name 正确，check() 形状合法', () => {
  const dataDir = tempDir('dsh-horon-selfcheck-register-')
  const source = makeSource()
  makeDb(dataDir)

  let captured
  const harness = {
    registerSelfCheck(contributor) {
      captured = contributor
      return () => {}
    },
  }
  const ctx = { get: (name) => (name === 'harness' ? harness : undefined) }

  const contributor = memorySelfCheck(ctx, { dataDir, root: source, python: process.execPath })
  const dispose = registerHarnessSelfCheck(ctx, contributor)
  assert.equal(typeof dispose, 'function')

  assert.ok(captured, 'harness.registerSelfCheck 被调用')
  assert.equal(captured.id, 'memory')
  assert.equal(captured.name, 'Memory')
  assert.equal(typeof captured.check, 'function')

  const result = captured.check()
  assertShape(result)
  assert.equal(result.ok, true)
  dispose()
})

test('没有 harness 服务：登记不抛错，也不影响模块', () => {
  const dataDir = tempDir('dsh-horon-selfcheck-noharness-')
  const source = makeSource()
  const config = { dataDir, root: source, python: process.execPath }

  // 只有 get（返回 undefined）、没有 inject 的老宿主 / 测试桩。
  const bare = { get: () => undefined }
  assert.doesNotThrow(() => registerHarnessSelfCheck(bare, memorySelfCheck(bare, config)))
  // 完全没有 ctx。
  assert.doesNotThrow(() => registerHarnessSelfCheck(undefined, memorySelfCheck(undefined, config)))
  // 有 inject 但 harness 一直不来：inject 回调里也拿不到服务 → 静默跳过。
  const injecting = {
    get: () => undefined,
    inject: (_deps, run) => run({ get: () => undefined }),
  }
  assert.doesNotThrow(() => registerHarnessSelfCheck(injecting, memorySelfCheck(injecting, config)))
})

test('apply 接线：真实装配路径把 memory 自检登记进根行 harness 服务', () => {
  const dataDir = tempDir('dsh-horon-selfcheck-apply-')
  const source = makeSource()
  makeDb(dataDir)

  let captured
  const harness = {
    registerSelfCheck(contributor) {
      captured = contributor
      return () => {}
    },
  }
  const routes = []
  const ctx = {
    logger: { info() {}, warn() {}, error() {} },
    tools: { register() {} },
    systemPrompt: { section() {} },
    skills: { registerProvider() {} },
    webServer: {
      register: (route) => {
        routes.push(route)
        return () => {}
      },
    },
    connection: {},
    effect: (run) => {
      const stop = run()
      return () => stop?.()
    },
    inject: (deps, run) => {
      // 真实 cordis 里 harness 服务由根行 provide；这里不自动满足它（get 已直接给）。
      if (deps.includes('harness')) return
      run(ctx)
    },
    get: (name) => (name === 'harness' ? harness : undefined),
    on: () => {},
  }

  // 真实装配路径（有 inject）：自检在 apply 里登记；K6 夹具分支在下面单独测。
  apply(ctx, {
    dataDir,
    root: source,
    python: process.execPath,
    hooks: false,
    skills: false,
    project: false,
  })

  assert.ok(captured, 'apply 把自检登记进了 harness 服务')
  assert.equal(captured.id, 'memory')
  assert.equal(captured.name, 'Memory')
  const result = captured.check()
  assertShape(result)
  assert.equal(result.ok, true)

  // 原有的路由注册没被动到：`/dsh-horon` prefix 路由还在。
  assert.ok(routes.length >= 1, 'apply 仍然注册了 API 路由')
  assert.ok(
    routes.some((route) => route.path === '/dsh-horon'),
    '`/dsh-horon` prefix 路由仍被注册',
  )
})

test('K6 夹具分支（没有 inject）：不登记自检、不抛错，只注册匿名信息路由', () => {
  let captured
  const harness = {
    registerSelfCheck(contributor) {
      captured = contributor
      return () => {}
    },
  }
  const routes = []
  const ctx = {
    webServer: {
      register: (route) => {
        routes.push(route)
        return () => {}
      },
    },
    effect: (run) => {
      const stop = run()
      return () => stop?.()
    },
    get: (name) => (name === 'harness' ? harness : undefined),
  }
  assert.doesNotThrow(() => apply(ctx))
  assert.equal(captured, undefined, '夹具分支不登记自检')
  assert.equal(routes.length, 1)
  assert.equal(routes[0].path, '/api/harness/memory/info')
})
