import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'

const ROOT = '/home/xirizhi/work/worktrees/dsh-plugins/cr2'
const PORT = 13232
const ISO_ROOT = '/home/xirizhi/work/tmp/2026-12-23/iso-cr2-en'
const ISO_HOME = path.join(ISO_ROOT, 'home')
const DSH_BIN = '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
process.env.DSH_HOME = ISO_HOME
if (!ISO_ROOT.startsWith('/home/xirizhi/work/tmp/')) throw new Error('not isolated')
fs.rmSync(ISO_ROOT, { recursive: true, force: true })
fs.mkdirSync(ISO_HOME, { recursive: true })

const env = { ...process.env, DSH_HOME: ISO_HOME }
const add = spawnSync(process.execPath, [DSH_BIN, 'plugin', '--profile', 'web', 'add', path.join(ROOT, 'packages', 'dsh-harness')], { cwd: ROOT, env, encoding: 'utf8' })
if (add.status !== 0) { console.error('add failed', add.stdout, add.stderr); process.exit(1) }

let child
const log = []
child = spawn(process.execPath, [DSH_BIN, 'web', '--no-open', '--host', '127.0.0.1', '--port', String(PORT), '--trusted-host', `127.0.0.1:${PORT}`], { cwd: ROOT, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
child.stdout.on('data', (c) => log.push(String(c)))
child.stderr.on('data', (c) => log.push(String(c)))
let url = null
for (let i = 0; i < 300 && url === null; i += 1) {
  const m = log.join('').match(/dsh web: (http:\/\/\S+)/)
  if (m) url = m[1]
  else await new Promise((r) => setTimeout(r, 200))
}
if (url === null) { console.error('no url', log.join('').slice(0, 800)); process.exit(1) }

let browser
try {
  browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome-stable', headless: true })
  for (const locale of ['en-US', 'zh-CN']) {
    const context = await browser.newContext({ locale, viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    await page.goto(url, { waitUntil: 'domcontentloaded' })
    const collectionRow = page.locator('[data-dsh-leftpanel-collection]')
    await collectionRow.waitFor({ state: 'visible', timeout: 20000 })
    // 开屏弹窗按当前语言出按钮：zh 是「继续 / 关闭」，en 是 Continue / Close 一类。
    for (const pattern of [/继续|Continue/i, /关闭|Close|Got it|Dismiss/i]) {
      const deadline = Date.now() + 8000
      while (Date.now() < deadline) {
        const buttons = page.getByRole('dialog').getByRole('button', { name: pattern })
        if ((await buttons.count()) > 0) {
          await buttons.first().click().catch(() => {})
          await page.waitForTimeout(300)
          break
        }
        await page.waitForTimeout(100)
      }
    }
    // 还有残留弹窗：逐一点按钮 / Escape 兜底，直到没有 role=dialog。
    for (let i = 0; i < 6 && (await page.getByRole('dialog').count()) > 0; i += 1) {
      const buttons = page.getByRole('dialog').getByRole('button')
      const n = await buttons.count()
      if (n > 0) await buttons.nth(n - 1).click().catch(() => {})
      else await page.keyboard.press('Escape').catch(() => {})
      await page.waitForTimeout(300)
    }
    await collectionRow.hover({ timeout: 10000 })
    await page.waitForTimeout(300)
    const flyOpen = () => page.evaluate(() => document.querySelector('.lp-fly')?.hidden === false)
    let open = await flyOpen()
    if (!open) { await collectionRow.click({ timeout: 10000 }); await page.waitForTimeout(300); open = await flyOpen() }
    if (open) await page.locator('.lp-fly-item[data-id="cockpit"]').click({ timeout: 10000 })
    else if ((await page.locator('.dwc-root').count()) === 0) await page.locator('[data-plugin="dsh-harness"][data-slot-item]').first().click({ timeout: 10000 })
    await page.waitForSelector('.dwc-root', { timeout: 20000 })
    await page.waitForTimeout(1500)
    const htmlLang = await page.evaluate(() => document.documentElement.lang)
    const navText = await page.evaluate(() => document.querySelector('.dwc-root')?.innerText?.slice(0, 300))
    const tabs = await page.locator('[role="tab"]').allInnerTexts()
    console.log(`locale=${locale} htmlLang=${htmlLang} errors=${errors.length} tabs=${JSON.stringify(tabs)}`)
    console.log(`   nav: ${JSON.stringify(navText)}`)
    // 点开凭证库页：标签本地化 + 页面文案按 <html lang> 取语 + 默认 local 后端提示。
    const credTab = page.locator('[role="tab"]', { hasText: /凭证库|Credential vault/ }).first()
    await credTab.click({ timeout: 10000 })
    await page.waitForSelector('.dsh-cv-page', { timeout: 20000 })
    await page.waitForTimeout(500)
    const credText = await page.evaluate(() => document.querySelector('.dsh-cv-page')?.innerText ?? '')
    console.log(`   credential page: ${JSON.stringify(credText.slice(0, 240))}`)
    console.log(`   has backend-off title: ${/Vaultwarden 后端未启用|Vaultwarden backend is off/.test(credText)}; has legacy unconfiguredHint: ${/请先在 profile 中配置 serverUrl|Configure serverUrl, account and password in the profile first\./.test(credText)}`)
    await context.close()
  }
} finally {
  if (browser) await browser.close().catch(() => {})
  try { process.kill(-child.pid, 'SIGTERM') } catch {}
  try { child.kill('SIGTERM') } catch {}
  await new Promise((r) => setTimeout(r, 1500))
  try { process.kill(-child.pid, 'SIGKILL') } catch {}
  fs.rmSync(ISO_ROOT, { recursive: true, force: true })
}
