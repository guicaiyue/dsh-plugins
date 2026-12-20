// 内置 Tailscale 节点会话守卫：auth key 不落盘/不进状态、running 写 url、disconnect 保留 bound、
// error 清 url 透错误码、找不到助手不崩、ready 重发配置、wiring 门面透传。
'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')

const { createTailscaleSession, sanitizeHostname, TSNET_PORT } = require('../lib/tailscale/session.cjs')
const { mountTailscale } = require('../lib/tailscale/wiring.cjs')

/** 假助手：只记调用；事件由 session._event 直接喂（真路径是子进程 stdout）。 */
function fakeHost() {
  const calls = { start: 0, tsnetStart: [], tsnetStop: 0, tsnetStatusRequest: 0, closed: 0 }
  return {
    calls,
    start() { calls.start += 1 },
    tsnetStart(options) { calls.tsnetStart.push(options) },
    tsnetStop() { calls.tsnetStop += 1 },
    tsnetStatusRequest() { calls.tsnetStatusRequest += 1 },
    status() { return { running: true, error: '' } },
    close() { calls.closed += 1; return Promise.resolve() },
  }
}

function makeSession(options = {}) {
  const disk = {
    tailscaleEnabled: false,
    tailscaleBound: false,
    tailscaleUrl: '',
    ...(options.disk || {}),
  }
  const host = options.host || fakeHost()
  const writes = []
  let failWrite = false
  const sessionOptions = {
    readState: () => ({ ...disk }),
    writeState: patch => {
      if (failWrite) throw new Error('disk full')
      writes.push(patch)
      Object.assign(disk, patch)
    },
    localPort: options.localPort !== undefined ? options.localPort : 19000,
    hostName: options.hostName || (() => 'My MacBook Pro 16'),
    host,
  }
  if (options.dir !== undefined) sessionOptions.dir = options.dir
  if (options.resolveBinary !== undefined) sessionOptions.resolveBinary = options.resolveBinary
  const session = createTailscaleSession(sessionOptions)
  const emit = event => session._event(event)
  return { session, host, disk, writes, emit, fail: () => { failWrite = true } }
}

const runningEvent = (overrides = {}) => ({
  event: 'tsnetStatus',
  running: true,
  state: 'running',
  online: true,
  ip4: '100.64.0.5',
  ip6: '',
  dnsName: 'dsh-my-macbook-pro-16.tailnet.ts.net',
  hostname: 'dsh-my-macbook-pro-16',
  port: TSNET_PORT,
  error: '',
  ...overrides,
})

test('已绑定状态启动：下发 tsnetStart(authKey "")，带派生 hostname 与指定 dir', () => {
  const { session, host, disk, writes } = makeSession({
    disk: { tailscaleEnabled: true, tailscaleBound: true },
    dir: '/tmp/tsnet-test',
  })
  session.start()
  assert.equal(host.calls.start, 1)
  assert.equal(host.calls.tsnetStart.length, 1)
  assert.deepEqual(host.calls.tsnetStart[0], {
    authKey: '',
    hostname: 'dsh-my-macbook-pro-16',
    dir: '/tmp/tsnet-test',
  })
  // 启动本身不改状态（url 等 running 事件回来才写）
  assert.equal(disk.tailscaleUrl, '')
  assert.equal(writes.length, 0)
})

test('缺省 tsnet 目录是 $DSH_HOME/tailscale/tsnet', () => {
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = '/tmp/dsh-home-tailscale-test'
  try {
    const { session, host } = makeSession({ disk: { tailscaleEnabled: true, tailscaleBound: true } })
    session.start()
    assert.equal(host.calls.tsnetStart[0].dir, path.join('/tmp/dsh-home-tailscale-test', 'tailscale', 'tsnet'))
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
  }
})

test('hostname 派生：小写、[a-z0-9-]、折叠连字符、前缀 dsh-、最多 63、空则 dsh-node', () => {
  assert.equal(sanitizeHostname('My MacBook Pro 16'), 'dsh-my-macbook-pro-16')
  assert.equal(sanitizeHostname('  Foo___Bar--Baz!!  '), 'dsh-foo-bar-baz')
  assert.equal(sanitizeHostname(''), 'dsh-node')
  assert.equal(sanitizeHostname('***'), 'dsh-node')
  assert.ok(sanitizeHostname('a'.repeat(200)).length <= 63)
  assert.match(sanitizeHostname('a'.repeat(200)), /^dsh-a+$/)
})

test('connect(key)：下发带 key 的 tsnetStart，key 不落盘；running 事件写 url/enabled/bound 并清内存 key', () => {
  const key = 'tskey-auth-k123456-secret'
  const { session, host, disk, writes, emit } = makeSession()
  const result = session.connect(key)
  assert.equal(result.ok, true)
  assert.equal(result.error, null)
  assert.equal(host.calls.tsnetStart.length, 1)
  assert.deepEqual(host.calls.tsnetStart[0], {
    authKey: key,
    hostname: 'dsh-my-macbook-pro-16',
    dir: path.join(process.env.DSH_HOME || path.join(require('node:os').homedir(), '.dsh'), 'tailscale', 'tsnet'),
  })
  assert.equal(disk.tailscaleEnabled, true)
  assert.equal(writes.some(patch => JSON.stringify(patch).includes(key)), false, 'writeState 补丁不能带 key')
  assert.equal(JSON.stringify(disk).includes(key), false, '状态里不能有 key')

  emit(runningEvent())
  assert.equal(disk.tailscaleUrl, `http://100.64.0.5:${TSNET_PORT}`)
  assert.equal(disk.tailscaleEnabled, true)
  assert.equal(disk.tailscaleBound, true)
  assert.equal(writes.some(patch => JSON.stringify(patch).includes(key)), false, 'running 写盘也不能带 key')

  const status = session.status()
  assert.equal(status.available, true)
  assert.equal(status.enabled, true)
  assert.equal(status.bound, true)
  assert.equal(status.running, true)
  assert.equal(status.online, true)
  assert.equal(status.state, 'running')
  assert.equal(status.ip4, '100.64.0.5')
  assert.equal(status.port, TSNET_PORT)
  assert.equal(status.url, `http://100.64.0.5:${TSNET_PORT}`)
  assert.equal(status.error, '')
  assert.equal(JSON.stringify(status).includes(key), false, 'status 不能泄露 key')

  // 入网完成后 key 已清：助手 ready 重发用持久身份（空 key）
  emit({ event: 'ready' })
  assert.equal(host.calls.tsnetStart.at(-1).authKey, '')
})

test('ready 事件：入网完成前重发内存 key，绑定后只发空 key', () => {
  const key = 'tskey-auth-resend-me'
  const { session, host, emit } = makeSession()
  session.connect(key)
  assert.equal(host.calls.tsnetStart.length, 1)
  emit({ event: 'ready' })
  assert.equal(host.calls.tsnetStart.length, 2)
  assert.equal(host.calls.tsnetStart.at(-1).authKey, key)
  emit(runningEvent())
  assert.equal(session.status().bound, true)
  emit({ event: 'ready' })
  assert.equal(host.calls.tsnetStart.at(-1).authKey, '')
})

test('首次连接缺 key：auth-key-required；非字符串：auth-key-invalid', () => {
  const { session, host, disk } = makeSession()
  const missing = session.connect('')
  assert.equal(missing.ok, false)
  assert.equal(missing.error.code, 'auth-key-required')
  assert.equal(disk.tailscaleEnabled, false)
  assert.equal(host.calls.tsnetStart.length, 0)

  const bad = session.connect(42)
  assert.equal(bad.ok, false)
  assert.equal(bad.error.code, 'auth-key-invalid')
  assert.equal(host.calls.tsnetStart.length, 0)
})

test('已绑定之后 connect("") 复用持久身份，仍然下发空 key', () => {
  const { session, host } = makeSession({ disk: { tailscaleEnabled: true, tailscaleBound: true } })
  const result = session.connect('')
  assert.equal(result.ok, true)
  assert.equal(host.calls.tsnetStart.at(-1).authKey, '')
})

test('disconnect：清 url、enabled=false、bound 保留；迟到 running 事件不重新打开', async () => {
  const { session, host, disk, emit } = makeSession({
    disk: { tailscaleEnabled: true, tailscaleBound: true, tailscaleUrl: 'http://100.64.0.5:48945' },
  })
  session.start()
  const result = await session.disconnect()
  assert.equal(host.calls.tsnetStop, 1)
  assert.equal(disk.tailscaleEnabled, false)
  assert.equal(disk.tailscaleUrl, '')
  assert.equal(disk.tailscaleBound, true)
  assert.equal(result.enabled, false)
  assert.equal(result.bound, true)

  // 助手还没来得及处理停止命令时的迟到 running 事件
  emit(runningEvent())
  assert.equal(disk.tailscaleEnabled, false)
  assert.equal(disk.tailscaleUrl, '')
  assert.equal(session.status().enabled, false)
  assert.equal(session.status().url, '')
})

test('error 事件清 url、保留 enabled/bound、透出错误码且不泄露 key', () => {
  const key = 'tskey-auth-never-leak'
  const { session, disk, emit } = makeSession({
    disk: { tailscaleEnabled: true, tailscaleBound: true, tailscaleUrl: 'http://100.64.0.5:48945' },
  })
  session.connect(key)
  emit(runningEvent())
  assert.equal(disk.tailscaleUrl, `http://100.64.0.5:${TSNET_PORT}`)

  emit(runningEvent({ running: false, state: 'error', online: false, ip4: '', ip6: '', dnsName: '', port: 0, error: 'start-failed' }))
  assert.equal(disk.tailscaleUrl, '')
  assert.equal(disk.tailscaleEnabled, true, '出错不动开关')
  assert.equal(disk.tailscaleBound, true, '出错不动持久身份标记')
  const status = session.status()
  assert.equal(status.error, 'start-failed')
  assert.equal(status.state, 'error')
  assert.equal(JSON.stringify(status).includes(key), false, '错误状态不能泄露 key')

  // 助手级 error 事件同样清 url 并透出错误码
  disk.tailscaleUrl = 'http://100.64.0.5:48945'
  emit({ event: 'error', code: 'dial-failed' })
  assert.equal(disk.tailscaleUrl, '')
  assert.equal(session.status().error, 'dial-failed')
})

test('找不到助手：available=false、helper-unavailable，不崩也不改状态', () => {
  const disk = { tailscaleEnabled: false, tailscaleBound: false, tailscaleUrl: '' }
  const session = createTailscaleSession({
    readState: () => ({ ...disk }),
    writeState: patch => Object.assign(disk, patch),
    localPort: 19000,
    hostName: () => 'box',
    dir: '/tmp/tsnet-test',
    resolveBinary: () => null,
  })
  session.start()
  const status = session.status()
  assert.equal(status.available, false)
  assert.equal(status.error, 'helper-unavailable')
  assert.equal(status.state, 'stopped')
  assert.equal(status.running, false)

  const result = session.connect('tskey-auth-x')
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'helper-unavailable')
  assert.equal(disk.tailscaleEnabled, false)
  assert.equal(disk.tailscaleUrl, '')
})

test('close 关闭助手并忽略之后的事件', async () => {
  const { session, host, emit } = makeSession({ disk: { tailscaleEnabled: true, tailscaleBound: true } })
  session.start()
  await session.close()
  assert.equal(host.calls.closed, 1)
  emit(runningEvent())
  assert.equal(session.status().running, false)
  assert.equal(session.status().state, 'stopped')
})

test('createHost 收到独立助手配置：localPort 取值函数解析、allowedClients 为空、resolve 用会话找到的助手', () => {
  const disk = { tailscaleEnabled: true, tailscaleBound: true, tailscaleUrl: '' }
  const seen = []
  const starts = []
  const session = createTailscaleSession({
    readState: () => ({ ...disk }),
    writeState: patch => Object.assign(disk, patch),
    localPort: () => 23456,
    hostName: () => 'box',
    dir: '/tmp/tsnet-test',
    resolveBinary: () => '/opt/helper',
    createHost(options) {
      seen.push(options)
      return {
        start() { options.onEvent({ event: 'ready' }) },
        tsnetStart(value) { starts.push(value) },
        status() { return { running: true, error: '' } },
        close() { return Promise.resolve() },
      }
    },
  })
  session.start()
  assert.equal(seen.length, 1)
  assert.equal(seen[0].localPort, 23456)
  assert.equal(seen[0].name, 'box')
  assert.equal(seen[0].state, null)
  assert.deepEqual(seen[0].allowedClients, [], '独立助手进程不能启动 tailcat 节点')
  assert.equal(seen[0].resolve(), '/opt/helper')
  assert.equal(starts.length, 1, 'ready 后应重发一次 tsnetStart')
  assert.equal(starts[0].authKey, '')
  assert.equal(starts[0].hostname, 'dsh-box')
  assert.equal(starts[0].dir, '/tmp/tsnet-test')
})

test('真助手要等 ready 才下发 tsnetStart：冷启动只发一次，不撞 already-running', () => {
  const host = fakeHost()
  const disk = { tailscaleEnabled: true, tailscaleBound: true, tailscaleUrl: '' }
  const writes = []
  let onEvent = null
  const session = createTailscaleSession({
    readState: () => ({ ...disk }),
    writeState: patch => { writes.push(patch); Object.assign(disk, patch) },
    localPort: 19000,
    hostName: () => 'cold-box',
    resolveBinary: () => '/fake/helper',
    createHost: options => { onEvent = options.onEvent; return host },
  })
  session.start()
  assert.equal(host.calls.tsnetStart.length, 0, 'ready 之前不下发命令')
  onEvent({ event: 'ready', address: '' })
  assert.equal(host.calls.tsnetStart.length, 1, 'ready 后只下发一次')
  onEvent({ event: 'ready', address: '' })
  assert.equal(host.calls.tsnetStart.length, 2, '新进程再次 ready 才重发')
})

test('重认证（已绑定 + 新 key）：先停旧节点并等 stopped，清身份目录后带新 key 入网', async () => {
  const fs = require('node:fs')
  const os = require('node:os')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tsnet-rekey-'))
  fs.writeFileSync(path.join(dir, 'tailscaled.state'), 'old-identity')
  const host = fakeHost()
  const disk = { tailscaleEnabled: true, tailscaleBound: true, tailscaleUrl: `http://100.64.0.5:${TSNET_PORT}` }
  const writes = []
  let session
  host.tsnetStop = () => {
    host.calls.tsnetStop += 1
    queueMicrotask(() => session._event({
      event: 'tsnetStatus', running: false, state: 'stopped', online: false,
      ip4: '', ip6: '', dnsName: '', hostname: '', port: TSNET_PORT, error: '',
    }))
  }
  session = createTailscaleSession({
    readState: () => ({ ...disk }),
    writeState: patch => { writes.push(patch); Object.assign(disk, patch) },
    localPort: 19000,
    hostName: () => 'rekey-box',
    dir,
    host,
  })
  session.start()
  session._event(runningEvent())
  assert.equal(host.calls.tsnetStart.length, 1)
  const pending = session.connect('tskey-auth-new-key')
  assert.equal(host.calls.tsnetStop, 1, '已有节点运行：先停旧节点')
  const result = await pending
  assert.equal(result.ok, true)
  assert.equal(fs.existsSync(dir), false, '旧身份目录被清掉（tsnet 不会因新 key 改身份）')
  assert.equal(host.calls.tsnetStart.length, 2)
  assert.equal(host.calls.tsnetStart[1].authKey, 'tskey-auth-new-key')
  assert.equal(JSON.stringify(writes).includes('tskey-auth-new-key'), false, 'key 不落盘')
  fs.rmSync(dir, { recursive: true, force: true })
})

test('助手退出补 stopped：撤掉已播出的地址；already-running/not-running 不算错误', () => {
  const { session, disk, emit } = makeSession({ disk: { tailscaleEnabled: true, tailscaleBound: true } })
  session.start()
  emit(runningEvent())
  assert.ok(disk.tailscaleUrl.startsWith('http://100.64.0.5:'))
  emit({ event: 'tsnetStatus', running: false, state: 'stopped', online: false, ip4: '', ip6: '', dnsName: '', hostname: '', port: TSNET_PORT, error: '' })
  assert.equal(disk.tailscaleUrl, '', '退出后死地址不能留在线路清单里')
  assert.equal(session.status().running, false)
  emit(runningEvent({ error: 'already-running' }))
  assert.equal(session.status().error, '', '良性回执不标红')
})

test('mountTailscale：转发器就绪后创建会话，status 不外露内部端口，connect/disconnect 透传，close 收净', async () => {
  const state = { tailscaleEnabled: false, tailscaleBound: false, tailscaleUrl: '' }
  const warnings = []
  const effects = []
  const calls = { start: 0, connect: [], disconnect: 0, close: 0 }
  let sessionOptions = null
  const baseStatus = () => ({
    available: true, enabled: false, bound: false, running: false, online: false,
    state: 'stopped', ip4: '', ip6: '', dnsName: '', hostname: 'dsh-test-box', port: TSNET_PORT,
    url: '', error: '',
  })
  const fakeSession = {
    start() { calls.start += 1 },
    status: baseStatus,
    connect(key) { calls.connect.push(key); return { ok: true, error: null, status: baseStatus() } },
    disconnect() { calls.disconnect += 1; return Promise.resolve(baseStatus()) },
    close() { calls.close += 1; return Promise.resolve() },
  }
  const ctx = {
    effect(fn, label) {
      const cleanup = fn()
      effects.push({ label, cleanup })
      return cleanup
    },
  }
  const door = mountTailscale({
    mount: (_label, fn) => fn(),
    warn: message => warnings.push(message),
    state,
    saveState: () => {},
    webPort: () => 12345,
    webHost: () => '127.0.0.1',
    hostName: () => 'test-box',
    ctx,
    name: 'test',
    createSession: options => {
      sessionOptions = options
      return fakeSession
    },
  })

  for (let i = 0; i < 100 && !sessionOptions; i += 1) {
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  assert.ok(sessionOptions && sessionOptions.localPort > 0, '转发器应异步拿到端口')
  assert.equal(calls.start, 1)
  assert.equal(door.status().targetPort, undefined, 'status 不暴露内部转发口')
  assert.equal(warnings.length, 0, `启动不应告警：${warnings.join('; ')}`)

  sessionOptions.writeState({ tailscaleUrl: `http://100.64.0.5:${TSNET_PORT}`, tailscaleEnabled: true })
  assert.equal(state.tailscaleUrl, `http://100.64.0.5:${TSNET_PORT}`)
  assert.equal(state.tailscaleEnabled, true)

  const connected = door.connect('tskey-auth-x')
  assert.equal(connected.ok, true)
  assert.deepEqual(calls.connect, ['tskey-auth-x'])
  assert.match(door.status().state, /stopped/)

  await door.disconnect()
  assert.equal(calls.disconnect, 1)

  await door.close()
  assert.equal(calls.close, 1)
  await new Promise(resolve => setTimeout(resolve, 20))
  // effect 清理可重复调用，不会重复 close
  for (const effect of effects) {
    if (typeof effect.cleanup === 'function') await effect.cleanup()
  }
  assert.equal(calls.close, 1)
})
