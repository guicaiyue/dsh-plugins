#!/usr/bin/env node
/**
 * K13 · 本地假 Vaultwarden（外部服务的测试替身，只在隔离环境里用）。
 *
 * 为什么需要它：凭证门面行 `harness-credentials`（`dsh-harness/credentials`，模块
 * `modules/credentials`）可以切到 **vaultwarden 后端**——私有 Vaultwarden 账号，凭据三字段
 * `serverUrl/account/password` 缺一不可；门面行的默认后端是 `local`，隔离 profile 的用户层
 * 补丁里要显式写 `backend: vaultwarden` 才会切过去（这就是「Vaultwarden 默认关」的口径）。
 * 另外 DSH 启动早期就要用 credentials 生成 browser-session 令牌（authentication-token 行），
 * 没有可达的 Vaultwarden 时 DSH 不会打印带 `?token=` 的地址。要让「凭证库」页面真的出现、
 * 并显示「已连接」，隔离 profile 里必须有一个能登录、能同步的 Vaultwarden。
 *
 * 做法（不碰真实账号、不联网）：
 *   - 直接复用模块自带的 `modules/credentials/test/mock-vault.mjs`（纯 HTTP，随机 loopback 端口，
 *     假账号 tester@example.com / test-master-password）；
 *   - 前面套一层本机 HTTPS 反向代理（自签证书，openssl 现场生成，放在隔离目录），
 *     因为后端的 `normalizeServerUrl` 只接受 `https://`；
 *   - DSH 进程用 `NODE_EXTRA_CA_CERTS=<自签证书>` 信任它（不开 NODE_TLS_REJECT_UNAUTHORIZED）。
 *
 * 这是 M1-RULES 允许替换的「外部进程」：被换掉的只有 Vaultwarden 服务本身，
 * 模块的 Host/Client 代码、DSH、浏览器全部是真的。详见 docs/plan/worklog/cr2/k13.md。
 *
 * 用法（由 start-dsh.mjs 调起，也可手工跑）：
 *   node mock-vaultwarden.mjs --mock-module <工作树>/modules/credentials/test/mock-vault.mjs \
 *     --cert-dir <隔离目录>/certs
 * 就绪后 stdout 打一行：MOCK_READY {"url":"https://127.0.0.1:<port>","account":...,"password":...,"certPath":...}
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { createServer as createHttpsServer } from 'node:https'
import { request as httpRequest } from 'node:http'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const ACCOUNT = 'tester@example.com'
const PASSWORD = 'test-master-password'

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (!arg.startsWith('--')) throw new Error(`unexpected argument: ${arg}`)
    const key = arg.slice(2)
    const value = argv[i + 1]
    if (value === undefined || value.startsWith('--')) throw new Error(`missing value for ${arg}`)
    out[key] = value
    i += 1
  }
  return out
}

function ensureCert(certDir) {
  const keyPath = path.join(certDir, 'mock-key.pem')
  const certPath = path.join(certDir, 'mock-cert.pem')
  if (existsSync(keyPath) && existsSync(certPath)) return { keyPath, certPath }
  const result = spawnSync(
    'openssl',
    [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
      '-keyout', keyPath, '-out', certPath,
      '-subj', '/CN=127.0.0.1',
      '-addext', 'subjectAltName=IP:127.0.0.1',
      '-days', '1',
    ],
    { encoding: 'utf8' },
  )
  if (result.error || result.status !== 0) {
    throw new Error(`openssl 生成自签证书失败（退出码 ${result.status}）：${result.stderr || result.error?.message}`)
  }
  return { keyPath, certPath }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const mockModule = args['mock-module']
  const certDir = args['cert-dir']
  if (!mockModule || !certDir) throw new Error('usage: mock-vaultwarden.mjs --mock-module <mock-vault.mjs> --cert-dir <dir>')
  if (!existsSync(mockModule)) throw new Error(`mock module not found: ${mockModule}`)

  await mkdir(certDir, { recursive: true })
  const { keyPath, certPath } = ensureCert(certDir)

  const { createMockVault } = await import(pathToFileURL(mockModule).href)
  const mock = await createMockVault({ account: ACCOUNT, password: PASSWORD })
  const upstream = new URL(mock.url)

  const [key, cert] = await Promise.all([readFile(keyPath), readFile(certPath)])
  const server = createHttpsServer({ key, cert }, (req, res) => {
    const proxy = httpRequest(
      { hostname: upstream.hostname, port: upstream.port, path: req.url, method: req.method, headers: req.headers },
      (up) => {
        res.writeHead(up.statusCode ?? 502, up.headers)
        up.pipe(res)
      },
    )
    proxy.on('error', () => {
      res.writeHead(502, { 'content-type': 'text/plain' })
      res.end('mock-vaultwarden proxy error')
    })
    req.pipe(proxy)
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const port = server.address().port
  const url = `https://127.0.0.1:${port}`
  process.stdout.write(`MOCK_READY ${JSON.stringify({ url, account: ACCOUNT, password: PASSWORD, certPath, upstream: mock.url })}\n`)

  const shutdown = async () => {
    server.close()
    await mock.close().catch(() => {})
    process.exit(0)
  }
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
  // 保持进程存活（stdout 已就绪，父进程按行读取）。
  setInterval(() => {}, 1 << 30)
}

main().catch((error) => {
  process.stderr.write(`mock-vaultwarden failed: ${error?.stack ?? error}\n`)
  process.exit(1)
})
