// modules/context-domains/test/context-domains.pages.test.mjs
// 两个驾驶舱页面的**真实构建产物**（node:vm 里跑 `client.SkillsPage.js` /
// `client.SkillPresetManagerPage.js`，依赖块按 `deps` 一起加载）：挂载渲染、关键交互、
// 读取失败的降级。
//
// 对应旧包 `packages/dsh-context-domains/client.js` 的两个页面组件（旧包没有浏览器侧测试，
// 这些是 CT2 新写的）：DOM 类名 / aria / 文案、请求路径与请求体、改完重拉目录、
// 以及「失败要说出来」这条硬约束（AGENTS.md 第 4 条）。

import assert from 'node:assert/strict'
import test from 'node:test'
import { bodyOf, createRuntime, fakeEvent, findAll, installEntry, settle, textOf } from './_client-harness.mjs'

/** 一个成功的响应信封。 */
const ok = (value) => ({ ok: true, status: 200, json: async () => ({ ok: true, value }) })

/** 一个失败的响应信封。 */
const failed = (status, message, code = 'bad-request') => ({
  ok: false,
  status,
  json: async () => ({ ok: false, error: { code, message } }),
})

const COMPACTION = {
  tokens: 4,
  budgetTokens: 400000,
  minTokens: 200000,
  maxTokens: 1000000,
  stepTokens: 100000,
}

const SKILL_MD = [
  '---',
  'name: alpha',
  'when: 需要时',
  '---',
  '# alpha 使用说明',
  '',
  '正文第一段',
  '',
  '- 要点一',
  '- 要点二',
  '',
  '## 小节',
  '',
  '```js',
  'const a = 1',
  '```',
].join('\n')

function catalog(overrides = {}) {
  return {
    skills: [
      {
        name: 'alpha',
        level: 'user',
        root: 'dsh',
        provider: 'filesystem',
        chars: 400,
        modelInvocable: true,
        userInvocable: true,
        path: '/home/u/.dsh/skills/alpha/SKILL.md',
      },
      {
        name: 'plug-skill',
        level: 'plugin',
        provider: 'plugin-a',
        chars: 80,
        modelInvocable: true,
        userInvocable: false,
        path: '/p/plug/SKILL.md',
      },
      {
        name: 'beta',
        level: 'preset',
        provider: 'filesystem',
        hidden: false,
        modelInvocable: true,
        userInvocable: true,
        chars: 12,
        path: '/p/beta/SKILL.md',
      },
      { name: 'p-skill', level: 'project', provider: 'filesystem', path: '/repo-a/SKILL.md' },
    ],
    skillsByLevel: { user: 2, plugin: 1, preset: 1, project: 1 },
    disabledSkills: [{ root: 'dsh', name: 'off-skill' }],
    disabledPlugins: [{ provider: 'plugin-off', entryId: 'e-off', moduleName: 'mod-off' }],
    hiddenPresetSkills: [],
    pluginGroups: [
      {
        provider: 'plugin-a',
        entryId: 'e-a',
        moduleName: 'mod-a',
        enabled: true,
        skills: [
          { name: 'plug-skill', level: 'plugin', modelInvocable: true, userInvocable: false, path: '/p/plug/SKILL.md' },
        ],
      },
      { provider: 'plugin-unlinked', skills: [{ name: 'free-skill', level: 'plugin' }] },
    ],
    plugins: [
      { entryId: 'e-a', moduleName: 'mod-a', enabled: true },
      { entryId: 'e-unlinked', moduleName: 'plugin-unlinked', enabled: false },
    ],
    projects: [
      {
        root: '/repo-a',
        cwd: '/repo-a',
        skills: [{ name: 'p-skill', level: 'project', provider: 'filesystem', path: '/repo-a/SKILL.md' }],
      },
    ],
    compaction: COMPACTION,
    ...overrides,
  }
}

/** 登记表载荷（入口 apply 后读它决定登记哪些页面）。 */
const REGISTRY = { rows: [{ moduleId: null, active: true }], activeModules: ['context-domains'] }

/** 按路径路由假 fetch；返回 runtime（`runtime.fetches` 里看请求与请求体）。 */
function makeRuntime(handlers) {
  return createRuntime({
    fetch: async (url, init) => {
      const path = String(url)
      const method = init?.method ?? 'GET'
      if (path === '/api/harness/registry') return { ok: true, status: 200, json: async () => REGISTRY }
      if (path.startsWith('/api/left-panel')) return ok({ leftPanel: { state: null } })
      const suffix = path.replace('/context-domains/api', '')
      const handler = handlers[`${method} ${suffix}`] ?? handlers[suffix]
      if (handler === undefined) throw new Error(`unexpected ${method} ${path}`)
      return typeof handler === 'function' ? handler(init) : handler
    },
  })
}

/** 先跑入口 apply（发布套件），再挂「技能」页并等首屏请求跑完。 */
async function mountSkills(handlers, section = '技能来源') {
  const inventory = {
    capabilities: { profile: 'fixture' }, tools: [], skills: [],
    defaultModel: { provider: 'model-provider', model: 'model-one' },
    models: [{ provider: 'model-provider', model: 'model-one', primary: true }],
    plugins: [{ entryId: 'suite', moduleName: 'suite-plugin', status: 'enabled' }],
    toolInventory: {
      complete: true, observedCount: 0, scopes: ['profile'], mcpAvailable: true,
      mcpServers: [{ name: 'desk', configured: true, state: 'connected', tools: [] }],
      contributions: [{ name: 'skill-catalog', source: 'skill', detail: '目录', scope: '会话', control: '技能' }],
    },
  }
  const runtime = makeRuntime({ 'GET /catalog': ok(catalog()), 'GET /agents/catalog': ok(inventory), 'GET /agents/profiles': ok({ currentProfile: 'fixture', targets: [], destinations: [] }), ...handlers })
  installEntry(runtime)
  await settle(runtime)
  runtime.mountPage('client.SkillsPage.js', 'SkillsPage')
  await settle(runtime)
  if (section !== 'DSH Profile') await selectEnvironment(runtime, section)
  return runtime
}

async function selectEnvironment(runtime, label) {
  const option = findAll(tree(runtime), (node) => node.props.role === 'tab' && textOf(node) === label)[0]
  assert.ok(option, `missing environment group ${label}`)
  option.props.onClick(fakeEvent())
  await settle(runtime)
}

const tree = (runtime) => runtime.mini.tree

/** StatusAlert 渲染出来的状态条（`.ds-alert ds-alert--<tone>`）。 */
const alertsOf = (root, tone, role) =>
  findAll(
    root,
    (node) =>
      node.props?.className === `ds-alert ds-alert--${tone}` &&
      (role === undefined || node.props?.role === role),
  )

/** 状态条 / 空态里的第一个按钮（重试 / 知道了 / 清除筛选）。 */
const buttonOf = (root) => findAll(root, (node) => node.type === 'button')[0]

/* ------------------------------------------------------------ 技能页渲染 */

test('创建 Web Profile 后重新读取配置，并显示本地包安装与启动方式', async () => {
  let configured = false
  const runtime = await mountSkills({
    'GET /agents/profiles': () => ok({
      currentProfile: 'fixture', targets: configured ? [{ name: 'desk', status: 'configured' }] : [], destinations: [],
    }),
    'POST /agents/create-profile': (init) => {
      assert.deepEqual(JSON.parse(init.body), { name: 'desk' })
      configured = true
      return ok({ name: 'desk', status: 'configured' })
    },
  }, 'DSH Profile')
  assert.match(textOf(tree(runtime)), /暂无其他已配置的 Web Profile/)
  const input = findAll(tree(runtime), (node) => node.type === 'input')[0]
  input.props.onChange(fakeEvent({ currentTarget: { value: 'desk' } }))
  await settle(runtime)
  findAll(tree(runtime), (node) => node.type === 'form')[0].props.onSubmit(fakeEvent())
  await settle(runtime)
  assert.match(textOf(tree(runtime)), /desk 已配置/)
  assert.match(textOf(tree(runtime)), /dsh plugin --profile desk add \/path\/to\/dsh-harness.tgz/)
  assert.match(textOf(tree(runtime)), /dsh --profile desk --host 127.0.0.1 --port 0 --no-open/)
  assert.equal(runtime.fetches.filter((call) => call.url.endsWith('/agents/profiles')).length, 2)
})

test('技能页渲染：根带 .dsh-ds 与页面标记，四段列表 / 计数 / 阈值计数器 / 级别 chips 都在', async () => {
  const runtime = await mountSkills({})
  const root = findAll(tree(runtime), (node) => node.props?.className === 'cdx-page dsh-ds')[0]
  assert.ok(root, '根元素是 .cdx-page.dsh-ds（样式作用域）')
  assert.equal(root.props['data-harness-page'], 'context-domains:context-domains', '页面标记是「模块 id:页面 key」')

  const title = findAll(tree(runtime), (node) => node.props?.className === 'cdx-title')[0]
  assert.equal(textOf(title), '环境管理')
  const sub = findAll(tree(runtime), (node) => node.props?.className === 'cdx-sub')
    .map(textOf).find((text) => text.includes('用户 2')) ?? ''
  assert.match(sub, /用户 2 · 插件 1 · 预设 1/)
  assert.match(sub, /已关 1/, '已关闭的用户级 skill 数进副标题')
  assert.equal(
    findAll(tree(runtime), (node) => String(node.props?.className ?? '').includes('ds-skeleton')).length,
    0,
    '首屏骨架（Skeleton）已换成列表',
  )

  const chipLabels = findAll(tree(runtime), (node) => node.props?.['aria-label'] === '技能级别')[0]
  const chips = findAll(chipLabels, (node) => node.props?.className?.split(' ').includes('ds-chip'))
  assert.deepEqual(
    chips.map((node) => textOf(node)),
    ['全部5', '用户2', '插件1', '预设1', '项目1'],
  )
  assert.equal(chips[0].props['aria-pressed'], true, '选中的 chip 是 aria-pressed=true（共享 Chip 的语义）')
  assert.equal(chips[1].props['aria-pressed'], false)

  const sectionLabels = findAll(tree(runtime), (node) => node.props?.role === 'group' && node.props?.['aria-label']?.endsWith('级'))
  assert.deepEqual(
    sectionLabels.map((node) => node.props['aria-label']),
    ['用户级', '插件级', '预设级', '项目级'],
  )

  // 用户级两行：已启用 alpha + 已关闭 off-skill（带「目录里遗留」与 data-off）
  const rows = findAll(tree(runtime), (node) => node.props?.className === 'cdx-row')
  const alphaRow = rows.find((node) => node.props.title === 'alpha')
  assert.ok(alphaRow)
  assert.equal(alphaRow.props['data-off'], undefined, '已启用的行不带 data-off')
  assert.match(textOf(alphaRow), /已启用/)
  const offRow = rows.find((node) => node.props.title === 'off-skill')
  assert.equal(offRow.props['data-off'], 'true')
  assert.match(textOf(offRow), /已关闭/)

  assert.ok(rows.some((node) => node.props.title === 'plugin-a'))
  assert.ok(rows.some((node) => node.props.title === '/p/plug/SKILL.md'), '技能来源保留插件技能阅读')
  assert.equal(findAll(tree(runtime), (node) => node.props?.role === 'switch' && /插件/.test(node.props?.['aria-label'] ?? '')).length, 0)
  assert.equal(findAll(tree(runtime), (node) => node.type === 'button' && textOf(node) === '前往插件分组').length, 1)

  // 预设级：data-off 跟随 hidden（这里 false → 不带）
  const betaRow = rows.find((node) => node.props.title === '/p/beta/SKILL.md')
  assert.equal(betaRow.props['data-off'], undefined)
  // 项目级：只展示与阅读，没有开关
  const projectRow = rows.find((node) => node.props.title === '/repo-a/SKILL.md')
  assert.ok(projectRow)
  assert.equal(findAll(projectRow, (node) => node.props?.role === 'switch').length, 0, '项目级不给开关')
})

test('技能页降级：目录读取失败要说出来并给「重试」，重试成功后渲染列表', async () => {
  let attempts = 0
  const runtime = makeRuntime({
    'GET /catalog': () => {
      attempts += 1
      return attempts === 1 ? failed(500, '目录读不出来', 'internal') : ok(catalog())
    },
  })
  installEntry(runtime)
  await settle(runtime)
  runtime.mountPage('client.SkillsPage.js', 'SkillsPage')
  await settle(runtime)
  await selectEnvironment(runtime, '技能来源')

  const empty = findAll(tree(runtime), (node) => node.props?.className === 'ds-empty')[0]
  assert.ok(empty)
  assert.match(textOf(empty), /目录读取失败：目录读不出来/)
  const retry = findAll(empty, (node) => node.type === 'button')[0]
  assert.equal(textOf(retry), '重试')
  retry.props.onClick()
  await settle(runtime)
  assert.equal(findAll(tree(runtime), (node) => node.props?.className === 'cdx-row').length > 0, true)
})

test('技能页降级：目录没读完 / 插件管理器不可见 / skill 服务不可见 / 遮罩降级都如实显示', async () => {
  const runtime = await mountSkills({
    'GET /catalog': ok(
      catalog({
        discoverComplete: false,
        pluginsAvailable: false,
        pluginsError: 'no pluginManager',
        skillsAvailable: false,
        presetMask: { degraded: ['preset-a 读不到', 'preset-b 超时'] },
        hiddenProject: 3,
      }),
    ),
  })
  const text = textOf(tree(runtime))
  assert.match(text, /目录未读完，稍后自动重试/)
  assert.match(text, /另有 3 条项目级未列出/)
  assert.match(text, /插件管理器不可见，插件开关只能看不能动（no pluginManager）。/)
  assert.match(text, /skill 服务不可见：当前 profile 没有挂 skill provider。/)
  assert.match(text, /预设级遮罩降级：preset-a 读不到；preset-b 超时/)
})

test('技能页：旧开关迁移的冲突与警告都摆在列表上方（不静默吞掉）', async () => {
  const conflict = {
    provider: 'dsh-design-system',
    code: 'legacy-design-system-without-row',
    reason: '旧「设计系统」开关在新装配里没有独立行',
    target: 'harness-shell',
  }
  const warning = { provider: 'dsh-horon', code: 'legacy-unresolved', reason: '找不到对应的新行', target: 'harness-memory' }
  const runtime = await mountSkills({
    'GET /catalog': ok(catalog({ conflicts: [conflict], warnings: [warning] })),
  })
  const warn = alertsOf(tree(runtime), 'warn')[0]
  assert.ok(warn, '冲突提示用共享 StatusAlert（.ds-alert--warn）')
  assert.equal(warn.props.role, 'status')
  assert.ok(
    findAll(warn, (node) => node.props?.className === 'ds-alert__title').length === 1,
    '冲突提示有标题',
  )
  const text = textOf(warn)
  assert.match(text, /旧开关提示/)
  assert.match(text, /驾驶舱不会被自动关闭/)
  const notes = findAll(tree(runtime), (node) => node.props?.className === 'cdx-note').map((node) => textOf(node))
  assert.ok(
    notes.some((note) => note.includes('harness-memory') && note.includes('没有静默丢弃')),
    `警告按 catalog 的 warnings 如实显示：${JSON.stringify(notes)}`,
  )
})

test('技能页：没有 conflicts/warnings 时不渲染提示（旧目录照旧）', async () => {
  const runtime = await mountSkills({})
  assert.equal(alertsOf(tree(runtime), 'warn').length, 0)
})

/* ------------------------------------------------------------ 技能页交互 */
test('压缩阈值：点 + 写 POST /compaction {tokens}，到边界时按钮禁用', async () => {
  const runtime = await mountSkills({
    'POST /compaction': (init) => {
      const body = JSON.parse(init.body)
      return ok({ tokens: body.tokens, status: { ...COMPACTION, tokens: body.tokens, budgetTokens: body.tokens * 100000 } })
    },
  })
  await selectEnvironment(runtime, '压缩预算')
  assert.match(textOf(tree(runtime)), /压缩预算/)
  const up = findAll(tree(runtime), (node) => node.props?.['aria-label'] === '上调压缩阈值')[0]
  const down = findAll(tree(runtime), (node) => node.props?.['aria-label'] === '下调压缩阈值')[0]
  assert.equal(up.props.disabled, false)
  assert.equal(down.props.disabled, false, 'tokens=4 时上下都能动（min 2 / max 10）')

  up.props.onClick()
  await settle(runtime)
  const post = runtime.fetches.find((call) => call.url === '/context-domains/api/compaction')
  assert.ok(post, '点 + 要 POST /compaction')
  assert.deepEqual(bodyOf(post), { tokens: 5 })
  assert.match(
    textOf(findAll(tree(runtime), (node) => node.props?.className === 'cdx-counter')[0]),
    /5×10万/,
    '计数器跟上新阈值',
  )

  // 边界：min 2 / max 10（单位 10 万）
  const atMin = await mountSkills({
    'GET /catalog': ok(catalog({ compaction: { ...COMPACTION, tokens: 2, budgetTokens: 200000 } })),
  })
  await selectEnvironment(atMin, '压缩预算')
  assert.equal(
    findAll(tree(atMin), (node) => node.props?.['aria-label'] === '下调压缩阈值')[0].props.disabled,
    true,
    '到下限时「下调」禁用',
  )
  const atMax = await mountSkills({
    'GET /catalog': ok(catalog({ compaction: { ...COMPACTION, tokens: 10, budgetTokens: 1000000 } })),
  })
  await selectEnvironment(atMax, '压缩预算')
  assert.equal(
    findAll(tree(atMax), (node) => node.props?.['aria-label'] === '上调压缩阈值')[0].props.disabled,
    true,
    '到上限时「上调」禁用',
  )
})

test('用户级开关：点开关 POST /skills/toggle {root,name,enabled} 并重新拉目录', async () => {
  const runtime = await mountSkills({
    'POST /skills/toggle': ok(undefined),
  })
  const switchNode = findAll(
    tree(runtime),
    (node) => node.props?.role === 'switch' && node.props?.['aria-label'] === '关闭 alpha',
  )[0]
  assert.ok(switchNode, '已启用的行给「关闭 <name>」开关')
  switchNode.props.onClick(fakeEvent({ target: {} }))
  await settle(runtime)

  const post = runtime.fetches.find((call) => call.url === '/context-domains/api/skills/toggle')
  assert.ok(post)
  assert.equal(post.init.method, 'POST')
  assert.deepEqual(bodyOf(post), { root: 'dsh', name: 'alpha', enabled: false })
  const catalogs = runtime.fetches.filter((call) => call.url === '/context-domains/api/catalog')
  assert.equal(catalogs.length, 2, '改完要重新拉目录（首屏一次 + 改完一次）')
})

test('环境只提供恢复历史隐藏技能，当前可见技能不能在此隐藏', async () => {
  const initial = catalog()
  const runtime = await mountSkills({
    'GET /catalog': ok({ ...initial, hiddenPresetSkills: [{ name: 'beta' }, { name: 'orphan', orphan: true }], skills: [
      ...initial.skills.map((skill) => skill.name === 'beta' ? { ...skill, hidden: true } : skill),
      { name: 'current', level: 'preset', provider: 'filesystem', modelInvocable: true },
    ] }),
    'POST /preset-skills/toggle': ok(undefined),
  })
  const restore = findAll(tree(runtime), (node) => node.type === 'button' && textOf(node) === '恢复显示 beta')[0]
  assert.ok(restore)
  assert.match(textOf(tree(runtime)), /恢复显示 orphan/)
  assert.doesNotMatch(textOf(tree(runtime)), /恢复显示 current|对 agent 隐藏/)
  restore.props.onClick(fakeEvent())
  await settle(runtime)
  const post = runtime.fetches.find((call) => call.url === '/context-domains/api/preset-skills/toggle')
  assert.deepEqual(bodyOf(post), { name: 'beta', enabled: true })
})

test('插件分组按模块、登记 ID、来源与技能搜索，并分页展示只读登记', async () => {
  const plugins = [
    { entryId: 'e-a', moduleName: 'mod-a', status: 'enabled' },
    ...Array.from({ length: 14 }, (_, index) => ({ entryId: `fixture-${index}`, moduleName: `fixture-plugin-${index}`, status: 'disabled' })),
  ]
  const runtime = await mountSkills({
    'GET /agents/catalog': ok({ capabilities: { profile: 'fixture' }, plugins }),
  }, '插件')
  const search = async (value) => {
    findAll(tree(runtime), (node) => node.props?.['aria-label'] === '搜索插件')[0].props.onChange(fakeEvent({ target: { value } }))
    await settle(runtime)
  }
  assert.match(textOf(tree(runtime)), /只读.*匹配 15 项 · 共 15 项/)
  assert.doesNotMatch(textOf(tree(runtime)), /fixture-plugin-13/)
  const pagination = findAll(tree(runtime), (node) => node.props?.['aria-label'] === '插件登记分页')[0]
  findAll(pagination, (node) => node.props?.['aria-label'] === '下一页')[0].props.onClick(fakeEvent())
  await settle(runtime)
  assert.match(textOf(tree(runtime)), /fixture-plugin-13/)
  for (const term of ['mod-a', 'e-a', 'plugin-a', 'plug-skill']) {
    await search(term)
    const content = textOf(tree(runtime))
    assert.match(content, /插件来源 1 组.*匹配 1 项 · 共 15 项/)
    assert.doesNotMatch(content, /fixture-plugin-/)
  }
  await search('missing-fixture')
  assert.match(textOf(tree(runtime)), /没有匹配的插件来源.*没有匹配的插件登记/)
})

test('关闭插件前可查看关联能力并取消，确认后才写入；未匹配组可绑定插件', async () => {
  const runtime = await mountSkills({
    'GET /agents/catalog': ok({
      capabilities: { profile: 'fixture' },
      tools: [{ name: 'plugin_lookup', source: 'mod-a', entryId: 'e-a' }, { name: 'other_tool', source: 'mod-a', entryId: 'e-other' }],
      skills: [],
      toolInventory: { complete: false, contributions: [{ name: 'profile-note', source: 'mod-a', scope: '宿主', detail: '添加上下文提醒' }] },
    }),
    'POST /plugins/toggle': ok({ pending: true }),
    'POST /plugins/link': ok(undefined),
  })
  await selectEnvironment(runtime, '插件')
  const pluginSwitch = findAll(
    tree(runtime),
    (node) => node.props?.role === 'switch' && node.props?.['aria-label'] === '关闭插件 plugin-a',
  )[0]
  pluginSwitch.props.onClick(fakeEvent({ target: {} }))
  await settle(runtime)
  assert.equal(runtime.fetches.some((call) => call.url === '/context-domains/api/plugins/toggle'), false)
  const dialog = findAll(tree(runtime), (node) => node.props.role === 'dialog')[0]
  const impact = textOf(dialog)
  assert.match(impact, /plug-skill.*plugin_lookup.*profile-note.*证据尚不完整/)
  assert.doesNotMatch(impact, /other_tool/)
  findAll(dialog, (node) => node.type === 'button' && textOf(node) === '取消')[0].props.onClick(fakeEvent())
  await settle(runtime)
  assert.equal(runtime.fetches.some((call) => call.url === '/context-domains/api/plugins/toggle'), false)
  pluginSwitch.props.onClick(fakeEvent({ target: {} }))
  await settle(runtime)
  findAll(tree(runtime), (node) => node.type === 'button' && textOf(node) === '确认关闭插件')[0].props.onClick(fakeEvent())
  await settle(runtime)
  const toggle = runtime.fetches.find((call) => call.url === '/context-domains/api/plugins/toggle')
  assert.deepEqual(bodyOf(toggle), {
    provider: 'plugin-a',
    entryId: 'e-a',
    moduleName: 'mod-a',
    enabled: false,
  })
  assert.match(
    textOf(alertsOf(tree(runtime), 'info', 'status')[0]),
    /已写入 profile，重启 dsh 后生效/,
    'pending=true 时提示要重启',
  )

  const select = findAll(tree(runtime), (node) => node.props?.className === 'ds-select ds-select--sm cdx-fit-select')[0]
  select.props.onChange(fakeEvent({ target: { value: 'e-unlinked' } }))
  await settle(runtime)
  const link = runtime.fetches.find((call) => call.url === '/context-domains/api/plugins/link')
  assert.deepEqual(bodyOf(link), { provider: 'plugin-unlinked', entryId: 'e-unlinked' })
})

test('搜索与级别筛选：空结果给「没有匹配…」与「清除筛选」，chip 切级别只留那一段', async () => {
  const runtime = await mountSkills({})
  const search = findAll(tree(runtime), (node) => node.props?.['aria-label'] === '搜索 skill')[0]
  search.props.onChange(fakeEvent({ target: { value: 'zzz' } }))
  await settle(runtime)
  const empty = findAll(tree(runtime), (node) => node.props?.className === 'ds-empty')[0]
  assert.ok(empty)
  assert.match(textOf(empty), /没有匹配「zzz」的 skill/)
  const clear = buttonOf(empty)
  assert.equal(textOf(clear), '清除筛选')
  clear.props.onClick()
  await settle(runtime)
  assert.ok(findAll(tree(runtime), (node) => node.props?.className === 'cdx-row').length > 0, '清除筛选后回到列表')

  const presetChip = findAll(
    tree(runtime),
    (node) => node.props?.className?.split(' ').includes('ds-chip'),
  )[3]
  assert.equal(textOf(presetChip), '预设1')
  presetChip.props.onClick()
  await settle(runtime)
  const labels = findAll(tree(runtime), (node) => node.props?.role === 'group' && node.props?.['aria-label']?.endsWith('级'))
  assert.deepEqual(
    labels.map((node) => node.props['aria-label']),
    ['预设级'],
    '切到「预设」只留预设段',
  )
})

test('阅读弹层：点「阅读」拉 /skill/read，渲染 frontmatter / 目录 / 正文；可切原文并关闭', async () => {
  const runtime = await mountSkills({
    'POST /skill/read': ok({ content: SKILL_MD, path: '/home/u/.dsh/skills/alpha/SKILL.md' }),
  })
  const read = findAll(
    tree(runtime),
    (node) => node.type === 'button' && node.props?.title === '阅读 alpha 的 SKILL.md',
  )[0]
  assert.ok(read, '用户级行有「阅读」按钮')
  read.props.onClick(fakeEvent({ target: {} }))
  await settle(runtime)

  const request = runtime.fetches.find((call) => call.url === '/context-domains/api/skill/read')
  assert.deepEqual(bodyOf(request), { name: 'alpha' }, '没有 cwd 时不带 cwd')

  const modal = findAll(tree(runtime), (node) => node.props?.className === 'cdx-modal cdx-modal-read')[0]
  assert.ok(modal, '弹层渲染出来了（不再 portal，见 kit/SkillReaderModal.tsx 的说明）')
  assert.equal(modal.props['aria-modal'], 'true')
  const titleNode = findAll(modal, (node) => node.props?.className === 'cdx-modal-title')[0]
  assert.equal(titleNode.props.id, modal.props['aria-labelledby'], '标题 h3 的 id 与 aria-labelledby 对齐')
  assert.equal(textOf(titleNode), 'alpha')
  const scrim = findAll(tree(runtime), (node) => node.props?.className === 'cdx-scrim dsh-ds')[0]
  assert.ok(scrim)
  assert.equal(scrim.props['role'], 'presentation')

  const meta = findAll(tree(runtime), (node) => node.props?.className === 'cdx-meta')[0]
  assert.match(textOf(meta), /name: alpha/, 'frontmatter 显示在正文上方')
  assert.match(textOf(meta), /when: 需要时/)

  const headings = findAll(modal, (node) => node.props?.className === 'cdx-md-h')
  assert.deepEqual(
    headings.map((node) => [node.type, node.props['data-sec'], textOf(node)]),
    [
      ['h3', 'sec-0', 'alpha 使用说明'],
      ['h4', 'sec-1', '小节'],
    ],
    '标题 +2 级，data-sec 与大纲 id 对齐',
  )
  const toc = findAll(modal, (node) => node.props?.className === 'cdx-toc')[0]
  assert.deepEqual(
    findAll(toc, (node) => node.props?.className === 'cdx-toc-item').map(textOf),
    ['alpha 使用说明', '小节'],
  )
  assert.ok(findAll(modal, (node) => node.type === 'pre' && node.props?.['data-lang'] === 'js')[0], '代码块带语言')
  assert.ok(findAll(modal, (node) => node.type === 'ul')[0])
  assert.match(textOf(findAll(modal, (node) => node.props?.className === 'cdx-md')[0]), /正文第一段/)

  const raw = findAll(modal, (node) => node.type === 'button' && textOf(node) === '原文')[0]
  assert.ok(raw)
  raw.props.onClick()
  await settle(runtime)
  const rawPre = findAll(tree(runtime), (node) => node.props?.className === 'cdx-modal-body')[0]
  assert.ok(rawPre, '切到「原文」显示纯文本')
  assert.equal(textOf(rawPre), SKILL_MD)

  const close = findAll(tree(runtime), (node) => node.type === 'button' && textOf(node) === '关闭')[0]
  close.props.onClick()
  await settle(runtime)
  assert.equal(findAll(tree(runtime), (node) => node.props?.className === 'cdx-modal cdx-modal-read').length, 0, '关掉弹层')
})

test('阅读弹层焦点：打开移进去、Tab 循环、Escape 关并把焦点还回、遮罩点击规则、监听摘掉', async () => {
  const runtime = await mountSkills({
    'POST /skill/read': ok({ content: SKILL_MD, path: '/home/u/.dsh/skills/alpha/SKILL.md' }),
  })
  const read = findAll(
    tree(runtime),
    (node) => node.type === 'button' && node.props?.title === '阅读 alpha 的 SKILL.md',
  )[0]
  read.focus()
  assert.equal(runtime.document.activeElement, read, '打开前焦点在「阅读」按钮上')
  read.props.onClick(fakeEvent({ target: {} }))
  await settle(runtime)

  const modal = findAll(tree(runtime), (node) => node.props?.className === 'cdx-modal cdx-modal-read')[0]
  assert.ok(modal)
  assert.equal(runtime.documentListenerCount('keydown'), 1, '弹层打开时在 document 上装一个 keydown 监听')
  assert.ok(modal.contains(runtime.document.activeElement), '打开时把焦点移进弹层')
  assert.notEqual(runtime.document.activeElement, modal, '焦点落在弹层里的可聚焦元素上（不是容器本身）')

  const pressTab = (shiftKey) => {
    const event = { key: 'Tab', shiftKey, defaultPrevented: false, preventDefault() { event.defaultPrevented = true } }
    runtime.dispatchDocument('keydown', event)
    return event
  }
  const focusables = modal.querySelectorAll('button:not(:disabled)')
  const first = focusables[0]
  const last = focusables[focusables.length - 1]
  last.focus()
  assert.equal(pressTab(false).defaultPrevented, true, 'Tab 被弹层接管')
  assert.equal(runtime.document.activeElement, first, '最后一个再 Tab 回绕到第一个')
  first.focus()
  pressTab(true)
  assert.equal(runtime.document.activeElement, last, '第一个再 Shift+Tab 回绕到最后一个')

  // 遮罩点击：只有 target === currentTarget 才关
  const scrim = findAll(tree(runtime), (node) => node.props?.className === 'cdx-scrim dsh-ds')[0]
  scrim.props.onMouseDown(fakeEvent({ target: modal, currentTarget: scrim }))
  await settle(runtime)
  assert.equal(
    findAll(tree(runtime), (node) => node.props?.className === 'cdx-modal cdx-modal-read').length,
    1,
    '点弹层内部不关',
  )
  scrim.props.onMouseDown(fakeEvent({ target: scrim, currentTarget: scrim }))
  await settle(runtime)
  assert.equal(
    findAll(tree(runtime), (node) => node.props?.className === 'cdx-modal cdx-modal-read').length,
    0,
    '点遮罩关掉',
  )
  assert.equal(runtime.documentListenerCount('keydown'), 0, '关掉后 keydown 监听摘掉')
  assert.equal(runtime.document.activeElement, read, '关掉后焦点回到打开前的元素')

  // Escape 也关
  read.focus()
  read.props.onClick(fakeEvent({ target: {} }))
  await settle(runtime)
  assert.equal(runtime.documentListenerCount('keydown'), 1)
  const escape = { key: 'Escape', defaultPrevented: false, preventDefault() { escape.defaultPrevented = true } }
  runtime.dispatchDocument('keydown', escape)
  await settle(runtime)
  assert.equal(
    findAll(tree(runtime), (node) => node.props?.className === 'cdx-modal cdx-modal-read').length,
    0,
    'Escape 关掉弹层',
  )
  assert.equal(runtime.documentListenerCount('keydown'), 0, 'Escape 关掉后监听摘掉')
  assert.equal(runtime.document.activeElement, read, 'Escape 关掉后焦点还回')
})

test('阅读失败：弹层里显示错误行（不白屏）', async () => {
  const runtime = await mountSkills({
    'POST /skill/read': failed(404, 'skill 不存在', 'skill-not-found'),
  })
  const read = findAll(
    tree(runtime),
    (node) => node.type === 'button' && node.props?.title === '阅读 alpha 的 SKILL.md',
  )[0]
  read.props.onClick(fakeEvent({ target: {} }))
  await settle(runtime)
  const error = findAll(tree(runtime), (node) => node.props?.className === 'cdx-error')[0]
  assert.equal(textOf(error), 'skill 不存在')
})

test('改动失败：POST 报错时在页内 cdx-error 里说出来并给「重试」', async () => {
  const runtime = await mountSkills({
    'POST /skills/toggle': failed(500, '搬目录失败', 'internal'),
  })
  const switchNode = findAll(
    tree(runtime),
    (node) => node.props?.role === 'switch' && node.props?.['aria-label'] === '关闭 alpha',
  )[0]
  switchNode.props.onClick(fakeEvent({ target: {} }))
  await settle(runtime)
  const banner = alertsOf(tree(runtime), 'danger', 'alert')[0]
  assert.ok(banner, '失败要在页内显示（目录已经在了，所以走 StatusAlert danger 条）')
  assert.match(textOf(banner), /搬目录失败/)
  const retry = buttonOf(banner)
  assert.equal(textOf(retry), '重试')
})

async function mountPresets() {
  const runtime = makeRuntime({})
  installEntry(runtime)
  await settle(runtime)
  runtime.mountPage('client.SkillPresetManagerPage.js', 'SkillPresetManagerPage')
  await settle(runtime)
  return runtime
}

test('旧技能名单页兼容标识保留，只有去 Preset 的入口且不读写旧名单', async () => {
  const runtime = await mountPresets()
  const root = findAll(tree(runtime), (node) => node.props?.className === 'cdx-page dsh-ds')[0]
  assert.equal(root.props['data-harness-page'], 'context-domains:context-domains-presets')
  assert.match(textOf(root), /旧技能名单已迁移到 Preset/)
  const buttons = findAll(root, (node) => node.type === 'button')
  assert.deepEqual(buttons.map(textOf), ['前往 Preset'])
  const actions = []
  buttons[0].props.onClick(fakeEvent({ currentTarget: { dispatchEvent: (event) => {
    actions.push([event.type, event.detail])
  } } }))
  assert.deepEqual(actions, [['dsh-cockpit:profile-view', 'context-domains-agents']])
  assert.equal(runtime.fetches.some(({ url }) => /\/presets|session-preset/.test(url)), false)
})

test('环境管理按分组内嵌当前 Profile 的 MCP、模型、插件与上下文注入', async () => {
  const runtime = await mountSkills({})
  assert.match(textOf(tree(runtime)), /当前 DSH Profile fixture/)
  await selectEnvironment(runtime, '插件')
  assert.match(textOf(tree(runtime)), /Profile 插件登记.*suite-plugin/)
  await selectEnvironment(runtime, 'MCP')
  assert.match(textOf(tree(runtime)), /MCP 服务由当前 DSH Profile 配置.*desk/)
  assert.equal(findAll(tree(runtime), (node) => node.props.role === 'dialog').length, 0)
  await selectEnvironment(runtime, '模型与提供者')
  assert.match(textOf(tree(runtime)), /默认模型：model-provider \/ model-one/)
  await selectEnvironment(runtime, '上下文注入')
  assert.match(textOf(tree(runtime)), /skill-catalog/)
})

test('迁移收口：两页的按钮 / 输入 / 下拉 / 勾选都来自 @dsh-harness/ui-react，旧业务皮肤类不再出现', async () => {
  const SHARED_BUTTON = ['ds-btn', 'ds-icon-btn', 'ds-chip', 'ds-switch', 'ds-tabs__tab']
  const assertSharedControls = (root, label) => {
    const buttons = findAll(root, (node) => node.type === 'button')
    assert.ok(buttons.length > 0, `${label}：有按钮`)
    for (const button of buttons) {
      const classes = String(button.props?.className ?? '').split(' ')
      assert.ok(
        classes.some((name) => SHARED_BUTTON.includes(name)),
        `${label}：按钮来自共享组件库（${String(button.props?.className)}）`,
      )
    }
    for (const input of findAll(root, (node) => node.type === 'input')) {
      const classes = String(input.props?.className ?? '').split(' ')
      assert.ok(
        classes.includes('ds-input') || classes.includes('ds-checkbox__input'),
        `${label}：输入来自共享组件库（${String(input.props?.className)}）`,
      )
    }
    for (const select of findAll(root, (node) => node.type === 'select')) {
      assert.ok(
        String(select.props?.className ?? '').split(' ').includes('ds-select'),
        `${label}：下拉来自共享组件库（${String(select.props?.className)}）`,
      )
    }
    for (const legacy of ['cdx-error', 'cdx-empty', 'cdx-warn', 'cdx-warn-title', 'cdx-skel', 'cdx-check-row']) {
      assert.equal(
        findAll(root, (node) => node.props?.className === legacy).length,
        0,
        `${label}：旧业务皮肤类 ${legacy} 已不再单独当组件用`,
      )
    }
  }

  const skillsRuntime = await mountSkills({})
  assertSharedControls(tree(skillsRuntime), '技能页')
  await selectEnvironment(skillsRuntime, '插件')
  assert.equal(
    findAll(tree(skillsRuntime), (node) => node.props?.className === 'ds-select ds-select--sm cdx-fit-select').length,
    1,
    '插件分组下拉 = 共享 Select + 布局类 cdx-fit-select',
  )

  const presetsRuntime = await mountPresets()
  assertSharedControls(tree(presetsRuntime), '旧名单迁移入口')
})
