// SH1 检查：模块登记的页面在驾驶舱里的宿主包装 data-plugin 是 dsh-harness（不是旧包名），
// 以及默认渲染的是新页面（3 张切换卡片）。这关系到 K13 基线里的 plugin 字段。
// 用法：CHK_WORKTREE=<sh1 worktree> node dsh-wrapper.mjs <token url>
import { createRequire } from 'node:module'

const WORKTREE = process.env.CHK_WORKTREE ?? '/home/xirizhi/work/worktrees/dsh-plugins/sh1'
const require = createRequire(`${WORKTREE}/package.json`)
const { chromium } = require('playwright')

const URL = process.argv[2]
if (!URL || !URL.startsWith('http://127.0.0.1:13192/')) {
  console.error('refuse: expected token URL on 127.0.0.1:13192')
  process.exit(9)
}
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: Boolean(ok), detail: String(detail) })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
}

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome-stable', args: ['--no-sandbox'] })
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })).newPage()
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
await page.waitForTimeout(1000)

const info = await page.evaluate(() => {
  const wrapper = document.querySelector('.dwc-content > [data-plugin][data-slot="cockpit.page"]')
  const attrs = {}
  if (wrapper) for (const a of wrapper.attributes) attrs[a.name] = a.value
  return {
    wrapperAttrs: attrs,
    wrapperCount: document.querySelectorAll('.dwc-content > [data-plugin][data-slot="cockpit.page"]').length,
    tabs: [...document.querySelectorAll('.dwc-tabs [role="tab"]')].map((t) => t.textContent.trim()),
    rootCount: document.querySelectorAll('.dsg-root[data-dsh-design-system]').length,
    setCards: document.querySelectorAll('.dsg-set-card').length,
    activeKey: localStorage.getItem('dsh-cockpit:active'),
  }
})
console.log(JSON.stringify(info, null, 2))
check('页面宿主包装 data-plugin=dsh-harness、data-slot=cockpit.page', info.wrapperAttrs['data-plugin'] === 'dsh-harness' && info.wrapperAttrs['data-slot'] === 'cockpit.page', JSON.stringify(info.wrapperAttrs))
check('驾驶舱标签 = 设计系统 + Memory（设计系统在最前 = order 5）', JSON.stringify(info.tabs) === JSON.stringify(['设计系统', 'Memory']), JSON.stringify(info.tabs))
check('新页面渲染（3 张设计切换卡片 + 1 个 .dsg-root）', info.setCards === 3 && info.rootCount === 1, `setCards=${info.setCards} rootCount=${info.rootCount}`)
console.log(`SUMMARY pass=${results.length - results.filter((r) => !r.ok).length} fail=${results.filter((r) => !r.ok).length}`)
await browser.close()
process.exit(results.some((r) => !r.ok) ? 1 : 0)
