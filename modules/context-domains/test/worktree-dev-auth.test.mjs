import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { checkAccess, confirmAccess } from '../worktree-dev/auth.mjs'
import { MANAGER_HELP, resolveWorktree, safeError, worktreePaths, writeStateStatus } from '../worktree-dev/container-lib.mjs'
import { resolveStateRoot } from '../worktree-dev/ops.mjs'

const port = 42356
const origin = `http://localhost:${port}`
const launch = `${origin}/?token=fixture-only`
const started = '2027-01-02T08:00:00.000000000Z'
const inspect = {
  State: { Running: true, StartedAt: started },
  NetworkSettings: { Ports: { [`${port}/tcp`]: [{ HostIp: '127.0.0.1', HostPort: String(port) }] } },
}

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-open-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  return root
}

function access(options = {}) {
  return confirmAccess({ info: { container: 'fixture' }, inspect, port, sleep: async () => {}, ...options })
}

test('open 支持子目录，拒绝主检出和嵌套的其他仓库，状态根尊重 DSH_HOME', t => {
  const root = fixture(t)
  const dir = path.join(root, 'packages/dsh-harness')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'package.json'), '{}')
  fs.writeFileSync(path.join(root, '.git'), 'gitdir: example')
  assert.equal(resolveWorktree(dir), root)
  fs.mkdirSync(path.join(dir, '.git'))
  assert.throws(() => resolveWorktree(dir), /链接 worktree/)
  assert.match(MANAGER_HELP, /open .*--check/)
  const { DSH_WT_STATE_ROOT, DSH_HOME } = process.env
  try {
    delete process.env.DSH_WT_STATE_ROOT
    process.env.DSH_HOME = root
    assert.equal(resolveStateRoot({}), path.join(root, 'context-domains/worktree-dev'))
    process.env.DSH_WT_STATE_ROOT = dir
    assert.equal(resolveStateRoot({}), dir)
    assert.equal(resolveStateRoot({ stateRoot: root }), root)
  } finally {
    for (const [key, value] of Object.entries({ DSH_WT_STATE_ROOT, DSH_HOME })) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

test('本轮公告迟到时有限等待；只接受当前容器端口的本地官方入口', async () => {
  let count = 0
  let verified = 0
  const run = (command, args) => {
    assert.equal(command, 'docker')
    assert.deepEqual(args, ['logs', '--since', started, 'fixture'])
    count++
    return { code: 0, stdout: `dsh web: ${origin}/\ndsh web: http://localhost:42357/?token=other\n`,
      stderr: count === 1 ? '' : `dsh web: ${launch}\n` }
  }
  await access({ run, signIn: async entry => { assert.deepEqual(entry, { origin, login: launch }); verified++ } })
  assert.equal(count, 2)
  assert.equal(verified, 1)
})

test('没有有效公告、错误地址、其他端口或非回环容器绝不降级为匿名访问', async () => {
  const run = () => ({ code: 0, stderr: '', stdout: [
    `${origin}/`, `${origin}/?token=`, 'http://localhost:13080/?token=fixture-only',
    `${origin}/?token=fixture-only&next=other`, `http://elsewhere.invalid:${port}/?token=fixture-only`,
  ].map(url => `dsh web: ${url}`).join('\n') })
  await assert.rejects(access({ run, signIn: assert.fail }), /无有效登录入口/)
  await assert.rejects(access({ inspect: { State: inspect.State }, run: assert.fail }), /端口绑定/)
  await assert.rejects(access({ run: () => ({ code: 1, stderr: launch }) }), error => !error.message.includes(launch) && /启动公告/.test(error.message))
})

test('启动期间实例更换，401 只对新公告重登一次，403 直接返回', async () => {
  let calls = 0
  let announcements = 0
  const run = () => ({ code: 0, stderr: '', stdout: `dsh web: ${launch}-${++announcements < 3 ? 'first' : 'next'}` })
  await access({ run, signIn: async () => { if (++calls === 1) checkAccess(401, 0, false) } })
  assert.equal(calls, 2)
  assert.equal(announcements, 3)
  await assert.rejects(access({ run, signIn: async () => { calls++; checkAccess(303, 403, false) } }), /403/)
  assert.equal(calls, 3)
  assert.equal(announcements, 4)
})

test('就绪探针在内存中登录，验证业务 JSON；401、403 和伪 200 不判为 ready', async () => {
  const run = (cmd, args, options) => {
    if (cmd === 'docker') return { code: 0, stdout: `dsh web: ${launch}`, stderr: '' }
    assert.equal(cmd, 'curl')
    assert.equal(args.some(a => a.includes('fixture-only')), false)
    assert.ok(options.input.includes(launch))
    assert.ok(options.input.includes(`${origin}/context-domains/api/health`))
    return { code: 0, stdout: '\n303\n{"ok":true,"value":{"plugin":"context-domains"}}\n200\n' }
  }
  await access({ run })
  assert.throws(() => checkAccess(401, 200, true), /401/)
  assert.throws(() => checkAccess(303, 401, false), /401/)
  assert.throws(() => checkAccess(303, 403, false), /403/)
  assert.throws(() => checkAccess(303, 200, false), /健康检查失败/)
  assert.throws(() => checkAccess(200, 200, true), /入口响应异常/)
})

test('状态轮转清除旧登录链接，敏感异常不出现在状态文件或 CLI 文案', t => {
  const root = fixture(t)
  const info = worktreePaths('/fixture', root)
  fs.mkdirSync(info.dir)
  for (const file of [info.statusFile, info.infoFile]) fs.writeFileSync(file, JSON.stringify({ loginUrl: launch, url: origin, port }))
  for (const state of ['starting', 'authenticating', 'auth-error', 'stopped', 'ready']) {
    writeStateStatus(info, state, { loginUrl: launch, error: `failed: ${launch}` })
    for (const file of [info.statusFile, info.infoFile]) {
      const text = fs.readFileSync(file, 'utf8')
      assert.doesNotMatch(text, /fixture-only|token=|http:|loginUrl/)
      assert.equal(fs.statSync(file).mode & 0o777, 0o600)
    }
    assert.equal(JSON.parse(fs.readFileSync(info.statusFile, 'utf8')).port, port)
  }
  assert.doesNotMatch(safeError(`Cookie: fixture-only`), /fixture-only/)
})
