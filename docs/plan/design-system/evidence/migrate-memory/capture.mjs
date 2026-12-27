#!/usr/bin/env node
/**
 * DSG6 阶段 4 · memory 模块迁移证据：在 3080（dsh-dev 容器）上真跑迁移后的六个页面。
 *
 *   node docs/plan/design-system/evidence/migrate-memory/capture.mjs
 *   node docs/plan/design-system/evidence/migrate-memory/capture.mjs --designs stone,mist --modes light
 *
 * 覆盖（三套设计 stone/mist/paper × 浅/深色，深色用 `body[data-ds-dark-theme]`，与 pilot 同款）：
 *   - 记忆（ConsolePage）：就绪态状态条 + 准备按钮；
 *   - 配置（SettingsPage）：表单字段（label / hint / aria-describedby）、保存/还原/准备；
 *   - 图谱（GraphPage）：SVG 图例与画布、点节点选中（详情 Card + 徽标）、读取正文（结果块）；
 *   - 维护（MaintenancePage）：九段 + 说明书 pre、写操作二次确认（命令预览 + 危险提示）、执行结果；
 *   - 审核（ReviewPage）：待审卡片 + 差异块 + 徽标、同意后的 role=status 备注、审计结果；
 *   - 解剖（DissectionPage）：按 ID 解剖后的详情（何时该读 / 别名 / 元信息 / 成员 / 邻居列表）、搜索防抖结果。
 *
 * 数据全部用 `page.route` mock 成受控测试夹具（不读/不写 3080 容器的真实 `~/.horon`）。
 * 每个状态记录：`[data-harness-page]` 标记/类名、页面根角色变量与 expectedDesign 比对、
 * `.ds-btn` 计算样式（高度/圆角/字号）与 expectedComponent(button, md) 比对、共享组件计数、
 * 模块样式标签与控制台错误（必须 0）。
 *
 * 输出：`screens/<design>-<mode>/<name>.png`、`result.json`。不打印/写入 cookie。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  withSession,
  gotoHome,
  openCockpit,
  switchPage,
  storeDesign,
  colorsEqual,
  lengthsEqual,
} from '../../../../../tools/design/system/lib/browser.mjs'
import { expectedDesign, expectedComponent } from '../../../../../tools/design/system/lib/design-data.mjs'

const OUT = path.dirname(fileURLToPath(import.meta.url))
const argv = process.argv.slice(2)
const opt = (name, fallback) => {
  const index = argv.indexOf(`--${name}`)
  return index >= 0 && argv[index + 1] !== undefined ? argv[index + 1] : fallback
}
const DESIGNS = opt('designs', 'stone,mist,paper').split(',')
const MODES = opt('modes', 'light,dark').split(',')

/* ───────────────────────────── 受控数据（route mock） ───────────────────────────── */

const STATUS = {
  local: {
    available: true,
    ready: true,
    state: 'ready',
    python: '/home/dev/.horon-dev/runtime/local/venv/bin/python',
    dataDir: '/home/dev/.horon-dev',
  },
  outbound: {
    embedding: { mode: 'off', configured: false, degraded: false, suppressed: 0 },
    namer: { mode: 'off', configured: false, degraded: false, suppressed: 0 },
    jev: { mode: 'off', configured: false, degraded: false, suppressed: 0 },
  },
}

const CONFIG = {
  config: {
    dataDir: '/home/dev/.horon-dev',
    proxy: '',
    embeddingMode: 'off',
    HORON_EMBEDDING_BASE_URL: '',
    HORON_EMBEDDING_MODEL: 'embed-model',
    HORON_EMBEDDING_API_KEY: '',
    HORON_NAMER_MODE: 'off',
    HORON_NAMER_BASE_URL: '',
    HORON_NAMER_MODEL: 'namer-model',
    HORON_NAMER_API_KEY: '',
    HORON_JEV_MODE: 'off',
    HORON_JEV_BASE_URL: '',
    HORON_JEV_MODEL: 'jev-model',
  },
  resolved: {
    dataDir: '/home/dev/.horon-dev',
    dbFile: '/home/dev/.horon-dev/horon.db',
    envFile: '/home/dev/.horon-dev/.env',
    root: '/workspace/dsh-plugins/modules/memory/horon-src',
  },
  editable: true,
  defaultDataDir: '~/.horon',
  defaultProxy: 'https://gh-proxy.com',
}

const GRAPH = {
  nodes: [
    { id: 1, name: '工作', role: 'plain', tags: ['工作'], degree: 4, byte_size: 1200 },
    { id: 2, name: '项目', role: 'plain', tags: ['项目'], degree: 4, byte_size: 1300 },
    { id: 3, name: '周报撰写', role: 'plain', tags: ['工作'], degree: 2, byte_size: 2048, is_active: 1, lifespan: '30d' },
    {
      id: 4,
      name: '代码评审',
      role: 'sensor',
      tags: ['工作', '项目'],
      degree: 4,
      byte_size: 4096,
      is_active: 1,
      when_to_read: '提交 PR 前',
      lifespan: 'permanent',
      activation_type: 'CHAIN',
    },
    { id: 5, name: '部署检查', role: 'guard', tags: ['项目'], degree: 3, byte_size: 1800, lifespan: 'session' },
    { id: 6, name: '测试策略', role: 'logic', tags: ['项目'], degree: 2, byte_size: 2200, is_active: 1 },
    { id: 7, name: '会议纪要', role: 'plain', tags: ['工作'], degree: 2, byte_size: 900 },
    { id: 8, name: '需求拆解', role: 'plain', tags: ['工作', '项目'], degree: 2, byte_size: 1500 },
    { id: 9, name: '回滚预案', role: 'sensor', tags: ['项目'], degree: 2, byte_size: 1700, when_to_read: '发布失败时' },
    { id: 10, name: '发布门禁', role: 'guard', tags: ['工作'], degree: 2, byte_size: 1600 },
    { id: 11, name: '知识沉淀', role: 'plain', tags: [], degree: 1, byte_size: 700 },
    {
      id: 12,
      name: '复盘模板',
      role: 'plain',
      tags: ['工作', '项目'],
      degree: 2,
      byte_size: 1100,
      when_to_read: '迭代结束时',
    },
  ],
  links: [
    { source: 4, target: 1, kind: 'directed', status: 'active' },
    { source: 4, target: 2, kind: 'undirected', status: null },
    { source: 1, target: 3, kind: 'association', status: 'inactive' },
    { source: 2, target: 5, kind: 'or', status: 'active' },
    { source: 5, target: 6, kind: 'inhibition', status: null },
    { source: 6, target: 7, kind: 'directed', status: 'active' },
    { source: 3, target: 8, kind: 'directed', status: null },
    { source: 8, target: 9, kind: 'or', status: 'active' },
    { source: 9, target: 10, kind: 'inhibition', status: 'inactive' },
    { source: 10, target: 11, kind: 'association', status: null },
    { source: 11, target: 12, kind: 'undirected', status: 'active' },
    { source: 7, target: 12, kind: 'directed', status: null },
  ],
  stats: { nodes: 12, links: 12 },
}

const MANUAL = {
  path: 'docs/horon/horon-cli.md',
  content: [
    '# horon-cli 说明书',
    '',
    '## 常用命令',
    '',
    '- `horon list_tags`：列出全部 Tag',
    '- `horon list_concepts --tag 工作`：按 Tag 列出概念',
    '- `horon read_concept 代码评审`：读概念详情',
    '- `horon create_tag 工作`：把已有概念注册为 Tag',
    '',
    '## 写入纪律',
    '',
    '写操作先看命令预览再确认；批量改动前备份 `horon.db`。',
  ].join('\n'),
}

const SESSIONS = [
  { session_id: 'devonly', adapter: null, last_active_at: '2026-12-26T10:00:00+00:00' },
  { session_id: 'session-stub', adapter: 'stub', last_active_at: '2026-12-25T09:00:00+00:00' },
]

const SEARCH_RESULTS = [
  {
    concept_id: 4,
    concept_name: '代码评审',
    matches: [{ snippet: '提交 PR 前先检查变更范围，标记风险点。' }],
  },
  {
    concept_id: 9,
    concept_name: '回滚预案',
    matches: [{ snippet: '部署失败时按预案回滚到上一个稳定版本。' }],
  },
]

const NEIGHBORHOOD = {
  focal: {
    id: 4,
    name: '代码评审',
    role: 'sensor',
    is_active: 1,
    lifespan: 'permanent',
    activation_type: 'CHAIN',
    activation_rule: 'rule text',
    on_fire: 'fire text',
    byte_size: 4096,
    tags: ['工作', '项目'],
    when_to_read: '提交 PR 前',
    aliases: ['CR', 'review'],
    content: '提交 PR 前先检查变更范围，标记风险点。\n\n重点看去掉的分支、错误处理与测试覆盖。',
    members: [{ id: 8, name: '需求拆解', role: 'plain', is_active: 1, weight: 1, when_to_read: '拆分需求时' }],
    sensor_hooks: [
      { event_type: 'tool_call', tool: 'bash', match_pattern: 'git .*', jev_questions: ['q1', 'q2'] },
    ],
    tool_guards: [{ tool: 'bash', args_pattern: 'rm -rf' }],
    inhibitions: [
      { inhibitor_name: '发布门禁', inhibitor_concept_id: 10, target_name: '代码评审', target_concept_id: 4 },
    ],
    inhibiting: [
      { inhibitor_name: '代码评审', inhibitor_concept_id: 4, target_name: '回滚预案', target_concept_id: 9 },
    ],
    suggested_next: [{ id: 2, name: '项目', role: 'logic', is_active: 1, weight: 0.5, when_to_read: '规划迭代时' }],
  },
  neighbors: [
    { id: 1, name: '工作', role: 'plain', is_active: 1, weight: 1, when_to_read: '安排任务时' },
    { id: 7, name: '会议纪要', role: 'plain', is_active: 0, weight: 0.8 },
  ],
  incoming: [{ id: 10, name: '发布门禁', role: 'guard', is_active: 0, weight: 0.7 }],
}

const REVIEWS = [
  {
    concept_id: 4,
    concept_name: '代码评审',
    role: 'sensor',
    is_creation: true,
    created_at: '2026-12-26T09:12:00+00:00',
    changes: [
      { field: 'content', original_value: null, current_value: '提交 PR 前先检查变更范围，标记风险点。' },
      { field: 'when_to_read', original_value: null, current_value: '提交 PR 前' },
    ],
  },
  {
    concept_id: 9,
    concept_name: '回滚预案',
    role: 'plain',
    is_deleted: true,
    created_at: '2026-12-26T08:40:00+00:00',
    changes: [{ field: 'content', original_value: '部署失败时按预案回滚。', current_value: '' }],
  },
]

const json = (body, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

async function installRoutes(page) {
  await page.route('**/dsh-horon/_dsh/**', async (route) => {
    const url = new URL(route.request().url())
    const p = url.pathname
    const method = route.request().method()
    if (p.endsWith('/_dsh/status')) return route.fulfill(json(STATUS))
    if (p.endsWith('/_dsh/config') && method === 'GET') return route.fulfill(json(CONFIG))
    if (p.endsWith('/_dsh/config') && method === 'POST') return route.fulfill(json({ ok: true }))
    if (p.endsWith('/_dsh/graph')) return route.fulfill(json(GRAPH))
    if (p.endsWith('/_dsh/prepare')) return route.fulfill(json(STATUS.local))
    if (p.endsWith('/_dsh/maintenance/manual')) return route.fulfill(json(MANUAL))
    if (p.endsWith('/_dsh/maintenance/run')) {
      const body = JSON.parse(route.request().postData() ?? '{}')
      if (body.command === 'read_concept') {
        return route.fulfill(
          json({
            ok: true,
            code: 0,
            stdout: '# 代码评审\n\n提交 PR 前先检查变更范围，标记风险点。\n重点看去掉的分支、错误处理与测试覆盖。\n',
            stderr: '',
          }),
        )
      }
      if (body.command === 'create_tag') {
        return route.fulfill(json({ ok: true, code: 0, stdout: 'created tag 工作', stderr: '' }))
      }
      return route.fulfill(json({ ok: true, code: 0, stdout: 'ok', stderr: '' }))
    }
    return route.fulfill(json({ error: `unmocked ${method} ${p}` }, 404))
  })
  await page.route('**/dsh-horon/api/**', async (route) => {
    const url = new URL(route.request().url())
    const p = url.pathname
    const method = route.request().method()
    if (p.endsWith('/api/sessions')) return route.fulfill(json(SESSIONS))
    if (p.endsWith('/api/concepts/search')) return route.fulfill(json(SEARCH_RESULTS))
    if (p.includes('/api/neighborhood/')) return route.fulfill(json(NEIGHBORHOOD))
    if (p.endsWith('/api/reviews') && method === 'GET') return route.fulfill(json(REVIEWS))
    if (p.endsWith('/approve')) return route.fulfill(json({ message: '已同意 代码评审 的改动' }))
    if (p.endsWith('/rollback')) return route.fulfill(json({ message: '已回滚 回滚预案 的改动' }))
    if (p.endsWith('/api/audit')) {
      return route.fulfill(json({ report: '审计完成：2 条概念缺少 when_to_read。' }))
    }
    return route.fulfill(json({ detail: `unmocked ${method} ${p}` }, 404))
  })
}

/* ───────────────────────────── 探针 / 断言 ───────────────────────────── */

async function probe(page) {
  return page.evaluate(() => {
    const root = document.querySelector('[data-harness-page]')
    if (root === null) return null
    const cs = getComputedStyle(root)
    const varNames = ['--bg', '--bg-elev', '--bg-input', '--border', '--text', '--text-2', '--text-3', '--accent', '--on-accent', '--danger', '--ok']
    const vars = Object.fromEntries(varNames.map((name) => [name, cs.getPropertyValue(name).trim()]))
    const styleOf = (el) => {
      if (el === null) return null
      const s = getComputedStyle(el)
      return { bg: s.backgroundColor, color: s.color, height: s.height, borderRadius: s.borderTopLeftRadius, fontSize: s.fontSize }
    }
    const count = (selector) => root.querySelectorAll(selector).length
    const btn = root.querySelector('.ds-btn')
    const primaryBtn = root.querySelector('.ds-btn--primary')
    return {
      marker: root.getAttribute('data-harness-page'),
      className: root.className,
      vars,
      btn: styleOf(btn),
      primaryBtn: styleOf(primaryBtn),
      counts: {
        btn: count('.ds-btn'),
        btnPrimary: count('.ds-btn--primary'),
        input: count('.ds-input, .ds-input-wrap__input'),
        select: count('.ds-select'),
        textarea: count('.ds-textarea'),
        checkbox: count('.ds-checkbox'),
        badge: count('.ds-badge'),
        alert: count('.ds-alert'),
        card: count('.ds-card'),
        empty: count('.ds-empty'),
        listItem: count('.ds-list__item'),
        pre: count('pre.dshhw-pre'),
        dialog: count('.ds-dialog, [role="dialog"]'),
      },
      styleTags: [...document.querySelectorAll('style')]
        .map((style) => [...style.attributes].map((a) => a.name).filter((n) => n.startsWith('data-dsh-') || n.startsWith('data-plugin')))
        .filter((attrs) => attrs.length > 0),
      htmlDesign: document.documentElement.dataset.dsDesign ?? null,
      bodyDark: document.body.hasAttribute('data-ds-dark-theme'),
    }
  })
}

const results = {
  startedAt: new Date().toISOString(),
  baseUrl: 'http://127.0.0.1:3080',
  designs: DESIGNS,
  modes: MODES,
  shots: [],
  checks: [],
  failures: [],
}

const check = (id, expected, actual, pass) => {
  results.checks.push({ id, expected, actual, pass: pass ?? Object.is(expected, actual) })
}
const eq = (id, expected, actual) => check(id, expected, actual, Object.is(expected, actual))
const eqColor = (id, expected, actual) => check(id, expected, actual, colorsEqual(expected, actual))
const eqLen = (id, expected, actual) => check(id, expected, actual, lengthsEqual(expected, actual))

for (const designId of DESIGNS) {
  for (const mode of MODES) {
    const design = expectedDesign(designId, mode)
    const button = expectedComponent(designId, 'button', 'md')
    const prefix = `${designId}-${mode}`
    console.error(`\n=== ${prefix} ===`)
    await withSession({}, async ({ page, consoleErrors }) => {
      await installRoutes(page)
      const shot = async (name) => {
        // 先把指针移出控件：点击后 Playwright 会停在按钮上，:hover 的底色会干扰主按钮颜色断言与截图。
        await page.mouse.move(2, 2)
        await page.waitForTimeout(120)
        const rel = path.join('screens', prefix, `${name}.png`)
        fs.mkdirSync(path.dirname(path.join(OUT, rel)), { recursive: true })
        await page.screenshot({ path: path.join(OUT, rel) })
        results.shots.push({ id: `${prefix}/${name}`, file: rel })
      }
      const toPage = async (key, selector) => {
        await gotoHome(page)
        await storeDesign(page, designId)
        await gotoHome(page)
        if (mode === 'dark') await page.evaluate(() => document.body.setAttribute('data-ds-dark-theme', ''))
        await openCockpit(page, { activeKey: key })
        await page.waitForSelector(`[data-harness-page]`, { timeout: 15000 })
        if (selector !== undefined) await page.waitForSelector(selector, { timeout: 15000 })
        await page.waitForTimeout(900)
      }
      const probeAndCheck = async (name, expectMarker, required) => {
        const p = await probe(page)
        if (p === null) {
          results.failures.push({ id: `${prefix}/${name}`, error: '页面根 [data-harness-page] 不存在' })
          return null
        }
        eq(`${prefix}/${name}:marker`, expectMarker, p.marker)
        eq(`${prefix}/${name}:ds-class`, true, String(p.className).includes('dsh-ds'))
        eq(`${prefix}/${name}:dark-attr`, mode === 'dark', p.bodyDark)
        eq(`${prefix}/${name}:html-design`, designId, p.htmlDesign)
        for (const role of ['bg', 'text', 'text-2', 'accent', 'danger', 'border']) {
          eqColor(`${prefix}/${name}:var(--${role})`, design.roles[role], p.vars[`--${role}`])
        }
        if (p.btn !== null) {
          eqLen(`${prefix}/${name}:btn-height`, button.height, p.btn.height)
          eqLen(`${prefix}/${name}:btn-radius`, button.borderRadius, p.btn.borderRadius)
          eqLen(`${prefix}/${name}:btn-font`, button.fontSize, p.btn.fontSize)
        }
        if (p.primaryBtn !== null) {
          eqColor(`${prefix}/${name}:primary-btn-bg`, design.roles.accent, p.primaryBtn.bg)
          eqColor(`${prefix}/${name}:primary-btn-fg`, design.roles['on-accent'], p.primaryBtn.color)
        }
        for (const [key, min] of Object.entries(required ?? {})) {
          eq(`${prefix}/${name}:count-${key}`, true, (p.counts[key] ?? 0) >= min)
        }
        return p
      }
      const step = async (name, fn) => {
        try {
          return await fn()
        } catch (error) {
          results.failures.push({ id: `${prefix}/${name}`, error: String(error?.message ?? error).slice(0, 300) })
          console.error(`  FAIL ${name}: ${String(error?.message ?? error).slice(0, 220)}`)
          return null
        }
      }

      // 记忆（ConsolePage）
      await step('console-base', async () => {
        await toPage('dsh-horon', '[data-harness-page="memory:dsh-horon"]')
        await shot('console-01-base')
        await probeAndCheck('console-01-base', 'memory:dsh-horon', { btn: 1, alert: 1 })
        const text = await page.locator('[data-harness-page]').innerText()
        eq(`${prefix}/console:ready-text`, true, text.includes('运行时已就绪'))
      })

      // 配置（SettingsPage）
      await step('settings-base', async () => {
        await switchPage(page, 'horon-settings')
        await page.waitForSelector('[data-harness-page="memory:horon-settings"] .ds-input', { timeout: 15000 })
        await page.waitForTimeout(700)
        await shot('settings-01-base')
        await probeAndCheck('settings-01-base', 'memory:horon-settings', { input: 5, select: 3, btn: 3, alert: 1 })
        const dataDirInput = page.locator('[data-harness-page="memory:horon-settings"] .ds-field').filter({ hasText: '数据目录' }).locator('input')
        eq(`${prefix}/settings:dataDir-value`, '/home/dev/.horon-dev', await dataDirInput.inputValue())
        eq(`${prefix}/settings:aria-describedby`, `${await dataDirInput.getAttribute('id')}-hint`, await dataDirInput.getAttribute('aria-describedby'))
      })

      // 图谱（GraphPage）
      await step('graph-base', async () => {
        await switchPage(page, 'horon-graph')
        await page.waitForSelector('[data-harness-page="memory:horon-graph"] .dshhw-graph-node', { timeout: 15000 })
        await page.waitForTimeout(700)
        await shot('graph-01-base')
        await probeAndCheck('graph-01-base', 'memory:horon-graph', { input: 1, select: 2, checkbox: 1, btn: 1 })
        const nodes = await page.locator('[data-harness-page="memory:horon-graph"] .dshhw-graph-node').count()
        eq(`${prefix}/graph:nodes`, 12, nodes)
        const legend = await page.locator('[data-harness-page="memory:horon-graph"] .dshhw-graph-legend').innerText()
        eq(`${prefix}/graph:legend`, true, legend.includes('sensor') && legend.includes('logic') && legend.includes('节点'))
      })

      await step('graph-selected', async () => {
        await page.locator('[data-harness-page="memory:horon-graph"] .dshhw-graph-node[data-node-id="4"]').click()
        await page.waitForSelector('[data-harness-page="memory:horon-graph"] .dshhw-graph-detail', { timeout: 10000 })
        await page.waitForTimeout(600)
        await shot('graph-02-selected')
        await probeAndCheck('graph-02-selected', 'memory:horon-graph', { card: 1, badge: 2, btn: 3 })
        const detail = await page.locator('[data-harness-page="memory:horon-graph"] .dshhw-graph-detail').innerText()
        eq(`${prefix}/graph:detail-title`, true, detail.includes('代码评审'))
        eq(`${prefix}/graph:detail-role`, true, detail.includes('传感器'))
      })

      await step('graph-read-body', async () => {
        await page.locator('[data-harness-page="memory:horon-graph"] .dshhw-graph-detail').getByRole('button', { name: '读取正文', exact: true }).click()
        await page.waitForSelector('[data-harness-page="memory:horon-graph"] .dshhw-graph-detail .dshhw-pre', { timeout: 15000 })
        await page.waitForTimeout(500)
        await shot('graph-03-read-body')
        await probeAndCheck('graph-03-read-body', 'memory:horon-graph', { pre: 1, alert: 1 })
      })

      // 维护（MaintenancePage）
      await step('maintenance-base', async () => {
        await switchPage(page, 'horon-maintenance')
        await page.waitForSelector('[data-harness-page="memory:horon-maintenance"] .dshhw-section', { timeout: 15000 })
        await page.waitForSelector('[data-harness-page="memory:horon-maintenance"] .dshhw-pre', { timeout: 15000 })
        await page.waitForTimeout(700)
        await shot('maintenance-01-base')
        await probeAndCheck('maintenance-01-base', 'memory:horon-maintenance', { input: 4, select: 3, btn: 6, alert: 1, pre: 1 })
        const text = await page.locator('[data-harness-page="memory:horon-maintenance"]').innerText()
        eq(`${prefix}/maintenance:manual`, true, text.includes('horon-cli 说明书') && text.includes('常用命令'))
        eq(`${prefix}/maintenance:sections`, true, text.includes('Tag 管理') && text.includes('推荐边'))
      })

      await step('maintenance-confirm', async () => {
        const tagInput = page.locator('[data-harness-page="memory:horon-maintenance"] .ds-field').filter({ hasText: '创建 Tag（名称必须是已有概念的正式名称）' }).locator('input')
        await tagInput.fill('工作')
        await page.locator('[data-harness-page="memory:horon-maintenance"]').getByRole('button', { name: '创建 Tag', exact: true }).click()
        await page.waitForSelector('[data-harness-page="memory:horon-maintenance"] .dshhw-preview', { timeout: 10000 })
        await page.waitForTimeout(500)
        await shot('maintenance-02-confirm')
        await probeAndCheck('maintenance-02-confirm', 'memory:horon-maintenance', { alert: 2 })
        const preview = await page.locator('[data-harness-page="memory:horon-maintenance"] .dshhw-preview').innerText()
        eq(`${prefix}/maintenance:preview-cmd`, 'horon create_tag 工作', preview.trim())
        const text = await page.locator('[data-harness-page="memory:horon-maintenance"]').innerText()
        eq(`${prefix}/maintenance:confirm-note`, true, text.includes('确认执行写操作') && text.includes('将执行以下命令并直接改写 Horon 数据库'))
      })

      await step('maintenance-result', async () => {
        await page.locator('[data-harness-page="memory:horon-maintenance"]').getByRole('button', { name: '确认执行', exact: true }).click()
        await page.waitForFunction(
          () => {
            const root = document.querySelector('[data-harness-page="memory:horon-maintenance"]')
            return root !== null && root.innerText.includes('created tag 工作')
          },
          undefined,
          { timeout: 15000 },
        )
        await page.waitForTimeout(500)
        await shot('maintenance-03-result')
        await probeAndCheck('maintenance-03-result', 'memory:horon-maintenance', { pre: 1, alert: 2 })
        const text = await page.locator('[data-harness-page="memory:horon-maintenance"]').innerText()
        eq(`${prefix}/maintenance:result-ok`, true, text.includes('命令完成（exit 0）'))
      })

      // 审核（ReviewPage）
      await step('review-base', async () => {
        await switchPage(page, 'horon-review')
        await page.waitForSelector('[data-harness-page="memory:horon-review"] .dshhw-review-item', { timeout: 15000 })
        await page.waitForTimeout(700)
        await shot('review-01-base')
        await probeAndCheck('review-01-base', 'memory:horon-review', { card: 2, badge: 4, btn: 4 })
        const text = await page.locator('[data-harness-page="memory:horon-review"]').innerText()
        eq(`${prefix}/review:items`, true, text.includes('代码评审') && text.includes('回滚预案'))
        eq(`${prefix}/review:badges`, true, text.includes('新增节点') && text.includes('删除节点'))
      })

      await step('review-approved', async () => {
        await page.locator('[data-harness-page="memory:horon-review"]').getByRole('button', { name: '同意', exact: true }).first().click()
        await page.waitForFunction(
          () => document.querySelector('[data-harness-page="memory:horon-review"]')?.innerText.includes('已同意 代码评审 的改动') === true,
          undefined,
          { timeout: 15000 },
        )
        await page.waitForTimeout(500)
        await shot('review-02-approved')
        await probeAndCheck('review-02-approved', 'memory:horon-review', { alert: 1 })
        eq(`${prefix}/review:note-role`, 'status', await page.locator('[data-harness-page="memory:horon-review"] .ds-alert').first().getAttribute('role'))
      })

      await step('review-audit', async () => {
        await page.locator('[data-harness-page="memory:horon-review"]').getByRole('button', { name: '审计', exact: true }).click()
        await page.waitForFunction(
          () => document.querySelector('[data-harness-page="memory:horon-review"]')?.innerText.includes('审计完成：2 条概念缺少 when_to_read。') === true,
          undefined,
          { timeout: 15000 },
        )
        await page.waitForTimeout(500)
        await shot('review-03-audit')
        await probeAndCheck('review-03-audit', 'memory:horon-review', { pre: 1 })
      })

      // 解剖（DissectionPage）
      await step('dissection-detail', async () => {
        await switchPage(page, 'horon-dissection')
        await page.waitForSelector('[data-harness-page="memory:horon-dissection"] .ds-input', { timeout: 15000 })
        await page.waitForTimeout(700)
        const idInput = page.locator('[data-harness-page="memory:horon-dissection"] .ds-field').filter({ hasText: '概念 ID（按 ID 解剖）' }).locator('input')
        await idInput.fill('4')
        await page.locator('[data-harness-page="memory:horon-dissection"]').getByRole('button', { name: '解剖', exact: true }).click()
        await page.waitForSelector('[data-harness-page="memory:horon-dissection"] .dshhw-concept-title', { timeout: 15000 })
        await page.waitForSelector('[data-harness-page="memory:horon-dissection"] .dshhw-neighbor-item', { timeout: 15000 })
        await page.waitForTimeout(700)
        await shot('dissection-01-detail')
        await probeAndCheck('dissection-01-detail', 'memory:horon-dissection', { input: 2, select: 1, badge: 4, listItem: 2, btn: 2 })
        const text = await page.locator('[data-harness-page="memory:horon-dissection"]').innerText()
        eq(`${prefix}/dissection:title`, true, text.includes('代码评审'))
        eq(`${prefix}/dissection:when`, true, text.includes('何时该读') && text.includes('提交 PR 前'))
        eq(`${prefix}/dissection:aliases`, true, text.includes('别名：CR、review'))
        eq(`${prefix}/dissection:neighbor`, true, text.includes('工作'))
      })

      await step('dissection-search', async () => {
        const search = page.locator('[data-harness-page="memory:horon-dissection"] .ds-field').filter({ hasText: '搜索概念' }).locator('input')
        await search.fill('部署')
        await page.waitForSelector('[data-harness-page="memory:horon-dissection"] .dshhw-search-item', { timeout: 15000 })
        await page.waitForTimeout(700)
        await shot('dissection-02-search')
        await probeAndCheck('dissection-02-search', 'memory:horon-dissection', { listItem: 4 })
        const results = await page.locator('[data-harness-page="memory:horon-dissection"] .dshhw-search-item').allInnerTexts()
        eq(`${prefix}/dissection:search-count`, 2, results.length)
        eq(`${prefix}/dissection:search-title`, true, results[0].includes('代码评审'))
      })

      eq(`${prefix}/console-errors`, 0, consoleErrors.length)
      for (const error of consoleErrors) results.failures.push({ id: `${prefix}/console`, error: error.slice(0, 300) })
    })
  }
}

results.finishedAt = new Date().toISOString()
results.passed = results.checks.filter((c) => c.pass).length
results.failed = results.checks.filter((c) => !c.pass).length
fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(results, null, 2))
console.log(`shots=${results.shots.length} checks=${results.checks.length} passed=${results.passed} failed=${results.failed} failures=${results.failures.length}`)
if (results.failed > 0 || results.failures.length > 0) {
  console.error('first failures:', JSON.stringify([...results.checks.filter((c) => !c.pass), ...results.failures].slice(0, 10), null, 2))
  process.exitCode = 1
}
