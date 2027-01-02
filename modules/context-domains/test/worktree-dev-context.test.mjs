import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  findEnclosingWorktree,
  readWorktreeStatus,
  startWorktreeDevBridge,
  worktreeContextText,
} from '../src/host/worktree-dev/bridge.ts'
import { blockingDirtyPaths } from '../worktree-dev/container-lib.mjs'

const WT = '/repo/.agents/worktrees/wt-x'

test('findEnclosingWorktree：子目录向上找到 worktree 根，主检出与非仓库目录不命中', () => {
  const exists = (p) => p === WT || p.startsWith(`${WT}/`) || p === `${WT}/packages/dsh-harness/package.json` || p === `${WT}/.git`
  const stat = (p) => ({ isFile: () => p === `${WT}/.git` })
  assert.equal(findEnclosingWorktree(path.join(WT, 'modules/context-domains'), exists, stat), WT)
  assert.equal(findEnclosingWorktree('/repo', exists, stat), null)
  assert.equal(findEnclosingWorktree('relative/path', exists, stat), null)
})

test('readWorktreeStatus 与 worktreeContextText：按状态渲染且带 3080 防污染指引', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-ctx-status-'))
  try {
    const key = crypto.createHash('sha256').update(WT).digest('hex').slice(0, 12)
    const dir = path.join(tmp, key)
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, 'status.json')
    fs.writeFileSync(file, JSON.stringify({
      worktree: WT,
      state: 'running',
      url: 'http://localhost:41000/',
      loginUrl: 'http://localhost:41000/?token=abc',
      port: 41000,
    }))
    const doc = readWorktreeStatus(tmp, WT)
    assert.equal(doc?.state, 'running')
    const running = worktreeContextText(WT, doc, false)
    assert.match(running, /端口 41000/)
    assert.match(running, /登录待验证/)
    assert.doesNotMatch(running, /http:|token=|abc/)
    assert.match(running, /pnpm worktree:dev open --check/)
    assert.match(running, /openWorktreeBrowser/)
    for (const state of ['starting', 'authenticating', 'ready', 'stopped', 'auth-error', 'error']) {
      const text = worktreeContextText(WT, { ...doc, state, error: 'http://localhost:41000/?token=secret' }, false)
      assert.doesNotMatch(text, /http:|secret|token=/)
      assert.equal(text.includes('已通过认证检查'), state === 'ready')
    }
    assert.ok(running.includes('不要刷共享 3080') || running.includes('不要把这个 worktree'))
    assert.ok(running.includes('--no-restart'))

    assert.equal(readWorktreeStatus(tmp, '/other/wt'), null, 'worktree 字段不一致的记录不采用')
    assert.ok(worktreeContextText(WT, null, true).includes('正在准备中'))
    assert.ok(worktreeContextText(WT, { state: 'stopped', url: 'http://localhost:41000/' }, false).includes('唤醒'))
    assert.ok(worktreeContextText(WT, { state: 'error', error: 'port busy' }, false).includes('port busy'))
    assert.equal(worktreeContextText(WT, null, false), '')
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('bridge 注册 systemPrompt.context 并在 effect 释放时注销；cwd 在 worktree 子目录也能读到状态', async () => {
  const prevHome = process.env.DSH_HOME
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-bridge-ctx-'))
  process.env.DSH_HOME = tmp
  try {
    let contextSpec = null
    let disposedContext = 0
    let timerFn = null
    const stateRoot = path.join(tmp, 'context-domains', 'worktree-dev')
    const key = crypto.createHash('sha256').update(WT).digest('hex').slice(0, 12)
    fs.mkdirSync(path.join(stateRoot, key), { recursive: true })
    fs.writeFileSync(path.join(stateRoot, key, 'status.json'), JSON.stringify({
      worktree: WT, state: 'running', url: 'http://localhost:42001/', loginUrl: 'http://localhost:42001/?token=t', port: 42001,
    }))

    const handlers = new Map()
    const effects = []
    const ctx = {
      get(name) {
        if (name === 'systemPrompt') {
          return {
            getContextOrder: (n) => (n === 'WORKING_DIRECTORY' ? 100 : undefined),
            context(spec) { contextSpec = spec; return () => { disposedContext += 1 } },
          }
        }
        if (name === 'workingDirectory') return { get: () => path.join(WT, 'modules/context-domains') }
        return undefined
      },
      on(event, fn) { handlers.set(event, fn); return () => {} },
      effect(fn) { effects.push(fn()); },
      logger: { info: () => {}, warn: () => {} },
    }
    const handle = startWorktreeDevBridge(ctx, {}, {
      existsSync: (p) => p !== '/.dockerenv' && (p === WT || p.startsWith(`${WT}/`) || p === `${WT}/packages/dsh-harness/package.json` || p === `${WT}/.git`),
      statSync: (p) => ({ isFile: () => p === `${WT}/.git` }),
      spawnDetached: () => {},
      setIntervalFn: (fn) => { timerFn = fn; return { unref() {} } },
      clearIntervalFn: () => {},
      setTimeoutFn: (fn) => ({ fn, unref() {} }),
      clearTimeoutFn: () => {},
    })
    assert.equal(handle.enabled, true)
    assert.ok(contextSpec, '注册了 runtime context')
    assert.equal(contextSpec.order, 105)
    assert.equal(contextSpec.name, 'worktree-dev:container')
    assert.equal(typeof timerFn, 'function')

    const text = contextSpec.text({ agent: { session: {} } })
    assert.match(text, /端口 42001/)
    assert.doesNotMatch(text, /http:|token=/)

    // 离开 worktree（cwd 变成主检出）则返回空
    ctx.get = (name) => (name === 'workingDirectory' ? { get: () => '/repo/main' } : undefined)
    assert.equal(contextSpec.text({ agent: { session: {} } }), '')

    for (const d of effects) d?.()
    assert.equal(disposedContext, 1, 'effect 释放时注销 runtime context')
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('blockingDirtyPaths：构建产物/依赖不算脏，源码改动与未跟踪源码会拦截', () => {
  const porcelain = [
    ' M modules/context-domains/src/a.ts',
    '?? modules/context-domains/src/new.ts',
  ].join('\n')
  assert.deepEqual(blockingDirtyPaths(porcelain), [
    'modules/context-domains/src/a.ts',
    'modules/context-domains/src/new.ts',
  ])
  const buildOnly = [
    '?? node_modules/.bin/foo',
    ' M packages/dsh-harness/dist/client.js',
    '?? packages/dsh-harness/lib/index.js',
    '?? .nx/cache/abc',
  ].join('\n')
  assert.deepEqual(blockingDirtyPaths(buildOnly), [])
})
