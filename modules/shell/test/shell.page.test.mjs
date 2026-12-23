// modules/shell/test/shell.page.test.mjs —— 设计系统页的浏览器块（dist/client.DesignSystemPage.js）。
// 搬自旧包 packages/dsh-design-system/test/design-switch.test.mjs 与 helpers/browser.mjs：
// 在 node:vm 里用最小 document/localStorage/React 桩跑**真实构建产物**，断言页面根、四段陈列、
// 三张设计卡片、样式注入与清理、切换写存储。这样「页面能渲染」由 mod-shell:verify 守住，
// 不依赖起 DSH。前提：先跑过 dsh-harness:build（project.json 的 test 目标 dependsOn 它）。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const moduleDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rootDir = path.resolve(moduleDir, '../..')
const distFile = path.join(rootDir, 'packages/dsh-harness/dist/client.DesignSystemPage.js')
const STORAGE_KEY = 'dsh-design-system:design'
const DESIGN_NAMES = { stone: '暖石墨', mist: '冷雾', paper: '纸本' }

function toChildren(value) {
  if (value === undefined) return []
  return Array.isArray(value) ? value : [value]
}

function findAll(node, predicate, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (predicate(node)) out.push(node)
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, predicate, out)
  } else if (node.children) {
    for (const child of node.children) findAll(child, predicate, out)
  }
  return out
}

/** 跑真实的浏览器块，返回它注册的模块、渲染树与可观察的副作用。 */
function loadPage(options = {}) {
  assert.ok(
    fs.existsSync(distFile),
    '缺少 packages/dsh-harness/dist/client.DesignSystemPage.js；先跑 `pnpm -s nx run dsh-harness:build`',
  )
  const source = fs.readFileSync(distFile, 'utf8')
  const store = new Map(Object.entries(options.seeds ?? {}))
  const localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  }
  const dataset = {}
  const styles = []
  const document = {
    documentElement: { dataset },
    body: { hasAttribute: (name) => options.dark === true && name === 'data-ds-dark-theme' },
    head: {
      appendChild(node) {
        styles.push(node)
      },
    },
    createElement(tag) {
      return {
        tag,
        textContent: '',
        setAttribute(key, value) {
          this[key] = value
        },
        remove() {
          this.removed = true
        },
      }
    },
  }

  const setCalls = []
  const cleanups = []
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: Symbol('Fragment'),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, (next) => setCalls.push(next)],
    useEffect: (effect) => {
      const dispose = effect()
      if (typeof dispose === 'function') cleanups.push(dispose)
      return dispose
    },
  }
  // 自动 JSX 运行时：key 是 jsx(type, props, key) 的第三个参数（不在 props 里）
  const jsx = (type, props, key) => ({
    type,
    props: { ...(props ?? {}), ...(key === undefined ? {} : { key }) },
    children: toChildren(props?.children),
  })
  const jsxRuntime = { jsx, jsxs: jsx, Fragment: React.Fragment }

  let loaded
  const sandbox = {
    console,
    document,
    localStorage,
    React,
    window: { __ModuleLoader__: { load(entry) { loaded = entry } }, localStorage },
  }
  vm.createContext(sandbox)
  vm.runInContext(source, sandbox, { filename: 'client.DesignSystemPage.js' })
  assert.ok(loaded, '块必须调用 window.__ModuleLoader__.load')
  assert.equal(loaded.id, 'dsh-harness')
  assert.equal(loaded.chunk, 'client.DesignSystemPage.js')

  const required = []
  const exports = loaded.factory((specifier) => {
    required.push(specifier)
    if (specifier === 'react') return React
    if (specifier === 'react/jsx-runtime') return jsxRuntime
    throw new Error(`unexpected require('${specifier}')`)
  })

  return {
    exports,
    required,
    store,
    dataset,
    styles,
    cleanups,
    setCalls,
    render() {
      assert.equal(typeof exports.DesignSystemPage, 'function', '块导出 DesignSystemPage')
      return exports.DesignSystemPage()
    },
  }
}

test('浏览器块：只从宿主模块表取 react，导出 DesignSystemPage', () => {
  const page = loadPage()
  assert.deepEqual(page.required.sort(), ['react', 'react/jsx-runtime'], '块不 require 其它任何模块')
  assert.equal(typeof page.exports.DesignSystemPage, 'function')
})

test('页面渲染：根元素带 .dsh-ds 作用域、K13 选择器属性与页面标记', () => {
  const page = loadPage({ seeds: { [STORAGE_KEY]: 'mist' } })
  const tree = page.render()

  const root = findAll(tree, (node) => node.props?.className === 'dsh-ds dsg-root')[0]
  assert.ok(root, '根元素是 .dsh-ds.dsg-root')
  assert.equal(root.props['data-dsh-design-system'], '', 'K13 页面基线按 .dsg-root[data-dsh-design-system] 找它')
  assert.equal(root.props['data-harness-page'], 'shell:design-system', '页面标记是「模块 id:页面 key」')

  const gallery = findAll(tree, (node) => node.props?.dangerouslySetInnerHTML?.__html !== undefined)[0]
  assert.ok(gallery, '陈列页作为一块 HTML 注入')
  for (const id of ['stone', 'mist', 'paper']) {
    assert.match(gallery.props.dangerouslySetInnerHTML.__html, new RegExp(`data-ds-design="${id}"`), `${id} 预览`)
  }
  assert.match(gallery.props.dangerouslySetInnerHTML.__html, /dsg-themes/)
  assert.match(gallery.props.dangerouslySetInnerHTML.__html, /<h2>组件<\/h2>/)
})

test('页面渲染：三张设计卡片，当前设计选中，标题显示当前设计名', () => {
  const page = loadPage({ seeds: { [STORAGE_KEY]: 'mist' } })
  const tree = page.render()

  const radios = findAll(tree, (node) => node.props?.role === 'radio')
  assert.deepEqual(radios.map((node) => node.props.key), ['mist', 'paper', 'stone'], '三套设计各一张卡片')
  assert.equal(radios.filter((node) => node.props['aria-checked'] === 'true').length, 1, '正好一张被选中')
  const selected = radios.find((node) => node.props['aria-checked'] === 'true')
  assert.equal(selected.props.key, 'mist', '选中的是存储里的设计')
  assert.match(selected.props.className, /\bis-selected\b/)
  assert.equal(
    findAll(selected, (node) => node.props?.className === 'dsg-set-check').length,
    1,
    '选中的卡片带勾',
  )

  const mode = findAll(tree, (node) => node.props?.className === 'dsg-mode')[0]
  assert.ok(mode, '页头显示当前主题')
  const label = mode.children.join('')
  assert.match(label, /当前主题：冷雾/)
  assert.match(label, /浅色/)
  assert.match(label, /深浅色跟随 DSH 主题/)
})

test('样式注入：一个 <style> 同时带作用域 token、.ds-* kit 与陈列页外壳；卸载时移除', () => {
  const page = loadPage()
  page.render()
  assert.equal(page.styles.length, 1, '只注入一个 style 元素')
  assert.equal(page.styles[0]['data-dsh-design-system'], '')
  const css = page.styles[0].textContent
  assert.match(css, /\.dsh-ds/)
  assert.match(css, /--dsw-alias-bg-base: var\(--bg\)/)
  assert.match(css, /\.ds-btn/)
  assert.match(css, /\.dsg-root/)
  assert.match(css, /data-ds-design="paper"/)

  for (const cleanup of page.cleanups) cleanup()
  assert.equal(page.styles[0].removed, true, '卸载时把样式整块移除')
})

test('切换设计：点卡片改 html 属性、写唯一存储键、通知订阅者', () => {
  const page = loadPage({ seeds: { [STORAGE_KEY]: 'stone' } })
  page.render()
  assert.equal(page.dataset.dsDesign, 'stone', '挂载时把存储里的设计落到 html[data-ds-design]')

  for (const id of ['mist', 'paper', 'stone']) {
    const tree = page.render()
    const radio = findAll(tree, (node) => node.props?.role === 'radio').find((node) => node.props.key === id)
    assert.ok(radio, `${id} 的卡片`)
    radio.props.onClick()
    assert.equal(page.dataset.dsDesign, id, '切换后 html[data-ds-design] 立即更新')
    assert.equal(page.store.get(STORAGE_KEY), id, '切换写入 dsh-design-system:design')
    assert.deepEqual([...page.store.keys()], [STORAGE_KEY], '不写别的存储键')
    assert.ok(page.setCalls.includes(id), '订阅者收到通知（页面 setState）')
  }
})

test('深浅色跟随宿主：body[data-ds-dark-theme] 时显示深色，未存设计时用默认设计', () => {
  const light = loadPage()
  const lightTree = light.render()
  const lightMode = findAll(lightTree, (node) => node.props?.className === 'dsg-mode')[0]
  assert.match(lightMode.children.join(''), new RegExp(`当前主题：${DESIGN_NAMES.stone}`), '默认设计是 active.json 的 stone')
  assert.match(lightMode.children.join(''), /浅色/)
  assert.equal(light.dataset.dsDesign, 'stone')

  const dark = loadPage({ dark: true, seeds: { [STORAGE_KEY]: 'paper' } })
  const darkMode = findAll(dark.render(), (node) => node.props?.className === 'dsg-mode')[0]
  assert.match(darkMode.children.join(''), new RegExp(`当前主题：${DESIGN_NAMES.paper}`))
  assert.match(darkMode.children.join(''), /深色/)
})
