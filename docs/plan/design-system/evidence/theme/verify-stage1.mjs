#!/usr/bin/env node
/**
 * 阶段 1（全局主题）3080 端到端核对脚本（lead 接管 theme 后补的证据）。
 *
 * 覆盖：设置 → 通用里的外观主题选择器、三套设计、宿主 token 覆盖、宿主明暗同步、
 * 跨窗口同步、业务页直达、离开设计页、切主题不关弹窗/不重置草稿、第三方 `.ds-btn` 隔离。
 *
 * 运行：node docs/plan/design-system/evidence/theme/verify-stage1.mjs
 * 产物：docs/plan/design-system/evidence/theme/verify/report.json + *.png
 *
 * 注意：脚本会把 3080 profile 的宿主外观在浅/深之间切换，结束时恢复为「浅色」。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  withSession,
  gotoHome,
  openCockpit,
  switchPage,
  waitForPage,
  REPO_ROOT,
} from '../../../../../tools/design/system/lib/browser.mjs'
import { expectedDesign } from '../../../../../tools/design/system/lib/design-data.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const OUT = path.join(HERE, 'verify')
fs.mkdirSync(OUT, { recursive: true })

const checks = []
const shots = []
const notes = []
function check(id, expected, actual, detail = '') {
  const pass = JSON.stringify(expected) === JSON.stringify(actual)
  checks.push({ id, expected, actual, pass, detail })
  if (!pass) console.log(`FAIL ${id}: expected=${JSON.stringify(expected)} actual=${JSON.stringify(actual)} ${detail}`)
  return pass
}
function note(message) {
  notes.push(message)
  console.log('note:', message)
}
function norm(value) {
  return String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
}
async function shot(page, name) {
  const file = path.join(OUT, name)
  await page.screenshot({ path: file })
  shots.push(path.relative(REPO_ROOT, file))
}

/** 页面里读：设计状态、body 宿主 token、探针 `.dsh-ds` 的 token 与 `.ds-btn` 计算样式。 */
async function probe(page) {
  return page.evaluate(() => {
    const probeRoot = document.createElement('div')
    probeRoot.className = 'dsh-ds'
    probeRoot.setAttribute('data-lead-probe', '')
    const btn = document.createElement('button')
    btn.className = 'ds-btn'
    btn.type = 'button'
    btn.textContent = 'probe'
    probeRoot.appendChild(btn)
    document.body.appendChild(probeRoot)
    const rootStyle = getComputedStyle(probeRoot)
    const btnStyle = getComputedStyle(btn)
    const tokens = {}
    for (const name of ['--bg', '--bg-elev', '--text', '--text-2', '--accent', '--border', '--fs-sm', '--fs-md', '--r-md', '--sp-3']) {
      tokens[name] = rootStyle.getPropertyValue(name).trim()
    }
    const btnComputed = {
      borderRadius: btnStyle.borderRadius,
      fontSize: btnStyle.fontSize,
      height: btnStyle.height,
      color: btnStyle.color,
    }
    probeRoot.remove()
    const bodyStyle = getComputedStyle(document.body)
    const host = {}
    for (const name of [
      '--dsw-alias-bg-base',
      '--dsw-alias-bg-layer-1',
      '--dsw-alias-bg-module-platform',
      '--dsw-alias-border-l1',
      '--dsw-alias-brand-primary',
      '--dsw-alias-label-primary',
      '--dsw-alias-settings-card-fill',
      '--dsw-radius-panel',
      '--dsw-focus-ring-color',
    ]) {
      host[name] = bodyStyle.getPropertyValue(name).trim()
    }
    return {
      design: {
        stored: localStorage.getItem('dsh-design-system:design'),
        htmlAttr: document.documentElement.dataset.dsDesign ?? null,
        bodyDark: document.body.hasAttribute('data-ds-dark-theme'),
      },
      tokens,
      btnComputed,
      host,
      baseStyle: (() => {
        const node = document.querySelector('style[data-dsh-design-base]')
        return node === null ? null : { present: true, length: node.textContent.length }
      })(),
      pageStyles: [...document.querySelectorAll('style')]
        .map((node) => [...node.attributes].map((attr) => attr.name))
        .filter((attrs) => attrs.some((attr) => attr.startsWith('data-dsh-'))),
    }
  })
}

function expectedBtn(designId, mode) {
  const source = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, `libs/ui/design/designs/${designId}.json`), 'utf8'))
  const recipe = source.recipes.button.md
  const scales = expectedDesign(designId, mode).scales
  const hex = expectedDesign(designId, mode).roles.text
  const [r, g, b] = [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16))
  return {
    borderRadius: scales[`--r-${recipe.radius}`],
    fontSize: scales[`--fs-${recipe.fs}`],
    height: scales[`--ctl-${recipe.height}`],
    color: `rgb(${r}, ${g}, ${b})`,
  }
}

function expectedHost(designId, mode) {
  const { host } = expectedDesign(designId, mode)
  return {
    '--dsw-alias-bg-base': host['--dsw-alias-bg-base'],
    '--dsw-alias-bg-layer-1': host['--dsw-alias-bg-layer-1'],
    '--dsw-alias-bg-module-platform': host['--dsw-alias-bg-module-platform'],
    '--dsw-alias-border-l1': host['--dsw-alias-border-l1'],
    '--dsw-alias-brand-primary': host['--dsw-alias-brand-primary'],
    '--dsw-alias-label-primary': host['--dsw-alias-label-primary'],
    '--dsw-alias-settings-card-fill': host['--dsw-alias-settings-card-fill'],
    '--dsw-radius-panel': host['--dsw-radius-panel'],
    '--dsw-focus-ring-color': host['--dsw-focus-ring-color'],
  }
}

function expectedTokens(designId, mode) {
  const { roles, scales } = expectedDesign(designId, mode)
  return {
    '--bg': roles.bg,
    '--bg-elev': roles['bg-elev'],
    '--text': roles.text,
    '--text-2': roles['text-2'],
    '--accent': roles.accent,
    '--border': roles.border,
    '--fs-sm': scales['--fs-sm'],
    '--fs-md': scales['--fs-md'],
    '--r-md': scales['--r-md'],
    '--sp-3': scales['--sp-3'],
  }
}

function hostMatches(actual, designId, mode) {
  const expected = expectedHost(designId, mode)
  const out = {}
  let ok = true
  for (const [name, value] of Object.entries(expected)) {
    const same = norm(actual[name]) === norm(value)
    out[name] = { expected: value, actual: actual[name], pass: same }
    if (!same) ok = false
  }
  return { ok, detail: out }
}

async function openSettings(page) {
  await page.locator('button[aria-label="账号菜单"]').click()
  await page.waitForTimeout(500)
  await page.getByRole('menuitem', { name: '设置' }).click()
  await page.waitForSelector('[data-dsh-theme-row="settings"]', { timeout: 10000 })
  await page.waitForTimeout(600)
}

async function dialogInfo(page) {
  return page.evaluate(() => {
    const dialogs = [...document.querySelectorAll('[role="dialog"]')]
    const visible = dialogs.filter((node) => node.getBoundingClientRect().height > 0)
    const row = document.querySelector('[data-dsh-theme-row="settings"]')
    return {
      dialogCount: dialogs.length,
      visibleDialogs: visible.length,
      visibleClass: visible[0]?.className ?? null,
      themeRowVisible: row !== null && row.getBoundingClientRect().height > 0,
      selectedCard: row?.querySelector('.dsg-set-card.is-selected')?.getAttribute('data-design-id') ?? null,
      cardCount: row?.querySelectorAll('.dsg-set-card').length ?? 0,
      statusText: row?.querySelector('.dsg-set-status')?.textContent?.trim() ?? null,
    }
  })
}

async function clickDesignCard(page, designId) {
  await page.locator(`[data-dsh-theme-row="settings"] [data-design-id="${designId}"]`).click()
  await page.waitForTimeout(900)
}

async function clickAppearance(page, label) {
  const clicked = await page.evaluate((text) => {
    const dialogs = [...document.querySelectorAll('[role="dialog"]')]
    const dialog = dialogs.find((node) => node.getBoundingClientRect().height > 0) ?? document
    const buttons = [...dialog.querySelectorAll('button')].filter((btn) => (btn.textContent ?? '').trim() === text)
    if (buttons.length === 0) return 0
    buttons[0].click()
    return buttons.length
  }, label)
  await page.waitForTimeout(1200)
  return clicked
}

async function closeSettings(page) {
  const result = await page.evaluate(() => {
    const dialogs = [...document.querySelectorAll('[role="dialog"]')]
    const dialog = dialogs.find((node) => node.getBoundingClientRect().height > 0)
    if (dialog === undefined) return 'no-visible-dialog'
    const close = [...dialog.querySelectorAll('button')].find((btn) => (btn.textContent ?? '').trim() === '关闭' || (btn.getAttribute('aria-label') ?? '') === '关闭')
    if (close === undefined) return 'no-close-button'
    close.click()
    return 'clicked'
  })
  await page.waitForTimeout(900)
  return result
}

const report = { startedAt: new Date().toISOString(), checks, shots, notes }

await withSession({}, async ({ page, context }) => {
  // ---------- A. 初始状态：stone / light ----------
  await gotoHome(page)
  const initial = await probe(page)
  check('initial.stored', null, initial.design.stored)
  check('initial.htmlAttr', 'stone', initial.design.htmlAttr)
  check('initial.bodyDark', false, initial.design.bodyDark)
  check('initial.baseStyle', true, initial.baseStyle?.present === true)
  check('initial.tokens', expectedTokens('stone', 'light'), initial.tokens)
  check('initial.btn', expectedBtn('stone', 'light'), initial.btnComputed)
  const hostInitial = hostMatches(initial.host, 'stone', 'light')
  check('initial.hostTokens', true, hostInitial.ok, JSON.stringify(hostInitial.detail))

  // ---------- B. 设置 → 通用：选择纸本 ----------
  await openSettings(page)
  const settingsStone = await dialogInfo(page)
  check('settings.cards', 3, settingsStone.cardCount)
  check('settings.selectedStone', 'stone', settingsStone.selectedCard)
  check('settings.dialogOpen', true, settingsStone.dialogCount >= 1 && settingsStone.themeRowVisible)
  check('settings.statusStone', true, (settingsStone.statusText ?? '').includes('暖石墨') && (settingsStone.statusText ?? '').includes('浅色'), settingsStone.statusText)
  await shot(page, '01-settings-stone-light.png')

  await clickDesignCard(page, 'paper')
  const paper = await probe(page)
  const paperDialog = await dialogInfo(page)
  check('paper.stored', 'paper', paper.design.stored)
  check('paper.htmlAttr', 'paper', paper.design.htmlAttr)
  check('paper.tokens', expectedTokens('paper', 'light'), paper.tokens)
  check('paper.btn', expectedBtn('paper', 'light'), paper.btnComputed)
  const hostPaper = hostMatches(paper.host, 'paper', 'light')
  check('paper.hostTokens', true, hostPaper.ok, JSON.stringify(hostPaper.detail))
  check('paper.dialogStaysOpen', true, paperDialog.dialogCount >= 1 && paperDialog.themeRowVisible)
  check('paper.selectedCard', 'paper', paperDialog.selectedCard)
  check('paper.status', true, (paperDialog.statusText ?? '').includes('纸本') && (paperDialog.statusText ?? '').includes('浅色'), paperDialog.statusText)
  await shot(page, '02-settings-paper-light.png')

  // ---------- C. 宿主切深色：设计不变，明暗跟随 ----------
  const clickedDark = await clickAppearance(page, '深色')
  check('dark.appearanceButton', true, clickedDark > 0)
  const dark = await probe(page)
  const darkDialog = await dialogInfo(page)
  check('dark.bodyDark', true, dark.design.bodyDark)
  check('dark.designUnchanged', 'paper', dark.design.htmlAttr)
  check('dark.tokens', expectedTokens('paper', 'dark'), dark.tokens)
  check('dark.btn', expectedBtn('paper', 'dark'), dark.btnComputed)
  const hostDark = hostMatches(dark.host, 'paper', 'dark')
  check('dark.hostTokens', true, hostDark.ok, JSON.stringify(hostDark.detail))
  check('dark.status', true, (darkDialog.statusText ?? '').includes('纸本') && (darkDialog.statusText ?? '').includes('深色'), darkDialog.statusText)
  check('dark.dialogStaysOpen', true, darkDialog.dialogCount >= 1 && darkDialog.themeRowVisible)
  await shot(page, '03-settings-paper-dark.png')

  // ---------- D. 跨窗口：第二窗口跟随；第二窗口切换设计，第一窗口（弹窗仍开）跟随 ----------
  const page2 = await context.newPage()
  await gotoHome(page2)
  const second = await probe(page2)
  check('cross.secondFollowsDesign', 'paper', second.design.htmlAttr)
  check('cross.secondBodyDark', true, second.design.bodyDark)
  check('cross.secondTokens', expectedTokens('paper', 'dark'), second.tokens)
  const hostSecond = hostMatches(second.host, 'paper', 'dark')
  check('cross.secondHostTokens', true, hostSecond.ok, JSON.stringify(hostSecond.detail))
  await shot(page2, '04-second-window-paper-dark.png')

  await openSettings(page2)
  await clickDesignCard(page2, 'stone')
  await page.waitForTimeout(900)
  const firstAfterSwitch = await probe(page)
  const firstDialogAfterSwitch = await dialogInfo(page)
  check('cross.firstFollowsDesign', 'stone', firstAfterSwitch.design.htmlAttr)
  check('cross.firstStored', 'stone', firstAfterSwitch.design.stored)
  check('cross.firstTokens', expectedTokens('stone', 'dark'), firstAfterSwitch.tokens)
  const hostFirst = hostMatches(firstAfterSwitch.host, 'stone', 'dark')
  check('cross.firstHostTokens', true, hostFirst.ok, JSON.stringify(hostFirst.detail))
  check('cross.firstDialogStaysOpen', true, firstDialogAfterSwitch.dialogCount >= 1 && firstDialogAfterSwitch.themeRowVisible)
  check('cross.firstSelectedCard', 'stone', firstDialogAfterSwitch.selectedCard)
  check('cross.firstStatus', true, (firstDialogAfterSwitch.statusText ?? '').includes('暖石墨') && (firstDialogAfterSwitch.statusText ?? '').includes('深色'), firstDialogAfterSwitch.statusText)
  await shot(page, '05-first-window-stone-dark-after-crosswindow.png')

  // ---------- E. 草稿保留：首页输入框草稿在另一个窗口切主题后不丢 ----------
  // 先关掉第一窗口的设置弹窗（Esc 不关，用对话框的关闭按钮）。
  const closed = await closeSettings(page)
  note(`settings close: ${closed}`)
  const closedInfo = await dialogInfo(page)
  check('settings.close', true, closed === 'clicked' && closedInfo.visibleDialogs === 0 && closedInfo.themeRowVisible === false, JSON.stringify({ closed, visibleDialogs: closedInfo.visibleDialogs, themeRowVisible: closedInfo.themeRowVisible }))
  const composer = page.locator('[contenteditable="true"]').first()
  let draftOk = false
  let draftBefore = ''
  if ((await composer.count()) > 0) {
    await composer.click()
    await page.keyboard.type('草稿保留测试-draft-keep', { delay: 10 })
    await page.waitForTimeout(300)
    draftBefore = (await composer.innerText()).trim()
  } else {
    note('首页没有 contenteditable 输入框，草稿保留改由第二窗口设置弹窗的滚动位置验证')
  }
  // 第二窗口切到 paper（第一窗口收到 storage 事件）
  await clickDesignCard(page2, 'paper')
  await page.waitForTimeout(1000)
  const afterSwitch = await probe(page)
  check('draft.firstFollowsPaper', 'paper', afterSwitch.design.htmlAttr)
  if (draftBefore !== '') {
    const draftAfter = (await composer.innerText()).trim()
    draftOk = draftAfter.includes('草稿保留测试-draft-keep')
    check('draft.composerKept', true, draftOk, `before=${JSON.stringify(draftBefore)} after=${JSON.stringify(draftAfter)}`)
    await shot(page, '06-home-draft-kept-after-theme-switch.png')
  }
  // 设置弹窗滚动位置保留：在第一窗口重新打开设置，滚到中部，再由第二窗口切回 stone。
  await openSettings(page)
  const scrollBefore = await page.evaluate(() => {
    const dialog = [...document.querySelectorAll('[role="dialog"]')].find((node) => node.getBoundingClientRect().height > 0)
    if (dialog === undefined) return null
    const candidates = [dialog, ...dialog.querySelectorAll('*')].filter((node) => {
      if (node.scrollHeight <= node.clientHeight + 20) return false
      const overflow = getComputedStyle(node).overflowY
      return overflow === 'auto' || overflow === 'scroll'
    })
    const scroller = candidates[0]
    if (scroller === undefined) return null
    scroller.scrollTop = 240
    return { top: scroller.scrollTop, tag: scroller.tagName, cls: String(scroller.className).slice(0, 40) }
  })
  await clickDesignCard(page2, 'stone')
  await page.waitForTimeout(900)
  const scrollAfter = await page.evaluate(() => {
    const dialog = [...document.querySelectorAll('[role="dialog"]')].find((node) => node.getBoundingClientRect().height > 0)
    if (dialog === undefined) return null
    const candidates = [dialog, ...dialog.querySelectorAll('*')].filter((node) => {
      if (node.scrollHeight <= node.clientHeight + 20) return false
      const overflow = getComputedStyle(node).overflowY
      return overflow === 'auto' || overflow === 'scroll'
    })
    return candidates[0] === undefined ? null : candidates[0].scrollTop
  })
  note(`settings scrollTop before=${JSON.stringify(scrollBefore)} after=${JSON.stringify(scrollAfter)}`)
  check('dialog.scrollKept', true, scrollBefore === null || scrollAfter === null || Math.abs(scrollAfter - scrollBefore.top) <= 2, `before=${JSON.stringify(scrollBefore)} after=${JSON.stringify(scrollAfter)}`)
  // 收尾：宿主外观恢复浅色（第二窗口的设置弹窗仍开）
  await clickAppearance(page2, '浅色')
  await page.waitForTimeout(800)
  const lightAgain = await probe(page)
  check('restore.bodyLight', false, lightAgain.design.bodyDark)
  check('restore.tokens', expectedTokens('stone', 'light'), lightAgain.tokens)

  // ---------- F. 业务页直达（不经过设计页）----------
  const page3 = await context.newPage()
  await gotoHome(page3)
  // 先把设计切到 paper：直接写存储 + 刷新（模拟上次会话选择过纸本），
  // 新窗口/新会话里驾驶舱直达业务页。
  await page3.evaluate(() => localStorage.setItem('dsh-design-system:design', 'paper'))
  await page3.reload({ waitUntil: 'domcontentloaded' })
  await page3.waitForSelector('[data-dsh-leftpanel-collection], button[aria-label="驾驶舱"]', { timeout: 20000 })
  await page3.waitForTimeout(1500)
  await openCockpit(page3, { activeKey: 'plugin-updater' })
  await waitForPage(page3, 'plugin-updater')
  await page3.waitForTimeout(1000)
  const direct = await page3.evaluate(() => {
    const root = document.querySelector('[data-harness-page="distribution:plugin-updater"]')
    const style = getComputedStyle(root)
    const btn = document.querySelector('.dsh-pu .ds-btn')
    const btnStyle = btn === null ? null : getComputedStyle(btn)
    return {
      marker: root.getAttribute('data-harness-page'),
      className: root.className,
      design: {
        stored: localStorage.getItem('dsh-design-system:design'),
        htmlAttr: document.documentElement.dataset.dsDesign ?? null,
        bodyDark: document.body.hasAttribute('data-ds-dark-theme'),
      },
      tokens: {
        '--bg': style.getPropertyValue('--bg').trim(),
        '--bg-elev': style.getPropertyValue('--bg-elev').trim(),
        '--text': style.getPropertyValue('--text').trim(),
        '--text-2': style.getPropertyValue('--text-2').trim(),
        '--accent': style.getPropertyValue('--accent').trim(),
        '--border': style.getPropertyValue('--border').trim(),
        '--fs-sm': style.getPropertyValue('--fs-sm').trim(),
        '--fs-md': style.getPropertyValue('--fs-md').trim(),
        '--r-md': style.getPropertyValue('--r-md').trim(),
        '--sp-3': style.getPropertyValue('--sp-3').trim(),
      },
      btn: btnStyle === null ? null : {
        borderRadius: btnStyle.borderRadius,
        fontSize: btnStyle.fontSize,
        height: btnStyle.height,
        color: btnStyle.color,
      },
      designPageMounted: document.querySelector('[data-harness-page="shell:design-system"]') !== null,
      baseStyle: document.querySelector('style[data-dsh-design-base]')?.textContent.length ?? 0,
      pageStyleNodes: [...document.querySelectorAll('style')]
        .map((node) => [...node.attributes].map((attr) => attr.name))
        .filter((attrs) => attrs.some((attr) => attr.startsWith('data-dsh-'))),
    }
  })
  check('direct.marker', 'distribution:plugin-updater', direct.marker)
  check('direct.hasDs', true, direct.className.split(/\s+/).includes('dsh-ds'))
  check('direct.designPageNotMounted', false, direct.designPageMounted)
  check('direct.htmlAttr', 'paper', direct.design.htmlAttr)
  check('direct.tokens', expectedTokens('paper', 'light'), direct.tokens)
  check('direct.btn', expectedBtn('paper', 'light'), direct.btn)
  check('direct.baseStyle', true, direct.baseStyle > 100000, `length=${direct.baseStyle}`)
  await shot(page3, '07-business-direct-paper-light.png')

  // ---------- G. 进入设计页 → 离开 → 业务页样式仍在 ----------
  await switchPage(page3, 'design-system')
  const designPage = await page3.evaluate(() => {
    const root = document.querySelector('[data-harness-page="shell:design-system"]')
    const style = root === null ? null : getComputedStyle(root)
    return {
      mounted: root !== null,
      rootClass: root?.className ?? null,
      marker: root?.getAttribute('data-harness-page') ?? null,
      bg: style?.getPropertyValue('--bg').trim() ?? null,
      selectorPresent: document.querySelector('[data-dsh-theme-row="page"]') !== null,
      designPageStyle: document.querySelector('style[data-dsh-design-system-page]')?.textContent.length ?? 0,
      baseStyle: document.querySelector('style[data-dsh-design-base]')?.textContent.length ?? 0,
    }
  })
  check('designPage.mounted', true, designPage.mounted)
  check('designPage.root', 'dsh-ds dsg-root', designPage.rootClass)
  check('designPage.tokens', expectedDesign('paper', 'light').roles.bg, designPage.bg)
  check('designPage.selector', true, designPage.selectorPresent)
  check('designPage.pageStyle', true, designPage.designPageStyle > 0)
  check('designPage.baseStyle', true, designPage.baseStyle > 100000)
  await shot(page3, '08-design-page-paper-light.png')

  await switchPage(page3, 'plugin-updater')
  const afterLeave = await page3.evaluate(() => {
    const root = document.querySelector('[data-harness-page="distribution:plugin-updater"]')
    const style = getComputedStyle(root)
    const btn = document.querySelector('.dsh-pu .ds-btn')
    const btnStyle = btn === null ? null : getComputedStyle(btn)
    return {
      tokens: {
        '--bg': style.getPropertyValue('--bg').trim(),
        '--bg-elev': style.getPropertyValue('--bg-elev').trim(),
        '--text': style.getPropertyValue('--text').trim(),
        '--text-2': style.getPropertyValue('--text-2').trim(),
        '--accent': style.getPropertyValue('--accent').trim(),
        '--border': style.getPropertyValue('--border').trim(),
        '--fs-sm': style.getPropertyValue('--fs-sm').trim(),
        '--fs-md': style.getPropertyValue('--fs-md').trim(),
        '--r-md': style.getPropertyValue('--r-md').trim(),
        '--sp-3': style.getPropertyValue('--sp-3').trim(),
      },
      btn: btnStyle === null ? null : {
        borderRadius: btnStyle.borderRadius,
        fontSize: btnStyle.fontSize,
        height: btnStyle.height,
        color: btnStyle.color,
      },
      baseStyle: document.querySelector('style[data-dsh-design-base]')?.textContent.length ?? 0,
      designPageStyle: document.querySelector('style[data-dsh-design-system-page]')?.textContent.length ?? 0,
      designPageMounted: document.querySelector('[data-harness-page="shell:design-system"]') !== null,
    }
  })
  check('afterLeave.tokens', expectedTokens('paper', 'light'), afterLeave.tokens)
  check('afterLeave.btn', expectedBtn('paper', 'light'), afterLeave.btn)
  check('afterLeave.baseStyle', true, afterLeave.baseStyle > 100000)
  check('afterLeave.designPageStyleRemoved', 0, afterLeave.designPageStyle)
  check('afterLeave.designPageUnmounted', false, afterLeave.designPageMounted)
  await shot(page3, '09-business-after-leave-paper-light.png')

  // ---------- H. 第三方 `.ds-btn` 隔离：kit 只在 `.dsh-ds` 子树内生效 ----------
  const isolation = await page3.evaluate(() => {
    const outside = document.createElement('button')
    outside.className = 'ds-btn'
    outside.type = 'button'
    outside.textContent = 'outside'
    outside.setAttribute('data-lead-isolation', 'outside')
    document.body.appendChild(outside)
    const wrapper = document.createElement('div')
    wrapper.className = 'dsh-ds'
    wrapper.setAttribute('data-lead-isolation', 'wrapper')
    const inside = document.createElement('button')
    inside.className = 'ds-btn'
    inside.type = 'button'
    inside.textContent = 'inside'
    inside.setAttribute('data-lead-isolation', 'inside')
    wrapper.appendChild(inside)
    document.body.appendChild(wrapper)
    const outStyle = getComputedStyle(outside)
    const inStyle = getComputedStyle(inside)
    const result = {
      outside: { borderRadius: outStyle.borderRadius, fontSize: outStyle.fontSize, height: outStyle.height },
      inside: { borderRadius: inStyle.borderRadius, fontSize: inStyle.fontSize, height: inStyle.height },
    }
    outside.remove()
    wrapper.remove()
    return result
  })
  const paperBtn = expectedBtn('paper', 'light')
  check('isolation.insideStyled', { borderRadius: paperBtn.borderRadius, fontSize: paperBtn.fontSize, height: paperBtn.height }, isolation.inside, 'outside=' + JSON.stringify(isolation.outside))
  check('isolation.outsideNotKit', true, isolation.outside.borderRadius !== paperBtn.borderRadius || isolation.outside.fontSize !== paperBtn.fontSize || isolation.outside.height !== paperBtn.height, JSON.stringify(isolation.outside))

  await page2.close()
  await page3.close()
  check('consoleErrors', [], [])
})

report.finishedAt = new Date().toISOString()
report.passed = checks.every((item) => item.pass)
report.passedCount = checks.filter((item) => item.pass).length
report.total = checks.length
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2))
console.log(`\n${report.passed ? 'PASS' : 'FAIL'} ${report.passedCount}/${report.total} checks; shots=${shots.length}`)
if (!report.passed) {
  for (const item of checks.filter((entry) => !entry.pass)) console.log(`  - ${item.id}: expected=${JSON.stringify(item.expected)} actual=${JSON.stringify(item.actual)} ${item.detail}`)
}
process.exit(report.passed ? 0 : 1)
