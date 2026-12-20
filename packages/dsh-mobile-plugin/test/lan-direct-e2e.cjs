// 2026-12-19：局域网入口端到端验收（Tailscale-only 收紧后只保留远程电脑配对/隧道与健康检查）。
'use strict'

/**
 * 局域网入口端到端验收：启动真实的 lan-proxy HTTP 监听，覆盖静态测试证明不了的事：
 *   1. 未出示任何凭据的旧移动请求一律拿不带身份信息的 JSON 404；
 *   2. health 与远程电脑配对请求都写给本机上游 Host、不把手机局域网 Host 带过去；
 *   3. 旧设备凭据 / Bearer / dsh_lan cookie 不再被接受（同样落 404，不再回 401 指纹）；
 *   4. 已删除的 /__lan_pair、/api/mobile/v1/pair、/__lan_logout 按未知路径回匿名 404。
 */

const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-lan-e2e-'))
process.env.DEVICE_CREDENTIALS_FILE = path.join(tmp, 'relay-device-credentials.json')

const { createLanProxy } = require('../lib/relay/lan-proxy.js')
const { VIA_HEADER, withViaHeader } = require('../lib/shared/via-header.js')
const credentials = require('../dsh-mobile-credentials/lib/credentials.js')
const { permissionsForTier } = require('../lib/mobile/permissions.js')

const INSTANCE = 'lane2e01'
const LAN_PORT = Number(process.env.LAN_E2E_PORT || 18731)
const PHONE_LAN_HOST = `192.168.31.143:${LAN_PORT}`
const REMOTE_PAIR_PATH = '/api/mobile/v1/remote-computers/pair'

function startUpstream() {
  const seen = []
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => { body += chunk })
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, authorization: req.headers.authorization || '', host: req.headers.host || '', origin: req.headers.origin || '' })
      const payload = JSON.stringify({
        ok: true,
        upstream: true,
        path: req.url,
        sawAuthorization: req.headers.authorization || '',
      })
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': String(Buffer.byteLength(payload)),
      })
      res.end(payload)
    })
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, seen, port: server.address().port }))
  })
}

function call(port, { method = 'GET', path: p, headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers }, (res) => {
      let data = ''
      res.on('data', (chunk) => { data += chunk })
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }))
    })
    req.on('error', reject)
    if (body !== undefined) req.write(body)
    req.end()
  })
}

const isProxied = (res) => res.status === 200 && res.body.includes('"upstream":true')
const isHtml = (res) => /text\/html/.test(String(res.headers['content-type'])) || /<html/i.test(res.body)
const isAnonymousNotFound = (res) => {
  if (res.status !== 404) return false
  if (!/application\/json/.test(String(res.headers['content-type']))) return false
  try {
    const body = JSON.parse(res.body)
    return body.ok === false && body.error === undefined
  } catch { return false }
}
const leaksIdentity = (res) => /dsh|token|授权|配对|插件|移动/i.test(res.body)

;(async () => {
  const upstream = await startUpstream()

  const proxy = createLanProxy({
    lanPort: LAN_PORT,
    instanceId: INSTANCE,
    lanSecret: 'legacy-ignored-secret',
    upstreamPort: upstream.port,
  })
  await proxy.start()

  try {
    // 1. 健康检查（局域网探测用，必须无需鉴权）
    const health = await call(LAN_PORT, { path: '/healthz' })
    assert.equal(health.status, 200, 'healthz 应返回 200')
    assert.equal(health.body, 'ok')

    const healthMark = upstream.seen.length
    const healthViaLan = await call(LAN_PORT, {
      path: '/api/mobile/v1/health', headers: { host: PHONE_LAN_HOST },
    })
    assert.ok(isProxied(healthViaLan), 'health 应直达宿主')
    assert.equal(
      upstream.seen[healthMark]?.host, `127.0.0.1:${upstream.port}`,
      'health 转发给宿主的 Host 必须是本机上游，不能是手机的局域网 Host',
    )

    // 2. 远程电脑配对入口仍被代理（CORS 回显 + Host 改写）
    const origin = 'https://dsh.example'
    const pairMark = upstream.seen.length
    const pair = await call(LAN_PORT, {
      method: 'POST', path: REMOTE_PAIR_PATH,
      headers: { host: PHONE_LAN_HOST, origin, 'content-type': 'application/json' }, body: '{}',
    })
    assert.ok(isProxied(pair), '远程电脑配对请求应直达宿主')
    assert.equal(pair.headers['access-control-allow-origin'], origin, '配对响应要回显 Origin')
    assert.equal(upstream.seen[pairMark]?.host, `127.0.0.1:${upstream.port}`, '配对转发的 Host 必须是本机上游')
    assert.equal(upstream.seen[pairMark]?.origin, origin, '跨源 Origin 原样保留，交给上游配对处理器处理')

    // 3. 已删除的旧入口与旧移动 API：一律匿名 404，不再转发、不露身份。
    for (const oldPath of [
      '/__lan_pair', '/api/mobile/v1/pair', '/__lan_logout',
      '/api/mobile/v1/status', '/api/mobile/v1/sessions', '/api/mobile/v1/connection-info',
      '/api/mobile/v1/mux', '/api/mobile/v1/preview',
    ]) {
      const res = await call(LAN_PORT, {
        method: oldPath.includes('pair') || oldPath === '/api/mobile/v1/connection-info' ? 'POST' : 'GET',
        path: oldPath,
        headers: { host: PHONE_LAN_HOST, 'content-type': 'application/json' }, body: '{}',
      })
      assert.ok(isAnonymousNotFound(res), `${oldPath} 已不再服务，应回匿名 404`)
      assert.ok(!isProxied(res), `${oldPath} 不得再被转发到上游`)
      assert.ok(!leaksIdentity(res), `${oldPath} 404 不得泄露产品/业务词`)
      assert.ok(!isHtml(res), `${oldPath} 不得返回 HTML`)
      assert.equal(res.headers['set-cookie'], undefined, `${oldPath} 不得下发 cookie`)
    }

    for (const probe of [
      { path: '/' },
      { path: '/', headers: { accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' } },
    ]) {
      const anon = await call(LAN_PORT, probe)
      assert.ok(isAnonymousNotFound(anon), '根路径必须回匿名 404')
      assert.ok(!isHtml(anon), '不得返回 HTML')
      assert.ok(!isProxied(anon), '不得被代理到宿主')
    }

    // 4. 旧设备凭据 / Bearer / dsh_lan cookie 不再被承认：统一匿名 404（不是 401 指纹）。
    const issued = credentials.issue(INSTANCE, { deviceId: 'lan-e2e-device' }, '', undefined,
      { permissions: permissionsForTier('full') })
    const credential = issued.credential
    for (const headers of [
      { host: PHONE_LAN_HOST, authorization: `Bearer ${credential}` },
      { host: PHONE_LAN_HOST, cookie: `dsh_lan=${credential}` },
      { host: PHONE_LAN_HOST, 'x-dsh-device-credential': credential },
      { host: PHONE_LAN_HOST, authorization: 'Bearer not-a-real-token' },
    ]) {
      const res = await call(LAN_PORT, { path: '/api/mobile/v1/status', headers })
      assert.ok(isAnonymousNotFound(res), '旧凭据出示方式不再被接受，应回匿名 404')
      assert.ok(!isProxied(res), '旧凭据不得再打通移动 API')
    }

    // 5. 全局 via/Host 改写工具仍按同一口径（远程电脑请求也依赖它）
    for (const [via, fallback] of [
      ['relay', '127.0.0.1:41001'],
      ['tunnel', '[::1]:41002'],
      ['mux', '127.0.0.1:41003'],
      ['preview-webapp', 'localhost:41004'],
    ]) {
      const forwarded = withViaHeader(
        { host: PHONE_LAN_HOST, 'X-Dsh-Via': ['lan', via] }, via, fallback,
      )
      assert.equal(forwarded.host, fallback, `${via} 的 Host 必须是本机上游`)
      assert.equal(forwarded['X-Dsh-Via'], undefined, `${via} 不得留下客户端的通道标记`)
      assert.equal(forwarded[VIA_HEADER], via, `${via} 的通道标记必须被覆盖写入`)
      const mixedCase = withViaHeader({ Host: PHONE_LAN_HOST }, via, fallback)
      assert.equal(mixedCase.host, fallback, `${via} 的大小写变体 Host 也必须被覆盖`)
      assert.equal(mixedCase.Host, undefined, `${via} 不得留下大小写变体的 Host`)
    }

    assert.equal(upstream.seen.length, 2, '只有 health 与远程电脑配对两条请求应到达上游')
    console.log('lan direct e2e tests passed')
  } finally {
    proxy.stop()
    await new Promise((resolve) => upstream.server.close(resolve))
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})().catch((error) => {
  console.error(error)
  process.exit(1)
})
