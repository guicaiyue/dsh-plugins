import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { registerGitNexusMcp } from '../src/host/gitnexus-mcp.ts'
import { resolveGitNexusHome } from '../src/host/gitnexus-watch/registry.ts'

const command = resolve('local bin/gitnexus')

function fixture(entries = []) {
  const calls = []
  const warnings = []
  const cleanup = []
  const scope = {
    logger: { warn: message => warnings.push(message) },
    effect: setup => cleanup.push(setup()),
    mcpManager: {
      list: () => entries,
      register: (...args) => calls.push(args),
    },
  }
  const ctx = {
    inject(names, callback) {
      assert.deepEqual(names, ['mcpManager'])
      callback(scope)
    },
  }
  return { ctx, scope, calls, warnings, dispose: () => cleanup.forEach(fn => fn()) }
}

test('通过宿主注册官方 stdio，路径与参数分开传递', async () => {
  const { ctx, calls, warnings } = fixture([{ name: 'other' }])
  registerGitNexusMcp(ctx, async () => command)
  await setImmediate()
  assert.deepEqual(calls, [['gitnexus', {
    transport: 'stdio', command, args: ['mcp'], env: { GITNEXUS_HOME: resolve(resolveGitNexusHome()) },
  }]])
  assert.deepEqual(warnings, [])
})

test('已禁用的同名配置也不接管，解析期间新增同名配置同样跳过', async () => {
  const entries = []
  const { ctx, calls, warnings } = fixture(entries)
  registerGitNexusMcp(ctx, async () => command)
  entries.push({ name: 'gitnexus', enabled: false })
  registerGitNexusMcp(ctx, async () => assert.fail('不应查找命令'))
  await setImmediate()
  assert.deepEqual(calls, [])
  assert.deepEqual(warnings, [])
})

test('服务缺失、无绝对路径或解析时卸载均不注册', async () => {
  registerGitNexusMcp({})
  const active = fixture()
  const stopped = fixture()
  registerGitNexusMcp(active.ctx, async () => undefined)
  registerGitNexusMcp(active.ctx, async () => 'gitnexus')
  registerGitNexusMcp(stopped.ctx, async () => command)
  stopped.dispose()
  await setImmediate()
  assert.deepEqual([...active.calls, ...stopped.calls], [])
  assert.deepEqual([...active.warnings, ...stopped.warnings], [])
})

test('注册冲突只告警，不影响宿主', async () => {
  const { ctx, scope, warnings } = fixture()
  scope.mcpManager.register = () => { throw new Error('already registered') }
  registerGitNexusMcp(ctx, async () => command)
  await setImmediate()
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /already registered/)
})

test('独立 include 配置不在 manager.list，仍跳过同名 MCP', async () => {
  const { ctx, scope, calls, warnings } = fixture()
  scope.get = name => name === 'loader' && { entries: () => [
    { options: { name: '@deepseek-ai/dsh-mcp-client', config: { serverName: 'gitnexus' } } },
  ] }
  const installed = registerGitNexusMcp(ctx, async () => assert.fail('不应解析'))
  installed(command)
  await setImmediate()
  assert.deepEqual(calls, [])
  assert.deepEqual(warnings, [])
})

test('安装回调复用已有注入，只注册一次，卸载后失效', async () => {
  const { ctx, calls } = fixture()
  const installed = registerGitNexusMcp(ctx, async () => undefined)
  await setImmediate()
  ctx.inject = () => assert.fail('不应重新注入')
  installed(command)
  installed(command)
  assert.equal(calls.length, 1)
  const stale = fixture()
  const afterDispose = registerGitNexusMcp(stale.ctx, async () => undefined)
  stale.dispose()
  afterDispose(command)
  assert.deepEqual(stale.calls, [])
})
