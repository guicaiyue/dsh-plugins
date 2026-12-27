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
async function mountSkills(handlers) {
  const runtime = makeRuntime({ 'GET /catalog': ok(catalog()), ...handlers })
  installEntry(runtime)
  await settle(runtime)
  runtime.mountPage('client.SkillsPage.js', 'SkillsPage')
  await settle(runtime)
  return runtime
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

test('技能页渲染：根带 .dsh-ds 与页面标记，四段列表 / 计数 / 阈值计数器 / 级别 chips 都在', async () => {
  const runtime = await mountSkills({})
  const root = findAll(tree(runtime), (node) => node.props?.className === 'cdx-page dsh-ds')[0]
  assert.ok(root, '根元素是 .cdx-page.dsh-ds（样式作用域）')
  assert.equal(root.props['data-harness-page'], 'context-domains:context-domains', '页面标记是「模块 id:页面 key」')

  const title = findAll(tree(runtime), (node) => node.props?.className === 'cdx-title')[0]
  assert.equal(textOf(title), '全局技能与插件')
  const sub = findAll(tree(runtime), (node) => node.props?.className === 'cdx-sub')
    .map(textOf).find((text) => text.includes('用户 2')) ?? ''
  assert.match(sub, /用户 2 · 插件 1 · 预设 1/)
  assert.match(sub, /已关 1/, '已关闭的用户级 skill 数进副标题')
  assert.equal(
    findAll(tree(runtime), (node) => String(node.props?.className ?? '').includes('ds-skeleton')).length,
    0,
    '首屏骨架（Skeleton）已换成列表',
  )

  assert.ok(
    findAll(tree(runtime), (node) => node.props?.className === 'cdx-counter')[0],
    '压缩阈值计数器在页头',
  )
  assert.equal(
    findAll(tree(runtime), (node) => node.props?.role === 'group' && node.props?.['aria-label'] === '压缩阈值').length,
    1,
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

  // 插件级：已匹配的组一行 + 子行，已关闭插件单独一行，未匹配的组给「指定插件…」下拉
  assert.ok(rows.some((node) => node.props.title === 'plugin-a'), '已匹配到插件行的组一行（title 是 provider）')
  assert.ok(rows.some((node) => node.props.title === '/p/plug/SKILL.md'), '组下面列出它的 skill（可阅读）')
  assert.ok(rows.some((node) => node.props.title === '已关闭：mod-off'), '已关闭插件单独一行')
  const select = findAll(tree(runtime), (node) => node.props?.className === 'ds-select ds-select--sm cdx-fit-select')
  assert.equal(select.length, 1, '未匹配到插件行的组给一个「指定插件…」下拉')
  const options = findAll(select[0], (node) => node.type === 'option').map(textOf)
  assert.equal(options[0], '指定插件…')
  assert.ok(options.includes('mod-a'), '可选插件来自 catalog.plugins')
  assert.ok(options.some((text) => text.includes('（已关）')), '已关闭的插件在选项里标出来')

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
  assert.equal(
    findAll(tree(atMin), (node) => node.props?.['aria-label'] === '下调压缩阈值')[0].props.disabled,
    true,
    '到下限时「下调」禁用',
  )
  const atMax = await mountSkills({
    'GET /catalog': ok(catalog({ compaction: { ...COMPACTION, tokens: 10, budgetTokens: 1000000 } })),
  })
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

test('预设级软隐藏：关掉时 POST /preset-skills/toggle 并提示「文件没动」；打开时不提示', async () => {
  const runtime = await mountSkills({ 'POST /preset-skills/toggle': ok(undefined) })
  const hide = findAll(
    tree(runtime),
    (node) => node.props?.role === 'switch' && node.props?.['aria-label'] === '对 agent 隐藏 beta',
  )[0]
  hide.props.onClick(fakeEvent({ target: {} }))
  await settle(runtime)
  const post = runtime.fetches.find((call) => call.url === '/context-domains/api/preset-skills/toggle')
  assert.deepEqual(bodyOf(post), { name: 'beta', enabled: false })
  const notice = alertsOf(tree(runtime), 'info', 'status')[0]
  assert.ok(notice, '软隐藏要有一条提示（共享 StatusAlert）')
  assert.match(textOf(notice), /已对 agent 隐藏（文件没动，扫描仍能扫到）/)
  // 提示条上的「知道了」把提示清掉
  const known = findAll(notice, (node) => node.type === 'button')[0]
  assert.equal(textOf(known), '知道了')
  known.props.onClick()
  await settle(runtime)
  assert.equal(
    alertsOf(tree(runtime), 'info', 'status').length,
    0,
  )
})

test('关闭插件前可查看关联能力并取消，确认后才写入；未匹配组可绑定插件', async () => {
  const runtime = await mountSkills({
    'GET /agents/catalog': ok({
      tools: [{ name: 'plugin_lookup', source: 'mod-a', entryId: 'e-a' }, { name: 'other_tool', source: 'mod-a', entryId: 'e-other' }],
      skills: [],
      toolInventory: { complete: false, contributions: [{ name: 'profile-note', source: 'mod-a', scope: '宿主', detail: '添加上下文提醒' }] },
    }),
    'POST /plugins/toggle': ok({ pending: true }),
    'POST /plugins/link': ok(undefined),
  })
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

/* ------------------------------------------------------ 会话技能名单页 */

const PRESETS = [
  {
    id: 'p1',
    name: '精简模式',
    description: '只留两个',
    keep: ['alpha', 'scoped-only'],
    standardKeep: 1,
  },
  { id: 'p2', name: '全隐藏', keep: ['scoped-only'], standardKeep: 0 },
  { id: 'p3', name: '老数据', hidden: ['alpha'], standardKeep: 1, description: '' },
]

function presetCatalog(overrides = {}) {
  return catalog({
    skills: [
      { name: 'alpha', level: 'user', root: 'dsh', chars: 400, path: '/u/alpha/SKILL.md' },
      { name: 'scoped-only', level: 'preset', provider: 'filesystem', scopes: ['archify-projects'], path: '/p/scoped/SKILL.md' },
      { name: 'beta', level: 'plugin', provider: 'plugin-a', path: '/p/beta/SKILL.md' },
      { name: 'p-skill', level: 'project', provider: 'filesystem', path: '/repo-a/SKILL.md' },
    ],
    skillsByLevel: { user: 1, plugin: 1, preset: 1, project: 1 },
    ...overrides,
  })
}

async function mountPresets(handlers) {
  const runtime = makeRuntime({
    'GET /catalog': ok(presetCatalog()),
    'GET /presets': ok({ presets: PRESETS, selected: '' }),
    ...handlers,
  })
  installEntry(runtime)
  await settle(runtime)
  runtime.mountPage('client.SkillPresetManagerPage.js', 'SkillPresetManagerPage')
  await settle(runtime)
  return runtime
}

test('预设页渲染：标题 / 新建按钮 / 列表徽标（保留 N、标准可见 M、标准会话全隐藏）/ 老字段 hidden 兼容', async () => {
  const runtime = await mountPresets({})
  const root = findAll(tree(runtime), (node) => node.props?.className === 'cdx-page dsh-ds')[0]
  assert.equal(root.props['data-harness-page'], 'context-domains:context-domains-presets')
  assert.equal(textOf(findAll(tree(runtime), (node) => node.props?.className === 'cdx-title')[0]), '会话技能名单')
  assert.ok(
    findAll(tree(runtime), (node) => node.type === 'button' && textOf(node) === '新建名单')[0],
    '页头有「新建名单」',
  )
  const items = findAll(tree(runtime), (node) => String(node.props?.className ?? '').includes('cdx-preset-item'))
  assert.equal(items.length, 3)
  const first = items[0]
  assert.equal(textOf(findAll(first, (node) => node.props?.className === 'cdx-preset-name')[0]), '精简模式')
  const badges = findAll(first, (node) => node.props?.className?.includes('ds-badge')).map(textOf)
  assert.deepEqual(badges, ['保留 2', '标准可见 1'], '标准可见 < 保留总数时补一枚徽标')
  assert.match(textOf(first), /保留：alpha、scoped-only/)
  assert.match(textOf(first), /只留两个/)

  const second = items[1]
  const secondBadges = findAll(second, (node) => node.props?.className?.includes('ds-badge')).map(textOf)
  assert.deepEqual(secondBadges, ['保留 1', '标准会话全隐藏'], '保留名单里没有标准可见 skill 时给警告徽标')

  const third = items[2]
  assert.match(textOf(third), /保留：alpha/, '老数据 hidden 字段读作保留名单')
})

test('预设页新建：打开编辑卡片、填名称/说明、勾选保留 → POST /presets/save 并重拉', async () => {
  const runtime = await mountPresets({
    'POST /presets/save': ok({ id: 'p4' }),
  })
  findAll(tree(runtime), (node) => node.type === 'button' && textOf(node) === '新建名单')[0].props.onClick()
  await settle(runtime)
  const editor = findAll(tree(runtime), (node) => node.props?.className === 'ds-card cdx-panel')[0]
  assert.ok(editor, '点「新建名单」出编辑卡片')
  assert.equal(
    findAll(tree(runtime), (node) => node.type === 'button' && textOf(node) === '新建名单').length,
    0,
    '编辑中不再显示「新建名单」',
  )

  const nameInput = findAll(editor, (node) => node.props?.placeholder === '例如：精简模式 / 研究模式')[0]
  nameInput.props.onChange(fakeEvent({ target: { value: '研究模式' } }))
  await settle(runtime)
  const editorAfterName = findAll(tree(runtime), (node) => node.props?.className === 'ds-card cdx-panel')[0]
  const descInput = findAll(editorAfterName, (node) => node.props?.placeholder === '这个预设给什么场景用')[0]
  descInput.props.onChange(fakeEvent({ target: { value: '只留 research' } }))
  await settle(runtime)

  const editorAfterDesc = findAll(tree(runtime), (node) => node.props?.className === 'ds-card cdx-panel')[0]
  const pickRows = findAll(editorAfterDesc, (node) => node.props?.className === 'ds-checkbox cdx-check-row')
  assert.deepEqual(
    pickRows.map((node) => textOf(findAll(node, (child) => child.props?.className === 'cdx-name')[0])),
    ['alpha', 'beta', 'scoped-only'],
    '勾选清单按「标准可见在前、非标准在后」列，且不含项目级 skill',
  )
  // 分组：标准会话可见 / 只在特定会话 preset 可见
  const groupHeads = findAll(editorAfterDesc, (node) => node.props?.className === 'cdx-pick-hd').map(textOf)
  assert.deepEqual(groupHeads, ['标准会话可见 · 2', '只在特定会话 preset 可见 · 1'])

  const alphaCheckbox = findAll(pickRows[0], (node) => node.type === 'input')[0]
  alphaCheckbox.props.onChange(fakeEvent({ target: { checked: true } }))
  await settle(runtime)
  const editorAfterKeep = findAll(tree(runtime), (node) => node.props?.className === 'ds-card cdx-panel')[0]
  assert.match(
    textOf(findAll(editorAfterKeep, (node) => node.props?.className === 'ds-field__label')[2]),
    /已选 1 条 · 标准会话可见 1 条/,
    '勾选后计数跟上',
  )

  findAll(editorAfterKeep, (node) => node.type === 'button' && textOf(node) === '保存')[0].props.onClick()
  await settle(runtime)
  const post = runtime.fetches.find((call) => call.url === '/context-domains/api/presets/save')
  assert.deepEqual(bodyOf(post), {
    id: '',
    name: '研究模式',
    description: '只留 research',
    keep: ['alpha'],
  })
  assert.equal(
    runtime.fetches.filter((call) => call.url === '/context-domains/api/presets').length,
    2,
    '保存成功后重拉预设列表',
  )
  assert.match(
    textOf(alertsOf(tree(runtime), 'info', 'status')[0]),
    /已保存会话技能名单「研究模式」/,
  )
})

test('预设页新建：名称为空时不发请求，只报「预设名称不能为空」', async () => {
  const runtime = await mountPresets({ 'POST /presets/save': ok({ id: 'p4' }) })
  findAll(tree(runtime), (node) => node.type === 'button' && textOf(node) === '新建名单')[0].props.onClick()
  await settle(runtime)
  findAll(tree(runtime), (node) => node.type === 'button' && textOf(node) === '保存')[0].props.onClick()
  await settle(runtime)
  assert.equal(
    runtime.fetches.filter((call) => call.url === '/context-domains/api/presets/save').length,
    0,
    '空名称不发请求',
  )
  const banner = alertsOf(tree(runtime), 'danger', 'alert')[0]
  assert.equal(textOf(banner), '预设名称不能为空知道了')
  // 名称输入框与顶部错误条关联（aria-invalid + aria-describedby → 错误条容器 id）
  const editor = findAll(tree(runtime), (node) => node.props?.className === 'ds-card cdx-panel')[0]
  const nameInput = findAll(editor, (node) => node.props?.placeholder === '例如：精简模式 / 研究模式')[0]
  assert.equal(nameInput.props['aria-invalid'], true, '空名保存后名称输入框标 invalid')
  assert.equal(
    nameInput.props['aria-describedby'],
    'cdx-preset-error',
    'aria-describedby 指向顶部错误条容器',
  )
  assert.ok(
    findAll(tree(runtime), (node) => node.type === 'div' && node.props?.id === 'cdx-preset-error')[0],
    '错误条容器有稳定 id',
  )
  // 点「知道了」清掉错误条与 aria 关联
  buttonOf(banner).props.onClick()
  await settle(runtime)
  assert.equal(alertsOf(tree(runtime), 'danger', 'alert').length, 0)
  const editorAfter = findAll(tree(runtime), (node) => node.props?.className === 'ds-card cdx-panel')[0]
  const nameAfter = findAll(editorAfter, (node) => node.props?.placeholder === '例如：精简模式 / 研究模式')[0]
  assert.equal(nameAfter.props['aria-invalid'], undefined, '清掉错误后不再标 invalid')
})

test('预设页编辑：编辑卡片预填名称/说明/保留名单，保存带 id', async () => {
  const runtime = await mountPresets({ 'POST /presets/save': ok({ id: 'p1' }) })
  const items = findAll(tree(runtime), (node) => String(node.props?.className ?? '').includes('cdx-preset-item'))
  findAll(items[0], (node) => node.type === 'button' && textOf(node) === '编辑')[0].props.onClick()
  await settle(runtime)
  const editor = findAll(tree(runtime), (node) => node.props?.className === 'ds-card cdx-panel')[0]
  const nameInput = findAll(editor, (node) => node.props?.placeholder === '例如：精简模式 / 研究模式')[0]
  assert.equal(nameInput.props.value, '精简模式')
  const descInput = findAll(editor, (node) => node.props?.placeholder === '这个预设给什么场景用')[0]
  assert.equal(descInput.props.value, '只留两个')
  const checked = findAll(editor, (node) => node.type === 'input' && node.props?.type === 'checkbox')
    .filter((node) => node.props.checked === true)
    .length
  assert.equal(checked, 2, '保留名单里两条被勾上')

  findAll(editor, (node) => node.type === 'button' && textOf(node) === '保存')[0].props.onClick()
  await settle(runtime)
  const post = runtime.fetches.find((call) => call.url === '/context-domains/api/presets/save')
  assert.deepEqual(bodyOf(post), {
    id: 'p1',
    name: '精简模式',
    description: '只留两个',
    keep: ['alpha', 'scoped-only'],
  })
})

test('预设页删除：confirm 取消就不删；确认后 POST /presets/delete 并提示', async () => {
  let confirmAnswer = false
  const runtime = makeRuntime({
    'GET /catalog': ok(presetCatalog()),
    'GET /presets': ok({ presets: PRESETS, selected: '' }),
    'POST /presets/delete': ok(undefined),
  })
  runtime.window.confirm = () => confirmAnswer
  installEntry(runtime)
  await settle(runtime)
  runtime.mountPage('client.SkillPresetManagerPage.js', 'SkillPresetManagerPage')
  await settle(runtime)

  const deleteOf = (index) =>
    findAll(
      findAll(tree(runtime), (node) => String(node.props?.className ?? '').includes('cdx-preset-item'))[index],
      (node) => node.type === 'button' && textOf(node) === '删除',
    )[0]

  deleteOf(0).props.onClick()
  await settle(runtime)
  assert.equal(
    runtime.fetches.filter((call) => call.url === '/context-domains/api/presets/delete').length,
    0,
    'confirm 返回 false 不删',
  )

  confirmAnswer = true
  deleteOf(0).props.onClick()
  await settle(runtime)
  const post = runtime.fetches.find((call) => call.url === '/context-domains/api/presets/delete')
  assert.deepEqual(bodyOf(post), { id: 'p1' })
  assert.match(
    textOf(alertsOf(tree(runtime), 'info', 'status')[0]),
    /已删除会话技能名单「精简模式」/,
  )
})

test('预设页筛选：只筛勾选清单，非标准组带解释；没有匹配给提示', async () => {
  const runtime = await mountPresets({})
  findAll(tree(runtime), (node) => node.type === 'button' && textOf(node) === '新建名单')[0].props.onClick()
  await settle(runtime)
  const filter = findAll(tree(runtime), (node) => node.props?.['aria-label'] === '筛选 skill')[0]
  filter.props.onChange(fakeEvent({ target: { value: 'scoped' } }))
  await settle(runtime)
  const editor = findAll(tree(runtime), (node) => node.props?.className === 'ds-card cdx-panel')[0]
  const rows = findAll(editor, (node) => node.props?.className === 'ds-checkbox cdx-check-row')
  assert.deepEqual(
    rows.map((node) => textOf(findAll(node, (child) => child.props?.className === 'cdx-name')[0])),
    ['scoped-only'],
  )
  assert.match(
    textOf(findAll(editor, (node) => node.props?.className === 'cdx-pick-note')[0]),
    /这些 skill 在标准模式会话里本来就看不到/,
  )
  assert.match(textOf(findAll(rows[0], (node) => node.props?.className === 'ds-badge ds-badge--warn')[0]), /非标准/)

  filter.props.onChange(fakeEvent({ target: { value: 'nothing' } }))
  await settle(runtime)
  const editorEmpty = findAll(tree(runtime), (node) => node.props?.className === 'ds-card cdx-panel')[0]
  assert.match(textOf(editorEmpty), /没有匹配的 skill/)
})

test('预设页读取失败：报错条带「知道了」；保存失败留在卡片里显示错误', async () => {
  const runtime = makeRuntime({
    'GET /catalog': ok(presetCatalog()),
    'GET /presets': ok({ presets: PRESETS, selected: '' }),
    'POST /presets/save': failed(400, '名字被占了'),
  })
  installEntry(runtime)
  await settle(runtime)
  runtime.mountPage('client.SkillPresetManagerPage.js', 'SkillPresetManagerPage')
  await settle(runtime)
  findAll(tree(runtime), (node) => node.type === 'button' && textOf(node) === '新建名单')[0].props.onClick()
  await settle(runtime)
  const nameInput = findAll(
    tree(runtime),
    (node) => node.props?.placeholder === '例如：精简模式 / 研究模式',
  )[0]
  nameInput.props.onChange(fakeEvent({ target: { value: '重复的' } }))
  await settle(runtime)
  findAll(tree(runtime), (node) => node.type === 'button' && textOf(node) === '保存')[0].props.onClick()
  await settle(runtime)
  const banner = alertsOf(tree(runtime), 'danger', 'alert')[0]
  assert.ok(banner)
  assert.match(textOf(banner), /名字被占了/)
  assert.ok(findAll(tree(runtime), (node) => node.props?.className === 'ds-card cdx-panel')[0], '失败后编辑卡片还在')
  buttonOf(banner).props.onClick()
  await settle(runtime)
  assert.equal(alertsOf(tree(runtime), 'danger').length, 0, '「知道了」清掉错误条')
})

test('预设页提交中：取消/保存禁用、保存 aria-busy；失败后卡片保留并显示错误，点「知道了」清掉', async () => {
  let release = () => {}
  const gate = new Promise((resolve) => {
    release = resolve
  })
  const runtime = await mountPresets({
    'POST /presets/save': async () => {
      await gate
      return failed(400, '名字被占了')
    },
  })
  findAll(tree(runtime), (node) => node.type === 'button' && textOf(node) === '新建名单')[0].props.onClick()
  await settle(runtime)
  findAll(tree(runtime), (node) => node.props?.placeholder === '例如：精简模式 / 研究模式')[0].props.onChange(
    fakeEvent({ target: { value: '重复的' } }),
  )
  await settle(runtime)
  findAll(tree(runtime), (node) => node.type === 'button' && textOf(node) === '保存')[0].props.onClick()
  await settle(runtime)

  const saving = findAll(tree(runtime), (node) => node.type === 'button' && textOf(node) === '保存中…')[0]
  assert.ok(saving, '提交中按钮文案换成「保存中…」')
  assert.equal(saving.props.disabled, true, '提交中禁用（防重复提交）')
  assert.equal(saving.props['aria-busy'], true, '提交中 aria-busy')
  const cancel = findAll(tree(runtime), (node) => node.type === 'button' && textOf(node) === '取消')[0]
  assert.equal(cancel.props.disabled, true, '提交中取消也禁用')

  release()
  await settle(runtime)
  const banner = alertsOf(tree(runtime), 'danger', 'alert')[0]
  assert.ok(banner, '保存失败要在页内报错')
  assert.match(textOf(banner), /名字被占了/)
  assert.ok(findAll(tree(runtime), (node) => node.props?.className === 'ds-card cdx-panel')[0], '失败后编辑卡片还在')
  buttonOf(banner).props.onClick()
  await settle(runtime)
  assert.equal(alertsOf(tree(runtime), 'danger').length, 0, '「知道了」清掉错误条')
})

test('迁移收口：两页的按钮 / 输入 / 下拉 / 勾选都来自 @dsh-harness/ui-react，旧业务皮肤类不再出现', async () => {
  const SHARED_BUTTON = ['ds-btn', 'ds-icon-btn', 'ds-chip', 'ds-switch']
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
  assert.equal(
    findAll(tree(skillsRuntime), (node) => node.props?.className === 'ds-select ds-select--sm cdx-fit-select').length,
    1,
    '技能页下拉 = 共享 Select + 布局类 cdx-fit-select',
  )

  const presetsRuntime = await mountPresets({})
  assertSharedControls(tree(presetsRuntime), '预设页列表')
  findAll(tree(presetsRuntime), (node) => node.type === 'button' && textOf(node) === '新建名单')[0].props.onClick()
  await settle(presetsRuntime)
  assertSharedControls(tree(presetsRuntime), '预设页编辑卡片')
  assert.ok(
    findAll(tree(presetsRuntime), (node) => node.props?.className === 'ds-checkbox cdx-check-row').length > 0,
    '勾选行 = 共享 Checkbox + 布局类 cdx-check-row',
  )
})
