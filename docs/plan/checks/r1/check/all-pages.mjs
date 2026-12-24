// 独立探测：把 tarball 装好的隔离 profile（默认 $CHK_BASE/iso）起在 CHK_PORT（默认 13236），
// 逐个点开驾驶舱 12 页。
// 隔离：脚本开头无条件把 DSH_HOME / HOME 钉到隔离根下，并拒绝非隔离根。
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const CHECK_DIR = path.dirname(fileURLToPath(import.meta.url))
const WT = path.resolve(CHECK_DIR, '../../../../..')
const BASE = process.env.CHK_BASE ?? '/home/xirizhi/work/tmp/2026-12-23/chk-r1'
const ISO_ROOT = process.env.CHK_ISO_ROOT ?? path.join(BASE, 'iso')
const ISO_HOME = path.join(ISO_ROOT, 'home')
const ISO_USER_HOME = path.join(ISO_ROOT, 'user-home')
const DSH_BIN = process.env.DSH_BIN ?? '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const PORT = Number(process.env.CHK_PORT ?? '13236')
const PROFILE_PATCH = path.join(ISO_HOME, 'profiles', 'web', 'cordis.patch.yml')

const { chromium } = await import(pathToFileURL(path.join(WT, 'node_modules/playwright/index.mjs')).href)
const { PAGE_CATALOG } = await import(pathToFileURL(path.join(WT, 'packages/dsh-harness/tests/pages/page-catalog.mjs')).href)
const { loadManifestsStrict } = await import(pathToFileURL(path.join(WT, 'tools/harness-manifest/lib.mjs')).href)

if (!ISO_ROOT.startsWith('/home/xirizhi/work/tmp/2026-12-23/chk-r1/')) {
  console.error(`REFUSE: 非隔离根 ${ISO_ROOT}`)
  process.exit(2)
}
process.env.DSH_HOME = ISO_HOME
process.env.HOME = ISO_USER_HOME
if (process.env.DSH_HOME !== ISO_HOME) { console.error('REFUSE DSH_HOME'); process.exit(2) }

// updater 的 apiBase 钉到本地关闭端口：不连真 GitHub
fs.writeFileSync(PROFILE_PATCH, '- id: harness-distribution\n  name: dsh-harness/distribution\n  config:\n    apiBase: http://127.0.0.1:9\n')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const portBusy = () => {
  const { spawnSync } = process.getBuiltinModule('node:child_process')
  const out = spawnSync('ss', ['-ltn'], { encoding: 'utf8' }).stdout ?? ''
  return out.split('\n').some((l) => l.includes(`:${PORT} `))
}
if (portBusy()) { console.error(`REFUSE: 端口 ${PORT} 已被占用`); process.exit(2) }

const man = loadManifestsStrict(WT)
const expectedChunks = new Map()
for (const m of man) for (const p of m.pages) expectedChunks.set(`${m.id}:${p.key}`, `client.${path.basename(p.component).replace(/\.[^.]+$/, '')}.js`)

const out = []
const check = (name, ok, detail = '') => { out.push({ name, ok: Boolean(ok), detail: String(detail) }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' —— ' + String(detail).slice(0, 220) : ''}`) }

let child = null
let browser = null
let serverLog = ''
try {
  child = spawn(process.execPath, [DSH_BIN, 'web', '--no-open', '--host', '127.0.0.1', '--port', String(PORT), '--trusted-host', `127.0.0.1:${PORT}`], {
    cwd: ISO_ROOT,
    env: { ...process.env, DSH_HOME: ISO_HOME, HOME: ISO_USER_HOME },
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('DSH 启动超时：' + serverLog.slice(-1500))), 60000)
    const onData = (d) => {
      serverLog += String(d)
      const m = serverLog.match(/dsh web: (http:\/\/\S+)/)
      if (m) { clearTimeout(timer); resolve(m[1]) }
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('error', reject)
  })
  const token = new URL(url).searchParams.get('token')
  check('DSH 启动并给出带令牌地址', typeof token === 'string' && token.length > 0)

  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage()
  const errors = []
  const pageErrors = []
  const bad = []
  const requests = []
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()) })
  page.on('pageerror', (e) => pageErrors.push(String(e)))
  page.on('response', (r) => { const u = new URL(r.url()); if (u.hostname === '127.0.0.1' && u.port === String(PORT) && r.status() >= 400) bad.push({ status: r.status(), path: u.pathname }) })
  page.on('request', (r) => { const u = new URL(r.url()); if (u.hostname === '127.0.0.1' && u.port === String(PORT)) requests.push(u.pathname) })

  const res = await page.goto(url, { waitUntil: 'domcontentloaded' })
  check('驾驶舱入口可打开', res?.status() === 200, `status=${res?.status()}`)
  const collectionRow = page.locator('[data-dsh-leftpanel-collection]')
  await collectionRow.waitFor({ state: 'visible', timeout: 30000 })
  for (const [name, timeout] of [['继续', 6000], ['关闭', 5000]]) {
    const button = page.getByRole('dialog').getByRole('button', { name })
    const deadline = Date.now() + timeout
    while (Date.now() < deadline) {
      if ((await button.count()) > 0) { await button.first().click().catch(() => {}); await page.waitForTimeout(300); break }
      await page.waitForTimeout(100)
    }
  }
  await collectionRow.hover({ timeout: 10000 })
  await page.waitForTimeout(300)
  const flyOpen = () => page.evaluate(() => document.querySelector('.lp-fly')?.hidden === false)
  let opened = await flyOpen()
  if (!opened) { await collectionRow.click({ timeout: 10000 }); await page.waitForTimeout(300); opened = await flyOpen() }
  if (opened) await page.locator('.lp-fly-item[data-id="cockpit"]').click({ timeout: 10000 })
  else if ((await page.locator('.dwc-root').count()) === 0) await page.locator('[data-plugin="dsh-harness"][data-slot-item]').first().click({ timeout: 10000 })
  await page.waitForSelector('.dwc-root', { timeout: 30000 })
  await page.waitForTimeout(1200)
  await page.waitForSelector('.dwc-tab', { timeout: 30000 })
  const tabs = await page.locator('.dwc-tab').allTextContents()
  const expectedLabels = PAGE_CATALOG.map((p) => p.label)
  check('12 个标签按 baseline 顺序', JSON.stringify(tabs) === JSON.stringify(expectedLabels), JSON.stringify(tabs))

  const cookies = await page.context().cookies()
  const cookie = cookies.map((c) => `${c.name}=${c.value}`).join('; ')
  const authedJson = async (p) => {
    const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { headers: cookie ? { cookie } : {} })
    return { status: r.status, json: await r.json().catch(() => null) }
  }

  for (const entry of PAGE_CATALOG) {
    await page.locator('.dwc-tab', { hasText: entry.label }).first().click()
    await page.waitForSelector(entry.selector, { timeout: 20000 }).catch(() => {})
    const count = await page.locator(entry.selector).count()
    const text = count > 0 ? await page.locator(entry.selector).first().innerText() : ''
    check(`页面「${entry.label}」渲染（${entry.selector} 唯一）`, count === 1 && text.trim().length > 0, `count=${count} text=${text.replace(/\n/g, ' | ').slice(0, 100)}`)
  }

  const chunkReqs = requests.filter((p) => /\/plugins\/dsh-harness\/client\.[A-Za-z0-9_-]+\.js$/.test(p))
  const expected = [...expectedChunks.values()]
  const missingChunks = expected.filter((c) => !chunkReqs.some((p) => p.endsWith(c)))
  check('12 个页面块都按需请求了（含架构建模/技能/技能预设/插件更新）', missingChunks.length === 0, JSON.stringify({ requested: [...new Set(chunkReqs)], missing: missingChunks }))

  const allowed = [
    { status: 503, path: '/dsh-horon/_dsh/graph' },
    { status: 404, path: '/dsh-horon/_dsh/maintenance/manual' },
    { status: 503, path: '/dsh-horon/api/reviews' },
    { status: 503, path: '/dsh-horon/api/sessions' },
  ]
  const unexpectedBad = bad.filter((e) => !allowed.some((a) => a.status === e.status && a.path === e.path))
  const unexpectedErrors = errors.filter((t) => !/Failed to load resource: the server responded with a status of (?:503|404)/.test(t))
  check('浏览器无未捕获异常', pageErrors.length === 0, JSON.stringify(pageErrors))
  check('console error 只有 503/404 资源加载（允许 4 条）', unexpectedErrors.length === 0, JSON.stringify({ errors, unexpectedErrors }))
  check('HTTP 失败响应只有 4 条白名单', unexpectedBad.length === 0, JSON.stringify({ bad, unexpectedBad }))

  const cred = await authedJson('/api/credentials-vaultwarden/state')
  check('凭证库 /state = local/unconfigured/不可写', cred.status === 200 && cred.json?.value?.backend === 'local' && cred.json?.value?.state === 'unconfigured' && cred.json?.value?.writable === false, JSON.stringify(cred.json?.value ?? null))
  const anon = await fetch(`http://127.0.0.1:${PORT}/api/credentials-vaultwarden/state`)
  check('凭证库 /state 匿名 401', anon.status === 401, `status=${anon.status}`)

  const health = await authedJson('/context-domains/api/health')
  check('/health.version = 0.1.0', health.json?.value?.version === '0.1.0', JSON.stringify(health.json?.value ?? null))
} catch (e) {
  check('探测异常', false, e?.stack ?? String(e))
} finally {
  if (browser) await browser.close().catch(() => {})
  if (child) {
    try { process.kill(-child.pid, 'SIGTERM') } catch {}
    await sleep(1500)
    try { process.kill(-child.pid, 'SIGKILL') } catch {}
  }
  await sleep(800)
  const busy = portBusy()
  console.log(`\n收尾：端口 ${PORT} ${busy ? '仍占用' : '已释放'}`)
  console.log(`进程：${(process.getBuiltinModule('node:child_process').spawnSync('bash', ['-c', `pgrep -af "dsh/lib/bin.js web" | grep "port ${PORT}" | grep -v pgrep || true`], { encoding: 'utf8' }).stdout ?? '').trim() || '无'}`)
}
const failed = out.filter((x) => !x.ok)
console.log(`\n结果：${out.length - failed.length} PASS / ${failed.length} FAIL`)
fs.writeFileSync(path.join(BASE, '20-all-pages.json'), JSON.stringify(out, null, 2))
process.exit(failed.length === 0 ? 0 : 1)
