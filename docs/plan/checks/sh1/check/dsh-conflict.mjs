// SH1 检查：旧包 dsh-design-system 与 dsh-harness 同时装进隔离 profile 时，同一个
// cockpit.page key `design-system` 两处登记的实测现象（这是 M2 SH2 要解决的事）。
// 用法：CHK_WORKTREE=<sh1 worktree> node dsh-conflict.mjs <token url> [artifacts dir]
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
const consoleMessages = []
const pageErrors = []
page.on('console', (msg) => consoleMessages.push({ type: msg.type(), text: msg.text() }))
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
await page.waitForTimeout(1200)

const report = {
  tabs: (await page.locator('.dwc-tabs [role="tab"]').allTextContents()).map((t) => t.trim()),
  rootCount: await page.locator('.dsg-root[data-dsh-design-system]').count(),
  setCards: await page.locator('.dsg-set-card').count(),
  galleryCells: await page.locator('.dsg-cell').count(),
  bodyHead: (await page.locator('body').innerText()).slice(0, 420),
  consoleErrors: consoleMessages.filter((m) => m.type === 'error'),
  consoleWarnings: consoleMessages.filter((m) => m.type === 'warning'),
  pageErrors,
}
await page.screenshot({ path: `${OUT}/05-duplicate-page-conflict.png` })
fs.writeFileSync(`${OUT}/05-duplicate-page-conflict.json`, JSON.stringify(report, null, 2))

check('两处登记时驾驶舱只显示 1 个「设计系统」标签（keyed slot 去重）', JSON.stringify(report.tabs) === JSON.stringify(['设计系统', 'Memory']), JSON.stringify(report.tabs))
check('实际渲染的是旧包页面（没有新页面的 3 张设计切换卡片）', report.setCards === 0, `setCards=${report.setCards}`)
check('旧包页面仍显示陈列（197 个格子）', report.galleryCells >= 100, `cells=${report.galleryCells}`)
check('dsh-harness 报 slot 冲突 warning（不是 error）', report.consoleWarnings.some((w) => w.text.includes('already has an entry for key "design-system"') && w.text.includes('dsh-design-system')), JSON.stringify(report.consoleWarnings))
check('控制台 0 error', report.consoleErrors.length === 0, JSON.stringify(report.consoleErrors))
check('无未捕获异常', report.pageErrors.length === 0, JSON.stringify(report.pageErrors))
console.log(`SUMMARY pass=${results.length - results.filter((r) => !r.ok).length} fail=${results.filter((r) => !r.ok).length}`)
await browser.close()
process.exit(results.some((r) => !r.ok) ? 1 : 0)
