import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  downPathFromCleanup,
  isDevWorktree,
  resolveBridgeOptions,
  resolveManagerScript,
  startWorktreeDevBridge,
  upPathFromSessionEvent,
} from '../src/host/worktree-dev/bridge.ts'
import {
  decideContainerAction,
  isSafeStateDir,
  parseDotEnv,
  worktreePaths,
} from '../worktree-dev/container-lib.mjs'

const WT = '/repo/.agents/worktrees/dsh-abc123'

function fakeCtx() {
  const handlers = new Map()
  const effects = []
  const offs = []
  const warnings = []
  const ctx = {
    logger: { warn: (...a) => warnings.push(a.join(' ')), info: () => {} },
    on(event, fn) {
      handlers.set(event, fn)
      const off = () => offs.push(event)
      return off
    },
    effect(fn) {
      const disposer = fn()
      effects.push(disposer)
      return disposer
    },
  }
  return { ctx, handlers, effects, offs, warnings }
}

function fakeTimers() {
  const intervals = new Map()
  const timeouts = new Map()
  let nextId = 1
  const state = {
    intervals,
    timeouts,
    clearedIntervals: [],
    clearedTimeouts: [],
  }
  return {
    state,
    setIntervalFn: (fn, ms) => {
      const id = { ms, kind: 'interval', fn }
      intervals.set(id, true)
      return id
    },
    clearIntervalFn: (id) => { state.clearedIntervals.push(id); intervals.delete(id) },
    setTimeoutFn: (fn, ms) => {
      const id = { ms, kind: 'timeout', fn }
      timeouts.set(id, true)
      return id
    },
    clearTimeoutFn: (id) => { state.clearedTimeouts.push(id); timeouts.delete(id) },
  }
}

function withTempDshHome(run) {
  const prev = process.env.DSH_HOME
  const prevFlag = process.env.DSH_WORKTREE_DEV_ENABLED
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-bridge-test-'))
  process.env.DSH_HOME = tmp
  delete process.env.DSH_WORKTREE_DEV_ENABLED
  return Promise.resolve()
    .then(() => run(tmp))
    .finally(() => {
      if (prev === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = prev
      if (prevFlag === undefined) delete process.env.DSH_WORKTREE_DEV_ENABLED
      else process.env.DSH_WORKTREE_DEV_ENABLED = prevFlag
      fs.rmSync(tmp, { recursive: true, force: true })
    })
}

test('upPathFromSessionEvent 只认 worktree created/entered 且是绝对路径', () => {
  assert.equal(upPathFromSessionEvent({ type: 'plugin:worktree/created', data: { path: WT } }), WT)
  assert.equal(upPathFromSessionEvent({ type: 'plugin:worktree/entered', data: { path: WT } }), WT)
  assert.equal(upPathFromSessionEvent({ type: 'plugin:worktree/entered', data: { path: 'relative' } }), null)
  assert.equal(upPathFromSessionEvent({ type: 'turn/start', data: { path: WT } }), null)
  assert.equal(upPathFromSessionEvent(null), null)
})

test('downPathFromCleanup 只在 status=removed 时触发（retained/scheduled 绝不删容器）', () => {
  assert.equal(downPathFromCleanup({ path: WT, cleanup: { status: 'removed' } }), WT)
  for (const status of ['scheduled', 'retained', 'failed']) {
    assert.equal(downPathFromCleanup({ path: WT, cleanup: { status } }), null)
  }
  assert.equal(downPathFromCleanup({ path: WT }), null)
})

test('isDevWorktree：要求链接 worktree（.git 文件）且含 harness package.json', () => {
  const exists = (p) => p === WT || p.endsWith('package.json') || p.endsWith('.git')
  const asFile = (p) => ({ isFile: () => p.endsWith('.git') })
  assert.equal(isDevWorktree(WT, exists, asFile), true)
  assert.equal(isDevWorktree(WT, exists, () => ({ isFile: () => false })), false, '主检出 .git 目录不算')
  assert.equal(isDevWorktree(WT, (p) => !p.endsWith('package.json'), asFile), false)
})

test('resolveBridgeOptions：默认开启、60 分钟闲置、5 分钟对账，可显式关闭', () => {
  const dflt = resolveBridgeOptions({})
  assert.equal(dflt.enabled, true)
  assert.equal(dflt.idleStopMinutes, 60)
  assert.equal(dflt.reconcileIntervalMinutes, 5)
  assert.equal(resolveBridgeOptions({ worktreeDev: { enabled: false } }).enabled, false)
  assert.equal(resolveBridgeOptions({ worktreeDev: { idleStopMinutes: 120 } }).idleStopMinutes, 120)
})

test('startWorktreeDevBridge：容器内不启用（/.dockerenv 存在）', () => {
  const { ctx, handlers } = fakeCtx()
  const handle = startWorktreeDevBridge(ctx, {}, { existsSync: (p) => p === '/.dockerenv' })
  assert.deepEqual(handle, { enabled: false, reason: 'running-in-container' })
  assert.equal(handlers.size, 0)
})

test('startWorktreeDevBridge：完整事件生命周期、debounce、effect 清理与异常隔离', async () => {
  await withTempDshHome(async (tmp) => {
    const { ctx, handlers, effects, offs } = fakeCtx()
    const calls = []
    const timers = fakeTimers()
    const exists = (p) => p !== '/.dockerenv' && (p === WT || p.endsWith('package.json') || p.endsWith('.git'))
    const stat = (p) => ({ isFile: () => p.endsWith('.git') })
    let throwNext = false

    const handle = startWorktreeDevBridge(ctx, {}, {
      existsSync: exists,
      statSync: stat,
      scriptPath: '/fake/container-manager.mjs',
      spawnDetached: (args) => {
        if (throwNext) throw new Error('simulated spawn failure')
        calls.push(args)
      },
      ...timers,
    })
    assert.equal(handle.enabled, true)
    assert.equal(handle.stateRoot, path.join(tmp, 'context-domains', 'worktree-dev'))

    // 创建事件连发两次 → 60s 内 debounce 只起一次 up
    handlers.get('session/event')({}, { type: 'plugin:worktree/created', data: { path: WT } })
    handlers.get('session/event')({}, { type: 'plugin:worktree/created', data: { path: WT } })
    assert.equal(calls.filter((c) => c[0] === 'up').length, 1)

    // 非本仓目录不拉起
    handlers.get('session/event')({}, { type: 'plugin:worktree/created', data: { path: '/other-repo/wt' } })
    assert.equal(calls.filter((c) => c[0] === 'up').length, 1)

    // retained / scheduled 不删；removed 才删
    handlers.get('worktree/cleanup')({ path: WT, cleanup: { status: 'retained' } })
    handlers.get('worktree/cleanup')({ path: WT, cleanup: { status: 'scheduled' } })
    assert.equal(calls.filter((c) => c[0] === 'down').length, 0)
    handlers.get('worktree/cleanup')({ path: WT, cleanup: { status: 'removed' } })
    assert.equal(calls.filter((c) => c[0] === 'down').length, 1)

    // 定时器触发 reconcile
    for (const id of timers.state.intervals.keys()) id.fn()
    assert.equal(calls.filter((c) => c[0] === 'reconcile').length, 1)

    // spawn 抛错也不向外抛
    throwNext = true
    handlers.get('session/event')({}, { type: 'plugin:worktree/entered', data: { path: WT } })
    throwNext = false

    // effect disposer 释放监听与定时器
    assert.equal(effects.length, 1)
    for (const dispose of effects) dispose()
    assert.ok(offs.includes('session/event') && offs.includes('worktree/cleanup'))
    assert.equal(timers.state.intervals.size, 0)
    assert.equal(timers.state.timeouts.size, 0)
  })
})

test('resolveManagerScript：优先命中 assets 路径', () => {
  const built = '/pkg/lib/modules/context-domains'
  const expected = path.join(built, 'assets', 'worktree-dev', 'container-manager.mjs')
  assert.equal(resolveManagerScript(built, (p) => p === expected), expected)
})

test('container-lib：路径安全与 reconcile 决策', () => {
  const root = '/tmp/state-root'
  const info = worktreePaths(WT, root)
  assert.equal(info.container.startsWith('dsh-wt-'), true)
  assert.equal(isSafeStateDir(info.dir, root), true)
  assert.equal(isSafeStateDir(root, root), false)
  assert.equal(isSafeStateDir(path.join(root, 'locks'), root), false)
  assert.equal(isSafeStateDir('/etc', root), false)

  const base = { idleLimitMs: 60 * 60_000, idleMs: 0, worktreeExists: true, containerRunning: true }
  assert.equal(decideContainerAction({ ...base, worktreeExists: false, containerRunning: false }), 'remove')
  assert.equal(decideContainerAction({ ...base, idleMs: 61 * 60_000 }), 'stop')
  assert.equal(decideContainerAction({ ...base, idleMs: 10 * 60_000 }), 'keep')
  assert.equal(decideContainerAction({ ...base, containerRunning: false }), 'keep')

  const env = parseDotEnv('# comment\nexport SELF_API_KEY="abc#123"\nBAD LINE\nZIFEI_API_KEY=xyz\n')
  assert.deepEqual(env, { SELF_API_KEY: 'abc#123', ZIFEI_API_KEY: 'xyz' })
})
