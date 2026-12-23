#!/usr/bin/env node
// DS1 检查 · 探测 7：真 DSH 的更新动作（不是假 pluginManager）
// 在隔离 DSH 里把 dsh-harness 从本地假 Release 的 tarball URL 安装（profile 依赖是 URL），
// 再通过新增的 POST /api/plugin-updater/update 让真 pluginManager.installBundle 把它升到 0.2.0。
// 验证：state 认出来源 release、可更新；update 路由 200 updated；state 随后 current。
// 端口 13210、隔离目录 /home/xirizhi/work/tmp/2026-12-23/chk-ds1/iso-real/home；不连真网。
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { execFileSync } from 'node:child_process'

const ISO_ROOT = '/home/xirizhi/work/tmp/2026-12-23/chk-ds1/iso-real'
const ISO_HOME = path.join(ISO_ROOT, 'home')
const ISO_USER_HOME = path.join(ISO_ROOT, 'home-user')
const ISO_STAGE = path.join(ISO_ROOT, 'stage')
const PORT = 13210
const HOST = '127.0.0.1'
const DSH_BIN = '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const REPO_ROOT = process.env.DS1_REPO ?? '/home/xirizhi/work/worktrees/dsh-plugins/ds1'
const EVIDENCE = '/home/xirizhi/work/tmp/2026-12-23/chk-ds1/real-update-evidence.txt'

process.env.DSH_HOME = ISO_HOME
process.env.HOME = ISO_USER_HOME
{
  const seen = spawnSync(process.execPath, ['-e', 'process.stdout.write(process.env.DSH_HOME ?? "")'], {
    env: { ...process.env, DSH_HOME: ISO_HOME },
    encoding: 'utf8',
  }).stdout
  if (seen !== ISO_HOME) throw new Error(`拒绝运行：子进程 DSH_HOME=[${seen}] 不是隔离目录 ${ISO_HOME}`)
  if (!ISO_HOME.startsWith('/home/xirizhi/work/tmp/2026-12-23/chk-ds1/')) throw new Error(`拒绝运行：非隔离 ${ISO_HOME}`)
}

const evidence = []
const record = (line) => {
  evidence.push(line)
  console.log(line)
}
const run = (cmd, args, { env = {}, timeout = 300_000 } = {}) => {
  const result = spawnSync(cmd, args, { env: { ...process.env, ...env }, encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(`命令失败（${result.status}）：${cmd} ${args.join(' ')}\n${result.stdout}\n${result.stderr}`)
  return result.stdout
}
/** 异步版：不能阻塞事件循环（同一进程里的假 Release 服务要在 pnpm 下载时能应答）。 */
const runAsync = (cmd, args, { env = {}, timeout = 300_000 } = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { out += chunk })
    child.stderr.on('data', (chunk) => { err += chunk })
    const timer = setTimeout(() => { try { child.kill('SIGKILL') } catch {} }, timeout)
    child.on('error', reject)
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve(out)
      else reject(new Error(`命令失败（${code}）：${cmd} ${args.join(' ')}\n${out}\n${err}`))
    })
  })

/** 用 dsh-harness 构建产物打一个可安装的 tarball（package.json version 换成给定版本）。 */
async function packHarness(version, outFile) {
  const dir = path.join(ISO_STAGE, `pkg-${version}`)
  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { recursive: true })
  const pkgDir = path.join(REPO_ROOT, 'packages/dsh-harness')
  await cp(path.join(pkgDir, 'lib'), path.join(dir, 'lib'), { recursive: true })
  await cp(path.join(pkgDir, 'dist'), path.join(dir, 'dist'), { recursive: true })
  await cp(path.join(pkgDir, 'cordis.patch.yml'), path.join(dir, 'cordis.patch.yml'))
  const manifest = JSON.parse(await readFile(path.join(pkgDir, 'package.json'), 'utf8'))
  manifest.version = version
  await writeFile(path.join(dir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  await writeFile(path.join(dir, 'README.md'), '# dsh-harness\n')
  await mkdir(ISO_STAGE, { recursive: true })
  // 用系统 tar 打 npm 兼容 tarball（顶层 package/）
  await rm(outFile, { force: true })
  execFileSync('tar', ['-czf', outFile, '-C', path.dirname(dir), path.basename(dir)], { stdio: 'ignore' })
  // npm 风格要求包在 package/ 下；dsh 的 pnpm add 接受普通目录顶层 tarball？这里用 package 名目录不行，
  // 所以重新打：把目录内容放到 package/ 下。
  const stage2 = path.join(ISO_STAGE, `pack-${version}`)
  await rm(stage2, { recursive: true, force: true })
  await mkdir(path.join(stage2, 'package'), { recursive: true })
  for (const item of ['lib', 'dist', 'cordis.patch.yml', 'package.json', 'README.md']) {
    await cp(path.join(dir, item), path.join(stage2, 'package', item), { recursive: true })
  }
  await rm(outFile, { force: true })
  execFileSync('tar', ['-czf', outFile, '-C', stage2, 'package'], { stdio: 'ignore' })
  return outFile
}

const requests = []
let mockPort = 0
let tarballs = {}
async function startMock() {
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', `http://${HOST}:${mockPort}`)
    requests.push(`${request.method} ${url.pathname}${url.search}`)
    if (url.pathname === '/repos/guicaiyue/dsh-plugins/releases') {
      const origin = `http://${HOST}:${mockPort}`
      const release = (version, draft = false) => ({
        id: version.length,
        tag_name: `dsh-harness-v${version}`,
        draft,
        prerelease: false,
        html_url: `${origin}/releases/tag/dsh-harness-v${version}`,
        published_at: '2026-12-23T00:00:00Z',
        assets: [
          {
            name: `dsh-harness-${version}.tgz`,
            browser_download_url: `${origin}/releases/download/dsh-harness-v${version}/dsh-harness-${version}.tgz`,
            size: 1024,
            updated_at: '2026-12-23T00:00:00Z',
          },
        ],
      })
      const body = [release('0.1.0'), release('0.2.0'), release('0.3.0', true)]
      response.writeHead(200, { 'content-type': 'application/json; charset=utf-8', etag: '"chk-real"', 'x-ratelimit-remaining': '5' })
      response.end(JSON.stringify(body))
      return
    }
    const match = /^\/releases\/download\/dsh-harness-v([0-9.]+)\/dsh-harness-([0-9.]+)\.tgz$/.exec(url.pathname)
    if (match !== null && tarballs[match[2]] !== undefined) {
      const bytes = await readFile(tarballs[match[2]])
      response.writeHead(200, { 'content-type': 'application/gzip', 'content-length': bytes.length })
      response.end(bytes)
      return
    }
    response.writeHead(404, { 'content-type': 'text/plain' })
    response.end('not found')
  })
  await new Promise((resolve) => server.listen(0, HOST, resolve))
  mockPort = server.address().port
  return { origin: `http://${HOST}:${mockPort}`, close: () => new Promise((resolve) => server.close(resolve)) }
}

async function main() {
  await rm(ISO_ROOT, { recursive: true, force: true })
  for (const dir of [ISO_HOME, ISO_USER_HOME, ISO_STAGE]) await mkdir(dir, { recursive: true })
  run(process.execPath, [path.join(REPO_ROOT, 'tools/harness-manifest/build.mjs')], { cwd: REPO_ROOT })
  tarballs = {
    '0.1.0': await packHarness('0.1.0', path.join(ISO_STAGE, 'dsh-harness-0.1.0.tgz')),
    '0.2.0': await packHarness('0.2.0', path.join(ISO_STAGE, 'dsh-harness-0.2.0.tgz')),
  }
  const mock = await startMock()
  record(`假 Release 服务：${mock.origin}`)
  const installUrl = `${mock.origin}/releases/download/dsh-harness-v0.1.0/dsh-harness-0.1.0.tgz`
  record(`从本地假 Release 安装 0.1.0：dsh plugin add ${installUrl}`)
  const addOut = await runAsync(process.execPath, [DSH_BIN, 'plugin', '--profile', 'web', 'add', installUrl], {
    env: { DSH_HOME: ISO_HOME, HOME: ISO_USER_HOME },
  })
  record(`plugin add 输出尾行：${addOut.trim().split('\n').slice(-2).join(' | ')}`)

  const profileDir = path.join(ISO_HOME, 'profiles', 'web')
  const profile = JSON.parse(await readFile(path.join(profileDir, 'package.json'), 'utf8'))
  record(`profile dependencies=${JSON.stringify(profile.dependencies ?? null)}`)
  record(`profile bundles=${JSON.stringify(profile?.dsh?.profile?.bundles ?? null)}`)

  await writeFile(
    path.join(profileDir, 'cordis.patch.yml'),
    [
      '# DS1 检查：分发行只查本地假 Release 服务。',
      '- id: harness-distribution',
      '  name: dsh-harness/distribution',
      '  config:',
      `    apiBase: ${mock.origin}`,
      '    repo: guicaiyue/dsh-plugins',
      '    timeoutMs: 5000',
      '',
    ].join('\n'),
  )
  const dump = run(process.execPath, [DSH_BIN, '--profile', 'web', '--dump-config'], { env: { DSH_HOME: ISO_HOME, HOME: ISO_USER_HOME } })
  if (!dump.includes(mock.origin)) throw new Error('dump-config 里没有本地 apiBase，拒绝启动')
  record('dump-config 里 apiBase：有')

  const child = spawn(process.execPath, [DSH_BIN, 'web', '--no-open', '--host', HOST, '--port', String(PORT), '--trusted-host', `${HOST}:${PORT}`], {
    env: { ...process.env, DSH_HOME: ISO_HOME, HOME: ISO_USER_HOME },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  })
  let dshLog = ''
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', (chunk) => { dshLog += chunk })
  child.stderr.on('data', (chunk) => { dshLog += chunk })
  let browser
  const cleanup = async () => {
    try { await browser?.close() } catch {}
    try { process.kill(-child.pid, 'SIGTERM') } catch {}
    await delay(800)
    try { process.kill(-child.pid, 'SIGKILL') } catch {}
    await mock.close()
  }
  try {
    let tokenUrl = null
    for (let i = 0; i < 180; i += 1) {
      const match = /dsh web: (http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_-]+)/.exec(dshLog)
      if (match !== null) { tokenUrl = match[1]; break }
      if (child.exitCode !== null) break
      await delay(500)
    }
    if (tokenUrl === null) throw new Error(`DSH 没起来：\n${dshLog.slice(-2000)}`)
    record(`DSH 已启动：${tokenUrl.replace(/token=[A-Za-z0-9_-]+/, 'token=<redacted>')}`)

    const { chromium } = await import(path.join(REPO_ROOT, 'node_modules/playwright/index.mjs'))
    browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome-stable', args: ['--no-sandbox'] })
    const context = await browser.newContext({ locale: 'zh-CN' })
    const page = await context.newPage()
    const consoleErrors = []
    page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()) })
    page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`))
    await page.goto(tokenUrl, { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(3000)
    for (const label of ['继续', '关闭', 'Continue', 'Close']) {
      const button = page.getByRole('dialog').getByRole('button', { name: label })
      if (await button.count() > 0) {
        try { await button.first().click({ timeout: 2000 }) } catch {}
        await page.waitForTimeout(600)
      }
    }

    const state1 = await page.evaluate(async () => {
      const response = await fetch('/api/plugin-updater/state?refresh=1', { cache: 'no-store', credentials: 'same-origin', headers: { accept: 'application/json' } })
      return { status: response.status, body: await response.json() }
    })
    const p1 = state1.body?.value?.packages?.[0]
    record(`更新前 state：HTTP ${state1.status} installed=${p1?.installedVersion} latest=${p1?.latest?.version} status=${p1?.status} action=${p1?.action} sourceKind=${p1?.sourceKind} source=${String(p1?.source).slice(0, 90)}`)
    if (p1?.status !== 'update' || p1?.action !== 'update') throw new Error(`更新前状态不对：${JSON.stringify(p1)}`)

    const update = await page.evaluate(async () => {
      const response = await fetch('/api/plugin-updater/update', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'dsh-harness', refresh: true }),
      })
      return { status: response.status, body: await response.json() }
    })
    record(`POST /api/plugin-updater/update → HTTP ${update.status} ok=${update.body?.ok} results=${JSON.stringify(update.body?.value?.results)}`)
    if (update.status !== 200) throw new Error(`update HTTP ${update.status}`)
    if (update.body?.ok !== true || update.body?.value?.results?.[0]?.status !== 'updated') {
      throw new Error(`真 DSH 更新没成功：${JSON.stringify(update.body)}`)
    }
    await page.waitForTimeout(2500)
    const state2 = await page.evaluate(async () => {
      const response = await fetch('/api/plugin-updater/state?refresh=1', { cache: 'no-store', credentials: 'same-origin', headers: { accept: 'application/json' } })
      return { status: response.status, body: await response.json() }
    })
    const p2 = state2.body?.value?.packages?.[0]
    record(`更新后 state：HTTP ${state2.status} installed=${p2?.installedVersion} latest=${p2?.latest?.version} status=${p2?.status} action=${p2?.action} source=${String(p2?.source).slice(0, 90)}`)
    if (p2?.installedVersion !== '0.2.0') throw new Error(`更新后版本没变：${JSON.stringify(p2)}`)
    const profile2 = JSON.parse(await readFile(path.join(profileDir, 'package.json'), 'utf8'))
    record(`更新后 profile dependencies=${JSON.stringify(profile2.dependencies ?? null)}`)
    record(`console error 数=${consoleErrors.length}`)
    record(`假 Release 服务收到请求=${JSON.stringify(requests)}`)
    if (consoleErrors.length > 0) throw new Error(`console error: ${JSON.stringify(consoleErrors)}`)
    record('真 DSH 更新动作：PASS')
  } finally {
    await cleanup()
  }
  const portCheck = spawnSync('bash', ['-c', `ss -ltnp 2>/dev/null | grep ':${PORT} ' || true`], { encoding: 'utf8' })
  record(`清理后端口 ${PORT} 监听：${portCheck.stdout.trim() === '' ? '空' : portCheck.stdout.trim()}`)
  await writeFile(EVIDENCE, `${evidence.join('\n')}\n`)
}

main().catch(async (error) => {
  console.error('[chk-ds1] 失败：', error)
  try { await writeFile(EVIDENCE, `${evidence.join('\n')}\nERROR: ${String(error)}\n`) } catch {}
  process.exitCode = 1
  // 出错时也要退出（假服务可能还挂着）；正常路径已在 cleanup 里关掉。
  setTimeout(() => process.exit(1), 200)
})
