// modules/context-domains/test/context-domains.client.test.mjs
// 浏览器侧的纯逻辑（不起 DSH、不跑 vm）：常量与判定、SKILL.md 小解析器、技能页派生、
// 预设页小件的同口径对照，以及「浏览器产物 ↔ 模块清单」的契约。
//
// 这些断言对应旧包 `packages/dsh-context-domains/client.js` 里被搬走的行为：
// 级别的中文名 / 筛选器 / 空目录骨架、「标准会话可见」判定、token 估算（/4）、
// 保留名单兼容老字段 `hidden`、以及 skill 目录的过滤与计数口径。

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { API_PREFIX, call, describeCause } from '../src/client/kit/request.ts'
import {
  EMPTY_CATALOG,
  LEVEL_FILTERS,
  LEVEL_LABELS,
  isStandardVisible,
  keepOf,
  levelCount,
  levelLabel,
  tokensOf,
} from '../src/client/kit/constants.ts'
import { inlineTokens, parseFrontmatter, parseMarkdown } from '../src/client/kit/markdown.ts'
import { presetKit } from '../src/client/preset-kit.ts'
import { skillsKit } from '../src/client/skills-kit.ts'
import { deriveSkillsView, pluginReadOnlyReason } from '../src/client/skills-view.ts'

const KIT_GLOBAL = '__dshContextDomainsKit'

/**
 * 页面块在运行时从入口发布的套件取请求与口径（见 `src/client/kit/index.ts`）。
 * 纯逻辑单测里把同一份口径塞进全局键：`deriveSkillsView` 只用到 `EMPTY_CATALOG` 与 `levelCount`。
 */
function seedKit() {
  globalThis[KIT_GLOBAL] = { EMPTY_CATALOG, levelCount, LEVEL_LABELS, isStandardVisible, keepOf, levelLabel, tokensOf, LEVEL_FILTERS }
}
function clearKit() {
  delete globalThis[KIT_GLOBAL]
}

const moduleDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rootDir = path.resolve(moduleDir, '../..')
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(rootDir, rel), 'utf8'))

/* ------------------------------------------------------------------ 常量 */

test('级别中文名与筛选器：字面量与旧包一致（冻结的显示文案）', () => {
  assert.deepEqual(LEVEL_LABELS, { user: '用户级', plugin: '插件级', preset: '预设级', project: '项目级' })
  assert.deepEqual(
    LEVEL_FILTERS.map(([id, text]) => [id, text]),
    [
      ['all', '全部'],
      ['user', '用户'],
      ['plugin', '插件'],
      ['preset', '预设'],
      ['project', '项目'],
    ],
  )
  assert.equal(levelLabel('user'), '用户级')
  assert.equal(levelLabel('unknown'), 'unknown', '未知级别原样返回（旧包 `LEVEL_LABELS[level] ?? level`）')
  assert.equal(levelLabel('project'), '项目级')
})

test('标准会话可见：scopes 为空 / 含 `*` / 含 `standard` 算可见，其它只在自己会话里可见', () => {
  assert.equal(isStandardVisible({ scopes: undefined }), true)
  assert.equal(isStandardVisible({ scopes: [] }), true)
  assert.equal(isStandardVisible({ scopes: ['*'] }), true)
  assert.equal(isStandardVisible({ scopes: ['standard'] }), true)
  assert.equal(isStandardVisible({ scopes: ['archify-projects'] }), false)
  assert.equal(isStandardVisible({ scopes: ['standard', 'x'] }), true)
})

test('token 估算与空骨架：字符数 /4 取整，非数字按 0；空目录字段齐全', () => {
  assert.equal(tokensOf(0), 0)
  assert.equal(tokensOf(400), 100)
  assert.equal(tokensOf(1), 0)
  assert.equal(tokensOf(undefined), 0)
  assert.equal(tokensOf(Number.NaN), 0)
  assert.deepEqual(EMPTY_CATALOG.skills, [])
  assert.deepEqual(EMPTY_CATALOG.skillsByLevel, { user: 0, plugin: 0, preset: 0, project: 0 })
  assert.equal(EMPTY_CATALOG.compaction, null)
  assert.equal(EMPTY_CATALOG.presetMask, null)
  assert.deepEqual(EMPTY_CATALOG.disabledPlugins, [])
  assert.deepEqual(EMPTY_CATALOG.projects, [])
  assert.equal(levelCount(undefined, 'user'), 0)
  assert.equal(levelCount({ user: 3 }, 'user'), 3)
  assert.equal(levelCount({ user: 3 }, 'preset'), 0)
})

test('保留名单兼容老字段：`keep` 优先，老数据读 `hidden`，都没有给空数组', () => {
  assert.deepEqual(keepOf({ keep: ['a', 'b'] }), ['a', 'b'])
  assert.deepEqual(keepOf({ hidden: ['legacy'] }), ['legacy'])
  assert.deepEqual(keepOf({ keep: ['a'], hidden: ['legacy'] }), ['a'], 'keep 在时忽略 hidden')
  assert.deepEqual(keepOf({}), [])
})

/* ------------------------------------------------------ SKILL.md 小解析器 */

test('frontmatter：拆出 key/value（去引号、空值不进），正文原样留下', () => {
  const { meta, body } = parseFrontmatter('---\nname: "alpha"\nwhen: 需要时\nempty:\n---\n# 标题\n正文\n')
  assert.deepEqual(
    meta.map((entry) => [entry.key, entry.value]),
    [
      ['name', 'alpha'],
      ['when', '需要时'],
    ],
  )
  assert.equal(body, '# 标题\n正文\n')
  const plain = parseFrontmatter('# 没有头\n')
  assert.deepEqual(plain.meta, [])
  assert.equal(plain.body, '# 没有头\n')
})

test('markdown：标题 / 代码块 / 列表 / 引用 / 段落 + 大纲（id 是 sec-序号，key 稳定）', () => {
  const doc = parseMarkdown(
    [
      '# 一级',
      '',
      '段落一',
      '续行',
      '',
      '- 项目一',
      '- 项目二',
      '',
      '1. 第一',
      '2. 第二',
      '',
      '> 引用一行',
      '> 引用两行',
      '',
      '```js',
      'const a = 1',
      '```',
      '',
      '## 二级',
      '### 三级',
    ].join('\n'),
  )
  assert.deepEqual(
    doc.blocks.map((block) => block.type),
    ['heading', 'p', 'list', 'list', 'quote', 'code', 'heading', 'heading'],
  )
  assert.deepEqual(
    doc.outline.map((item) => [item.id, item.level, item.text]),
    [
      ['sec-0', 1, '一级'],
      ['sec-1', 2, '二级'],
      ['sec-2', 3, '三级'],
    ],
  )
  assert.equal(doc.blocks[0].key, 'sec-0')
  assert.equal(doc.blocks[1].text, '段落一\n续行')
  assert.deepEqual(doc.blocks[2].items, ['项目一', '项目二'])
  assert.equal(doc.blocks[2].ordered, false)
  assert.equal(doc.blocks[3].ordered, true)
  assert.deepEqual(doc.blocks[3].items, ['第一', '第二'])
  assert.equal(doc.blocks[4].text, '引用一行 引用两行')
  assert.equal(doc.blocks[5].lang, 'js')
  assert.equal(doc.blocks[5].text, 'const a = 1')
})

test('行内片段：code / 粗体 / 链接 / 纯文本按出现顺序切开', () => {
  assert.deepEqual(
    inlineTokens('看 `code` 与 **粗体** 和 [链接](https://example.com) 完'),
    [
      { kind: 'text', text: '看 ' },
      { kind: 'code', text: 'code' },
      { kind: 'text', text: ' 与 ' },
      { kind: 'strong', text: '粗体' },
      { kind: 'text', text: ' 和 ' },
      { kind: 'link', text: '链接', href: 'https://example.com' },
      { kind: 'text', text: ' 完' },
    ],
  )
  assert.deepEqual(inlineTokens(''), [])
})

/* ------------------------------------------------------------ 技能页派生 */

const CATALOG = {
  skills: [
    { name: 'alpha', level: 'user', root: 'dsh', provider: 'filesystem', chars: 400 },
    { name: 'agents-one', level: 'user', root: 'agents', provider: 'filesystem', chars: 8 },
    { name: 'plug-skill', level: 'plugin', provider: 'plugin-a' },
    { name: 'beta', level: 'preset', provider: 'filesystem', hidden: true, modelInvocable: false },
    { name: 'gamma', level: 'preset', provider: 'filesystem', hidden: false },
    { name: 'p-skill', level: 'project', provider: 'filesystem' },
  ],
  skillsByLevel: { user: 2, plugin: 1, preset: 2, project: 1 },
  disabledSkills: [{ root: 'dsh', name: 'off-skill' }, { root: 'agents', name: 'off-agent', orphan: true }],
  disabledPlugins: [
    { provider: 'plugin-off', entryId: 'e-off', moduleName: 'mod-off' },
    { provider: 'plugin-a', entryId: 'e-a', moduleName: 'mod-a', pending: true },
  ],
  hiddenPresetSkills: [{ name: 'orphan-preset', orphan: true }, { name: 'not-orphan', orphan: false }],
  pluginGroups: [
    {
      provider: 'plugin-a',
      entryId: 'e-a',
      moduleName: 'mod-a',
      enabled: true,
      skills: [{ name: 'plug-skill', level: 'plugin', modelInvocable: true, userInvocable: false }],
    },
    { provider: 'plugin-unlinked', skills: [{ name: 'free', level: 'plugin' }] },
  ],
  projects: [
    {
      root: '/repo-a',
      cwd: '/repo-a',
      skills: [{ name: 'p-skill', level: 'project', provider: 'filesystem' }],
    },
    { root: '/repo-empty', cwd: '/repo-empty', skills: [] },
  ],
  hiddenProject: 1,
  discoverComplete: false,
}

test('派生：空目录与全套目录都能算（缺字段按空；总数/可见数用旧口径）', () => {
  seedKit()
  const empty = deriveSkillsView(null, '', 'all')
  assert.equal(empty.userRows.length, 0)
  assert.equal(empty.visible, 0)
  assert.equal(empty.chipCount('all'), 0)

  const view = deriveSkillsView(CATALOG, '', 'all')
  assert.deepEqual(
    view.userRows.map((row) => [row.name, row.root, row.enabled]),
    [
      ['alpha', 'dsh', true],
      ['agents-one', 'agents', true],
      ['off-skill', 'dsh', false],
      ['off-agent', 'agents', false],
    ],
  )
  assert.equal(view.userRows[3].orphan, true, '已关闭的遗留目录带 orphan 标记')
  // 已关闭插件行：组还在（pending）时由组上的「待重启」表达，不单独留一行
  assert.deepEqual(view.disabledPlugins.map((row) => row.provider), ['plugin-off'])
  // 预设级孤儿只收 orphan=true，并且跟着搜索词过滤
  assert.deepEqual(view.presetOrphans.map((row) => row.name), ['orphan-preset'])
  // 项目级：两组都在（空项目也算一组），项目 skill 计数是过滤后的条数
  assert.deepEqual(view.shownProjects.map((project) => project.root), ['/repo-a', '/repo-empty'])
  assert.equal(view.projectSkillCount, 1)
  assert.equal(view.hiddenPresetCount, 1)
  assert.equal(view.presetRowCount, 2 + 1, '预设级两行 + 孤儿一行')
  assert.equal(view.total, 4 + 2 + 1 + 3 + 1)
  assert.equal(view.visible, view.total)
  clearKit()
})

test('派生：搜索词过滤名称 / provider，级别筛选只改可见数不改数据', () => {  seedKit()

  const beta = deriveSkillsView(CATALOG, 'beta', 'all')
  assert.deepEqual(beta.userRows, [])
  assert.equal(beta.shownPresets.length, 1)
  assert.deepEqual(beta.presetOrphans, [], '孤儿也跟着搜索词过滤')
  assert.equal(beta.shownPlugins.length, 0, '插件组按 provider 或它的 skill 名匹配')

  const plug = deriveSkillsView(CATALOG, 'PLUGIN', 'plugin')
  assert.deepEqual(plug.shownPlugins.map((g) => g.provider), ['plugin-a', 'plugin-unlinked'], '小写化后匹配 provider')
  assert.equal(plug.visible, 3, 'plugin 级别：两组 + 一条已关闭插件行（plugin-off 命中 provider）')

  const view = deriveSkillsView(CATALOG, '', 'user')
  assert.equal(view.visible, 4)
  assert.equal(deriveSkillsView(CATALOG, '', 'preset').visible, 3)
  assert.equal(deriveSkillsView(CATALOG, '', 'project').visible, 1)
  clearKit()
})

test('筛选 chips 的条数：全部 = 用户 + 插件 + 预设 + 过滤后项目 skill', () => {
  seedKit()
  const view = deriveSkillsView(CATALOG, '', 'all')
  assert.equal(view.chipCount('all'), 2 + 1 + 2 + 1)
  assert.equal(view.chipCount('user'), 2)
  assert.equal(view.chipCount('plugin'), 1)
  assert.equal(view.chipCount('preset'), 2)
  assert.equal(view.chipCount('project'), 1)
  clearKit()
})

test('插件组的只读原因：没匹配到行 / 管理器不允许启停，各给一句话', () => {
  assert.equal(pluginReadOnlyReason({ provider: 'x', skills: [] }), '找不到对应的插件行，无法启停')
  assert.equal(
    pluginReadOnlyReason({ provider: 'x', entryId: 'e', readOnlyReason: '内置', skills: [] }),
    '插件管理器不允许启停：内置',
  )
  assert.equal(pluginReadOnlyReason({ provider: 'x', entryId: 'e', skills: [] }), undefined)
})

/* ---------------------------------------------------------- 套件桥 */

test('页面桥：入口没发布套件时报可读错误，发布后取到同一份（两个页面各一份桥）', () => {
  clearKit()
  assert.throws(() => skillsKit(), /__dshContextDomainsKit 缺失/)
  assert.throws(() => presetKit(), /__dshContextDomainsKit 缺失/)
  const kit = { call, EMPTY_CATALOG }
  globalThis[KIT_GLOBAL] = kit
  assert.equal(skillsKit(), kit, '技能页桥拿到入口发布的同一份')
  assert.equal(presetKit(), kit, '预设页桥拿到入口发布的同一份')
  clearKit()
})

test('请求形状：GET 带 accept、POST 带 JSON body、失败抛 error.message（旧包口径）', async () => {
  const previous = globalThis.fetch
  const calls = []
  const replies = []
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init })
    const next = replies.shift()
    return { ok: next.ok, status: next.status, json: async () => next.body }
  }
  try {
    replies.push({ ok: true, status: 200, body: { ok: true, value: { presets: [], selected: '' } } })
    const value = await call('/presets?sessionId=s1')
    assert.deepEqual(value, { presets: [], selected: '' })
    assert.equal(calls[0].url, '/context-domains/api/presets?sessionId=s1')
    assert.equal(calls[0].init.method, undefined, 'GET 不带 method')
    assert.equal(calls[0].init.headers.accept, 'application/json')

    replies.push({ ok: true, status: 200, body: { ok: true, value: { ok: 1 } } })
    await call('/presets/save', { name: 'n' })
    assert.equal(calls[1].init.method, 'POST')
    assert.equal(calls[1].init.headers['content-type'], 'application/json')
    assert.equal(calls[1].init.body, JSON.stringify({ name: 'n' }))

    replies.push({ ok: false, status: 400, body: { ok: false, error: { code: 'bad-request', message: '坏了' } } })
    await assert.rejects(() => call('/presets/save', {}), /坏了/)
    assert.equal(describeCause(new Error('boom')), 'boom')
    assert.equal(describeCause('text'), 'text')

    replies.push({ ok: false, status: 500, body: null })
    await assert.rejects(() => call('/catalog'), /HTTP 500/)
    assert.ok(API_PREFIX === '/context-domains/api', '路由前缀冻结')
  } finally {
    globalThis.fetch = previous
  }
})

/* -------------------------------------------------- 浏览器产物 ↔ 模块清单 */

const distDir = path.join(rootDir, 'packages/dsh-harness/dist')
const manifest = readJson('modules/context-domains/module.json')

test('清单里的页面各有自己的按需块，块里导出清单写的组件名', () => {
  assert.equal(manifest.pages.length, 4)
  const entry = fs.readFileSync(path.join(distDir, 'client.js'), 'utf8')
  for (const page of manifest.pages) {
    const chunk = `client.${path.basename(page.component).replace(/\.[^.]+$/, '')}.js`
    const file = path.join(distDir, chunk)
    assert.ok(fs.existsSync(file), `缺少页面块 ${chunk}；先跑 \`pnpm -s nx run dsh-harness:build\``)
    const text = fs.readFileSync(file, 'utf8')
    assert.ok(
      entry.includes(`require.async("./${chunk}")`),
      `入口没有按需引用 ${chunk}（页面必须懒加载，首屏不下载）`,
    )
    assert.ok(
      text.includes('require("react"') || text.includes('require("react/jsx-runtime"'),
      `${chunk} 必须从宿主模块表取 React（不允许打进第二份 React）`,
    )
    assert.ok(
      text.includes(`"${page.export}"`) || text.includes(`exports.${page.export}`) || text.includes(`${page.export}:`),
      `${chunk} 没有导出清单里的 ${page.export}`,
    )
    assert.ok(
      text.includes(`"data-harness-page": "context-domains:${page.key}"`),
      `${chunk} 缺页面标记 data-harness-page="context-domains:${page.key}"`,
    )
  }
  assert.ok(!entry.includes('data-harness-page": "'), '入口不许含页面 DOM 标记（页面代码只在各自块里）')
  assert.ok(!entry.includes('"context-domains.skill-preset"'), '入口不再注册 hero 技能预设')
  assert.ok(entry.includes('"context-domains.skill-dock"'), '入口继续注册会话技能来源')
})

test('入口只加载宿主 React，页面按需共享依赖', () => {
  const files = fs.readdirSync(distDir).filter((name) => name.endsWith('.js')).sort()
  const manifestPages = fs
    .readdirSync(path.join(rootDir, 'modules'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(rootDir, 'modules', entry.name, 'module.json')))
    .flatMap((entry) => JSON.parse(fs.readFileSync(path.join(rootDir, 'modules', entry.name, 'module.json'), 'utf8')).pages ?? [])
    .map((page) => `client.${path.basename(page.component).replace(/\.[^.]+$/, '')}.js`)

  const requiresOf = (name) => {
    const text = fs.readFileSync(path.join(distDir, name), 'utf8')
    return [...text.matchAll(/require\("([^"]+)"\)/g)].map((match) => match[1])
  }
  // 共享块：页面迁到 @dsh-harness/ui-react 之后，rolldown 会把共享库拆成 `client.src.js`
  // （memory 的 atoms/result 是别的模块的共享块）。它们只在页面按需加载时才下载，入口不 require。
  const sharedChunks = files.filter((name) => name !== 'client.js' && !manifestPages.includes(name))
  assert.ok(sharedChunks.includes('client.src.js'), 'ui-react 的共享块是 client.src.js')
  for (const chunk of sharedChunks) {
    const users = files.filter((name) => name !== chunk && requiresOf(name).includes(`./${chunk}`))
    assert.ok(users.length > 0, `${chunk} 必须被某个页面块 require（共享块不能是没人引用的孤儿）`)
    assert.ok(!requiresOf('client.js').includes(`./${chunk}`), `入口不许 require 共享块 ${chunk}（首屏只引入口）`)
  }
  const allowedPageRequires = new Set([
    'react',
    'react/jsx-runtime',
    './client.src.js',
    './client.ProfileManagement.js',
    './client.ProfileViewButton.js',
    // 会话观测与 Preset 组成弹窗共用的观测视图块
    './client.ObserveView.js',
    // 环境管理（工作区默认 Preset）与 Preset 组成弹窗共用的内置预设中文名
    './client.preset-label.js',
  ])
  for (const page of manifest.pages) {
    const chunk = `client.${path.basename(page.component).replace(/\.[^.]+$/, '')}.js`
    const unexpected = requiresOf(chunk).filter((dependency) => !allowedPageRequires.has(dependency))
    assert.deepEqual(unexpected, [], `${chunk} 只加载宿主 React 和已审核的共享块`)
  }
  const entryRequires = requiresOf('client.js')
  assert.deepEqual(
    entryRequires.sort(),
    ['react', 'react/jsx-runtime'],
    '入口的 require 只许出现 react / react/jsx-runtime（entry.test 的「首屏只引入口」）',
  )
  for (const chunk of manifestPages) {
    const text = fs.readFileSync(path.join(distDir, chunk), 'utf8')
    assert.ok(!text.includes('require("react-dom")'), `${chunk} 不该 require react-dom（阅读弹层已不 portal）`)
  }
  assert.ok(entryRequires.includes('react'), '入口从宿主模块表取 react')
  assert.ok(!entryRequires.includes('react-dom'), '入口不取 react-dom（阅读弹层不 portal）')
})
