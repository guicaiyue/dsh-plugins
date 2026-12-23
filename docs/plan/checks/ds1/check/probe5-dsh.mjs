#!/usr/bin/env node
// DS1 检查 · 探测 5：隔离 DSH 实测（端口 13210，隔离目录 /home/xirizhi/work/tmp/2026-12-23/chk-ds1/iso/home）
// 只装 dsh-harness（+ 只读探针行），不装旧 dsh-plugin-updater；假 Release 本地 HTTP 服务。
// 验证：标签「插件更新」、页面渲染、plugin_updater 工具、state 路由 401→200、新 update 路由 401→200、
// 点一次「检查更新」出结果（本地假服务收到请求）、en 界面下的标签/文案、控制台 0 error。
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const ISO_ROOT = '/home/xirizhi/work/tmp/2026-12-23/chk-ds1/iso'
const ISO_HOME = path.join(ISO_ROOT, 'home')
const ISO_USER_HOME = path.join(ISO_ROOT, 'home-user')
const ISO_STAGE = path.join(ISO_ROOT, 'stage')
const PORT = 13210
const HOST = '127.0.0.1'
const DSH_BIN = '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const REPO_ROOT = process.env.DS1_REPO ?? '/home/xirizhi/work/worktrees/dsh-plugins/ds1'
const EVIDENCE = '/home/xirizhi/work/tmp/2026-12-23/chk-ds1/iso-evidence.txt'

// 无条件钉住隔离 DSH_HOME，并用子进程证明它真的传到了子进程。
process.env.DSH_HOME = ISO_HOME
process.env.HOME = ISO_USER_HOME
{
  const seen = spawnSync(process.execPath, ['-e', 'process.stdout.write(process.env.DSH_HOME ?? "")'], {
    env: { ...process.env, DSH_HOME: ISO_HOME },
    encoding: 'utf8',
  }).stdout
  if (seen !== ISO_HOME) throw new Error(`拒绝运行：子进程 DSH_HOME=[${seen}] 不是隔离目录 ${ISO_HOME}`)
  if (!ISO_HOME.startsWith('/home/xirizhi/work/tmp/2026-12-23/chk-ds1/')) {
    throw new Error(`拒绝运行：DSH_HOME 不是隔离目录：${ISO_HOME}`)
  }
}

const evidence = []
const record = (line) => {
  evidence.push(line)
  console.log(line)
}
const run = (cmd, args, { env = {}, timeout = 300_000 } = {}) => {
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

const requests = []
let mockPort = 0
async function startMock() {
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
        Object.assign(release('dsh-harness-v0.3.0', [['dsh-harness-0.3.0.tgz', 4096]]), { draft: true }),
        release('dsh-harness-v0.2.1-rc.1', [['dsh-harness-0.2.1-rc.1.tgz', 1024]]),
      ]
      response.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        etag: '"chk-ds1-mock"',
        'x-ratelimit-remaining': '9',
      })
      response.end(JSON.stringify(body))
      return
    }
    response.writeHead(404, { 'content-type': 'text/plain' })
    response.end('mock release server: not found')
  })
  await new Promise((resolve) => server.listen(0, HOST, resolve))
  mockPort = server.address().port
  return { origin: `http://${HOST}:${mockPort}`, close: () => new Promise((resolve) => server.close(resolve)) }
}

async function stageHarness() {
  const target = path.join(ISO_STAGE, 'dsh-harness')
  await rm(target, { recursive: true, force: true })
  await mkdir(target, { recursive: true })
  const pkg = path.join(REPO_ROOT, 'packages/dsh-harness')
  await cp(path.join(pkg, 'lib'), path.join(target, 'lib'), { recursive: true })
  await cp(path.join(pkg, 'dist'), path.join(target, 'dist'), { recursive: true })
  await cp(path.join(pkg, 'cordis.patch.yml'), path.join(target, 'cordis.patch.yml'))
  await cp(path.join(pkg, 'package.json'), path.join(target, 'package.json'))
  return target
}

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
    '# DS1 检查用只读探针行：只读 tools 名单，不改任何业务数据。\n- insert:\n    - id: ds1-probe\n      name: ds1-probe\n',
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
      if (!home.startsWith('/home/xirizhi/work/tmp/2026-12-23/chk-ds1/')) return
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
  await rm(ISO_ROOT, { recursive: true, force: true })
  for (const dir of [ISO_HOME, ISO_USER_HOME, ISO_STAGE]) await mkdir(dir, { recursive: true })
  run(process.execPath, [path.join(REPO_ROOT, 'tools/harness-manifest/build.mjs')], { cwd: REPO_ROOT })
  const harnessDir = await stageHarness()
  const probeDir = await stageProbe()
  const mock = await startMock()
  record(`假 Release 服务：${mock.origin}`)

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

  await writeFile(
    path.join(profileDir, 'cordis.patch.yml'),
    [
      '# DS1 检查：分发行只查本地假 Release 服务，不访问真 GitHub。',
      '- id: harness-distribution',
      '  name: dsh-harness/distribution',
      '  config:',
      `    apiBase: ${mock.origin}`,
      '    repo: guicaiyue/dsh-plugins',
      '    timeoutMs: 5000',
      '',
    ].join('\n'),
  )
  const dump = run(process.execPath, [DSH_BIN, '--profile', 'web', '--dump-config'], {
    env: { DSH_HOME: ISO_HOME, HOME: ISO_USER_HOME },
  })
  const dumpHasApiBase = dump.includes(mock.origin)
  record(`dump-config 里 apiBase=${mock.origin}：${dumpHasApiBase ? '有' : '没有'}`)
  if (!dumpHasApiBase) throw new Error('dump-config 里没有本地 apiBase，拒绝启动（防止连真 GitHub）')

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
    if (tokenUrl === null) throw new Error(`DSH 没打印带令牌的地址：\n${dshLog.slice(-2000)}`)
    record(`DSH 已启动：${tokenUrl.replace(/token=[A-Za-z0-9_-]+/, 'token=<redacted>')}`)

    // 探针：tools 名单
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
    record(`探针 tools.names=${JSON.stringify(probe?.names ?? null)}`)
    if (probe === null || !probe.names.includes('plugin_updater')) throw new Error('tools 名单里没有 plugin_updater')

    // 未认证：state 与 update 都应 401
    const unauthState = await fetch(`http://${HOST}:${PORT}/api/plugin-updater/state`)
    record(`未认证 GET /api/plugin-updater/state → HTTP ${unauthState.status}`)
    if (unauthState.status !== 401) throw new Error(`未认证 state 应为 401，实际 ${unauthState.status}`)
    const unauthUpdate = await fetch(`http://${HOST}:${PORT}/api/plugin-updater/update`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'dsh-harness' }),
    })
    record(`未认证 POST /api/plugin-updater/update → HTTP ${unauthUpdate.status}`)
    if (unauthUpdate.status !== 401) throw new Error(`未认证 update 应为 401，实际 ${unauthUpdate.status}`)

    // 匿名注册表
    const registry = await (await fetch(`http://${HOST}:${PORT}/api/harness/registry`)).json()
    const distribution = (registry.modules ?? []).find((module) => module.id === 'distribution')
    record(`注册表 distribution.pages=${JSON.stringify(distribution?.pages ?? null)} activeModules=${JSON.stringify(registry.activeModules ?? null)}`)
    if (!registry.activeModules?.includes('distribution')) throw new Error('注册表里 distribution 不活跃')
    if (!distribution?.pages?.some((page) => page.key === 'plugin-updater' && page.label === '插件更新' && page.order === 40)) {
      throw new Error('注册表里没有 plugin-updater 页面（key/标签/order）')
    }

    const { chromium } = await import(path.join(REPO_ROOT, 'node_modules/playwright/index.mjs'))
    browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome-stable', args: ['--no-sandbox'] })

    const openCockpit = async (context) => {
      const page = await context.newPage()
      const consoleErrors = []
      page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()) })
      page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`))
      await page.goto(tokenUrl, { waitUntil: 'domcontentloaded' })
      await page.waitForTimeout(3000)
      // 开屏/预览版说明弹窗：中英文按钮都试，最后按 Escape 兜底关掉遮罩
      for (const label of ['继续', '关闭', 'Continue', 'Close', 'Got it', 'OK', 'Skip', '跳过']) {
        const button = page.getByRole('dialog').getByRole('button', { name: label })
        if (await button.count() > 0) {
          try { await button.first().click({ timeout: 2000 }) } catch {}
          await page.waitForTimeout(800)
        }
      }
      if ((await page.locator('div[role="presentation"]').count()) > 0) {
        await page.keyboard.press('Escape').catch(() => {})
        await page.waitForTimeout(600)
      }
      const collection = page.locator('[data-dsh-leftpanel-collection]')
      await collection.waitFor({ state: 'visible', timeout: 30_000 })
      await collection.hover()
      const flyItem = page.locator('.lp-fly-item[data-id="cockpit"]')
      await flyItem.waitFor({ state: 'visible', timeout: 10_000 })
      await flyItem.click()
      await page.locator('.dwc-root').waitFor({ state: 'visible', timeout: 20_000 })
      return { page, consoleErrors }
    }

    // ── zh-CN：默认界面 ─────────────────────────────────────────────────────
    const zhCtx = await browser.newContext({ locale: 'zh-CN' })
    const { page, consoleErrors } = await openCockpit(zhCtx)
    const tabs = await page.locator('.dwc-tab').allInnerTexts()
    record(`[zh] 驾驶舱标签=${JSON.stringify(tabs)}`)
    if (!tabs.some((tab) => tab.includes('插件更新'))) throw new Error(`驾驶舱标签里没有「插件更新」：${JSON.stringify(tabs)}`)
    await page.locator('.dwc-tab', { hasText: '插件更新' }).click()
    await page.locator('.dsh-pu-cockpit').waitFor({ state: 'visible', timeout: 20_000 })
    await page.waitForTimeout(1200)
    const heading = await page.locator('.dsh-pu-title').innerText()
    const row = page.locator('.dsh-pu-item[data-plugin="dsh-harness"]')
    const rowStatus = await row.getAttribute('data-status')
    const rowText = (await row.innerText()).replace(/\s+/g, ' ')
    record(`[zh] 页面标题=${JSON.stringify(heading)}`)
    record(`[zh] 受管行 data-status=${JSON.stringify(rowStatus)} 文本=${JSON.stringify(rowText.slice(0, 200))}`)
    if (heading !== '插件更新') throw new Error(`页面标题不对：${heading}`)
    if (!rowText.includes('0.2.0')) throw new Error(`页面没显示假 Release 的最新版 0.2.0：${rowText}`)
    if (rowText.includes('读取更新状态失败')) throw new Error('页面显示读取状态失败')

    // 点一次「检查更新」：假 Release 服务应收到新请求，页面仍显示 0.2.0
    const before = requests.filter((line) => line.includes('/repos/guicaiyue/dsh-plugins/releases')).length
    const refreshButton = page.locator('[data-plugin-action="refresh"]')
    await refreshButton.click()
    await page.waitForTimeout(1500)
    const after = requests.filter((line) => line.includes('/repos/guicaiyue/dsh-plugins/releases')).length
    const afterText = (await row.innerText()).replace(/\s+/g, ' ')
    record(`[zh] 点「检查更新」后假服务 releases 请求数 ${before} → ${after}；受管行仍显示=${JSON.stringify(afterText.slice(0, 120))}`)
    if (after <= before) throw new Error('点「检查更新」后假 Release 服务没收到新请求')
    if (!afterText.includes('0.2.0')) throw new Error('点「检查更新」后最新版消失')

    // 认证后的 state / update 路由（同源 cookie）
    const statePayload = await page.evaluate(async () => {
      const response = await fetch('/api/plugin-updater/state?refresh=1', {
        cache: 'no-store', credentials: 'same-origin', headers: { accept: 'application/json' },
      })
      return { status: response.status, body: await response.json() }
    })
    record(`认证 GET /api/plugin-updater/state → HTTP ${statePayload.status} ok=${statePayload.body?.ok} packages=${statePayload.body?.value?.packages?.length} latest=${statePayload.body?.value?.packages?.[0]?.latest?.version}`)
    if (statePayload.status !== 200 || statePayload.body?.ok !== true) throw new Error('认证 state 不是 200/ok')
    if (statePayload.body.value.packages?.[0]?.latest?.version !== '0.2.0') throw new Error('state 没解析假 Release 的 0.2.0')

    const updatePayload = await page.evaluate(async () => {
      const response = await fetch('/api/plugin-updater/update', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'dsh-harness' }),
      })
      return { status: response.status, body: await response.json() }
    })
    record(`认证 POST /api/plugin-updater/update → HTTP ${updatePayload.status} ok=${updatePayload.body?.ok} results=${JSON.stringify(updatePayload.body?.value?.results)}`)
    if (updatePayload.status !== 200) throw new Error(`认证 update 应 200，实际 ${updatePayload.status}`)
    if (updatePayload.body?.value?.results?.[0]?.name !== 'dsh-harness') throw new Error('update 结果里没有 dsh-harness')
    // 隔离里是 link: 本地安装，更新应被拒绝（local path），不覆盖本地安装
    if (updatePayload.body.value.results[0].status !== 'failed' || !/local path/.test(updatePayload.body.value.results[0].error ?? '')) {
      throw new Error(`link 安装应被拒绝：${JSON.stringify(updatePayload.body.value.results[0])}`)
    }

    record(`[zh] console error 数=${consoleErrors.length}`)
    if (consoleErrors.length > 0) throw new Error(`zh 页面有 console error：${JSON.stringify(consoleErrors)}`)
    await zhCtx.close()

    // ── en-US：看 html lang 与页面文案（locale 缺口探测） ──────────────────
    const enCtx = await browser.newContext({ locale: 'en-US' })
    const en = await openCockpit(enCtx)
    const htmlLang = await en.page.evaluate(() => document.documentElement.lang)
    const enTabs = await en.page.locator('.dwc-tab').allInnerTexts()
    await en.page.locator('.dwc-tab', { hasText: /插件更新|Plugin updates/ }).first().click()
    await en.page.locator('.dsh-pu-cockpit').waitFor({ state: 'visible', timeout: 20_000 })
    await en.page.waitForTimeout(1200)
    const enHeading = await en.page.locator('.dsh-pu-title').innerText()
    const enRow = (await en.page.locator('.dsh-pu-item[data-plugin="dsh-harness"]').innerText()).replace(/\s+/g, ' ')
    record(`[en-US] html lang=${JSON.stringify(htmlLang)}`)
    record(`[en-US] 驾驶舱标签=${JSON.stringify(enTabs)}`)
    record(`[en-US] 页面标题=${JSON.stringify(enHeading)}`)
    record(`[en-US] 受管行文本=${JSON.stringify(enRow.slice(0, 240))}`)
    record(`[en-US] console error 数=${en.consoleErrors.length}`)
    await enCtx.close()

    record('隔离 DSH 实测：PASS')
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
})
