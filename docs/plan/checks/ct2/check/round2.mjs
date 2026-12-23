#!/usr/bin/env node
// CT2 隔离 DSH 实测 · 第二轮：dsh-harness + 旧包 dsh-context-domains（harness-context 在用户层关掉）。
// 验证开发 BLOCKED 说的「槽 id 撞车」、页面归属（旧包页面仍渲染）、以及哪一套槽登记存活。
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const repo = process.argv[2] ?? process.env.CHK_REPO
const iso = process.argv[3] ?? process.env.CHK_ISO
const port = Number(process.argv[4] ?? 13216)
const { chromium } = await import(pathToFileURL(path.join(repo, 'node_modules/playwright/index.mjs')).href)
const evidence = path.join(iso, 'evidence')
const bootLog = path.join(evidence, 'boot-old.log')
const stateFile = path.join(iso, 'home-old/context-domains/state.json')
const userHome = path.join(iso, 'user-home')
const url = fs.readFileSync(bootLog, 'utf8').match(/dsh web: (http:\/\/\S+)/)?.[1]
if (url === undefined) throw new Error(`读不到 DSH 地址：${bootLog}`)

let passCount = 0
const failures = []
const check = (label, cond, detail = '') => {
  if (cond) { passCount += 1; console.log(`PASS  ${label}${detail ? ` —— ${detail}` : ''}`) }
  else { failures.push(label); console.log(`FAIL  ${label}${detail ? ` —— ${detail}` : ''}`) }
}
const note = (label, detail = '') => console.log(`NOTE  ${label}${detail ? ` —— ${detail}` : ''}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function waitFor(fn, timeoutMs = 15000, intervalMs = 200) {
  const deadline = Date.now() + timeoutMs
  for (;;) { if (await fn()) return true; if (Date.now() > deadline) return false; await sleep(intervalMs) }
}
async function dismissDialogs(page) {
  for (const name of ['继续', '关闭']) {
    const button = page.getByRole('dialog').getByRole('button', { name })
    if (await button.count() > 0) { await button.first().click().catch(() => {}); await page.waitForTimeout(300) }
  }
}

const browser = await chromium.launch({ channel: 'chrome', headless: true })
const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1440, height: 960 } })
const page = await context.newPage()
const rec = { pageErrors: [], pageErrorsWithStack: [], consoleErrors: [], failedResponses: [], requestFailures: [] }
page.on('pageerror', (e) => { rec.pageErrors.push(e.message); rec.pageErrorsWithStack.push({ message: e.message, stack: e.stack ?? '' }) })
page.on('console', (m) => { if (m.type() === 'error') rec.consoleErrors.push(m.text()) })
page.on('response', (r) => { if (r.status() >= 400) rec.failedResponses.push(`${r.status()} ${r.url()}`) })
page.on('requestfailed', (r) => rec.requestFailures.push(`${r.url()} ${r.failure()?.errorText ?? ''}`))
try {
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(5000)
  await dismissDialogs(page)
  // 默认工作区
  const picker = page.getByRole('button', { name: '选择工作区' })
  if (await picker.count() > 0) {
    await picker.click(); await page.waitForTimeout(500)
    const item = page.getByRole('menuitemradio', { name: '默认工作区' })
    if (await item.count() > 0) { await item.click(); await page.waitForTimeout(1500) }
    else await page.keyboard.press('Escape').catch(() => {})
  }
  const heroReady = await waitFor(async () => (await page.locator('.cdx-hero-preset').count()) > 0, 15000)
  check('旧包+合包：hero 插槽仍出现（撞车后只有一套生效）', heroReady)
  note('hero 下拉选项', JSON.stringify(await page.locator('.cdx-hero-preset select option').allTextContents().catch(() => [])))

  const slotConflicts = rec.pageErrors.filter((m) => /already has an entry with id "context-domains\.skill-(preset|dock)"/.test(m))
  const otherErrors = rec.pageErrors.filter((m) => !slotConflicts.includes(m))
  check('旧包+合包：未捕获异常只有两条槽 id 撞车（hero.options / session.header.utilities）',
    slotConflicts.length === 2 && otherErrors.length === 0,
    JSON.stringify({ conflicts: slotConflicts.length, other: otherErrors.slice(0, 2) }))
  note('槽冲突原文', JSON.stringify(slotConflicts))

  // 把空白会话变 active，验证活着的 dock 属于哪套实现（新模块的弹层不是 portal，位于 .cdx-dock 内）
  let dockReady = false
  let dockOwner = 'unknown'
  try {
    const input = page.locator('[contenteditable="true"][aria-label^="描述"]').first()
    if (await input.count() > 0) {
      await input.click(); await input.type('检查用消息'); await page.waitForTimeout(400)
      await page.getByRole('button', { name: '发送消息' }).click()
      await page.waitForTimeout(2500)
      dockReady = await waitFor(async () => (await page.locator('.cdx-dock-trigger').count()) > 0, 10000)
      if (dockReady) {
        await page.locator('.cdx-dock-trigger').first().click()
        await waitFor(async () => (await page.locator('.cdx-dock-pop').count()) > 0, 8000)
        await waitFor(async () => (await page.locator('.cdx-dock-pop').innerText()).includes('check-proj'), 8000)
        const readBtn = page.locator('.cdx-dock-pop button', { hasText: '阅读' }).first()
        if (await readBtn.count() > 0) {
          await readBtn.click()
          await waitFor(async () => (await page.locator('.cdx-modal-read').count()) > 0, 8000)
          dockOwner = await page.evaluate(() => document.querySelector('.cdx-dock .cdx-modal-read') !== null ? 'harness(新, 非 portal)' : 'old(旧, portal 到 body)')
          await page.locator('.cdx-modal-read button', { hasText: '关闭' }).first().click().catch(() => {})
        }
      }
    }
  } catch (error) { note('dock 归属探针异常（不影响页面归属结论）', String(error?.message ?? error)) }
  check('旧包+合包：会话头 dock 仍出现；存活的一套是哪套已记录', dockReady, `dock=${dockReady} owner=${dockOwner}`)
  note('槽生效归属（dock）', dockOwner)

  // 驾驶舱页面归属：旧包先登记 → 模块页跳过
  const row = page.locator('[data-dsh-leftpanel-collection]')
  await row.hover(); await page.waitForTimeout(400)
  if (!(await page.evaluate(() => document.querySelector('.lp-fly')?.hidden === false))) { await row.click(); await page.waitForTimeout(300) }
  await page.locator('.lp-fly-item[data-id="cockpit"]').click()
  await page.locator('.dwc-root').waitFor({ state: 'visible', timeout: 15000 })
  await page.waitForTimeout(800)
  const tabs = await page.locator('.dwc-tab').allTextContents()
  note('驾驶舱标签（装旧包）', JSON.stringify(tabs))
  check('旧包+合包：驾驶舱仍只有一份「技能」「技能预设」标签', tabs.includes('技能') && tabs.includes('技能预设') && tabs.filter((t) => t === '技能').length === 1 && tabs.filter((t) => t === '技能预设').length === 1, JSON.stringify(tabs))
  await page.locator('.dwc-tab', { hasText: '技能' }).first().click()
  await page.locator('.dwc-content .cdx-page:has(.cdx-list)').waitFor({ state: 'visible', timeout: 15000 })
  const wrapper1 = await page.locator('.dwc-content > [data-plugin][data-slot="cockpit.page"]').getAttribute('data-plugin')
  check('旧包+合包：技能页由旧包渲染（data-plugin=dsh-context-domains）', wrapper1 === 'dsh-context-domains', String(wrapper1))
  await page.locator('.dwc-tab', { hasText: '技能预设' }).first().click()
  await page.locator('.dwc-content .cdx-page:has(button:has-text("新建预设"))').waitFor({ state: 'visible', timeout: 15000 })
  const wrapper2 = await page.locator('.dwc-content > [data-plugin][data-slot="cockpit.page"]').getAttribute('data-plugin')
  check('旧包+合包：技能预设页由旧包渲染（data-plugin=dsh-context-domains）', wrapper2 === 'dsh-context-domains', String(wrapper2))
  const oldPresetReady = await waitFor(async () => (await page.locator('.cdx-preset-item', { hasText: '老预设' }).count()) === 1, 10000)
  check('旧包+合包：旧包预设页仍认出老预设', oldPresetReady)

  check('旧包+合包：console error 0 / ≥400 响应 0 / requestfailed 0',
    rec.consoleErrors.length === 0 && rec.failedResponses.length === 0 && rec.requestFailures.length === 0,
    JSON.stringify({ console: rec.consoleErrors.slice(0, 2), failed: rec.failedResponses.slice(0, 2), req: rec.requestFailures.slice(0, 2) }))
} catch (error) {
  failures.push(`round2 异常：${String(error?.message ?? error)}`)
  console.log(`FAIL  round2 异常：${String(error?.stack ?? error)}`)
  await page.screenshot({ path: path.join(evidence, 'round2-failure.png') }).catch(() => {})
} finally {
  fs.writeFileSync(path.join(evidence, 'round2-recorders.json'), `${JSON.stringify(rec, null, 2)}\n`)
  await browser.close().catch(() => {})
}
console.log(`\nROUND2: ${passCount} PASS / ${failures.length} FAIL`)
if (failures.length > 0) { for (const f of failures) console.log(`  FAIL ${f}`); process.exit(1) }
