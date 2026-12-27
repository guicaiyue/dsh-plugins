#!/usr/bin/env node
/**
 * DSG6 阶段 4 · shell 外壳迁移证据：在 3080（dsh-dev 容器）上真跑迁移后的驾驶舱、左侧面板与设置节。
 *
 *   node docs/plan/design-system/evidence/migrate-shell/capture.mjs
 *   node docs/plan/design-system/evidence/migrate-shell/capture.mjs --designs stone --modes light
 *
 * 覆盖（三套设计 stone/mist/paper × 浅/深色；深色用 `body[data-ds-dark-theme]`，与 pilot 同款）：
 *   - 首页 / 新会话入口：宿主侧栏里的「集合」行（折叠、选中标记、aria 契约）；
 *   - 左侧面板浮层：悬停打开（不抢焦点）、`ds-menu` 表面、两列条目、选中项、底部提示；
 *   - 驾驶舱：`.dwc-root` 角色变量、`.ds-tabs__tab` 标签（12 个页面、roving tabIndex、选中态）、
 *     `ds-badge` 计数、两次标签切换、键盘 ←→/Home/End、点「新建会话」关掉驾驶舱回到首页；
 *   - 设置 → 左栏菜单：`ds-switch` 开关、`ds-btn--sm` 动作按钮、`ds-badge` 状态徽标、`ds-card`
 *     面板与说明卡；切换隐藏项、关掉集合模式后的侧栏变化；
 *   - 只在首个设计组合补跑交互态：首次使用（未选中）点集合行 → 卡片打开并焦点进入、
 *     键盘环/方向键/Tab 圈/Esc 还焦点、悬停离开关闭；集合模式关时的面板行 + 宿主「更多」菜单；
 *     读取失败时的 `ds-alert` 错误条。
 *
 * 左侧面板状态全部用 `page.route` mock 成受控夹具（不读/不写 3080 容器的真实 `~/.dsh/left-panel.json`）。
 * 每个状态记录：角色变量与 expectedDesign 比对、`.ds-tabs__tab` / `.ds-badge` / `.ds-btn--sm` /
 * `.ds-card` 计算样式与 expectedComponent 比对、共享组件计数、模块样式标签与控制台错误（必须 0）。
 *
 * 输出：`screens/<design>-<mode>/<name>.png`、`result.json`。不打印/写入 cookie。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  withSession,
  gotoHome,
  storeDesign,
  colorsEqual,
  lengthsEqual,
} from '../../../../../tools/design/system/lib/browser.mjs'
import { expectedDesign, expectedComponent, loadPages } from '../../../../../tools/design/system/lib/design-data.mjs'

const OUT = path.dirname(fileURLToPath(import.meta.url))
const argv = process.argv.slice(2)
const opt = (name, fallback) => {
  const index = argv.indexOf(`--${name}`)
  return index >= 0 && argv[index + 1] !== undefined ? argv[index + 1] : fallback
}
const DESIGNS = opt('designs', 'stone,mist,paper').split(',').filter(Boolean)
const MODES = opt('modes', 'light,dark').split(',').filter(Boolean)

const BASE_URL = 'http://127.0.0.1:3080'
const CARD_ID = 'dsh-leftpanel-card'
const CARD_TITLE_ID = 'dsh-leftpanel-card-title'
const ROW_SEL = '[data-dsh-leftpanel-collection]'
const CARD_SEL = '[data-dsh-leftpanel-card]'
const PANEL_LABELS = ['插件', '驾驶舱', '自动化任务', '上下文洞察']
const PAGES = loadPages()
const pageInfo = (key) => PAGES.find((page) => page.key === key)

const results = {
  startedAt: new Date().toISOString(),
  baseUrl: BASE_URL,
  designs: DESIGNS,
  modes: MODES,
  shots: [],
  checks: [],
  failures: [],
}
const check = (id, expected, actual, pass) => {
  const ok = pass ?? Object.is(expected, actual)
  results.checks.push({ id, expected, actual, pass: ok })
  if (!ok) console.error(`  ✗ ${id}: expected ${JSON.stringify(expected)} actual ${JSON.stringify(actual)}`)
}
const eq = (id, expected, actual) => check(id, expected, actual, Object.is(expected, actual))
const eqColor = (id, expected, actual) => check(id, expected, actual, colorsEqual(expected, actual))
const eqLen = (id, expected, actual) => check(id, expected, actual, lengthsEqual(expected, actual))
const eqLenAny = (id, expectedList, actual) =>
  check(id, expectedList, actual, expectedList.some((value) => lengthsEqual(value, actual)))
const nearPx = (id, expected, actual) =>
  check(id, expected, actual, typeof actual === 'number' && Math.abs(actual - Number.parseFloat(expected)) <= 0.5)
const truthy = (id, expectedDesc, actual) => check(id, expectedDesc, actual, Boolean(actual))
const includes = (id, needle, haystack) =>
  check(id, needle, haystack, typeof haystack === 'string' && haystack.includes(needle))

/* ───────────────────────────── 受控左侧面板状态（route mock） ───────────────────────────── */

const stateDoc = (overrides = {}) => ({
  version: 1,
  hidden: overrides.hidden ?? [],
  collection: { enabled: true, selectedId: 'cockpit', ...(overrides.collection ?? {}) },
})

async function installState(page, initial) {
  const state = JSON.parse(JSON.stringify(initial))
  const posts = []
  await page.route('**/api/left-panel/state', async (route) => {
    const request = route.request()
    if (request.method() === 'POST') {
      let patch = null
      try {
        patch = JSON.parse(request.postData() ?? '{}')
      } catch {
        patch = null
      }
      if (patch !== null) {
        posts.push(patch)
        if (Array.isArray(patch.hidden)) state.hidden = patch.hidden
        if (patch.collection !== undefined) state.collection = patch.collection
      }
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(state) })
  })
  return { state, posts }
}

async function installFailingState(page) {
  await page.route('**/api/left-panel/state', async (route) => {
    await route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"mock"}' })
  })
}

/* ───────────────────────────── 页面探测 ───────────────────────────── */

const probeHome = (page) =>
  page.evaluate((labels) => {
    const style = (el, props) => {
      if (el === null) return null
      const computed = getComputedStyle(el)
      return Object.fromEntries(props.map((prop) => [prop, computed[prop]]))
    }
    const tokens = (el) => (el === null ? [] : String(el.className ?? '').split(/\s+/).filter(Boolean))
    const row = document.querySelector('[data-dsh-leftpanel-collection]')
    const launcher = document.querySelector('button[aria-label="更多"]')
    return {
      htmlDesign: document.documentElement.dataset.dsDesign ?? null,
      bodyDark: document.body.hasAttribute('data-ds-dark-theme'),
      cockpitPresent: document.querySelector('.dwc-root') !== null,
      row:
        row === null
          ? null
          : {
              tokens: tokens(row),
              text: (row.textContent ?? '').replace(/\s+/g, ' ').trim(),
              hasPopup: row.getAttribute('aria-haspopup'),
              controls: row.getAttribute('aria-controls'),
              expanded: row.getAttribute('aria-expanded'),
              hasSelection: row.getAttribute('data-has-selection'),
              collapsed: row.getAttribute('data-collapsed'),
              rect: row.getBoundingClientRect().toJSON(),
              cs: style(row, ['color', 'fontSize', 'lineHeight', 'minHeight', 'borderRadius']),
            },
      launcher:
        launcher === null
          ? null
          : {
              visible: launcher.offsetParent !== null,
              wrapperHidden: launcher.closest('[data-dsh-leftpanel-more-hidden]') !== null,
            },
      panelRows: labels.map((label) => {
        const node = document.querySelector(`button[aria-label="${label}"]`)
        return { label, count: node === null ? 0 : 1, visible: node !== null && node.offsetParent !== null }
      }),
    }
  }, PANEL_LABELS)

const probeCard = (page) =>
  page.evaluate((ids) => {
    const card = document.querySelector('[data-dsh-leftpanel-card]')
    if (card === null) return { present: false }
    const style = (el, props) => {
      if (el === null) return null
      const computed = getComputedStyle(el)
      return Object.fromEntries(props.map((prop) => [prop, computed[prop]]))
    }
    const tokens = (el) => (el === null ? [] : String(el.className ?? '').split(/\s+/).filter(Boolean))
    const vars = (el, names) => {
      const computed = getComputedStyle(el)
      return Object.fromEntries(names.map((name) => [name, computed.getPropertyValue(name).trim()]))
    }
    const row = document.querySelector('[data-dsh-leftpanel-collection]')
    const menu = card.querySelector('.ds-menu')
    const title = card.querySelector('.lp-fly-title')
    const items = [...card.querySelectorAll('.lp-fly-item')]
    const focused = items.find((item) => item.getAttribute('data-focus') === 'true') ?? null
    const foot = card.querySelector('.lp-fly-foot')
    const kbd = card.querySelector('.ds-kbd')
    const active = document.activeElement
    const itemRect = (item) => item.getBoundingClientRect()
    const columns = { 0: 0, 1: 0 }
    for (const item of items) {
      const column = item.getAttribute('data-column')
      if (column === '0' || column === '1') columns[column] += 1
    }
    return {
      present: true,
      hidden: card.hidden,
      tokens: tokens(card),
      role: card.getAttribute('role'),
      modal: card.getAttribute('aria-modal'),
      labelledby: card.getAttribute('aria-labelledby'),
      tabindex: card.getAttribute('tabindex'),
      rect: card.getBoundingClientRect().toJSON(),
      rowExpanded: row === null ? null : row.getAttribute('aria-expanded'),
      title:
        title === null
          ? null
          : { tag: title.tagName, id: title.getAttribute('id'), text: (title.textContent ?? '').trim(), rect: title.getBoundingClientRect().toJSON() },
      menu:
        menu === null
          ? null
          : {
              tokens: tokens(menu),
              bg: style(menu, ['backgroundColor']).backgroundColor,
              borderW: style(menu, ['borderTopWidth']).borderTopWidth,
              borderColor: style(menu, ['borderTopColor']).borderTopColor,
              paddingTop: style(menu, ['paddingTop']).paddingTop,
              radius: style(menu, ['borderRadius']).borderRadius,
              backdrop: style(menu, ['backdropFilter']).backdropFilter,
              shadow: style(menu, ['boxShadow']).boxShadow,
              rect: menu.getBoundingClientRect().toJSON(),
              vars: vars(menu, ['--bg-menu', '--bg-hover', '--text', '--text-2', '--text-3', '--border', '--accent']),
            },
      items: items.map((item) => ({
        id: item.getAttribute('data-id'),
        more: item.getAttribute('data-more-label'),
        name: (item.querySelector('.lp-fly-item-name')?.textContent ?? '').trim(),
        column: item.getAttribute('data-column'),
        state: item.getAttribute('data-state'),
        focus: item.getAttribute('data-focus'),
        highlighted: item.hasAttribute('data-highlighted'),
        tokens: tokens(item),
        rect: itemRect(item).toJSON(),
        h: itemRect(item).height,
        color: style(item, ['color']).color,
        bg: style(item, ['backgroundColor']).backgroundColor,
        padLeft: style(item, ['paddingLeft']).paddingLeft,
        fontSize: style(item, ['fontSize']).fontSize,
        borderRadius: style(item, ['borderRadius']).borderRadius,
      })),
      focusedId: focused === null ? null : focused.getAttribute('data-id'),
      focusedMore: focused === null ? null : focused.getAttribute('data-more-label'),
      selectedIds: items.filter((item) => item.getAttribute('data-state') === 'checked').map((item) => item.getAttribute('data-id')),
      columns,
      kbdCount: card.querySelectorAll('.ds-kbd').length,
      kbd: kbd === null ? null : { tokens: tokens(kbd), fontSize: style(kbd, ['fontSize']).fontSize },
      foot:
        foot === null
          ? null
          : {
              borderW: style(foot, ['borderTopWidth']).borderTopWidth,
              borderColor: style(foot, ['borderTopColor']).borderTopColor,
              color: style(foot, ['color']).color,
              fontSize: style(foot, ['fontSize']).fontSize,
            },
      activeInCard: active !== null && card.contains(active),
      activeId: active === null ? null : active.getAttribute('data-id'),
      activeMore: active === null ? null : active.getAttribute('data-more-label'),
      activeTag: active === null ? null : active.tagName,
      activeIsRow: active === row,
      ids,
    }
  }, { row: ROW_SEL })

const probeCockpit = (page) =>
  page.evaluate(() => {
    const root = document.querySelector('.dwc-root')
    if (root === null) return { present: false }
    const style = (el, props) => {
      if (el === null) return null
      const computed = getComputedStyle(el)
      return Object.fromEntries(props.map((prop) => [prop, computed[prop]]))
    }
    const tokens = (el) => (el === null ? [] : String(el.className ?? '').split(/\s+/).filter(Boolean))
    const vars = (el, names) => {
      const computed = getComputedStyle(el)
      return Object.fromEntries(names.map((name) => [name, computed.getPropertyValue(name).trim()]))
    }
    const tabsEl = root.querySelector('.dwc-tabs')
    const tabs = [...root.querySelectorAll('.dwc-tab')]
    const selected = tabs.find((tab) => tab.getAttribute('aria-selected') === 'true') ?? null
    const others = tabs.filter((tab) => tab !== selected)
    const count = root.querySelector('.dwc-count')
    const content = root.querySelector('.dwc-content')
    const markers = content === null ? [] : [...content.querySelectorAll('[data-harness-page]')].map((node) => node.getAttribute('data-harness-page'))
    const emptyEl = root.querySelector('.dwc-empty')
    return {
      present: true,
      tokens: tokens(root),
      bg: style(root, ['backgroundColor']).backgroundColor,
      color: style(root, ['color']).color,
      fontSize: style(root, ['fontSize']).fontSize,
      vars: vars(root, ['--bg', '--text', '--text-2', '--text-3', '--border', '--accent']),
      tabs: {
        count: tabs.length,
        tokens: tokens(tabsEl),
        borderBottomW: style(tabsEl, ['borderBottomWidth']).borderBottomWidth,
        borderBottomColor: style(tabsEl, ['borderBottomColor']).borderBottomColor,
        labels: tabs.map((tab) => (tab.textContent ?? '').trim()),
        tabIndexes: tabs.map((tab) => tab.getAttribute('tabindex')),
      },
      selected:
        selected === null
          ? null
          : {
              label: (selected.textContent ?? '').trim(),
              tokens: tokens(selected),
              ariaSelected: selected.getAttribute('aria-selected'),
              tabindex: selected.getAttribute('tabindex'),
              color: style(selected, ['color']).color,
              height: selected.getBoundingClientRect().height,
              fontSize: style(selected, ['fontSize']).fontSize,
              fontWeight: style(selected, ['fontWeight']).fontWeight,
            },
      others: others.map((tab) => ({
        label: (tab.textContent ?? '').trim(),
        tabindex: tab.getAttribute('tabindex'),
        color: style(tab, ['color']).color,
      })),
      count:
        count === null
          ? null
          : {
              tokens: tokens(count),
              text: (count.textContent ?? '').trim(),
              bg: style(count, ['backgroundColor']).backgroundColor,
              color: style(count, ['color']).color,
              borderW: style(count, ['borderTopWidth']).borderTopWidth,
              borderColor: style(count, ['borderTopColor']).borderTopColor,
              fontSize: style(count, ['fontSize']).fontSize,
              radius: style(count, ['borderRadius']).borderRadius,
              height: count.getBoundingClientRect().height,
            },
      markers,
      empty: emptyEl === null ? null : { tokens: tokens(emptyEl), text: (emptyEl.textContent ?? '').trim() },
      activeKey: localStorage.getItem('dsh-cockpit:active'),
      activeLabel: selected === null ? null : (selected.textContent ?? '').trim(),
      focusedLabel: document.activeElement === null ? null : (document.activeElement.textContent ?? '').trim(),
      focusedIsSelected: selected !== null && document.activeElement === selected,
    }
  })

const probeSettings = (page) =>
  page.evaluate(() => {
    const root = document.querySelector('.lp-root')
    if (root === null) return null
    const style = (el, props) => {
      if (el === null) return null
      const computed = getComputedStyle(el)
      return Object.fromEntries(props.map((prop) => [prop, computed[prop]]))
    }
    const tokens = (el) => (el === null ? [] : String(el.className ?? '').split(/\s+/).filter(Boolean))
    const vars = (el, names) => {
      const computed = getComputedStyle(el)
      return Object.fromEntries(names.map((name) => [name, computed.getPropertyValue(name).trim()]))
    }
    const switches = [...root.querySelectorAll('.ds-switch')]
    const buttons = [...root.querySelectorAll('button')].filter((node) => tokens(node).includes('ds-btn'))
    const badges = [...root.querySelectorAll('.ds-badge')]
    const cards = [...root.querySelectorAll('.ds-card')]
    const alert = root.querySelector('.lp-err')
    const thumb = root.querySelector('.ds-switch__thumb')
    const note = root.querySelector('.lp-note')
    const panel = root.querySelector('.lp-panel')
    const empty = root.querySelector('.ds-empty')
    return {
      tokens: tokens(root),
      fontSize: style(root, ['fontSize']).fontSize,
      vars: vars(root, ['--bg', '--bg-menu', '--text', '--text-2', '--text-3', '--border', '--accent', '--warn', '--danger']),
      h1: (root.querySelector('.lp-h1')?.textContent ?? '').trim(),
      meta: (root.querySelector('.lp-meta')?.textContent ?? '').trim(),
      switches: switches.map((node) => ({
        tokens: tokens(node),
        state: node.getAttribute('data-state'),
        checked: node.getAttribute('aria-checked'),
        label: node.getAttribute('aria-label'),
        cs: style(node, ['width', 'height', 'borderRadius', 'backgroundColor']),
        childTokens: tokens(node.firstElementChild),
      })),
      thumb:
        thumb === null
          ? null
          : { tokens: tokens(thumb), cs: style(thumb, ['width', 'height', 'borderRadius', 'backgroundColor']) },
      buttons: buttons.map((node) => ({
        tokens: tokens(node),
        text: (node.textContent ?? '').trim(),
        cs: style(node, ['height', 'borderRadius', 'fontSize', 'paddingLeft', 'paddingRight']),
      })),
      badges: badges.map((node) => ({
        tokens: tokens(node),
        text: (node.textContent ?? '').trim(),
        cs: style(node, ['fontSize', 'borderRadius', 'backgroundColor', 'color', 'borderTopColor', 'borderTopWidth']),
      })),
      cards: cards.map((node) => ({
        tokens: tokens(node),
        cs: style(node, ['borderRadius', 'paddingTop', 'paddingLeft', 'backgroundColor', 'borderTopColor', 'borderTopWidth', 'overflow']),
      })),
      panelPad: panel === null ? null : style(panel, ['paddingTop']).paddingTop,
      notePad: note === null ? null : { top: style(note, ['paddingTop']).paddingTop, left: style(note, ['paddingLeft']).paddingLeft },
      alert:
        alert === null
          ? null
          : {
              tokens: tokens(alert),
              role: alert.getAttribute('role'),
              text: (alert.textContent ?? '').trim(),
              cs: style(alert, ['borderRadius', 'paddingTop', 'paddingLeft', 'backgroundColor', 'borderTopColor', 'fontSize']),
              bodyTokens: tokens(alert.firstElementChild),
              textTokens: tokens(alert.querySelector('.ds-alert__text')),
              textColor: style(alert.querySelector('.ds-alert__text'), ['color']).color,
            },
      empty:
        empty === null
          ? null
          : { tokens: tokens(empty), text: (empty.textContent ?? '').trim(), textTokens: tokens(empty.querySelector('.ds-empty__text')) },
      counts: {
        switch: switches.length,
        button: buttons.length,
        badge: badges.length,
        card: cards.length,
        empty: root.querySelectorAll('.ds-empty').length,
      },
    }
  })

/* ───────────────────────────── 断言 ───────────────────────────── */

const checkHome = (prefix, p, design, designId, mode) => {
  eq(`${prefix}/home:html-design`, designId, p.htmlDesign)
  eq(`${prefix}/home:body-dark`, mode === 'dark', p.bodyDark)
  eq(`${prefix}/home:cockpit-closed`, false, p.cockpitPresent)
  truthy(`${prefix}/home:row-present`, 'row exists', p.row !== null)
  if (p.row === null) return
  truthy(`${prefix}/home:row-lp-coll`, 'lp-coll', p.row.tokens.includes('lp-coll'))
  truthy(`${prefix}/home:row-dsh-ds`, 'dsh-ds', p.row.tokens.includes('dsh-ds'))
  eq(`${prefix}/home:row-haspopup`, 'dialog', p.row.hasPopup)
  eq(`${prefix}/home:row-controls`, CARD_ID, p.row.controls)
  eq(`${prefix}/home:row-expanded-closed`, 'false', p.row.expanded)
  eq(`${prefix}/home:row-has-selection`, 'true', p.row.hasSelection)
  includes(`${prefix}/home:row-text`, '集合', p.row.text)
  includes(`${prefix}/home:row-text-selection`, '驾驶舱', p.row.text)
  eqColor(`${prefix}/home:row-color`, design.roles.text, p.row.cs.color)
  eqLen(`${prefix}/home:row-minheight`, design.scales['--ctl-lg'], p.row.cs.minHeight)
  eqLen(`${prefix}/home:row-radius`, design.scales['--r-md'], p.row.cs.borderRadius)
  eqLen(`${prefix}/home:row-fontsize`, design.scales['--fs-md'], p.row.cs.fontSize)
  truthy(`${prefix}/home:launcher-present`, 'launcher exists', p.launcher !== null)
  if (p.launcher !== null) {
    eq(`${prefix}/home:launcher-hidden`, false, p.launcher.visible)
    eq(`${prefix}/home:launcher-folded`, true, p.launcher.wrapperHidden)
  }
  eq(`${prefix}/home:panel-rows-folded`, 0, p.panelRows.filter((row) => row.visible).length)
}

const checkCard = (prefix, p, design, options = {}) => {
  const { expectFocusOutside = true, expectSelected = ['cockpit'] } = options
  truthy(`${prefix}/card:present`, 'card exists', p.present === true)
  if (p.present !== true) return
  eq(`${prefix}/card:hidden`, false, p.hidden)
  truthy(`${prefix}/card:lp-fly`, 'lp-fly', p.tokens.includes('lp-fly'))
  truthy(`${prefix}/card:dsh-ds`, 'dsh-ds', p.tokens.includes('dsh-ds'))
  eq(`${prefix}/card:role`, 'dialog', p.role)
  eq(`${prefix}/card:aria-modal`, 'true', p.modal)
  eq(`${prefix}/card:labelledby`, CARD_TITLE_ID, p.labelledby)
  eq(`${prefix}/card:tabindex`, '-1', p.tabindex)
  eq(`${prefix}/card:row-expanded`, 'true', p.rowExpanded)
  truthy(`${prefix}/card:title-present`, 'title exists', p.title !== null)
  if (p.title !== null) {
    eq(`${prefix}/card:title-tag`, 'H2', p.title.tag)
    eq(`${prefix}/card:title-id`, CARD_TITLE_ID, p.title.id)
    eq(`${prefix}/card:title-text`, '集合', p.title.text)
    check(`${prefix}/card:title-sr-only`, 'width <= 1px', p.title.rect.width, p.title.rect.width <= 1.5)
  }
  truthy(`${prefix}/card:menu-present`, 'menu exists', p.menu !== null)
  if (p.menu !== null) {
    truthy(`${prefix}/card:menu-ds-menu`, 'ds-menu', p.menu.tokens.includes('ds-menu'))
    truthy(`${prefix}/card:menu-lp-fly-menu`, 'lp-fly-menu', p.menu.tokens.includes('lp-fly-menu'))
    check(`${prefix}/card:menu-painted`, 'background not transparent', p.menu.bg, p.menu.bg !== 'rgba(0, 0, 0, 0)' && p.menu.bg !== 'transparent')
    eqLen(`${prefix}/card:menu-border-width`, '1px', p.menu.borderW)
    eqColor(`${prefix}/card:menu-border-color`, design.roles['border-strong'], p.menu.borderColor)
    eqLen(`${prefix}/card:menu-padding`, design.scales['--sp-1'], p.menu.paddingTop)
    eqLenAny(`${prefix}/card:menu-radius`, [design.scales['--r-sm'], design.scales['--r-md']], p.menu.radius)
    includes(`${prefix}/card:menu-blur`, 'blur', p.menu.backdrop)
    check(`${prefix}/card:menu-shadow`, 'box-shadow present', p.menu.shadow, p.menu.shadow !== 'none' && p.menu.shadow !== '')
    for (const role of ['--text', '--text-2', '--text-3', '--border', '--accent', '--bg-menu', '--bg-hover']) {
      eqColor(`${prefix}/card:menu-var(${role})`, design.roles[role.slice(2)], p.menu.vars[role])
    }
    check(`${prefix}/card:menu-width`, 448, p.menu.rect.width, Math.abs(p.menu.rect.width - 448) <= 1)
  }
  eq(`${prefix}/card:item-count`, 6, p.items.length)
  const panelIds = p.items
    .filter((item) => item.id !== null)
    .map((item) => item.id)
    .sort()
    .join(',')
  eq(`${prefix}/card:panel-ids`, 'cockpit,dsh-context,plugins,schedules', panelIds)
  const moreLabels = p.items.filter((item) => item.more !== null).map((item) => item.more)
  includes(`${prefix}/card:more-browse`, '浏览更多插件', moreLabels.join('|'))
  includes(`${prefix}/card:more-create`, '创建你的插件', moreLabels.join('|'))
  eq(`${prefix}/card:columns`, JSON.stringify({ 0: 3, 1: 3 }), JSON.stringify(p.columns))
  const first = p.items[0]
  if (first !== undefined) {
    truthy(`${prefix}/card:item-lp-fly-item`, 'lp-fly-item', first.tokens.includes('lp-fly-item'))
    truthy(`${prefix}/card:item-ds-menu__item`, 'ds-menu__item', first.tokens.includes('ds-menu__item'))
    eq(`${prefix}/card:item-focus-first`, 'true', first.focus)
    eq(`${prefix}/card:item-highlight-first`, true, first.highlighted)
    eqColor(`${prefix}/card:item-color`, design.roles.text, first.color)
    eqColor(`${prefix}/card:item-focus-bg`, design.roles['bg-hover'], first.bg)
    nearPx(`${prefix}/card:item-height`, design.scales['--ctl-md'], first.h)
    eqLen(`${prefix}/card:item-padding-left`, design.scales['--sp-3'], first.padLeft)
    eqLen(`${prefix}/card:item-fontsize`, design.scales['--fs-xs'], first.fontSize)
    eqLen(`${prefix}/card:item-radius`, design.scales['--r-sm'], first.borderRadius)
  }
  eq(`${prefix}/card:selected-cockpit`, JSON.stringify(expectSelected), JSON.stringify(p.selectedIds))
  check(`${prefix}/card:kbd-count`, '>= 2', p.kbdCount, p.kbdCount >= 2)
  if (p.kbd !== null) {
    truthy(`${prefix}/card:kbd-class`, 'ds-kbd', p.kbd.tokens.includes('ds-kbd'))
    eqLen(`${prefix}/card:kbd-fontsize`, design.scales['--fs-2xs'], p.kbd.fontSize)
  }
  if (p.foot !== null) {
    eqLen(`${prefix}/card:foot-border-width`, '1px', p.foot.borderW)
    eqColor(`${prefix}/card:foot-border-color`, design.roles.border, p.foot.borderColor)
    eqColor(`${prefix}/card:foot-color`, design.roles['text-3'], p.foot.color)
    eqLen(`${prefix}/card:foot-fontsize`, design.scales['--fs-2xs'], p.foot.fontSize)
  }
  check(
    `${prefix}/card:rect-in-viewport`,
    'inside 1440x900',
    p.rect,
    p.rect.left >= 0 && p.rect.top >= 0 && p.rect.right <= 1441 && p.rect.bottom <= 901,
  )
  if (expectFocusOutside) eq(`${prefix}/card:hover-does-not-steal-focus`, false, p.activeInCard)
  else eq(`${prefix}/card:focus-in-card`, true, p.activeInCard)
}

const checkCockpit = (prefix, p, design, designId, mode, recipes) => {
  const { tabs: tabsRecipe, badge: badgeRecipe } = recipes
  truthy(`${prefix}/cockpit:present`, 'cockpit root exists', p.present === true)
  if (p.present !== true) return
  truthy(`${prefix}/cockpit:dwc-root`, 'dwc-root', p.tokens.includes('dwc-root'))
  truthy(`${prefix}/cockpit:dsh-ds`, 'dsh-ds', p.tokens.includes('dsh-ds'))
  eqColor(`${prefix}/cockpit:bg`, design.roles.bg, p.bg)
  eqColor(`${prefix}/cockpit:color`, design.roles.text, p.color)
  eqLen(`${prefix}/cockpit:fontsize`, design.scales['--fs-sm'], p.fontSize)
  for (const role of ['--bg', '--text', '--text-2', '--text-3', '--border', '--accent']) {
    eqColor(`${prefix}/cockpit:var(${role})`, design.roles[role.slice(2)], p.vars[role])
  }
  eq(`${prefix}/cockpit:tabs-count`, 12, p.tabs.count)
  truthy(`${prefix}/cockpit:tabs-ds-tabs`, 'ds-tabs', p.tabs.tokens.includes('ds-tabs'))
  eqLen(`${prefix}/cockpit:tabs-border-width`, '1px', p.tabs.borderBottomW)
  eqColor(`${prefix}/cockpit:tabs-border-color`, design.roles.border, p.tabs.borderBottomColor)
  eq(`${prefix}/cockpit:tabs-labels`, 12, p.tabs.labels.length)
  truthy(`${prefix}/cockpit:selected-present`, 'selected tab exists', p.selected !== null)
  if (p.selected !== null) {
    truthy(`${prefix}/cockpit:selected-dwc-tab`, 'dwc-tab', p.selected.tokens.includes('dwc-tab'))
    truthy(`${prefix}/cockpit:selected-ds-tabs__tab`, 'ds-tabs__tab', p.selected.tokens.includes('ds-tabs__tab'))
    eq(`${prefix}/cockpit:selected-aria-selected`, 'true', p.selected.ariaSelected)
    eq(`${prefix}/cockpit:selected-tabindex`, '0', p.selected.tabindex)
    eqColor(`${prefix}/cockpit:selected-color`, design.roles.text, p.selected.color)
    nearPx(`${prefix}/cockpit:selected-height`, tabsRecipe.height, p.selected.height)
    eqLen(`${prefix}/cockpit:selected-fontsize`, tabsRecipe.fontSize, p.selected.fontSize)
  }
  check(`${prefix}/cockpit:unselected-tabindex`, '-1 (all)', p.others.map((tab) => tab.tabindex), p.others.length > 0 && p.others.every((tab) => tab.tabindex === '-1'))
  check(
    `${prefix}/cockpit:unselected-color`,
    design.roles['text-2'],
    p.others[0]?.color,
    p.others.length > 0 && p.others.every((tab) => colorsEqual(design.roles['text-2'], tab.color)),
  )
  truthy(`${prefix}/cockpit:count-present`, 'count badge exists', p.count !== null)
  if (p.count !== null) {
    truthy(`${prefix}/cockpit:count-dwc-count`, 'dwc-count', p.count.tokens.includes('dwc-count'))
    truthy(`${prefix}/cockpit:count-ds-badge`, 'ds-badge', p.count.tokens.includes('ds-badge'))
    eq(`${prefix}/cockpit:count-text`, '12 个页面', p.count.text)
    eqColor(`${prefix}/cockpit:count-bg`, design.roles['bg-menu'], p.count.bg)
    eqColor(`${prefix}/cockpit:count-color`, design.roles['text-2'], p.count.color)
    eqLen(`${prefix}/cockpit:count-border-width`, '1px', p.count.borderW)
    eqColor(`${prefix}/cockpit:count-border-color`, design.roles.border, p.count.borderColor)
    eqLen(`${prefix}/cockpit:count-radius`, badgeRecipe.borderRadius, p.count.radius)
    eqLen(`${prefix}/cockpit:count-fontsize`, badgeRecipe.fontSize, p.count.fontSize)
  }
  eq(`${prefix}/cockpit:page-marker-count`, 1, p.markers.length)
}

const checkCockpitTab = (prefix, p, key, options = {}) => {
  const { allowNoStoredKey = false } = options
  const info = pageInfo(key)
  eq(`${prefix}/cockpit:selected-label`, info.label, p.activeLabel)
  if (allowNoStoredKey) {
    check(`${prefix}/cockpit:active-key`, 'null|' + key, p.activeKey, p.activeKey === null || p.activeKey === key)
  } else {
    eq(`${prefix}/cockpit:active-key`, key, p.activeKey)
  }
  eq(`${prefix}/cockpit:marker`, info.marker, p.markers[0])
  eq(`${prefix}/cockpit:selected-tabindex`, '0', p.selected?.tabindex)
  check(
    `${prefix}/cockpit:others-tabindex`,
    '-1 (all)',
    p.others.map((tab) => tab.tabindex),
    p.others.length > 0 && p.others.every((tab) => tab.tabindex === '-1'),
  )
}

const checkSettings = (prefix, p, design, designId, recipes) => {
  const { card: cardRecipe, badge: badgeRecipe, buttonSm } = recipes
  truthy(`${prefix}/settings:root-present`, '.lp-root exists', p !== null)
  if (p === null) return
  truthy(`${prefix}/settings:dsh-ds`, 'dsh-ds', p.tokens.includes('dsh-ds'))
  eq(`${prefix}/settings:h1`, '左栏菜单', p.h1)
  includes(`${prefix}/settings:meta`, '共 4 项', p.meta)
  includes(`${prefix}/settings:meta-hidden`, '已隐藏 1 项', p.meta)
  for (const role of ['--text', '--text-2', '--text-3', '--border', '--accent']) {
    eqColor(`${prefix}/settings:var(${role})`, design.roles[role.slice(2)], p.vars[role])
  }
  eqLen(`${prefix}/settings:fontsize`, design.scales['--fs-sm'], p.fontSize)
  eq(`${prefix}/settings:switch-count`, 5, p.switches.length)
  const switchLabels = p.switches.map((item) => item.label)
  for (const label of [
    '集合模式 — 已开启',
    '插件 — 显示中',
    '驾驶舱 — 显示中',
    '自动化任务 — 已隐藏',
    '上下文洞察 — 显示中',
  ]) {
    truthy(`${prefix}/settings:switch-label(${label})`, label, switchLabels.includes(label))
  }
  eq(
    `${prefix}/settings:switch-states`,
    JSON.stringify(['checked', 'checked', 'checked', 'unchecked', 'checked']),
    JSON.stringify(p.switches.map((item) => item.state)),
  )
  check(
    `${prefix}/settings:switch-checked-aria`,
    'aria-checked mirrors data-state',
    p.switches.map((item) => `${item.state}/${item.checked}`),
    p.switches.every((item) => item.checked === (item.state === 'checked' ? 'true' : 'false')),
  )
  const checkedSwitch = p.switches.find((item) => item.state === 'checked')
  const uncheckedSwitch = p.switches.find((item) => item.state === 'unchecked')
  truthy(`${prefix}/settings:switch-checked-exists`, 'checked switch exists', checkedSwitch !== undefined)
  truthy(`${prefix}/settings:switch-unchecked-exists`, 'unchecked switch exists', uncheckedSwitch !== undefined)
  if (checkedSwitch !== undefined) {
    truthy(`${prefix}/settings:switch-ds-switch`, 'ds-switch', checkedSwitch.tokens.includes('ds-switch'))
    eqLen(`${prefix}/settings:switch-width`, '34px', checkedSwitch.cs.width)
    eqLen(`${prefix}/settings:switch-height`, '20px', checkedSwitch.cs.height)
    eqLen(`${prefix}/settings:switch-radius`, '999px', checkedSwitch.cs.borderRadius)
    eqColor(`${prefix}/settings:switch-checked-bg`, design.roles.accent, checkedSwitch.cs.backgroundColor)
    truthy(`${prefix}/settings:switch-thumb`, 'ds-switch__thumb', checkedSwitch.childTokens.includes('ds-switch__thumb'))
  }
  if (p.thumb !== null) {
    truthy(`${prefix}/settings:thumb-ds-switch__thumb`, 'ds-switch__thumb', p.thumb.tokens.includes('ds-switch__thumb'))
    eqLen(`${prefix}/settings:thumb-width`, '16px', p.thumb.cs.width)
    eqLen(`${prefix}/settings:thumb-height`, '16px', p.thumb.cs.height)
    eqLen(`${prefix}/settings:thumb-radius`, '999px', p.thumb.cs.borderRadius)
    eqColor(`${prefix}/settings:thumb-color`, design.roles['on-accent'], p.thumb.cs.backgroundColor)
  }
  const resetButton = p.buttons.find((button) => button.text === '全部显示')
  truthy(`${prefix}/settings:reset-button`, '全部显示 button', resetButton !== undefined)
  if (resetButton !== undefined) {
    truthy(`${prefix}/settings:btn-ds-btn`, 'ds-btn', resetButton.tokens.includes('ds-btn'))
    truthy(`${prefix}/settings:btn-sm`, 'ds-btn--sm', resetButton.tokens.includes('ds-btn--sm'))
    truthy(`${prefix}/settings:btn-neutral`, 'ds-btn--neutral', resetButton.tokens.includes('ds-btn--neutral'))
    eqLen(`${prefix}/settings:btn-height`, buttonSm.height, resetButton.cs.height)
    eqLen(`${prefix}/settings:btn-radius`, buttonSm.borderRadius, resetButton.cs.borderRadius)
    eqLen(`${prefix}/settings:btn-fontsize`, buttonSm.fontSize, resetButton.cs.fontSize)
    eqLen(`${prefix}/settings:btn-padx`, buttonSm.paddingX, resetButton.cs.paddingLeft)
  }
  check(`${prefix}/settings:badge-count`, '>= 8', p.badges.length, p.badges.length >= 8)
  const shownBadge = p.badges.find((badge) => badge.text === '显示中')
  const hiddenBadge = p.badges.find((badge) => badge.text === '已隐藏')
  truthy(`${prefix}/settings:badge-shown`, '显示中 badge', shownBadge !== undefined)
  truthy(`${prefix}/settings:badge-hidden`, '已隐藏 badge', hiddenBadge !== undefined)
  if (shownBadge !== undefined) {
    truthy(`${prefix}/settings:badge-ds-badge`, 'ds-badge', shownBadge.tokens.includes('ds-badge'))
    eqLen(`${prefix}/settings:badge-fontsize`, badgeRecipe.fontSize, shownBadge.cs.fontSize)
    eqLen(`${prefix}/settings:badge-radius`, badgeRecipe.borderRadius, shownBadge.cs.borderRadius)
    eqColor(`${prefix}/settings:badge-bg`, design.roles['bg-menu'], shownBadge.cs.backgroundColor)
    eqColor(`${prefix}/settings:badge-color`, design.roles['text-2'], shownBadge.cs.color)
    eqLen(`${prefix}/settings:badge-border-width`, '1px', shownBadge.cs.borderTopWidth)
    eqColor(`${prefix}/settings:badge-border-color`, design.roles.border, shownBadge.cs.borderTopColor)
  }
  if (hiddenBadge !== undefined) {
    truthy(`${prefix}/settings:hidden-badge-ds-badge`, 'ds-badge', hiddenBadge.tokens.includes('ds-badge'))
    truthy(`${prefix}/settings:hidden-badge-warn`, 'ds-badge--warn', hiddenBadge.tokens.includes('ds-badge--warn'))
    eqColor(`${prefix}/settings:hidden-badge-color`, design.roles.warn, hiddenBadge.cs.color)
  }
  eq(`${prefix}/settings:card-count`, 3, p.cards.length)
  for (const card of p.cards) {
    truthy(`${prefix}/settings:card-ds-card`, 'ds-card', card.tokens.includes('ds-card'))
    eqLen(`${prefix}/settings:card-radius`, cardRecipe.borderRadius, card.cs.borderRadius)
    eqLen(`${prefix}/settings:card-border-width`, '1px', card.cs.borderTopWidth)
    eqColor(`${prefix}/settings:card-border-color`, design.roles.border, card.cs.borderTopColor)
    check(
      `${prefix}/settings:card-painted`,
      'background not transparent',
      card.cs.backgroundColor,
      card.cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && card.cs.backgroundColor !== 'transparent',
    )
  }
  eqLen(`${prefix}/settings:panel-padding`, '0px', p.panelPad)
  eqLen(`${prefix}/settings:note-padding-top`, design.scales['--sp-3'], p.notePad?.top)
  eqLen(`${prefix}/settings:note-padding-left`, design.scales['--sp-4'], p.notePad?.left)
  eq(`${prefix}/settings:alert-absent`, null, p.alert)
  eq(`${prefix}/settings:empty-absent`, null, p.empty)
}

/* ───────────────────────────── 流程 ───────────────────────────── */

const seedDesign = async (page, designId, mode) => {
  await gotoHome(page)
  await storeDesign(page, designId)
  await gotoHome(page)
  if (mode === 'dark') await page.evaluate(() => document.body.setAttribute('data-ds-dark-theme', ''))
  await page.waitForTimeout(500)
}

const openSettingsSection = async (page) => {
  await page.locator('button[aria-label="账号菜单"]').first().click({ timeout: 8000 })
  await page.waitForSelector('[role="menuitem"]', { timeout: 8000 })
  await page.getByRole('menuitem', { name: '设置' }).first().click({ timeout: 5000 })
  await page.waitForTimeout(800)
  await page.getByText('左栏菜单', { exact: true }).first().click({ timeout: 8000 })
  await page.waitForSelector('.lp-root', { timeout: 8000 })
  await page.waitForTimeout(600)
}

for (const designId of DESIGNS) {
  for (const mode of MODES) {
    const design = expectedDesign(designId, mode)
    const recipes = {
      tabs: expectedComponent(designId, 'tabs'),
      badge: expectedComponent(designId, 'badge'),
      card: expectedComponent(designId, 'card'),
      buttonSm: expectedComponent(designId, 'button', 'sm'),
    }
    const prefix = `${designId}-${mode}`
    const singleton = designId === DESIGNS[0] && mode === MODES[0]
    console.error(`\n=== ${prefix} ===`)
    await withSession({}, async ({ page, consoleErrors }) => {
      const mock = await installState(page, stateDoc({ hidden: ['schedules'] }))
      const shot = async (name, options = {}) => {
        const { pointer = 'reset' } = options
        if (pointer === 'reset') {
          await page.mouse.move(2, 2)
          await page.waitForTimeout(140)
        }
        const rel = path.join('screens', prefix, `${name}.png`)
        fs.mkdirSync(path.dirname(path.join(OUT, rel)), { recursive: true })
        await page.screenshot({ path: path.join(OUT, rel) })
        results.shots.push({ id: `${prefix}/${name}`, file: rel })
      }
      const step = async (id, fn) => {
        try {
          await fn()
        } catch (error) {
          const message = String(error?.message ?? error).replace(/\s+/g, ' ').slice(0, 360)
          results.failures.push({ id: `${prefix}/${id}`, error: message })
          console.error(`  !! ${prefix}/${id}: ${message}`)
        }
      }

      await step('home', async () => {
        await seedDesign(page, designId, mode)
        await shot('home-01-entry')
        const home = await probeHome(page)
        checkHome(prefix, home, design, designId, mode)
      })

      await step('leftpanel-flyout', async () => {
        await page.locator(ROW_SEL).first().hover()
        await page.waitForTimeout(700)
        await shot('leftpanel-01-flyout', { pointer: 'keep' })
        const card = await probeCard(page)
        checkCard(prefix, card, design)
      })

      await step('cockpit-open', async () => {
        await page.locator(ROW_SEL).first().click()
        await page.waitForSelector('.dwc-root', { timeout: 15000 })
        await page.waitForSelector('.dwc-tab', { timeout: 15000 })
        await page.waitForTimeout(1200)
        await shot('cockpit-01-tabs')
        const cockpit = await probeCockpit(page)
        checkCockpit(prefix, cockpit, design, designId, mode, recipes)
        checkCockpitTab(prefix, cockpit, 'design-system', { allowNoStoredKey: true })
      })

      await step('cockpit-tab-archify', async () => {
        const info = pageInfo('archify-projects')
        await page.locator('.dwc-tab', { hasText: info.label }).first().click()
        await page.waitForSelector(`[data-harness-page="${info.marker}"]`, { timeout: 15000 })
        await page.waitForTimeout(900)
        await shot('cockpit-02-tab-archify')
        const cockpit = await probeCockpit(page)
        checkCockpitTab(prefix, cockpit, 'archify-projects')
      })

      await step('cockpit-tab-skills', async () => {
        const info = pageInfo('context-domains')
        await page.locator('.dwc-tab', { hasText: info.label }).first().click()
        await page.waitForSelector(`[data-harness-page="${info.marker}"]`, { timeout: 15000 })
        await page.waitForTimeout(900)
        await shot('cockpit-03-tab-skills')
        const cockpit = await probeCockpit(page)
        checkCockpitTab(prefix, cockpit, 'context-domains')
      })

      await step('cockpit-keyboard', async () => {
        await page.locator('.dwc-tab[aria-selected="true"]').first().focus()
        await page.keyboard.press('ArrowRight')
        await page.waitForTimeout(800)
        const next = pageInfo('context-domains-presets')
        let cockpit = await probeCockpit(page)
        eq(`${prefix}/keyboard:arrow-right-label`, next.label, cockpit.activeLabel)
        eq(`${prefix}/keyboard:arrow-right-key`, next.key, cockpit.activeKey)
        eq(`${prefix}/keyboard:arrow-right-focus`, true, cockpit.focusedIsSelected)
        eq(`${prefix}/keyboard:arrow-right-tabindex`, '0', cockpit.selected?.tabindex)
        check(
          `${prefix}/keyboard:arrow-right-others`,
          '-1 (all)',
          cockpit.others.map((tab) => tab.tabindex),
          cockpit.others.every((tab) => tab.tabindex === '-1'),
        )
        await shot('cockpit-04-keyboard')
        await page.keyboard.press('Home')
        await page.waitForTimeout(700)
        cockpit = await probeCockpit(page)
        eq(`${prefix}/keyboard:home-label`, pageInfo('design-system').label, cockpit.activeLabel)
        eq(`${prefix}/keyboard:home-focus`, true, cockpit.focusedIsSelected)
        await page.keyboard.press('End')
        await page.waitForTimeout(700)
        cockpit = await probeCockpit(page)
        eq(`${prefix}/keyboard:end-label`, pageInfo('plugin-updater').label, cockpit.activeLabel)
        eq(`${prefix}/keyboard:end-key`, 'plugin-updater', cockpit.activeKey)
        await page.keyboard.press('ArrowLeft')
        await page.waitForTimeout(700)
        cockpit = await probeCockpit(page)
        eq(`${prefix}/keyboard:arrow-left-label`, pageInfo('context-domains-presets').label, cockpit.activeLabel)
        await page.keyboard.press('Home')
        await page.waitForTimeout(700)
      })

      await step('cockpit-closed', async () => {
        const fresh = page.locator('button[aria-label="新建会话"]').first()
        if ((await fresh.count()) > 0) await fresh.click({ timeout: 5000 }).catch(() => {})
        await page.waitForTimeout(1200)
        if ((await page.locator('.dwc-root').count()) > 0) await gotoHome(page)
        await page.waitForTimeout(600)
        await shot('cockpit-05-closed')
        const home = await probeHome(page)
        eq(`${prefix}/closed:cockpit-gone`, false, home.cockpitPresent)
        truthy(`${prefix}/closed:row-visible`, 'row visible', home.row !== null)
        eq(`${prefix}/closed:row-visible`, true, home.row?.expanded === 'false')
      })

      await step('settings', async () => {
        await openSettingsSection(page)
        await shot('settings-01-leftpanel')
        const settings = await probeSettings(page)
        checkSettings(prefix, settings, design, designId, recipes)
      })

      await step('settings-toggle-hidden', async () => {
        await page.locator('.lp-root [aria-label="自动化任务 — 已隐藏"]').first().click()
        await page.waitForTimeout(700)
        const after = await probeSettings(page)
        eq(`${prefix}/toggle:post-hidden`, JSON.stringify({ hidden: [] }), JSON.stringify(mock.posts.at(-1)))
        eq(`${prefix}/toggle:state-hidden`, JSON.stringify([]), JSON.stringify(mock.state.hidden))
        truthy(
          `${prefix}/toggle:switch-relabelled`,
          '自动化任务 — 显示中',
          after.switches.some((item) => item.label === '自动化任务 — 显示中'),
        )
        eq(`${prefix}/toggle:hidden-badge-gone`, false, after.badges.some((badge) => badge.text === '已隐藏'))
        includes(`${prefix}/toggle:meta`, '已隐藏 0 项', after.meta)
        eq(`${prefix}/toggle:alert-absent`, null, after.alert)
        await shot('settings-02-after-toggle')
      })

      await step('settings-toggle-collection', async () => {
        await page.locator('.lp-root [aria-label="集合模式 — 已开启"]').first().click()
        await page.waitForTimeout(800)
        const after = await probeSettings(page)
        eq(
          `${prefix}/collection-off:post`,
          JSON.stringify({ collection: { enabled: false, selectedId: 'cockpit' } }),
          JSON.stringify(mock.posts.at(-1)),
        )
        eq(`${prefix}/collection-off:state`, false, mock.state.collection.enabled)
        truthy(
          `${prefix}/collection-off:switch-relabelled`,
          '集合模式 — 已关闭',
          after.switches.some((item) => item.label === '集合模式 — 已关闭'),
        )
        const home = await probeHome(page)
        eq(`${prefix}/collection-off:row-gone`, null, home.row)
        truthy(`${prefix}/collection-off:launcher-visible`, 'launcher visible', home.launcher !== null && home.launcher.visible)
        eq(`${prefix}/collection-off:rows-visible`, 4, home.panelRows.filter((row) => row.visible).length)
        await shot('settings-03-collection-off')
        await page.locator('.lp-root [aria-label="集合模式 — 已关闭"]').first().click()
        await page.waitForTimeout(800)
        eq(`${prefix}/collection-on:state`, true, mock.state.collection.enabled)
        const back = await probeHome(page)
        truthy(`${prefix}/collection-on:row-back`, 'row back', back.row !== null)
        eq(`${prefix}/collection-on:rows-folded`, 0, back.panelRows.filter((row) => row.visible).length)
      })

      eq(`${prefix}/console-errors`, 0, consoleErrors.length)
      for (const error of consoleErrors) results.failures.push({ id: `${prefix}/console`, error: error.slice(0, 300) })
    })

    /* ── 只在首个设计组合补跑：交互态与错误态（与设计无关，一套就够） ── */
    if (singleton) {
      await withSession({}, async ({ page, consoleErrors }) => {
        await installState(page, stateDoc({ hidden: [], collection: { enabled: true, selectedId: null } }))
        const shot = async (name) => {
          const rel = path.join('screens', prefix, `${name}.png`)
          fs.mkdirSync(path.dirname(path.join(OUT, rel)), { recursive: true })
          await page.screenshot({ path: path.join(OUT, rel) })
          results.shots.push({ id: `${prefix}/${name}`, file: rel })
        }
        const step = async (id, fn) => {
          try {
            await fn()
          } catch (error) {
            const message = String(error?.message ?? error).replace(/\s+/g, ' ').slice(0, 360)
            results.failures.push({ id: `${prefix}/${id}`, error: message })
            console.error(`  !! ${prefix}/${id}: ${message}`)
          }
        }

        await step('first-use', async () => {
          await seedDesign(page, designId, mode)
          await page.locator(ROW_SEL).first().click()
          await page.waitForTimeout(700)
          await shot('leftpanel-02-first-use')
          const card = await probeCard(page)
          checkCard(prefix, card, design, { expectFocusOutside: false, expectSelected: [] })
          eq(`${prefix}/first-use:no-navigation`, false, (await page.locator('.dwc-root').count()) > 0)
          eq(`${prefix}/first-use:focus-first-item`, 'plugins', card.activeId)
          eq(`${prefix}/first-use:focus-tag`, 'BUTTON', card.activeTag)
        })

        await step('keyboard-ring', async () => {
          await page.keyboard.press('ArrowDown')
          await page.waitForTimeout(250)
          let card = await probeCard(page)
          eq(`${prefix}/ring:arrow-down-id`, 'cockpit', card.activeId)
          eq(`${prefix}/ring:arrow-down-marks`, 'cockpit', card.focusedId)
          await page.keyboard.press('ArrowRight')
          await page.waitForTimeout(250)
          card = await probeCard(page)
          eq(`${prefix}/ring:arrow-right-id`, 'schedules', card.activeId)
          await page.keyboard.press('ArrowDown')
          await page.waitForTimeout(250)
          card = await probeCard(page)
          eq(`${prefix}/ring:arrow-down-2-id`, 'dsh-context', card.activeId)
          await page.keyboard.press('ArrowLeft')
          await page.waitForTimeout(250)
          card = await probeCard(page)
          eq(`${prefix}/ring:arrow-left-id`, 'schedules', card.activeId)
          await page.keyboard.press('ArrowUp')
          await page.waitForTimeout(250)
          card = await probeCard(page)
          eq(`${prefix}/ring:arrow-up-id`, 'cockpit', card.activeId)
          await shot('leftpanel-03-keyboard')
        })

        await step('tab-trap', async () => {
          const items = page.locator(`${CARD_SEL} .lp-fly-item`)
          await items.last().focus()
          await page.keyboard.press('Tab')
          await page.waitForTimeout(250)
          let card = await probeCard(page)
          eq(`${prefix}/tab:wrap-forward-id`, 'plugins', card.activeId)
          await page.keyboard.press('Shift+Tab')
          await page.waitForTimeout(250)
          card = await probeCard(page)
          eq(`${prefix}/tab:wrap-backward-more`, '创建你的插件', card.activeMore)
          eq(`${prefix}/tab:focus-stays-in-card`, true, card.activeInCard)
        })

        await step('escape-return', async () => {
          await page.keyboard.press('Escape')
          await page.waitForTimeout(500)
          const card = await probeCard(page)
          eq(`${prefix}/esc:card-hidden`, true, card.hidden)
          eq(`${prefix}/esc:focus-on-row`, true, card.activeIsRow)
          eq(`${prefix}/esc:row-expanded`, 'false', card.rowExpanded)
          eq(`${prefix}/esc:row-aria-expanded`, 'false', await page.locator(ROW_SEL).first().getAttribute('aria-expanded'))
          await page.waitForTimeout(400)
          eq(`${prefix}/esc:stays-closed`, true, await page.locator(CARD_SEL).first().evaluate((node) => node.hidden))
          await page.locator(ROW_SEL).first().press('ArrowDown')
          await page.waitForTimeout(500)
          const reopened = await probeCard(page)
          eq(`${prefix}/esc:arrow-down-reopens`, false, reopened.hidden)
          eq(`${prefix}/esc:reopen-focus-id`, 'plugins', reopened.activeId)
        })

        await step('hover-leave', async () => {
          await page.keyboard.press('Escape')
          await page.waitForTimeout(400)
          // 先把指针移开，再悬浮：指针停在行上时 pointerenter 不会重新触发。
          await page.mouse.move(720, 520)
          await page.waitForTimeout(300)
          await page.locator(ROW_SEL).first().hover()
          await page.waitForTimeout(600)
          const opened = await probeCard(page)
          eq(`${prefix}/hover:opens`, false, opened.hidden)
          await page.mouse.move(720, 520)
          await page.waitForTimeout(900)
          const closed = await probeCard(page)
          eq(`${prefix}/hover:leave-closes`, true, closed.hidden)
          eq(`${prefix}/hover:leave-keeps-focus-elsewhere`, false, closed.activeInCard)
        })

        eq(`${prefix}/console-errors-singleton`, 0, consoleErrors.length)
        for (const error of consoleErrors) results.failures.push({ id: `${prefix}/console-singleton`, error: error.slice(0, 300) })
      })

      /* 集合模式关：面板行 + 宿主「更多」菜单（卡片就是把这些条目收进来的） */
      await withSession({}, async ({ page, consoleErrors }) => {
        await installState(page, stateDoc({ hidden: [], collection: { enabled: false, selectedId: null } }))
        const shot = async (name, options = {}) => {
          const { pointer = 'reset' } = options
          if (pointer === 'reset') {
            await page.mouse.move(2, 2)
            await page.waitForTimeout(140)
          }
          const rel = path.join('screens', prefix, `${name}.png`)
          fs.mkdirSync(path.dirname(path.join(OUT, rel)), { recursive: true })
          await page.screenshot({ path: path.join(OUT, rel) })
          results.shots.push({ id: `${prefix}/${name}`, file: rel })
        }
        try {
          await seedDesign(page, designId, mode)
          const home = await probeHome(page)
          eq(`${prefix}/rows:html-design`, designId, home.htmlDesign)
          eq(`${prefix}/rows:collection-row-gone`, null, home.row)
          truthy(`${prefix}/rows:launcher-visible`, 'launcher visible', home.launcher !== null && home.launcher.visible)
          eq(`${prefix}/rows:launcher-not-folded`, false, home.launcher?.wrapperHidden)
          eq(`${prefix}/rows:panel-rows-visible`, 4, home.panelRows.filter((row) => row.visible).length)
          await shot('leftpanel-04-rows')
          const launcher = page.locator('button[aria-label="更多"]').first()
          await launcher.hover()
          await page.waitForTimeout(700)
          let menuCount = await page.locator('[role="menu"]').count()
          let menuVia = 'hover'
          if (menuCount === 0) {
            await launcher.click()
            await page.waitForTimeout(600)
            menuCount = await page.locator('[role="menu"]').count()
            menuVia = 'click'
          }
          results.menuVia = menuVia
          truthy(`${prefix}/more-menu:opens`, 'menu exists', menuCount > 0)
          const menuText = await page.locator('[role="menu"]').first().innerText().catch(() => '')
          includes(`${prefix}/more-menu:browse`, '浏览更多插件', menuText)
          includes(`${prefix}/more-menu:create`, '创建你的插件', menuText)
          eq(`${prefix}/more-menu:launcher-expanded`, 'true', await launcher.getAttribute('aria-expanded'))
          await shot('leftpanel-05-more-menu', { pointer: 'keep' })
        } catch (error) {
          const message = String(error?.message ?? error).replace(/\s+/g, ' ').slice(0, 360)
          results.failures.push({ id: `${prefix}/rows`, error: message })
          console.error(`  !! ${prefix}/rows: ${message}`)
        }
        const unexpected = consoleErrors.filter((error) => !/status of 500/.test(error))
        eq(`${prefix}/rows:console-errors`, 0, unexpected.length)
        for (const error of unexpected) results.failures.push({ id: `${prefix}/console-rows`, error: error.slice(0, 300) })
      })

      /* 读取失败：错误条（ds-alert--danger），控件仍可用 */
      await withSession({}, async ({ page, consoleErrors }) => {
        await installFailingState(page)
        try {
          await seedDesign(page, designId, mode)
          await openSettingsSection(page)
          const rel = path.join('screens', prefix, 'settings-04-error.png')
          fs.mkdirSync(path.dirname(path.join(OUT, rel)), { recursive: true })
          await page.mouse.move(2, 2)
          await page.waitForTimeout(140)
          await page.screenshot({ path: path.join(OUT, rel) })
          results.shots.push({ id: `${prefix}/settings-04-error`, file: rel })
          const settings = await probeSettings(page)
          truthy(`${prefix}/error:root-present`, '.lp-root exists', settings !== null)
          if (settings !== null) {
            truthy(`${prefix}/error:alert-present`, 'alert exists', settings.alert !== null)
            if (settings.alert !== null) {
              truthy(`${prefix}/error:alert-ds-alert`, 'ds-alert', settings.alert.tokens.includes('ds-alert'))
              truthy(`${prefix}/error:alert-danger`, 'ds-alert--danger', settings.alert.tokens.includes('ds-alert--danger'))
              eq(`${prefix}/error:alert-role`, 'alert', settings.alert.role)
              includes(`${prefix}/error:alert-text`, '读取隐藏状态失败', settings.alert.text)
              truthy(`${prefix}/error:alert-body`, 'ds-alert__body', settings.alert.bodyTokens.includes('ds-alert__body'))
              truthy(`${prefix}/error:alert-text-class`, 'ds-alert__text', settings.alert.textTokens.includes('ds-alert__text'))
              eqLen(`${prefix}/error:alert-radius`, recipes.card.borderRadius, settings.alert.cs.borderRadius)
              eqLen(`${prefix}/error:alert-pad-top`, design.scales['--sp-3'], settings.alert.cs.paddingTop)
              eqLen(`${prefix}/error:alert-pad-left`, design.scales['--sp-4'], settings.alert.cs.paddingLeft)
              eqLen(`${prefix}/error:alert-fontsize`, design.scales['--fs-sm'], settings.alert.cs.fontSize)
              eqColor(`${prefix}/error:alert-text-color`, design.roles['text-2'], settings.alert.textColor)
            }
            eq(`${prefix}/error:switches-still-there`, 5, settings.counts.switch)
            eq(`${prefix}/error:cards-still-there`, 3, settings.counts.card)
            eq(`${prefix}/error:no-empty`, 0, settings.counts.empty)
          }
        } catch (error) {
          const message = String(error?.message ?? error).replace(/\s+/g, ' ').slice(0, 360)
          results.failures.push({ id: `${prefix}/error`, error: message })
          console.error(`  !! ${prefix}/error: ${message}`)
        }
        const unexpected = consoleErrors.filter((error) => !/status of 500/.test(error))
        eq(`${prefix}/error:console-errors`, 0, unexpected.length)
        for (const error of unexpected) results.failures.push({ id: `${prefix}/console-error`, error: error.slice(0, 300) })
      })
    }
  }
}

results.finishedAt = new Date().toISOString()
results.passed = results.checks.filter((c) => c.pass).length
results.failed = results.checks.filter((c) => !c.pass).length
fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(results, null, 2))
console.log(`shots=${results.shots.length} checks=${results.checks.length} passed=${results.passed} failed=${results.failed} failures=${results.failures.length}`)
if (results.failed > 0 || results.failures.length > 0) {
  console.error('first failures:', JSON.stringify([...results.checks.filter((c) => !c.pass), ...results.failures].slice(0, 12), null, 2))
  process.exitCode = 1
}
