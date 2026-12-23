// SH1 检查：隔离 DSH 里打开驾驶舱「设计系统」页，验证渲染、四段陈列、三套设计切换、console。
// 用法：CHK_WORKTREE=<sh1 worktree> node dsh-design-page.mjs <token url> [artifacts dir]
import { createRequire } from 'node:module'
import fs from 'node:fs'

const WORKTREE = process.env.CHK_WORKTREE ?? '/home/xirizhi/work/worktrees/dsh-plugins/sh1'
const require = createRequire(`${WORKTREE}/package.json`)
const { chromium } = require('playwright')

const URL = process.argv[2]
const OUT = process.argv[3] ?? '/home/xirizhi/work/tmp/2026-12-23/chk-sh1/artifacts'
if (!URL || !URL.startsWith('http://127.0.0.1:13192/')) {
  console.error('refuse: expected token URL on 127.0.0.1:13192, got', URL)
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
const failedRequests = []
const badResponses = []
const chunkRequests = []
page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()) })
page.on('pageerror', (err) => pageErrors.push(String(err)))
page.on('requestfailed', (req) => failedRequests.push(`${req.url()} :: ${req.failure()?.errorText}`))
page.on('response', (res) => {
  if (res.status() >= 400) badResponses.push(`${res.status()} ${res.url()}`)
  if (res.url().includes('DesignSystemPage')) chunkRequests.push(`${res.status()} ${res.url()}`)
})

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
await page.waitForTimeout(500)

const tabs = (await page.locator('.dwc-tabs [role="tab"]').allTextContents()).map((t) => t.trim())
check('驾驶舱标签页 = 设计系统 + Memory', JSON.stringify(tabs) === JSON.stringify(['设计系统', 'Memory']), JSON.stringify(tabs))

await page.locator('.dwc-tabs [role="tab"]', { hasText: '设计系统' }).first().click()
await page.locator('.dsg-root[data-dsh-design-system]').waitFor({ state: 'visible', timeout: 15000 })
await page.waitForTimeout(500)

const root = page.locator('.dsg-root[data-dsh-design-system]')
check('页面根 .dsg-root[data-dsh-design-system] 可见', (await root.count()) === 1 && (await root.isVisible()), `count=${await root.count()}`)
check('根元素带 data-harness-page="shell:design-system"', (await root.getAttribute('data-harness-page')) === 'shell:design-system', String(await root.getAttribute('data-harness-page')))

const styleInfo = await page.evaluate(() => {
  const styles = [...document.querySelectorAll('style[data-dsh-design-system]')]
  return {
    count: styles.length,
    hasScope: styles.some((s) => s.textContent.includes('.dsh-ds')),
    hasKit: styles.some((s) => s.textContent.includes('.ds-btn')),
    hasPage: styles.some((s) => s.textContent.includes('.dsg-root')),
    length: styles[0]?.textContent.length ?? 0,
  }
})
check('只注入一个 <style data-dsh-design-system>，含 .dsh-ds/.ds-*/.dsg-*', styleInfo.count === 1 && styleInfo.hasScope && styleInfo.hasKit && styleInfo.hasPage, JSON.stringify(styleInfo))

const sections = await page.evaluate(() => ({
  h2: [...document.querySelectorAll('.dsg-root h2')].map((h) => h.textContent),
  h3: [...document.querySelectorAll('.dsg-root .dsg-sec h3')].map((h) => h.textContent),
  roles: document.querySelectorAll('.dsg-root .dsg-sws .dsg-sw').length,
  comps: document.querySelectorAll('.dsg-root .dsg-comp').length,
  cells: document.querySelectorAll('.dsg-root .dsg-cell').length,
  themes: document.querySelectorAll('.dsg-root .dsg-themes .dsg-theme').length,
  cards: document.querySelectorAll('.dsg-root .dsg-set-card').length,
  selectedCards: document.querySelectorAll('.dsg-root .dsg-set-card.is-selected').length,
}))
check('陈列页四段标题（颜色角色 / 组件 / 设计 + 阶梯）', sections.h2.includes('颜色角色') && sections.h2.includes('组件') && sections.h2.includes('设计') && ['字号', '圆角', '间距', '控件高度'].every((x) => sections.h3.includes(x)), JSON.stringify({ h2: sections.h2, h3: sections.h3 }))
check('颜色角色 20 个、组件 35 个、格子 >= 100', sections.roles === 20 && sections.comps === 35 && sections.cells >= 100, JSON.stringify({ roles: sections.roles, comps: sections.comps, cells: sections.cells }))
check('三套设计预览卡 3 张', sections.themes === 3, String(sections.themes))
check('三张设计切换卡片，正好一张选中', sections.cards === 3 && sections.selectedCards === 1, JSON.stringify({ cards: sections.cards, selected: sections.selectedCards }))

const initial = await page.evaluate(() => ({
  design: document.documentElement.dataset.dsDesign,
  bg: getComputedStyle(document.querySelector('.dsg-root')).getPropertyValue('--bg').trim(),
  stored: localStorage.getItem('dsh-design-system:design'),
  mode: document.querySelector('.dsg-root .dsg-mode')?.textContent ?? '',
}))
check('默认设计 stone：html[data-ds-design]=stone、--bg=#fcfcfb', initial.design === 'stone' && initial.bg === '#fcfcfb', JSON.stringify(initial))
check('初始未写存储键（只有切换才写）', initial.stored === null, String(initial.stored))
await page.screenshot({ path: `${OUT}/02-design-system-stone.png` })

const expected = {
  mist: { name: '冷雾', bg: '#f7f8fa' },
  paper: { name: '纸本', bg: '#f6f1e8' },
  stone: { name: '暖石墨', bg: '#fcfcfb' },
}
const switchLog = []
for (const [id, want] of Object.entries(expected)) {
  await page.locator('.dsg-root .dsg-set-card', { hasText: want.name }).first().click()
  await page.waitForTimeout(400)
  const got = await page.evaluate(() => ({
    design: document.documentElement.dataset.dsDesign,
    bg: getComputedStyle(document.querySelector('.dsg-root')).getPropertyValue('--bg').trim(),
    stored: localStorage.getItem('dsh-design-system:design'),
    selected: [...document.querySelectorAll('.dsg-root .dsg-set-card.is-selected')].map((n) => n.textContent),
    mode: document.querySelector('.dsg-root .dsg-mode')?.textContent ?? '',
  }))
  switchLog.push({ id, ...got })
  check(`切到 ${id}：html 属性 / --bg / 存储键 / 选中卡 / 页头文案`, got.design === id && got.bg === want.bg && got.stored === id && got.selected.length === 1 && got.selected[0].includes(want.name) && got.mode.includes(want.name), JSON.stringify(got))
  await page.screenshot({ path: `${OUT}/03-design-system-${id}.png` })
}
await page.locator('.dsg-root .dsg-set-card', { hasText: '暖石墨' }).first().click()
await page.waitForTimeout(300)

check('按需块 client.DesignSystemPage.js 被真实加载', chunkRequests.length > 0 && chunkRequests.every((r) => r.startsWith('200')), JSON.stringify(chunkRequests))
check('控制台 0 error', consoleErrors.length === 0, JSON.stringify(consoleErrors))
check('无未捕获异常', pageErrors.length === 0, JSON.stringify(pageErrors))
check('无失败请求', failedRequests.length === 0, JSON.stringify(failedRequests))
check('无 4xx/5xx 响应', badResponses.length === 0, JSON.stringify(badResponses))

const summary = { url: URL.replace(/token=[^&]+/, 'token=***'), tabs, sections, initial, switchLog, chunkRequests, consoleErrors, pageErrors, failedRequests, badResponses, results }
fs.writeFileSync(`${OUT}/02-design-system-result.json`, JSON.stringify(summary, null, 2))
await browser.close()
const failed = results.filter((r) => !r.ok)
console.log(`SUMMARY pass=${results.length - failed.length} fail=${failed.length}`)
process.exit(failed.length === 0 ? 0 : 1)
