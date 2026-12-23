// SH1 检查：用 --patch 关掉 harness-shell 行后，驾驶舱里「设计系统」页应消失，Memory 照常。
// 用法：CHK_WORKTREE=<sh1 worktree> node dsh-shell-disabled.mjs <token url> [artifacts dir]
import { createRequire } from 'node:module'
import fs from 'node:fs'

const WORKTREE = process.env.CHK_WORKTREE ?? '/home/xirizhi/work/worktrees/dsh-plugins/sh1'
const require = createRequire(`${WORKTREE}/package.json`)
const { chromium } = require('playwright')

const URL = process.argv[2]
const OUT = process.argv[3] ?? '/home/xirizhi/work/tmp/2026-12-23/chk-sh1/artifacts'
if (!URL || !URL.startsWith('http://127.0.0.1:13192/')) {
  console.error('refuse: expected token URL on 127.0.0.1:13192')
  process.exit(9)
}
fs.mkdirSync(OUT, { recursive: true })
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: Boolean(ok), detail: String(detail) })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
}

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome-stable', args: ['--no-sandbox'] })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
const page = await context.newPage()
const consoleErrors = []
const pageErrors = []
page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()) })
page.on('pageerror', (err) => pageErrors.push(String(err)))

await page.goto(URL, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1200)
for (const [name, timeout] of [['继续', 6000], ['关闭', 5000]]) {
  const button = page.getByRole('dialog').getByRole('button', { name })
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if ((await button.count()) > 0) {
      await button.first().click().catch(() => {})
      await page.waitForTimeout(300)
      break
    }
    await page.waitForTimeout(100)
  }
}
await page.getByRole('button', { name: '驾驶舱', exact: true }).first().click()
await page.locator('.dwc-root').waitFor({ state: 'visible', timeout: 15000 })
await page.waitForTimeout(800)

const tabs = (await page.locator('.dwc-tabs [role="tab"]').allTextContents()).map((t) => t.trim())
check('关掉 harness-shell 后驾驶舱只剩 Memory（设计系统页消失）', JSON.stringify(tabs) === JSON.stringify(['Memory']), JSON.stringify(tabs))
check('页面 DOM 里没有 .dsg-root / [data-dsh-design-system]', (await page.locator('.dsg-root[data-dsh-design-system]').count()) === 0, `count=${await page.locator('.dsg-root[data-dsh-design-system]').count()}`)
check('没有设计系统切换卡片', (await page.locator('.dsg-set-card').count()) === 0, String(await page.locator('.dsg-set-card').count()))
const bodyText = await page.locator('body').innerText()
check('正文里没有「颜色角色」陈列内容', !bodyText.includes('颜色角色'), bodyText.slice(0, 200).replace(/\n/g, ' | '))
check('控制台 0 error', consoleErrors.length === 0, JSON.stringify(consoleErrors))
check('无未捕获异常', pageErrors.length === 0, JSON.stringify(pageErrors))
await page.screenshot({ path: `${OUT}/04-shell-disabled.png` })
fs.writeFileSync(`${OUT}/04-shell-disabled.json`, JSON.stringify({ tabs, consoleErrors, pageErrors, results }, null, 2))
await browser.close()
const failed = results.filter((r) => !r.ok)
console.log(`SUMMARY pass=${results.length - failed.length} fail=${failed.length}`)
process.exit(failed.length === 0 ? 0 : 1)
