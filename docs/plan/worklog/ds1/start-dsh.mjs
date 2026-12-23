#!/usr/bin/env node
// DS1 隔离 DSH 实测：端口 13206、隔离目录 /home/xirizhi/work/tmp/2026-12-23/iso-ds1/home。
// 只装 dsh-harness（不装旧 dsh-plugin-updater），另装一个测试用探针行（写 tools 列表）。
// 验证：
//   1. /api/harness/registry（匿名）里 distribution 模块活跃、页面 key plugin-updater 在；
//   2. /api/plugin-updater/state：未认证 401、认证后 200 且 state 可用（假 Release 的 0.2.0 被识别）；
//   3. plugin_updater 工具在 DSH tools 服务里（探针行调用 ctx.tools.getAll）；
//   4. 浏览器打开驾驶舱「插件更新」页：来自模块清单、页面渲染、0 console error；
//   5. 清理：杀 DSH 与假 Release 服务、端口 13206 释放。
//
// 本脚本开头无条件把 DSH_HOME 钉到隔离目录并拒绝非隔离路径；不读 ~/.dsh、不访问真 GitHub。
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const ISO_ROOT = '/home/xirizhi/work/tmp/2026-12-23/iso-ds1'
const ISO_HOME = path.join(ISO_ROOT, 'home')
const ISO_USER_HOME = path.join(ISO_ROOT, 'home-user')
const ISO_STAGE = path.join(ISO_ROOT, 'stage')
const PORT = 13206
const HOST = '127.0.0.1'
const DSH_BIN = '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const REPO_ROOT = '/home/xirizhi/work/worktrees/dsh-plugins/ds1'
const EVIDENCE_DIR = path.join(REPO_ROOT, 'docs/plan/worklog/ds1/evidence')

// 无条件钉住隔离 DSH_HOME，并用子进程证明它真的传到了子进程。
process.env.DSH_HOME = ISO_HOME
process.env.HOME = ISO_USER_HOME
{
  const seen = spawnSync(process.execPath, ['-e', 'process.stdout.write(process.env.DSH_HOME ?? "")'], {
    env: { ...process.env, DSH_HOME: ISO_HOME },
    encoding: 'utf8',
  }).stdout
  if (seen !== ISO_HOME) throw new Error(`拒绝运行：子进程 DSH_HOME=[${seen}] 不是隔离目录 ${ISO_HOME}`)
  if (!ISO_HOME.startsWith('/home/xirizhi/work/tmp/2026-12-23/iso-ds1/')) {
    throw new Error(`拒绝运行：DSH_HOME 不是隔离目录：${ISO_HOME}`)
  }
}

const log = (...args) => console.log('[ds1]', ...args)
const evidence = []
const record = (line) => {
  evidence.push(line)
  console.log(line)
}

function run(cmd, args, { env = {}, timeout = 300_000 } = {}) {
  const result = spawnSync(cmd, args, {
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout,
    maxBuffer: 16 * 1024 * 1024,
  })
  if (result.status !== 0) {
    throw new Error(`命令失败（${result.status}）：${cmd} ${args.join(' ')}\n${result.stdout}\n${result.stderr}`)
  }
  return result.stdout
}

/** 假 GitHub Releases 服务：只提供 dsh-harness 的 Release 清单（不连真网）。 */
async function startMockRelease() {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', `http://${HOST}:${mockPort}`)
    requests.push(`${request.method} ${url.pathname}${url.search}`)
    if (url.pathname === '/repos/guicaiyue/dsh-plugins/releases') {
      const origin = `http://${HOST}:${mockPort}`
      const release = (tag, assets) => ({
        id: tag.length,
        tag_name: tag,
        draft: false,
        prerelease: false,
        html_url: `${origin}/releases/tag/${tag}`,
        published_at: '2026-12-23T00:00:00Z',
        assets: assets.map(([name, size]) => ({
          name,
          browser_download_url: `${origin}/releases/download/${tag}/${name}`,
          size,
          updated_at: '2026-12-23T00:00:00Z',
        })),
      })
      const body = [
        release('dsh-harness-v0.0.0', [['dsh-harness-0.0.0.tgz', 10]]),
        release('dsh-harness-v0.2.0', [['dsh-harness-0.2.0.tgz', 2048], ['dsh-harness.tgz', 2048]]),
        release('dsh-harness-v0.3.0', [['dsh-harness-0.3.0.tgz', 4096]]).draft = true,
        release('dsh-harness-v0.2.1-rc.1', [['dsh-harness-0.2.1-rc.1.tgz', 1024]]),
      ]
      response.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        etag: '"ds1-mock"',
        'x-ratelimit-remaining': '9',
      })
      response.end(JSON.stringify(body))
      return
    }
    response.writeHead(404, { 'content-type': 'text/plain' })
    response.end('mock release server: not found')
  })
  const requests = []
  let mockPort = 0
  await new Promise((resolve) => server.listen(0, HOST, resolve))
  mockPort = server.address().port
  return {
    port: mockPort,
    origin: `http://${HOST}:${mockPort}`,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

async function stageHarness() {
  const target = path.join(ISO_STAGE, 'dsh-harness')
  await rm(target, { recursive: true, force: true })
  await mkdir(target, { recursive: true })
  const pkg = path.join(REPO_ROOT, 'packages/dsh-harness')
  // 只拷旧 dsh-harness 运行时需要的东西：构建产物 + 清单 + package.json。
  await cp(path.join(pkg, 'lib'), path.join(target, 'lib'), { recursive: true })
  await cp(path.join(pkg, 'dist'), path.join(target, 'dist'), { recursive: true })
  await cp(path.join(pkg, 'cordis.patch.yml'), path.join(target, 'cordis.patch.yml'))
  await cp(path.join(pkg, 'package.json'), path.join(target, 'package.json'))
  return target
}

/** 探针插件：把 ctx.tools.getAll() 的名单写到隔离目录（证明 plugin_updater 注册进了 tools 服务）。 */
async function stageProbe() {
  const dir = path.join(ISO_STAGE, 'ds1-probe')
  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { recursive: true })
  await writeFile(
    path.join(dir, 'package.json'),
    `${JSON.stringify(
      {
        name: 'ds1-probe',
        version: '0.0.0',
        private: true,
        type: 'module',
        main: 'index.js',
        dsh: { bundle: { patch: './cordis.patch.yml' } },
        files: ['index.js', 'cordis.patch.yml', 'package.json'],
      },
      null,
      2,
    )}\n`,
  )
  await writeFile(
    path.join(dir, 'cordis.patch.yml'),
    '# DS1 隔离 DSH 实测的探针行：只读 tools 名单，不改任何业务数据。\n- insert:\n    - id: ds1-probe\n      name: ds1-probe\n',
  )
  await writeFile(
    path.join(dir, 'index.js'),
    `import fs from 'node:fs'
import path from 'node:path'

export const name = 'ds1-probe'
export const inject = []

export function apply(ctx) {
  const write = (payload) => {
    try {
      const home = process.env.DSH_HOME ?? ''
      if (!home.startsWith('/home/xirizhi/work/tmp/2026-12-23/iso-ds1/')) return
      fs.writeFileSync(path.join(home, 'probe-tools.json'), JSON.stringify(payload, null, 2))
    } catch {}
  }
  ctx.inject(['tools'], (scoped) => {
    const tools = scoped.tools
    const dump = () => {
      const out = { keys: Object.keys(tools ?? {}) }
      for (const call of [() => tools.getAll(undefined), () => tools.getAll({})]) {
        try {
          const list = call()
          if (Array.isArray(list)) {
            out.names = list.map((item) => item?.name ?? String(item)).sort()
            break
          }
        } catch (error) {
          out.error = String(error)
        }
      }
      write(out)
    }
    dump()
    const timer = setInterval(dump, 1500)
    const dispose = () => clearInterval(timer)
    if (typeof scoped.effect === 'function') scoped.effect(() => dispose, 'ds1-probe: tools dump')
    else if (typeof ctx.effect === 'function') ctx.effect(() => dispose, 'ds1-probe: tools dump')
  })
}
`,
  )
  return dir
}

async function main() {
  await mkdir(EVIDENCE_DIR, { recursive: true })
  await rm(ISO_ROOT, { recursive: true, force: true })
  for (const dir of [ISO_HOME, ISO_USER_HOME, ISO_STAGE]) await mkdir(dir, { recursive: true })
  // 构建 dsh-harness（工作树里，产物不入库）
  run(process.execPath, [path.join(REPO_ROOT, 'tools/harness-manifest/build.mjs')], { cwd: REPO_ROOT })
  const harnessDir = await stageHarness()
  const probeDir = await stageProbe()
  const mock = await startMockRelease()
  log(`假 Release 服务：${mock.origin}`)

  // 只装 dsh-harness 与探针（不装旧 dsh-plugin-updater）
  for (const dir of [harnessDir, probeDir]) {
    run(process.execPath, [DSH_BIN, 'plugin', '--profile', 'web', 'add', dir], {
      env: { DSH_HOME: ISO_HOME, HOME: ISO_USER_HOME },
    })
  }
  const profileDir = path.join(ISO_HOME, 'profiles', 'web')
  const profile = JSON.parse(await readFile(path.join(profileDir, 'package.json'), 'utf8'))
  const bundles = profile?.dsh?.profile?.bundles ?? []
  record(`profile bundles=${JSON.stringify(bundles)}`)
  if (bundles.includes('@xirizhi/dsh-plugin-updater')) throw new Error('隔离 profile 不该装旧 dsh-plugin-updater')
  if (!bundles.includes('dsh-harness')) throw new Error('dsh-harness 没进 profile bundles')

  // 用户层补丁：把分发行的 apiBase 指到本地假 Release 服务（不连真 GitHub）
  await writeFile(
    path.join(profileDir, 'cordis.patch.yml'),
    [
      '# DS1 隔离实测：分发行只查本地假 Release 服务，不访问真 GitHub。',
      '- id: harness-distribution',
      '  name: dsh-harness/distribution',
      '  config:',
      `    apiBase: ${mock.origin}`,
      '    repo: guicaiyue/dsh-plugins',
      '    timeoutMs: 5000',
      '',
    ].join('\n'),
  )

  // 起之前先确认合并配置里 apiBase 生效（不靠猜）
  const dump = run(process.execPath, [DSH_BIN, '--profile', 'web', '--dump-config'], {
    env: { DSH_HOME: ISO_HOME, HOME: ISO_USER_HOME },
  })
  const dumpHasApiBase = dump.includes(mock.origin)
  record(`dump-config 里 apiBase=${mock.origin}：${dumpHasApiBase ? '有' : '没有'}`)
  if (!dumpHasApiBase) throw new Error('dump-config 里没有本地 apiBase，拒绝启动（防止连真 GitHub）')

  // 起 DSH
  const logPath = path.join(EVIDENCE_DIR, 'dsh-web.log')
  const child = spawn(
    process.execPath,
    [DSH_BIN, 'web', '--no-open', '--host', HOST, '--port', String(PORT), '--trusted-host', `${HOST}:${PORT}`],
    {
      env: { ...process.env, DSH_HOME: ISO_HOME, HOME: ISO_USER_HOME },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    },
  )
  let dshLog = ''
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', (chunk) => { dshLog += chunk })
  child.stderr.on('data', (chunk) => { dshLog += chunk })
  const cleanup = async () => {
    try { process.kill(-child.pid, 'SIGTERM') } catch {}
    await delay(800)
    try { process.kill(-child.pid, 'SIGKILL') } catch {}
    await mock.close()
    await writeFile(logPath, dshLog, 'utf8')
  }

  try {
    let tokenUrl = null
    for (let i = 0; i < 180; i += 1) {
      const match = /dsh web: (http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_-]+)/.exec(dshLog)
      if (match !== null) { tokenUrl = match[1]; break }
      if (child.exitCode !== null) break
      await delay(500)
    }
    if (tokenUrl === null) throw new Error(`DSH 没打印带令牌的地址：\n${dshLog.slice(-2000)}`)
    record(`DSH 已启动：${tokenUrl.replace(/token=[A-Za-z0-9_-]+/, 'token=<redacted>')}`)

    // 等探针写出 tools 名单
    const probeFile = path.join(ISO_HOME, 'probe-tools.json')
    let probe = null
    for (let i = 0; i < 40; i += 1) {
      if (existsSync(probeFile)) {
        try {
          const parsed = JSON.parse(await readFile(probeFile, 'utf8'))
          if (Array.isArray(parsed.names)) { probe = parsed; break }
        } catch {}
      }
      await delay(500)
    }
    record(`探针 tools.keys=${JSON.stringify(probe?.keys ?? null)}`)
    record(`探针 tools.names=${JSON.stringify(probe?.names ?? null)}`)
    if (probe === null || !probableTool(probe)) throw new Error(`tools 名单里没有 plugin_updater：${JSON.stringify(probe)}`)
    record('tools 名单包含 plugin_updater：是')

    // 未认证请求 401
    const unauth = await fetch(`http://${HOST}:${PORT}/api/plugin-updater/state`)
    record(`未认证 GET /api/plugin-updater/state → HTTP ${unauth.status}`)
    if (unauth.status !== 401) throw new Error(`未认证应为 401，实际 ${unauth.status}`)

    // 匿名注册表路由：distribution 模块活跃、页面 key plugin-updater 在
    const registryResponse = await fetch(`http://${HOST}:${PORT}/api/harness/registry`)
    const registry = await registryResponse.json()
    const distribution = (registry.modules ?? []).find((module) => module.id === 'distribution')
    record(`注册表 distribution=${JSON.stringify(distribution?.pages ?? null)} activeModules=${JSON.stringify(registry.activeModules ?? null)}`)
    if (!Array.isArray(registry.activeModules) || !registry.activeModules.includes('distribution')) {
      throw new Error('注册表里 distribution 模块不活跃')
    }
    if (!distribution?.pages?.some((page) => page.key === 'plugin-updater' && page.label === '插件更新' && page.order === 40)) {
      throw new Error('注册表里没有 plugin-updater 页面（key/标签/order）')
    }

    // 浏览器实测（playwright + 本机 Chrome）
    const { chromium } = await import(path.join(REPO_ROOT, 'node_modules/playwright/index.mjs'))
    const browser = await chromium.launch({
      executablePath: '/usr/bin/google-chrome-stable',
      args: ['--no-sandbox'],
    })
    const context = await browser.newContext({ locale: 'zh-CN' })
    const page = await context.newPage()
    const consoleErrors = []
    page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()) })
    page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`))
    try {
      await page.goto(tokenUrl, { waitUntil: 'domcontentloaded' })
      await page.waitForTimeout(3000)
      // 开屏弹窗（预览版说明 → 继续；开始使用 → 关闭）
      for (const label of ['继续', '关闭']) {
        const button = page.getByRole('dialog').getByRole('button', { name: label })
        if (await button.count() > 0) {
          try { await button.first().click({ timeout: 2000 }) } catch {}
          await page.waitForTimeout(800)
        }
      }
      // 打开驾驶舱：左栏「集合」行 hover → 浮层 cockpit → 驾驶舱
      const collection = page.locator('[data-dsh-leftpanel-collection]')
      await collection.waitFor({ state: 'visible', timeout: 30_000 })
      await collection.hover()
      const flyItem = page.locator('.lp-fly-item[data-id="cockpit"]')
      await flyItem.waitFor({ state: 'visible', timeout: 10_000 })
      await flyItem.click()
      await page.locator('.dwc-root').waitFor({ state: 'visible', timeout: 20_000 })
      const tabs = await page.locator('.dwc-tab').allInnerTexts()
      record(`驾驶舱标签=${JSON.stringify(tabs)}`)
      if (!tabs.some((tab) => tab.includes('插件更新'))) throw new Error(`驾驶舱标签里没有「插件更新」：${JSON.stringify(tabs)}`)
      await page.locator('.dwc-tab', { hasText: '插件更新' }).click()
      await page.locator('.dsh-pu-cockpit').waitFor({ state: 'visible', timeout: 20_000 })
      await page.waitForTimeout(1500)
      const heading = await page.locator('.dsh-pu-title').innerText()
      const row = page.locator('.dsh-pu-item[data-plugin="dsh-harness"]')
      const rowStatus = await row.getAttribute('data-status')
      const rowText = await row.innerText()
      const pageText = await page.locator('.dsh-pu').innerText()
      record(`页面标题=${JSON.stringify(heading)}`)
      record(`受管行 data-status=${JSON.stringify(rowStatus)}`)
      record(`受管行文本=${JSON.stringify(rowText.replace(/\s+/g, ' '))}`)
      record(`页面文本摘要=${JSON.stringify(pageText.replace(/\s+/g, ' ').slice(0, 220))}`)
      if (heading !== '插件更新') throw new Error(`页面标题不对：${heading}`)
      if (!rowText.includes('0.2.0')) throw new Error(`页面没显示假 Release 的最新版 0.2.0：${rowText}`)
      if (rowText.includes('读取更新状态失败')) throw new Error('页面显示读取状态失败')

      // 认证后的 state 路由（同源 cookie）
      const statePayload = await page.evaluate(async () => {
        const response = await fetch('/api/plugin-updater/state?refresh=1', {
          cache: 'no-store',
          credentials: 'same-origin',
          headers: { accept: 'application/json' },
        })
        return { status: response.status, body: await response.json() }
      })
      record(`认证 GET /api/plugin-updater/state → HTTP ${statePayload.status} ok=${statePayload.body?.ok} packages=${statePayload.body?.value?.packages?.length}`)
      const state = statePayload.body?.value
      if (state?.ok !== undefined || statePayload.body?.ok !== true) throw new Error('state 路由返回不 ok')
      if (state.packages?.length !== 1 || state.packages[0].name !== 'dsh-harness') {
        throw new Error(`state.packages 不对：${JSON.stringify(state.packages)}`)
      }
      if (state.packages[0].latest?.version !== '0.2.0') {
        throw new Error(`state 没解析假 Release 的 0.2.0：${JSON.stringify(state.packages[0].latest)}`)
      }
      if (state.manager?.available !== true) throw new Error('state.manager 不可用')
      record(`state.packages[0]=${JSON.stringify({
        dir: state.packages[0].dir,
        installedVersion: state.packages[0].installedVersion,
        status: state.packages[0].status,
        action: state.packages[0].action,
        latest: state.packages[0].latest?.version,
        assetName: state.packages[0].latest?.assetName,
      })}`)
      record(`假 Release 服务收到的请求=${JSON.stringify(mock.requests)}`)
      if (!mock.requests.some((line) => line.includes('/repos/guicaiyue/dsh-plugins/releases'))) {
        throw new Error('本地假 Release 服务没收到 releases 请求（apiBase 没生效？）')
      }
      record(`console error 数=${consoleErrors.length}`)
      if (consoleErrors.length > 0) throw new Error(`页面有 console error：${JSON.stringify(consoleErrors)}`)
    } finally {
      await browser.close()
    }
    record('隔离 DSH 实测：PASS')
  } finally {
    await cleanup()
  }
  const portCheck = spawnSync('bash', ['-c', `ss -ltnp 2>/dev/null | grep ':${PORT} ' || true`], { encoding: 'utf8' })
  record(`清理后端口 ${PORT} 监听：${portCheck.stdout.trim() === '' ? '空' : portCheck.stdout.trim()}`)
  await writeFile(path.join(EVIDENCE_DIR, 'isolated-dsh.txt'), `${evidence.join('\n')}\n`)
}

function probableTool(probe) {
  return Array.isArray(probe.names) && probe.names.includes('plugin_updater')
}

main().catch(async (error) => {
  console.error('[ds1] 失败：', error)
  process.exitCode = 1
})
