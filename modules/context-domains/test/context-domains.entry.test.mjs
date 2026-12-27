// modules/context-domains/test/context-domains.entry.test.mjs
// 环境调控模块的**浏览器贡献入口**（真实产物 `dist/client.js`，在 node:vm 里跑）：
//   - install(ctx) 装了三件事：样式（幂等 + 卸载摘掉）、`conversation.hero.options`
//     （id `context-domains.skill-preset`、order 20）、`conversation.session.header.utilities`
//     （id `context-domains.skill-dock`、order -20）；两处插槽登记都可清理；
//   - 三个驾驶舱页面走模块清单（`cockpit.page` key `context-domains` / `context-domains-presets`，
//     标签「全局技能与插件」/「会话技能名单」，order 35 / 36），按需块只在页面真的被渲染时才加载；
//   - 两个插槽组件本身的行为：技能弹窗读 `/catalog` 列项目 skill + token 估算、Escape 关掉；
//     hero 下拉读 `/presets?sessionId=` 并写 `POST /session-preset`。
//
// 这些 id / order 是旧包 `cockpit.page` 之外的另两处冻结登记（旧包 client.js:1790 / 1801）。

import assert from 'node:assert/strict'
import test from 'node:test'
import { bodyOf, createRuntime, fakeEvent, findAll, settle, textOf } from './_client-harness.mjs'

const ok = (value) => ({ ok: true, status: 200, json: async () => ({ ok: true, value }) })

const REGISTRY = {
  package: 'dsh-harness',
  rootRow: { id: 'dsh-harness', name: 'dsh-harness' },
  loaderAvailable: true,
  rows: [
    { id: 'dsh-harness', name: 'dsh-harness', moduleId: null, present: true, disabled: false, active: true },
    { id: 'harness-context', name: 'dsh-harness/context', moduleId: 'context-domains', present: true, active: true },
  ],
  activeModules: ['context-domains'],
  missingRowNames: [],
}

const PROJECTS_CATALOG = {
  projects: [
    {
      root: '/home/u/repo-a',
      cwd: '/home/u/repo-a',
      skills: [
        { name: 'repo-skill', level: 'project', provider: 'filesystem', path: '/home/u/repo-a/.dsh/skills/repo-skill/SKILL.md', chars: 400 },
      ],
    },
    { root: '/home/u/repo-b', cwd: '/home/u/repo-b', skills: [] },
  ],
}

const PRESETS = {
  presets: [
    { id: 'p1', name: '精简模式', keep: ['alpha', 'beta'], standardKeep: 1 },
    { id: 'p2', name: '全隐藏', keep: [], standardKeep: 0 },
  ],
  selected: 'p1',
}

/** 装一份最小 ctx（slots / effect），`apply(ctx)` 之后看登记了什么。 */
function mountEntry(handlers) {
  const runtime = createRuntime({
    fetch: async (url, init) => {
      const path = String(url)
      const method = init?.method ?? 'GET'
      const handler =
        handlers[`${method} ${path}`] ??
        (path === '/api/harness/registry'
          ? // 根行注册表是**裸 JSON**（不是 `{ok, value}` 信封）
            { ok: true, status: 200, json: async () => REGISTRY }
          : path.startsWith('/api/left-panel')
            ? ok({ leftPanel: { state: null } })
            : undefined)
      if (handler === undefined) throw new Error(`unexpected ${method} ${path}`)
      return typeof handler === 'function' ? handler(init) : handler
    },
  })

  const entries = []
  const effects = []
  const slots = {
    register(options, component) {
      const entry = { options, component }
      entries.push(entry)
      return () => {
        const index = entries.indexOf(entry)
        if (index >= 0) entries.splice(index, 1)
      }
    },
    inject(_owner, callback) {
      return callback()
    },
    entriesOfSlot(name) {
      return entries.filter((entry) => entry.options?.name === name)
    },
    subscribe() {
      return () => {}
    },
  }
  const ctx = {
    effect(fn, label) {
      const cleanup = fn()
      effects.push({ label, cleanup })
      return () => {
        if (typeof cleanup === 'function') cleanup()
      }
    },
    slots,
  }

  const record = runtime.loadFile('client.js')
  assert.equal(record.id, 'dsh-harness')
  assert.equal(typeof record.exports.apply, 'function', '浏览器入口导出 apply')
  record.exports.apply(ctx)

  return {
    runtime,
    entries,
    effects,
    slots,
    record,
    ctx,
    entryOf(withOptions) {
      return entries.find((entry) => Object.entries(withOptions).every(([key, value]) => entry.options?.[key] === value))
    },
    dispose() {
      for (const { cleanup } of [...effects].reverse()) if (typeof cleanup === 'function') cleanup()
      effects.length = 0
    },
  }
}

test('入口安装：样式注入 + 两处会话插槽（id / order 冻结）+ 三个页面登记（key / 标签 / order）', async () => {
  const host = mountEntry({})
  await settle(host.runtime)

  // 样式：一个 <style data-plugin="context-domains" data-plugin-css="context-domains/plugin.css">
  // （入口里别的模块也各自注入自己的样式，这里只看本模块那一个）
  const ourStyles = host.runtime.document.styles.filter(
    (node) => node.dataset?.pluginCss === 'context-domains/plugin.css',
  )
  assert.equal(ourStyles.length, 1, '本模块只注入一个 style（重复 apply 不叠标签）')
  const style = ourStyles[0]
  assert.equal(style.dataset.plugin, 'context-domains')
  assert.match(style.textContent, /\.cdx-page\{display:flex/, '整块旧样式都在')
  assert.match(style.textContent, /\.ds-list \.cdx-preset-item/, '样式引用设计系统 kit 类（.ds-list 的条目）')
  assert.match(style.textContent, /var\(--text\)/, '颜色走角色变量（--text 等），不写死色值')
  assert.doesNotMatch(style.textContent, /var\(--dsw-alias-/, '不再引用宿主 --dsw-alias-* 别名')
  assert.doesNotMatch(style.textContent, /#[0-9a-fA-F]{3,8}\b/, '不写死色值')
  assert.match(style.textContent, /@media \(prefers-reduced-motion: reduce\)/, 'reduced-motion 降级')
  assert.match(style.textContent, /\.cdx-md\{scroll-behavior:auto\}/, '阅读正文的平滑滚动在 reduced-motion 下关掉')

  // 两处会话插槽
  const hero = host.entryOf({ name: 'conversation.hero.options', id: 'context-domains.skill-preset' })
  assert.ok(hero, '新会话 hero 行登记在 conversation.hero.options（id context-domains.skill-preset）')
  assert.equal(hero.options.order, 20, 'order 20（冻结）')
  assert.equal(typeof hero.component, 'function')

  const dock = host.entryOf({ name: 'conversation.session.header.utilities', id: 'context-domains.skill-dock' })
  assert.ok(dock, '会话头登记在 conversation.session.header.utilities（id context-domains.skill-dock）')
  assert.equal(dock.options.order, -20, 'order -20（在折叠按钮 -10 左边，冻结）')

  // 三个驾驶舱页面（走模块清单，由入口按活跃模块登记）
  const pages = host.entries.filter((entry) => entry.options?.name === 'cockpit.page')
  const byKey = new Map(pages.map((entry) => [entry.options.key, entry]))
  assert.deepEqual([...byKey.keys()].sort(), ['context-domains', 'context-domains-agents', 'context-domains-presets'])
  assert.equal(byKey.get('context-domains').options.order, 35)
  assert.equal(byKey.get('context-domains').options.label(), '全局技能与插件')
  assert.equal(byKey.get('context-domains-presets').options.order, 36)
  assert.equal(byKey.get('context-domains-presets').options.label(), '会话技能名单')
  assert.equal(byKey.get('context-domains-agents').options.order, 37)
  assert.equal(byKey.get('context-domains-agents').options.label(), 'Preset')
})

test('卸载清理：样式摘掉、两处插槽与三个页面登记都撤掉（入口可重入）', async () => {
  const host = mountEntry({})
  await settle(host.runtime)
  const ourStyle = () =>
    host.runtime.document.styles.find((node) => node.dataset?.pluginCss === 'context-domains/plugin.css')
  assert.ok(ourStyle(), '装好时有本模块的样式标签')
  assert.ok(host.entryOf({ id: 'context-domains.skill-preset' }))
  assert.ok(host.entryOf({ id: 'context-domains.skill-dock' }))
  assert.equal(host.entries.filter((entry) => entry.options?.name === 'cockpit.page').length, 3)

  assert.equal(typeof host.runtime.sandbox.__dshContextDomainsKit, 'object', '装好时入口把共享套件挂到沙箱全局键')
  host.dispose()
  assert.equal(ourStyle().removed, true, '卸载时把样式整块移除')
  assert.equal(host.runtime.sandbox.__dshContextDomainsKit, undefined, '卸载时把共享套件撤掉（不留残留）')
  assert.equal(host.entryOf({ id: 'context-domains.skill-preset' }), undefined, 'hero 下拉登记撤掉')
  assert.equal(host.entryOf({ id: 'context-domains.skill-dock' }), undefined, '会话头弹窗登记撤掉')
  assert.equal(
    host.entries.filter((entry) => entry.options?.name === 'cockpit.page' && entry.options.key.startsWith('context-domains')).length,
    0,
    '三个驾驶舱页面登记撤掉',
  )

  // 入口可重入：再次 apply 后共享套件重新发布，样式与登记各回一份
  host.record.exports.apply(host.ctx)
  await settle(host.runtime)
  assert.equal(typeof host.runtime.sandbox.__dshContextDomainsKit, 'object', '重入后共享套件重新发布')
  assert.equal(
    host.runtime.document.styles.filter(
      (node) => node.dataset?.pluginCss === 'context-domains/plugin.css' && node.removed !== true,
    ).length,
    1,
    '重入后仍挂着的样式只有一份',
  )
})

test('块按需加载：入口只加载自己与共享块；页面块在页面真的被渲染时才加载（且只加载那一页）', async () => {
  const host = mountEntry({
    'GET /context-domains/api/catalog': ok({ skills: [], skillsByLevel: {}, pluginGroups: [], projects: [] }),
  })
  await settle(host.runtime)
  const before = host.runtime.loadedFiles()
  assert.ok(before.includes('client.js'))
  assert.ok(!before.includes('client.SkillsPage.js'), '首屏不加载技能页块')
  assert.ok(!before.includes('client.SkillPresetManagerPage.js'), '首屏不加载预设页块')

  // 渲染第一个页面登记：PageHost 去 require.async 那一页的块，块导出 SkillsPage 并渲染
  const first = host.entries.find((entry) => entry.options?.name === 'cockpit.page' && entry.options.key === 'context-domains')
  host.runtime.mountComponent(first.component, {})
  await settle(host.runtime)
  const tree = host.runtime.mini.tree
  assert.ok(findAll(tree, (node) => node.props?.className === 'cdx-page dsh-ds')[0], '按需块渲染出技能页')
  assert.equal(
    findAll(tree, (node) => node.props?.['data-harness-page'] === 'context-domains:context-domains')[0] !== undefined,
    true,
  )
  const after = host.runtime.loadedFiles()
  assert.ok(after.includes('client.SkillsPage.js'), '渲染第一页后它的块到位')
  assert.ok(!after.includes('client.SkillPresetManagerPage.js'), '没打开的那一页仍然不加载')
})

test('技能弹窗（会话头插槽）：读 /catalog 列项目 skill + token 估算，Escape 关掉', async () => {
  const host = mountEntry({ 'GET /context-domains/api/catalog': ok(PROJECTS_CATALOG) })
  await settle(host.runtime)
  const dock = host.entryOf({ id: 'context-domains.skill-dock' })

  host.runtime.mountComponent(dock.component, {})
  const trigger = findAll(
    host.runtime.mini.tree,
    (node) => node.type === 'button' && node.props?.['aria-label'] === '项目技能',
  )[0]
  assert.ok(trigger, '会话头有一个「项目技能」按钮')
  assert.equal(trigger.props['aria-expanded'], 'false')
  assert.equal(findAll(host.runtime.mini.tree, (node) => node.props?.className === 'cdx-dock-pop').length, 0, '默认不展开')

  trigger.props.onClick()
  await settle(host.runtime)
  const pop = findAll(host.runtime.mini.tree, (node) => node.props?.className === 'cdx-dock-pop dsh-ds')[0]
  assert.ok(pop, '点按钮展开弹窗')
  assert.equal(pop.props.role, 'dialog')
  assert.match(textOf(pop), /1 条 · 约 100 tok/, '条数与 token 估算（400 字符 / 4）')
  assert.match(textOf(pop), /项目 · repo-a/)
  assert.match(textOf(pop), /这个项目没有项目 skill/, '没有项目 skill 的项目如实说')
  const rows = findAll(pop, (node) => node.props?.className === 'cdx-dock-row')
  assert.deepEqual(
    rows.map((row) => textOf(row).replace(/\s+/g, ' ').trim()),
    ['repo-skill项目级≈100 tok阅读'],
  )
  assert.equal(
    host.runtime.fetches.filter((call) => call.url === '/context-domains/api/catalog').length,
    1,
    '展开时才读目录（首屏不读）',
  )

  host.runtime.dispatch('keydown', { key: 'Escape' })
  await settle(host.runtime)
  assert.equal(
    findAll(host.runtime.mini.tree, (node) => node.props?.className === 'cdx-dock-pop dsh-ds').length,
    0,
    'Escape 关掉弹窗',
  )
})

test('技能弹窗：读取失败在弹窗里如实显示「读取失败：…」', async () => {
  const host = mountEntry({
    'GET /context-domains/api/catalog': {
      ok: false,
      status: 500,
      json: async () => ({ ok: false, error: { code: 'internal', message: '目录炸了' } }),
    },
  })
  await settle(host.runtime)
  const dock = host.entryOf({ id: 'context-domains.skill-dock' })
  host.runtime.mountComponent(dock.component, {})
  findAll(host.runtime.mini.tree, (node) => node.props?.['aria-label'] === '项目技能')[0].props.onClick()
  await settle(host.runtime)
  const pop = findAll(host.runtime.mini.tree, (node) => node.props?.className === 'cdx-dock-pop dsh-ds')[0]
  assert.match(textOf(pop), /读取失败：目录炸了/)
})

test('hero 下拉（新会话插槽）：读 /presets?sessionId=、选项文案带保留数；选择写 POST /session-preset', async () => {
  const host = mountEntry({
    'GET /context-domains/api/presets?sessionId=s-1': ok(PRESETS),
    'POST /context-domains/api/session-preset': ok(undefined),
  })
  await settle(host.runtime)
  const hero = host.entryOf({ id: 'context-domains.skill-preset' })

  host.runtime.mountComponent(hero.component, { sessionId: 's-1' })
  await settle(host.runtime)
  const root = findAll(host.runtime.mini.tree, (node) => node.props?.className === 'cdx-hero-preset dsh-ds')[0]
  assert.ok(root, 'hero 行的技能预设包在 .cdx-hero-preset.dsh-ds 里')
  assert.match(textOf(root), /会话技能名单/)
  const select = findAll(root, (node) => node.type === 'select')[0]
  assert.equal(select.props['aria-label'], '会话技能名单')
  assert.equal(select.props.value, 'p1', '当前选择来自 data.selected')
  assert.deepEqual(
    findAll(select, (node) => node.type === 'option').map(textOf),
    ['使用会话默认技能', '精简模式（保留 2 · 标准可见 1）', '全隐藏（保留 0 · 全部隐藏）'],
  )

  select.props.onChange(fakeEvent({ target: { value: 'p2' } }))
  await settle(host.runtime)
  const post = host.runtime.fetches.find((call) => call.url === '/context-domains/api/session-preset')
  assert.ok(post, '选预设要写 POST /session-preset')
  assert.deepEqual(bodyOf(post), { sessionId: 's-1', presetId: 'p2' })
  assert.equal(
    findAll(host.runtime.mini.tree, (node) => node.type === 'select')[0].props.value,
    'p2',
    '选完下拉显示新预设',
  )
})

test('hero 下拉：没有 sessionId 不渲染、也不发请求', async () => {
  const host = mountEntry({})
  await settle(host.runtime)
  const hero = host.entryOf({ id: 'context-domains.skill-preset' })
  host.runtime.mountComponent(hero.component, {})
  await settle(host.runtime)
  assert.equal(host.runtime.mini.tree, null, '没有 sessionId 时不渲染任何节点')
  assert.equal(
    host.runtime.fetches.filter((call) => call.url.includes('/context-domains/api/presets')).length,
    0,
    '没有 sessionId 不读预设列表',
  )
})
