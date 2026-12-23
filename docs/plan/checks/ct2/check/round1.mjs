#!/usr/bin/env node
// CT2 隔离 DSH 实测 · 第一轮：只装 dsh-harness（端口 13216、隔离 home）。
// 覆盖：两页能开、标签/顺序、技能页 3 条交互、预设页 3 条交互、hero 下拉、会话头技能弹窗、
// 套件全局键、控制台 0 error；另做根行开关观察（是否卸载浏览器入口 / 是否重复注入）。
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const repo = process.argv[2] ?? process.env.CHK_REPO
const iso = process.argv[3] ?? process.env.CHK_ISO
const port = Number(process.argv[4] ?? 13216)
const { chromium } = await import(pathToFileURL(path.join(repo, 'node_modules/playwright/index.mjs')).href)
const evidence = path.join(iso, 'evidence')
const bootLog = path.join(evidence, 'boot-round1.log')
const stateFile = path.join(iso, 'home/context-domains/state.json')
const userHome = path.join(iso, 'user-home')
const workspace = path.join(userHome, 'Documents/deepseek-harness/default-workspace')
const url = fs.readFileSync(bootLog, 'utf8').match(/dsh web: (http:\/\/\S+)/)?.[1]
if (url === undefined) throw new Error(`读不到 DSH 地址：${bootLog}`)

let passCount = 0
const failures = []
const check = (label, cond, detail = '') => {
  if (cond) { passCount += 1; console.log(`PASS  ${label}${detail ? ` —— ${detail}` : ''}`) }
  else { failures.push(label); console.log(`FAIL  ${label}${detail ? ` —— ${detail}` : ''}`) }
}
const note = (label, detail = '') => console.log(`NOTE  ${label}${detail ? ` —— ${detail}` : ''}`)
const readState = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function waitFor(fn, timeoutMs = 15000, intervalMs = 200) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (await fn()) return true
    if (Date.now() > deadline) return false
    await sleep(intervalMs)
  }
}
async function dismissDialogs(page) {
  for (const name of ['继续', '关闭']) {
    const button = page.getByRole('dialog').getByRole('button', { name })
    if (await button.count() > 0) { await button.first().click().catch(() => {}); await page.waitForTimeout(300) }
  }
}

// 注册表（匿名 GET）：模块与两页冻结值
const registry = await (await fetch(`http://127.0.0.1:${port}/api/harness/registry`)).json()
const mod = (registry.modules ?? []).find((m) => m.id === 'context-domains')
check('registry：context-domains 在 activeModules', (registry.activeModules ?? []).includes('context-domains'))
check('registry：模块两页 key/label/order 冻结',
  JSON.stringify((mod?.pages ?? []).map((p) => [p.key, p.label, p.order])) ===
    JSON.stringify([['context-domains', '技能', 35], ['context-domains-presets', '技能预设', 36]]),
  JSON.stringify(mod?.pages))

const browser = await chromium.launch({ channel: 'chrome', headless: true })
const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1440, height: 960 } })
const page = await context.newPage()
const rec = { pageErrors: [], consoleErrors: [], failedResponses: [], requestFailures: [], reqs: [] }
page.on('pageerror', (e) => rec.pageErrors.push(e.message))
page.on('console', (m) => { if (m.type() === 'error') rec.consoleErrors.push(m.text()) })
page.on('response', (r) => { if (r.status() >= 400) rec.failedResponses.push(`${r.status()} ${r.request().method()} ${r.url()}`) })
page.on('requestfailed', (r) => rec.requestFailures.push(`${r.url()} ${r.failure()?.errorText ?? ''}`))
page.on('request', (r) => { if (r.url().includes('/context-domains/')) rec.reqs.push(`${r.method()} ${r.url().replace(`http://127.0.0.1:${port}`, '')} ${r.postData() ?? ''}`) })
page.on('dialog', (d) => void d.accept())

try {
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(5000)
  await dismissDialogs(page)

  // 确保当前工作区是「默认工作区」（项目级检查技能放在这里；archify 可能会另建工作区）
  const picker = page.getByRole('button', { name: '选择工作区' })
  if (await picker.count() > 0) {
    await picker.click(); await page.waitForTimeout(500)
    const item = page.getByRole('menuitemradio', { name: '默认工作区' })
    if (await item.count() > 0) { await item.click(); await page.waitForTimeout(1500) }
    else await page.keyboard.press('Escape').catch(() => {})
  }
  // 空白会话/hero 应出现
  let heroReady = await waitFor(async () => (await page.locator('.cdx-hero-preset').count()) > 0, 15000)
  if (!heroReady) {
    const newSession = page.locator('button:visible', { hasText: '新建会话' }).first()
    if (await newSession.count() > 0) { await newSession.click().catch(() => {}); await page.waitForTimeout(1500) }
    heroReady = await waitFor(async () => (await page.locator('.cdx-hero-preset').count()) > 0, 10000)
  }
  check('hero 插槽（conversation.hero.options）在空白会话出现', heroReady)
  const globals = await page.evaluate(() => ({ kit: typeof globalThis.__dshContextDomainsKit, archify: typeof globalThis.__dshArchifyTranslate, keys: Object.keys(globalThis.__dshContextDomainsKit ?? {}) }))
  check('套件全局键 __dshContextDomainsKit 已发布（且与 __dshArchifyTranslate 不冲突）',
    globals.kit === 'object' && globals.archify === 'function' && globals.keys.length === 11,
    JSON.stringify({ kit: globals.kit, archify: globals.archify, kitKeys: globals.keys.length }))
  const heroOptions = await page.locator('.cdx-hero-preset select option').allTextContents()
  note('hero 下拉选项', JSON.stringify(heroOptions))
  check('hero 下拉列出「不限制」与老预设（保留 1）', heroOptions.length === 2 && heroOptions[0] === '不限制' && heroOptions[1].includes('老预设') && heroOptions[1].includes('保留 1'), JSON.stringify(heroOptions))

  // 选择预设 → 写 sessionPresets；再清回「不限制」
  const heroSessionId = [...rec.reqs.join('\n').matchAll(/presets\?sessionId=([^ ]+)/g)].map((m) => m[1]).pop()
  await page.locator('.cdx-hero-preset select').selectOption('p-old')
  await waitFor(() => readState().sessionPresets?.[heroSessionId] === 'p-old', 5000)
  check('hero 下拉选择预设 → state.sessionPresets 写入', readState().sessionPresets?.[heroSessionId] === 'p-old', `${heroSessionId}=${readState().sessionPresets?.[heroSessionId]}`)
  await page.locator('.cdx-hero-preset select').selectOption('')
  await waitFor(() => readState().sessionPresets?.[heroSessionId] === undefined, 5000)
  check('hero 下拉选回「不限制」→ sessionPresets 清除', readState().sessionPresets?.[heroSessionId] === undefined, JSON.stringify(readState().sessionPresets ?? {}))

  // 发一条消息把空白会话变成 active（无模型：会话会记录用户消息并显示处理失败，但已非 blank）
  const input = page.locator('[contenteditable="true"][aria-label^="描述"]').first()
  await input.waitFor({ state: 'visible', timeout: 10000 })
  await input.click()
  await input.type('检查用消息')
  await page.waitForTimeout(500)
  await page.getByRole('button', { name: '发送消息' }).click()
  await page.waitForTimeout(2500)
  let dockReady = await waitFor(async () => (await page.locator('.cdx-dock-trigger').count()) > 0, 12000)
  if (!dockReady) {
    note('发送后会话头没立即出现 dock，尝试点会话行')
    const row = page.getByText('检查用消息').first()
    if (await row.count() > 0) { await row.click().catch(() => {}); await page.waitForTimeout(2000) }
    dockReady = await waitFor(async () => (await page.locator('.cdx-dock-trigger').count()) > 0, 8000)
  }
  check('会话头插槽（conversation.session.header.utilities）在 active 会话出现', dockReady)

  // 会话头技能弹窗：项目级 skill + token 估算 + 阅读
  if (dockReady) {
    await page.locator('.cdx-dock-trigger').first().click()
    await waitFor(async () => (await page.locator('.cdx-dock-pop').count()) > 0, 8000)
    await waitFor(async () => (await page.locator('.cdx-dock-pop').innerText()).includes('check-proj'), 8000)
    const popText = (await page.locator('.cdx-dock-pop').innerText()).replace(/\s+/g, ' ')
    note('dock 弹窗文本', popText.slice(0, 240))
    check('dock 弹窗：项目 · default-workspace + check-proj + 项目级 + tok 估算',
      /项目 · default-workspace/.test(popText) && popText.includes('check-proj') && popText.includes('项目级') && /≈\d+ tok/.test(popText), popText.slice(0, 160))
    const readBtn = page.locator('.cdx-dock-pop button', { hasText: '阅读' }).first()
    await readBtn.click()
    await waitFor(async () => (await page.locator('.cdx-modal-read').count()) > 0, 8000)
    await waitFor(async () => (await page.locator('.cdx-modal-read').innerText()).includes('项目检查要点'), 8000)
    const modalText = (await page.locator('.cdx-modal-read').innerText()).replace(/\s+/g, ' ')
    check('dock 阅读弹层渲染 SKILL.md 正文', modalText.includes('check-proj') && modalText.includes('项目检查要点'), modalText.slice(0, 160))
    const modalBox = await page.locator('.cdx-scrim').boundingBox()
    check('阅读弹层遮罩铺满视口（不再 portal 也未被裁剪）',
      modalBox !== null && Math.round(modalBox.width) === 1440 && Math.round(modalBox.height) === 960,
      JSON.stringify(modalBox))
    await page.locator('.cdx-modal-read button', { hasText: '关闭' }).first().click()
    await waitFor(async () => (await page.locator('.cdx-modal-read').count()) === 0, 5000)
    await page.locator('.cdx-dock-trigger').first().click().catch(() => {})
  }

  // 驾驶舱：标签与顺序
  const openCockpit = async () => {
    const row = page.locator('[data-dsh-leftpanel-collection]')
    await row.hover(); await page.waitForTimeout(400)
    if (!(await page.evaluate(() => document.querySelector('.lp-fly')?.hidden === false))) { await row.click(); await page.waitForTimeout(300) }
    await page.locator('.lp-fly-item[data-id="cockpit"]').click()
    await page.locator('.dwc-root').waitFor({ state: 'visible', timeout: 15000 })
    await page.waitForTimeout(800)
  }
  await openCockpit()
  const tabs = await page.locator('.dwc-tab').allTextContents()
  note('驾驶舱标签', JSON.stringify(tabs))
  check('驾驶舱标签含「技能」「技能预设」且按 order 35<36 排序',
    tabs.includes('技能') && tabs.includes('技能预设') && tabs.indexOf('技能') >= 0 && tabs.indexOf('技能') < tabs.indexOf('技能预设'), JSON.stringify(tabs))

  // ── 技能页 ─────────────────────────────────────────────────────────────
  await page.locator('.dwc-tab', { hasText: '技能' }).first().click()
  await page.locator('.dwc-content .cdx-page:has(.cdx-list)').waitFor({ state: 'visible', timeout: 15000 })
  const wrapper1 = await page.locator('.dwc-content > [data-plugin][data-slot="cockpit.page"]').getAttribute('data-plugin')
  const marker1 = await page.locator('.dwc-content .cdx-page').first().getAttribute('data-harness-page')
  check('技能页由模块块渲染（宿主 data-plugin=dsh-harness；页面标记 context-domains:context-domains）',
    wrapper1 === 'dsh-harness' && marker1 === 'context-domains:context-domains', `${wrapper1} / ${marker1}`)
  await waitFor(async () => (await page.locator('.cdx-row[title="demo-skill"]').count()) > 0, 15000)
  check('技能页列出用户级 demo-skill', (await page.locator('.cdx-row[title="demo-skill"]').count()) > 0)
  await waitFor(async () => (await page.locator('.cdx-counter').count()) === 1, 15000)
  // 交互 1：阈值 +/− 与单位
  await page.locator('.cdx-counter button[aria-label="上调压缩阈值"]').click()
  const upOk = await waitFor(() => readState().compaction?.budgetTokens === 500000, 6000)
  const counterText = (await page.locator('.cdx-counter-val').innerText()).replace(/\s+/g, '')
  check('阈值 + → state 500000 且页面显示 5×10万', upOk && counterText.startsWith('5') && counterText.includes('×10万'), `${readState().compaction?.budgetTokens} / ${counterText}`)
  await page.locator('.cdx-counter button[aria-label="下调压缩阈值"]').click()
  check('阈值 − → state 回到 400000', await waitFor(() => readState().compaction?.budgetTokens === 400000, 6000), String(readState().compaction?.budgetTokens))
  // 交互 2：用户级目录搬运
  await page.locator('.cdx-row[title="demo-skill"] button[role="switch"]').first().click()
  const offOk = await waitFor(() => (readState().disabledSkills ?? []).some((r) => r.name === 'demo-skill'), 6000)
  const disabledDir = path.join(iso, 'home/context-domains/disabled/agents/demo-skill')
  const demoDir = path.join(userHome, '.agents/skills/demo-skill')
  const moved = await waitFor(() => fs.existsSync(disabledDir) && !fs.existsSync(demoDir), 5000)
  check('用户级开关关 → state.disabledSkills 记录 + 目录搬进 disabled/agents/demo-skill',
    offOk && moved && await waitFor(async () => (await page.locator('.cdx-row[data-off="true"][title="demo-skill"]').count()) === 1, 5000))
  await page.locator('.cdx-row[data-off="true"][title="demo-skill"] button[role="switch"]').first().click()
  const onOk = await waitFor(() => !(readState().disabledSkills ?? []).some((r) => r.name === 'demo-skill'), 6000)
  check('用户级开关开 → state 清除 + 目录搬回', onOk && await waitFor(() => fs.existsSync(demoDir) && !fs.existsSync(disabledDir), 5000))
  // 交互 3：阅读弹层（页面）
  await page.locator('.cdx-row[title="demo-skill"] button[title^="阅读"]').first().click()
  await page.locator('.cdx-modal-read').waitFor({ state: 'visible', timeout: 10000 })
  const readOk = await waitFor(async () => (await page.locator('.cdx-modal-read').innerText()).includes('检查要点'), 10000)
  check('技能页「阅读」弹层渲染 SKILL.md 正文', readOk, (await page.locator('.cdx-modal-read').innerText()).replace(/\s+/g, ' ').slice(0, 120))
  await page.locator('.cdx-modal-read button', { hasText: '关闭' }).first().click()
  await waitFor(async () => (await page.locator('.cdx-modal-read').count()) === 0, 5000)

  // ── 技能预设页 ──────────────────────────────────────────────────────────
  await page.locator('.dwc-tab', { hasText: '技能预设' }).first().click()
  await page.locator('.dwc-content .cdx-page:has(button:has-text("新建预设"))').waitFor({ state: 'visible', timeout: 15000 })
  const wrapper2 = await page.locator('.dwc-content > [data-plugin][data-slot="cockpit.page"]').getAttribute('data-plugin')
  const marker2 = await page.locator('.dwc-content .cdx-page').first().getAttribute('data-harness-page')
  check('技能预设页由模块块渲染（dsh-harness + 页面标记）',
    wrapper2 === 'dsh-harness' && marker2 === 'context-domains:context-domains-presets', `${wrapper2} / ${marker2}`)
  const oldPresetReady = await waitFor(async () => (await page.locator('.cdx-preset-item', { hasText: '老预设' }).count()) === 1, 10000)
  check('预设页认出老 state 里的「老预设」（hidden 读作 keep）', oldPresetReady)
  // 交互 1：新建
  await page.locator('button', { hasText: '新建预设' }).first().click()
  await page.locator('.cdx-panel').waitFor({ state: 'visible', timeout: 10000 })
  await page.locator('.cdx-panel input[placeholder^="例如"]').fill('检查新预设')
  await page.locator('.cdx-panel input[placeholder^="这个预设"]').fill('检查用')
  await page.locator('.cdx-panel .cdx-check-row').first().click()
  const labelText = (await page.locator('.cdx-panel .ds-field__label').nth(2).innerText()).replace(/\s+/g, ' ')
  check('预设新建：勾选后计数跟上（已选 1 条）', labelText.includes('已选 1 条'), labelText)
  await page.locator('.cdx-panel button', { hasText: '保存' }).first().click()
  const created = await waitFor(async () => (await page.locator('.cdx-preset-item', { hasText: '检查新预设' }).count()) === 1, 10000)
  check('预设新建：列表出现且 state 写入', created && (readState().skillPresets ?? []).some((p) => p.name === '检查新预设'), JSON.stringify((readState().skillPresets ?? []).map((p) => p.name)))
  // 交互 2：编辑预填 + 取消；删除（confirm 接受）
  await page.locator('.cdx-preset-item', { hasText: '检查新预设' }).locator('button', { hasText: '编辑' }).click()
  await page.locator('.cdx-panel').waitFor({ state: 'visible', timeout: 10000 })
  check('预设编辑：预填名称', (await page.locator('.cdx-panel input[placeholder^="例如"]').inputValue()) === '检查新预设')
  await page.locator('.cdx-panel button', { hasText: '取消' }).first().click()
  await waitFor(async () => (await page.locator('.cdx-panel').count()) === 0, 5000)
  await page.locator('.cdx-preset-item', { hasText: '检查新预设' }).locator('button', { hasText: '删除' }).click()
  const deleted = await waitFor(async () => (await page.locator('.cdx-preset-item', { hasText: '检查新预设' }).count()) === 0, 10000)
  check('预设删除（confirm）→ 列表消失 + state 清除 + 老预设还在',
    deleted && !(readState().skillPresets ?? []).some((p) => p.name === '检查新预设') && (readState().skillPresets ?? []).some((p) => p.name === '老预设'))

  // 控制台与网络
  check('第一轮：pageErrors 0 / console error 0 / ≥400 响应 0 / requestfailed 0',
    rec.pageErrors.length === 0 && rec.consoleErrors.length === 0 && rec.failedResponses.length === 0 && rec.requestFailures.length === 0,
    JSON.stringify({ pageErrors: rec.pageErrors.slice(0, 3), console: rec.consoleErrors.slice(0, 3), failed: rec.failedResponses.slice(0, 3), reqFailed: rec.requestFailures.slice(0, 3) }))

  // 根行开关观察：插件页 switch 关→开
  const openPlugins = async () => {
    const row = page.locator('[data-dsh-leftpanel-collection]')
    await row.hover(); await page.waitForTimeout(400)
    if (!(await page.evaluate(() => document.querySelector('.lp-fly')?.hidden === false))) { await row.click(); await page.waitForTimeout(300) }
    await page.locator('.lp-fly-item', { hasText: '插件' }).first().click()
    await page.waitForTimeout(1200)
  }
  await openPlugins()
  const sw = page.locator('[role="switch"][aria-label="启用 dsh-harness"]')
  const swCount = await sw.count()
  let toggleNote = '开关未找到'
  if (swCount > 0) {
    const snap = () => page.evaluate(() => ({
      kit: typeof globalThis.__dshContextDomainsKit,
      style: [...document.querySelectorAll('style[data-plugin-css="context-domains/plugin.css"]')].length,
      hero: document.querySelectorAll('.cdx-hero-preset').length,
      dock: document.querySelectorAll('.cdx-dock').length,
      tabs: document.querySelectorAll('.dwc-tab').length,
    }))
    const beforeToggle = await snap()
    await sw.click(); await page.waitForTimeout(3000)
    const offAttr = await page.locator('[role="switch"][aria-label="启用 dsh-harness"]').getAttribute('aria-checked')
    const offState = await snap()
    await page.locator('[role="switch"][aria-label="启用 dsh-harness"]').click(); await page.waitForTimeout(3000)
    const onAttr = await page.locator('[role="switch"][aria-label="启用 dsh-harness"]').getAttribute('aria-checked')
    const onState = await snap()
    toggleNote = JSON.stringify({ beforeToggle, offAttr, offState, onAttr, onState })
    // 真实 DSH 的根行开关若是热卸载：off 时套件/样式/插槽都要清，on 时重建且只有一份；
    // 若只是写 profile 不卸载：只要求开关往返、样式不重复。两种都算不重复注入。
    const cleaned = offState.kit === 'undefined' && offState.style === 0 && offState.hero === 0 && offState.dock === 0
    const rebuilt = onState.kit === 'object' && onState.style === 1 && onState.hero <= 1 && onState.dock <= 1
    check('根行开关关→开：开关往返；不重复注入（1 份 style / hero≤1 / dock≤1）',
      offAttr === 'false' && onAttr === 'true' && onState.style === 1 && onState.hero <= 1 && onState.dock <= 1,
      toggleNote)
    note('根行开关的语义', cleaned ? '真实 DSH 在关根行时热卸载了浏览器入口（套件/样式/插槽清空），开时重建 —— 真实可重入成立。'
      : `关根行后浏览器入口未卸载（off 后 kit=${offState.kit} style=${offState.style}）；真实可重入由 kit-reentry 探针验证，重新加载后也不重复注入。`)
  } else {
    check('根行开关关→开', false, toggleNote)
  }
  // 重新加载后不重复注入：1 份 style；hero/dock 取决于当前是空白会话还是 active 会话，但都 <=1
  await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForTimeout(5000)
  await dismissDialogs(page)
  const reloadState = await page.evaluate(() => ({
    kit: typeof globalThis.__dshContextDomainsKit,
    style: [...document.querySelectorAll('style[data-plugin-css="context-domains/plugin.css"]')].length,
    hero: document.querySelectorAll('.cdx-hero-preset').length,
    dock: document.querySelectorAll('.cdx-dock').length,
  }))
  check('重新加载后：套件重新发布、style 只有 1 份、hero/dock 各至多 1 个（不重复注入）',
    reloadState.kit === 'object' && reloadState.style === 1 && reloadState.hero <= 1 && reloadState.dock <= 1, JSON.stringify(reloadState))
  check('全程（含根行开关与重载）：pageErrors 0 / console error 0 / ≥400 响应 0 / requestfailed 0',
    rec.pageErrors.length === 0 && rec.consoleErrors.length === 0 && rec.failedResponses.length === 0 && rec.requestFailures.length === 0,
    JSON.stringify({ pageErrors: rec.pageErrors.slice(0, 3), console: rec.consoleErrors.slice(0, 3), failed: rec.failedResponses.slice(0, 3), req: rec.requestFailures.slice(0, 3) }))
} catch (error) {
  failures.push(`round1 异常：${String(error?.message ?? error)}`)
  console.log(`FAIL  round1 异常：${String(error?.stack ?? error)}`)
  await page.screenshot({ path: path.join(evidence, 'round1-failure.png') }).catch(() => {})
} finally {
  fs.writeFileSync(path.join(evidence, 'round1-recorders.json'), `${JSON.stringify(rec, null, 2)}\n`)
  await browser.close().catch(() => {})
}
console.log(`\nROUND1: ${passCount} PASS / ${failures.length} FAIL`)
if (failures.length > 0) { for (const f of failures) console.log(`  FAIL ${f}`); process.exit(1) }
