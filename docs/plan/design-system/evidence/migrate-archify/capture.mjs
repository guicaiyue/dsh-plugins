#!/usr/bin/env node
/**
 * DSG6 阶段 4 · archify 页面迁移证据（3080 / dsh-dev 容器）。
 *
 *   node docs/plan/design-system/evidence/migrate-archify/capture.mjs
 *   node docs/plan/design-system/evidence/migrate-archify/capture.mjs --designs stone --modes light
 *
 * 覆盖（stone/mist/paper × light/dark，每次全新 context）：
 *   - 图册：`[data-harness-page="archify:archify-projects"]` / `.dap-page.dsh-ds`、角色变量与
 *     `expectedDesign` 一致、共享组件（.ds-card/.ds-btn/.ds-badge/.ds-icon-btn）计数、旧 `.dap-*`
 *     自造皮肤（tab/input/textarea/select/dialog/empty/field/seg/tag/chip/spinner/dot）为 0；
 *   - 工作台 + 成品预览：真实 `template.html` 经 mock 路由喂给 iframe；断言 iframe 内
 *     `html[data-theme]` 跟随宿主、注入的 `style[data-dsh-preview-theme]` 带 `data-dsh-host-design`
 *     与角色变量（--bg/--panel/--text/--arrow-emphasis 实际计算值 = 设计角色）、`data-preset` 未被
 *     覆盖、`Archify.theme.apply` 是真函数、`src` 里带 `?theme=` 且从不带 `embed=1`；
 *     宿主切暗色（body[data-ds-dark-theme]）时 iframe 内主题与变量随之变化且 **不换 src / 不重载**；
 *   - 新建图 / 设置 / 新增项目三个对话框：共享 Dialog（aria-modal/labelledby/焦点/遮罩关闭/关闭按钮）、
 *     共享 Field/Input/Select/Textarea/Chip/SegmentedControl、校验错误（aria-invalid +
 *     aria-describedby + role=alert）、提交中（aria-busy + 按钮 loading + Esc 被拦）、失败后错误提示
 *     且对话框保留、Esc 关闭后焦点回到触发按钮；
 *   - 空态（.ds-empty）、读取失败（.ds-alert--danger）、运行中（.ds-progress + Spinner + TodoList）。
 *
 * 数据全部走 `page.route` 拦截 `/dsh-archify-projects` 前缀的 mock（fixture 由 `createProject` 构造），
 * **不读写** `$DSH_HOME/dsh-archify-projects/` 的真实用户数据。
 *
 * 产物：`screens/<design>-<mode>/<name>.png`、`result.json`。不打印/写入 cookie。
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  withSession,
  gotoHome,
  openCockpit,
  storeDesign,
  colorsEqual,
  lengthsEqual,
  buildFingerprint,
} from '../../../../../tools/design/system/lib/browser.mjs'
import {
  expectedDesign,
  expectedComponent,
} from '../../../../../tools/design/system/lib/design-data.mjs'
import { createProject, emptyGitSnapshot } from '../../../../../modules/archify/src/shared/types.ts'
import {
  localizeTemplate,
  viewerCatalog,
} from '../../../../../modules/archify/skills/archify/renderers/shared/i18n.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const OUT = path.join(HERE, 'screens')
fs.mkdirSync(OUT, { recursive: true })

const argv = process.argv.slice(2)
const opt = (name, fallback) => {
  const index = argv.indexOf(`--${name}`)
  return index >= 0 && argv[index + 1] !== undefined ? argv[index + 1] : fallback
}
const DESIGNS = opt('designs', 'stone,mist,paper').split(',')
const MODES = opt('modes', 'light,dark').split(',')

const PAGE_SELECTOR = '[data-harness-page="archify:archify-projects"]'
const TEMPLATE_PATH = path.join(HERE, '../../../../../modules/archify/skills/archify/assets/template.html')

// ------------------------------------------------------------------ 数据 fixture

const NOW = new Date().toISOString()
const RUN_STARTED = new Date(Date.now() - 4000).toISOString()
const OLD = '2026-11-01T08:00:00.000Z'

const USAGE_DONE = { uncachedInput: 1200, output: 800, cacheRead: 400, cacheWrite: 0 }
const USAGE_RUN = { uncachedInput: 5200, output: 1800, cacheRead: 4000, cacheWrite: 0 }

const TODO_DONE = [
  { content: '读取代码结构', status: 'completed' },
  { content: '抽取架构概念', status: 'completed' },
  { content: '渲染项目结构图', status: 'completed' },
]
const TODO_RUNNING = [
  { content: '读取代码结构', status: 'completed' },
  { content: '抽取架构概念', status: 'in_progress' },
  { content: '渲染调用链', status: 'pending' },
]

const RUN_DONE = {
  id: 'run_1',
  kind: 'update',
  status: 'succeeded',
  sessionId: 'sess_1',
  startedAt: '2026-11-06T11:40:00.000Z',
  finishedAt: '2026-11-06T11:42:00.000Z',
  error: null,
  note: null,
  diagramIds: ['structure', 'domain'],
  todos: TODO_DONE,
  usage: USAGE_DONE,
}
const RUN_NOW = {
  id: 'run_2',
  kind: 'create',
  status: 'running',
  sessionId: 'sess_2',
  startedAt: RUN_STARTED,
  finishedAt: null,
  error: null,
  note: null,
  diagramIds: ['structure'],
  todos: TODO_RUNNING,
  usage: USAGE_RUN,
}

const CONCEPTS = [
  {
    id: 'cpt_a',
    name: '台账',
    summary: '项目与图谱的唯一真相，落在 JSON 台账里',
    evidence: ['src/store/ledger.ts', 'src/host/routes.ts'],
    tags: ['core'],
    updatedAt: NOW,
  },
  {
    id: 'cpt_b',
    name: '运行',
    summary: '受限 archify 会话，出图与追问都经它',
    evidence: ['src/host/runner.ts'],
    tags: [],
    updatedAt: NOW,
  },
  {
    id: 'cpt_c',
    name: '产物',
    summary: 'HTML 产物与 spec，落在工作区 .archify/ 下',
    evidence: ['src/host/artifacts.ts'],
    tags: [],
    updatedAt: NOW,
  },
]

const diagram = (over = {}) => ({
  id: 'dgm_x',
  kind: 'custom',
  title: '未命名',
  prompt: null,
  persistence: 'permanent',
  parentId: null,
  setId: null,
  conceptIds: [],
  renderer: null,
  pathScope: [],
  status: 'idle',
  htmlPath: null,
  specPath: null,
  generatedAt: null,
  branch: null,
  tree: null,
  error: null,
  ...over,
})

const gitReady = {
  ...emptyGitSnapshot(NOW),
  isRepo: true,
  root: '/work/demo',
  branch: 'main',
  commit: 'abc1234',
  commitFull: 'abc1234abc1234abc1234abc1234abc1234abc1',
  commitTime: '2026-11-06T09:00:00.000Z',
  commitSubject: 'feat: ledger v2',
  upstream: 'origin/main',
  ahead: 1,
  behind: 0,
  dirty: true,
  tree: { staged: 1, unstaged: 2, untracked: 0 },
  remoteUrl: 'git@example.invalid:demo/demo.git',
}

const base = createProject({
  id: 'prj_1',
  name: '演示仓库',
  repoPath: '/work/demo',
  now: NOW,
  git: gitReady,
})

/** 就绪项目：默认两图 ready + 自定义根图/子图/挂在结构图下的子图 + 一条问答。 */
const PROJECT_READY = {
  ...base,
  concepts: CONCEPTS,
  diagrams: {
    structure: {
      ...base.diagrams.structure,
      status: 'ready',
      htmlPath: 'prj_1/.archify/structure/a.html',
      specPath: 'prj_1/.archify/structure/a.spec.json',
      generatedAt: '2026-11-06T11:42:00.000Z',
      branch: 'main',
      tree: { staged: 0, unstaged: 0, untracked: 0 },
    },
    domain: {
      ...base.diagrams.domain,
      status: 'ready',
      htmlPath: 'prj_1/.archify/domain/b.html',
      specPath: 'prj_1/.archify/domain/b.spec.json',
      generatedAt: '2026-11-06T11:42:00.000Z',
      branch: 'main',
      tree: { staged: 0, unstaged: 0, untracked: 0 },
    },
  },
  custom: [
    diagram({
      id: 'cst_1',
      kind: 'custom',
      title: '调用链',
      prompt: '画出一次「更新」从按钮到产物回收的完整调用链，标出每一步失败会怎样。',
      persistence: 'permanent',
      parentId: null,
      conceptIds: ['cpt_a', 'cpt_b'],
      renderer: 'sequence',
      status: 'ready',
      htmlPath: 'prj_1/.archify/custom/c.html',
      generatedAt: '2026-11-06T11:42:00.000Z',
      branch: 'main',
      tree: { staged: 0, unstaged: 0, untracked: 0 },
    }),
    diagram({
      id: 'cst_2',
      kind: 'custom',
      title: '调用链细节',
      prompt: '把失败分支单独画一张时序图。',
      persistence: 'temporary',
      parentId: 'cst_1',
      conceptIds: ['cpt_b'],
      renderer: 'sequence',
      status: 'ready',
      htmlPath: 'prj_1/.archify/custom/d.html',
      generatedAt: '2026-11-06T11:42:00.000Z',
      branch: 'main',
      tree: { staged: 0, unstaged: 0, untracked: 0 },
    }),
    diagram({
      id: 'cst_3',
      kind: 'custom',
      title: '结构细图',
      prompt: '把台账与路由之间的调用展开。',
      persistence: 'permanent',
      parentId: 'structure',
      conceptIds: ['cpt_a'],
      renderer: 'architecture',
      status: 'ready',
      htmlPath: 'prj_1/.archify/custom/e.html',
      generatedAt: '2026-11-06T11:42:00.000Z',
      branch: 'main',
      tree: { staged: 0, unstaged: 0, untracked: 0 },
    }),
  ],
  qa: [
    {
      id: 'qa_1',
      diagramId: 'structure',
      question: '路由失败时页面会怎样？',
      answer: '页面保留当前台账，顶部给出可读错误，不把失败吞成空态。',
      at: '2026-11-06T11:50:00.000Z',
      applied: false,
      status: 'done',
      todos: [],
      usage: null,
    },
  ],
  lastRun: RUN_DONE,
  runs: [RUN_DONE],
  usageTotal: 2400,
}

/** 运行中项目：一张 running 的默认图 + 活着的 run + 进度 todo。 */
const PROJECT_RUNNING = {
  ...createProject({
    id: 'prj_2',
    name: '订单服务',
    repoPath: '/work/orders',
    now: NOW,
    git: {
      ...emptyGitSnapshot(NOW),
      isRepo: true,
      root: '/work/orders',
      branch: 'feat/payments',
      commit: 'def5678',
      dirty: true,
      tree: { staged: 2, unstaged: 1, untracked: 3 },
    },
  }),
  concepts: [
    {
      id: 'cpt_o1',
      name: '支付编排',
      summary: '下单到回调的状态机',
      evidence: ['src/payments/orchestrator.ts'],
      tags: [],
      updatedAt: NOW,
    },
  ],
  diagrams: {
    structure: diagram({
      id: 'structure',
      kind: 'structure',
      title: '项目结构图',
      status: 'running',
      persistence: 'permanent',
    }),
    domain: diagram({ id: 'domain', kind: 'domain', title: '领域图', persistence: 'permanent' }),
  },
  lastRun: RUN_NOW,
  runs: [RUN_NOW],
  usageTotal: 18000,
}

/** 干净但领域图失败的项目：用于图册里的失败/干净分支。 */
const PROJECT_FAILED = {
  ...createProject({
    id: 'prj_3',
    name: '报表服务',
    repoPath: '/work/report',
    now: NOW,
    git: {
      ...emptyGitSnapshot(NOW),
      isRepo: true,
      root: '/work/report',
      branch: 'main',
      commit: '9876abc',
      dirty: false,
      tree: { staged: 0, unstaged: 0, untracked: 0 },
    },
  }),
  concepts: [],
  diagrams: {
    structure: {
      ...diagram({
        id: 'structure',
        kind: 'structure',
        title: '项目结构图',
        status: 'ready',
        persistence: 'permanent',
        htmlPath: 'prj_3/.archify/structure/a.html',
        generatedAt: OLD,
        branch: 'main',
        tree: { staged: 0, unstaged: 0, untracked: 0 },
      }),
    },
    domain: diagram({
      id: 'domain',
      kind: 'domain',
      title: '领域图',
      status: 'failed',
      persistence: 'permanent',
      error: 'agent 会话超时：没有拿到产物',
      generatedAt: OLD,
      branch: 'main',
      tree: { staged: 0, unstaged: 0, untracked: 0 },
    }),
  },
  lastRun: null,
  runs: [],
  usageTotal: 0,
}

const SETTINGS = {
  model: { provider: 'deepseek', model: 'deepseek-v4', reasoningEffort: 'high' },
  catalog: {
    options: [
      {
        key: 'deepseek::deepseek-v4',
        provider: 'deepseek',
        providerName: 'DeepSeek',
        model: 'deepseek-v4',
        name: 'DeepSeek V4',
        description: '默认路由：复杂架构分析更稳，token 消耗也更高。',
      },
      {
        key: 'deepseek::deepseek-v4-fast',
        provider: 'deepseek',
        providerName: 'DeepSeek',
        model: 'deepseek-v4-fast',
        name: 'DeepSeek V4 Fast',
        description: null,
      },
    ],
    fallback: { provider: 'deepseek', model: 'deepseek-v4' },
    failures: [],
    source: 'host',
  },
  subagentSessions: true,
}

/**
 * 真实成品模板（`skills/archify/assets/template.html`）：按 skill 渲染器同样的方式把
 * `{{i18n:key}}` 占位符换成英文文案、注入 `#archify-i18n-data` 运行期文案表，再把两个作者
 * 占位符填成合法值（preset、项目名）。产物文件本身仍带真实的 `Archify.theme.apply` 出口。
 */
const I18N_DATA = `    <script id="archify-i18n-data" type="application/json">${JSON.stringify({
  locale: 'en',
  messages: viewerCatalog('en'),
}).replaceAll('<', '\\u003c')}</script>`
const TEMPLATE_HTML = localizeTemplate(fs.readFileSync(TEMPLATE_PATH, 'utf8'), 'en')
  .replace('<!-- ARCHIFY:I18N_DATA -->', () => I18N_DATA)
  .replaceAll('[VISUAL PRESET]', 'signal-flow')
  .replaceAll('[PROJECT NAME]', '演示仓库')

// ------------------------------------------------------------------ 断言与结果

const startedAt = new Date().toISOString()
const checks = []
const screenshots = []
const notes = []

function record(id, expected, actual, pass, detail = '') {
  checks.push({ id, expected, actual, pass, detail })
  if (!pass) console.log(`FAIL ${id}: expected=${JSON.stringify(expected)} actual=${JSON.stringify(actual)} ${detail}`)
  return pass
}
function check(id, expected, actual, detail = '') {
  return record(id, expected, actual, JSON.stringify(expected) === JSON.stringify(actual), detail)
}
function eqColor(id, expected, actual) {
  return record(id, expected, actual, colorsEqual(expected, actual))
}
function eqLen(id, expected, actual) {
  return record(id, expected, actual, lengthsEqual(expected, actual))
}
function note(message) {
  notes.push(message)
  console.log('note:', message)
}

async function shot(page, designId, mode, name) {
  const dir = path.join(OUT, `${designId}-${mode}`)
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `${name}.png`)
  await page.screenshot({ path: file })
  screenshots.push(path.relative(HERE, file))
}

// ------------------------------------------------------------------ mock 路由

const json = (route, body, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
const fail = (route, code, message, status = 503) =>
  json(route, { ok: false, error: { code, message } }, status)

async function installRoutes(page, mock) {
  await page.route('**/dsh-archify-projects/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const pathname = url.pathname
    const method = request.method()

    if (pathname.startsWith('/dsh-archify-projects/artifact/')) {
      return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: TEMPLATE_HTML })
    }
    if (pathname === '/dsh-archify-projects/settings' && method === 'GET') {
      return json(route, { ok: true, value: SETTINGS })
    }
    if (pathname === '/dsh-archify-projects/projects' && method === 'GET') {
      if (mock.projects === 'error') return fail(route, 'internal', '模拟：台账读取失败')
      return json(route, {
        ok: true,
        value: { projects: mock.projects ?? [], workspacePath: '/workspace/archify', pricing: null },
      })
    }
    if (pathname === '/dsh-archify-projects/projects' && method === 'POST') {
      if (mock.holdCreate) {
        mock.held = route
        return
      }
      return json(route, { ok: true, value: { project: PROJECT_READY } })
    }
    if (/\/projects\/[^/]+\/diagrams$/.test(pathname) && method === 'POST') {
      return json(route, { ok: true, value: { project: PROJECT_READY } })
    }
    if (/\/projects\/[^/]+\/diagrams\/[^/]+$/.test(pathname) && (method === 'PATCH' || method === 'DELETE')) {
      return json(route, { ok: true, value: { project: PROJECT_READY } })
    }
    if (/\/projects\/[^/]+\/diagrams\/[^/]+\/regenerate$/.test(pathname)) {
      return json(route, { ok: true, value: { project: PROJECT_READY, run: { id: 'run_3', kind: 'regenerate', sessionId: 'sess_3' } } })
    }
    if (/\/projects\/[^/]+\/update$/.test(pathname)) {
      return json(route, {
        ok: true,
        value: { project: PROJECT_READY, git: { skipped: false, reason: null, from: 'abc1234', to: 'def5678' } },
      })
    }
    if (/\/projects\/[^/]+\/qa\/[^/]+\/(merge|child)$/.test(pathname)) {
      return json(route, { ok: true, value: { project: PROJECT_READY, qa: PROJECT_READY.qa[0], diagramId: null } })
    }
    if (/\/projects\/[^/]+\/diagrams\/[^/]+\/ask$/.test(pathname)) {
      return json(route, { ok: true, value: { sessionId: null, entry: PROJECT_READY.qa[0], project: PROJECT_READY } })
    }
    if (pathname === '/dsh-archify-projects/settings' && method === 'PUT') {
      return json(route, { ok: true, value: SETTINGS })
    }
    return json(route, { ok: false, error: { code: 'not-found', message: `unmocked ${method} ${pathname}` } }, 404)
  })
}

// ------------------------------------------------------------------ 页面探针

/** 页面根、角色变量、共享组件计数、旧皮肤残留、按钮计算样式。 */
async function probeShell(page) {
  return page.evaluate((pageSelector) => {
    const root = document.querySelector(pageSelector)
    if (root === null) return null
    const cs = getComputedStyle(root)
    const varNames = [
      '--bg', '--bg-elev', '--bg-input', '--bg-menu', '--border', '--border-strong',
      '--text', '--text-2', '--text-3', '--accent', '--on-accent',
      '--ok', '--warn', '--danger', '--dot-running', '--fs-sm', '--r-md', '--sp-3', '--ctl-md',
    ]
    const vars = Object.fromEntries(varNames.map((name) => [name, cs.getPropertyValue(name).trim()]))
    const count = (selector) => root.querySelectorAll(selector).length
    const globalCount = (selector) => document.querySelectorAll(selector).length
    const oldSelectors = [
      '.dap-tabs', '.dap-tab', '.dap-input', '.dap-textarea', '.dap-select', '.dap-dialog',
      '.dap-empty', '.dap-field', '.dap-seg', '.dap-notice--error', '.dap-tag', '.dap-chip',
      '.dap-thumbcard', '.dap-spinner', '.dap-dot',
    ]
    const oldSkin = Object.fromEntries(oldSelectors.map((selector) => [selector, globalCount(selector)]))
    const styleOf = (element) => {
      if (element === null || element === undefined) return null
      const style = getComputedStyle(element)
      return {
        height: style.height,
        borderRadius: style.borderTopLeftRadius,
        fontSize: style.fontSize,
        color: style.color,
        backgroundColor: style.backgroundColor,
      }
    }
    return {
      marker: root.getAttribute('data-harness-page'),
      className: root.className,
      design: document.documentElement.dataset.dsDesign ?? null,
      dark: document.body.hasAttribute('data-ds-dark-theme'),
      vars,
      tileCount: count('.dap-tile'),
      statCount: count('.dap-stats .ds-card'),
      counts: {
        btn: count('.ds-btn'),
        badge: count('.ds-badge'),
        card: count('.ds-card'),
        tabs: count('.ds-tabs'),
        iconBtn: count('.ds-icon-btn'),
        empty: count('.ds-empty'),
        alert: count('.ds-alert'),
        progress: count('.ds-progress'),
        spinner: count('.ds-spinner'),
        statusDot: count('.ds-status-dot'),
        chip: count('.ds-chip'),
        seg: count('.ds-seg'),
        select: count('.ds-select'),
        field: count('.ds-field'),
        textarea: count('.ds-textarea'),
        input: count('.ds-input'),
      },
      globalCounts: {
        dialog: globalCount('.ds-dialog[role="dialog"]'),
        scrim: globalCount('.ds-dialog__scrim'),
        alertDanger: globalCount('.ds-alert--danger'),
        alertWarn: globalCount('.ds-alert--warn'),
      },
      oldSkin,
      btnSm: styleOf(root.querySelector('.ds-btn--sm')),
      tile: styleOf(root.querySelector('.dap-tile')),
      title: root.querySelector('.dap-head__title')?.textContent?.trim() ?? null,
      text: root.innerText,
    }
  }, PAGE_SELECTOR)
}

/** 成品 iframe：主题、注入样式、变量实际计算值、preset、API、src。 */
async function probeFrame(page) {
  return page.evaluate(() => {
    const frame = document.querySelector('iframe.dap-iframe')
    if (frame === null) return null
    const doc = frame.contentDocument
    if (doc === null || doc.documentElement === null) {
      return { present: true, loaded: false, src: frame.getAttribute('src') }
    }
    const html = doc.documentElement
    const style = doc.head === null ? null : doc.head.querySelector('style[data-dsh-preview-theme]')
    const read = (name) => getComputedStyle(html).getPropertyValue(name).trim()
    const win = frame.contentWindow
    const api = win === null ? null : win.Archify
    return {
      present: true,
      loaded: true,
      src: frame.getAttribute('src'),
      theme: html.getAttribute('data-theme'),
      preset: html.getAttribute('data-preset'),
      embed: html.getAttribute('data-embed'),
      styleCount: doc.head === null ? 0 : doc.head.querySelectorAll('style[data-dsh-preview-theme]').length,
      styleDesign: style === null ? null : style.getAttribute('data-dsh-host-design'),
      styleText: style === null ? '' : style.textContent,
      themeLabel: doc.querySelector('#theme-label')?.textContent?.trim() ?? null,
      apiApply: typeof (api?.theme?.apply),
      compactHeader: doc.head === null ? false : doc.head.querySelector('style[data-embedded="compact"]') !== null,
      vars: {
        bg: read('--bg'),
        panel: read('--panel'),
        text: read('--text'),
        arrow: read('--arrow-emphasis'),
        mask: read('--mask'),
      },
      h1: doc.querySelector('h1')?.textContent?.trim() ?? null,
    }
  })
}

async function waitFrameTheme(page, mode) {
  await page.waitForFunction(
    (expected) => {
      const frame = document.querySelector('iframe.dap-iframe')
      const doc = frame?.contentDocument
      const html = doc?.documentElement
      if (html === null || html === undefined) return false
      if (html.getAttribute('data-theme') !== expected) return false
      const style = doc.head?.querySelector('style[data-dsh-preview-theme]')
      return style !== null && style !== undefined && (style.textContent ?? '').includes(`html[data-theme="${expected}"]`)
    },
    mode,
    { timeout: 10000 },
  )
}

/** 当前对话框信息。 */
async function probeDialog(page) {
  return page.evaluate(() => {
    const dlg = document.querySelector('.ds-dialog[role="dialog"]')
    if (dlg === null) return null
    const labelledby = dlg.getAttribute('aria-labelledby')
    const title = labelledby === null ? null : (document.getElementById(labelledby)?.textContent ?? null)
    const active = document.activeElement
    const field = (element) => ({
      tag: element.tagName.toLowerCase(),
      id: element.id,
      className: element.className,
      invalid: element.getAttribute('aria-invalid'),
      describedby: element.getAttribute('aria-describedby'),
      placeholder: element.getAttribute('placeholder'),
      value: element.value ?? null,
    })
    return {
      title,
      labelledby,
      ariaModal: dlg.getAttribute('aria-modal'),
      ariaBusy: dlg.getAttribute('aria-busy'),
      scrim: document.querySelectorAll('.ds-dialog__scrim').length,
      stack: dlg.querySelectorAll('.dap-dialog__stack').length,
      fields: dlg.querySelectorAll('.ds-field').length,
      chips: dlg.querySelectorAll('.ds-chip').length,
      segs: dlg.querySelectorAll('.ds-seg').length,
      selects: dlg.querySelectorAll('.ds-select').length,
      textareas: dlg.querySelectorAll('.ds-textarea').length,
      inputs: dlg.querySelectorAll('input').length,
      alerts: [...dlg.querySelectorAll('.ds-alert')].map((node) => node.className),
      errors: [...dlg.querySelectorAll('[role="alert"]')].map((node) => ({ id: node.id, text: node.textContent.trim() })),
      controls: [...dlg.querySelectorAll('input, textarea, select')].map(field),
      tabs: [...dlg.querySelectorAll('[role="tab"]')].map((node) => ({
        text: (node.textContent ?? '').trim(),
        selected: node.getAttribute('aria-selected'),
        disabled: node.getAttribute('aria-disabled'),
      })),
      activeTag: active === null ? null : active.tagName.toLowerCase(),
      activeClass: active === null ? null : active.className,
      activeInDialog: active !== null && dlg.contains(active),
      footButtons: [...dlg.querySelectorAll('.ds-dialog__foot .ds-btn')].map((node) => ({
        text: (node.textContent ?? '').trim(),
        disabled: node.disabled,
        busy: node.getAttribute('aria-busy'),
        loading: node.classList.contains('is-loading'),
      })),
      closeLabel: dlg.querySelector('.ds-dialog__x')?.getAttribute('aria-label') ?? null,
      hints: [...dlg.querySelectorAll('.dap-hint')].map((node) => node.textContent.trim()),
      fieldHints: [...dlg.querySelectorAll('.ds-field__hint')].map((node) => node.textContent.trim()),
      typeDetail: dlg.querySelector('.dap-type-detail')?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 140) ?? null,
      text: dlg.innerText,
    }
  })
}

const ROLE_VARS = [
  ['--bg', 'bg'],
  ['--bg-elev', 'bg-elev'],
  ['--bg-input', 'bg-input'],
  ['--border', 'border'],
  ['--border-strong', 'border-strong'],
  ['--text', 'text'],
  ['--text-2', 'text-2'],
  ['--text-3', 'text-3'],
  ['--accent', 'accent'],
  ['--on-accent', 'on-accent'],
  ['--ok', 'ok'],
  ['--warn', 'warn'],
  ['--danger', 'danger'],
  ['--dot-running', 'dot-running'],
]

// ------------------------------------------------------------------ 单个 design × mode 会话

async function runSession(designId, mode) {
  const prefix = `${designId}-${mode}`
  const exp = expectedDesign(designId, mode)
  const expOther = expectedDesign(designId, mode === 'light' ? 'dark' : 'light')
  const otherMode = mode === 'light' ? 'dark' : 'light'
  const full = designId === 'stone'

  await withSession({}, async (session) => {
    const { page } = session
    const mock = { projects: [PROJECT_READY, PROJECT_RUNNING, PROJECT_FAILED], holdCreate: false }
    await installRoutes(page, mock)

    const applyMode = async () => {
      if (mode === 'dark') await page.evaluate(() => document.body.setAttribute('data-ds-dark-theme', ''))
    }
    const openArchify = async () => {
      await gotoHome(page)
      await storeDesign(page, designId)
      await gotoHome(page)
      await applyMode()
      await openCockpit(page, { activeKey: 'archify-projects' })
      await page.waitForSelector(PAGE_SELECTOR, { timeout: 15000 })
      await page.waitForTimeout(600)
    }

    // ---------- 1. 图册
    await openArchify()
    await shot(page, designId, mode, '01-atlas')
    let shell = await probeShell(page)
    check(`${prefix}/atlas/marker`, 'archify:archify-projects', shell?.marker)
    check(`${prefix}/atlas/root-class`, true, String(shell?.className).includes('dap-page') && String(shell?.className).includes('dsh-ds'))
    check(`${prefix}/atlas/design-attr`, designId, shell?.design)
    check(`${prefix}/atlas/dark`, mode === 'dark', shell?.dark)
    check(`${prefix}/atlas/title`, '架构建模', shell?.title)
    for (const [cssVar, role] of ROLE_VARS) {
      eqColor(`${prefix}/atlas/role${cssVar}`, exp.roles[role], shell?.vars?.[cssVar])
    }
    check(`${prefix}/atlas/tiles`, 3, shell?.tileCount)
    check(`${prefix}/atlas/stat-cards`, 4, shell?.statCount)
    check(`${prefix}/atlas/shared-btn`, true, (shell?.counts?.btn ?? 0) >= 2)
    check(`${prefix}/atlas/shared-badge`, true, (shell?.counts?.badge ?? 0) >= 4)
    check(`${prefix}/atlas/shared-card`, 7, shell?.counts?.card)
    check(`${prefix}/atlas/shared-icon-btn`, 1, shell?.counts?.iconBtn)
    const oldLeft = Object.fromEntries(Object.entries(shell?.oldSkin ?? {}).filter(([, value]) => value > 0))
    check(`${prefix}/atlas/no-old-skin`, {}, oldLeft)
    const buttonSm = expectedComponent(designId, 'button', 'sm')
    eqLen(`${prefix}/atlas/btn-sm-height`, buttonSm.height, shell?.btnSm?.height)
    eqLen(`${prefix}/atlas/btn-sm-radius`, buttonSm.borderRadius, shell?.btnSm?.borderRadius)
    eqLen(`${prefix}/atlas/btn-sm-fs`, buttonSm.fontSize, shell?.btnSm?.fontSize)
    check(`${prefix}/atlas/empty-absent`, 0, shell?.counts?.empty)
    check(`${prefix}/atlas/alert-absent`, 0, shell?.counts?.alert)

    // ---------- 2. 工作台 + 成品 iframe
    await page.locator('.dap-tile').first().click()
    await page.waitForSelector('iframe.dap-iframe', { timeout: 10000 })
    await waitFrameTheme(page, mode)
    await page.waitForTimeout(400)
    await shot(page, designId, mode, '02-workbench')
    const frame = await probeFrame(page)
    const src = String(frame?.src ?? '')
    const srcUrl = new URL(src, 'http://127.0.0.1:3080')
    check(`${prefix}/wb/frame-loaded`, true, frame?.loaded)
    check(`${prefix}/wb/frame-theme`, mode, frame?.theme)
    check(`${prefix}/wb/frame-preset`, 'signal-flow', frame?.preset)
    check(`${prefix}/wb/frame-api-apply`, 'function', frame?.apiApply)
    check(`${prefix}/wb/frame-compact-header`, true, frame?.compactHeader)
    check(`${prefix}/wb/frame-embed-absent`, null, frame?.embed)
    check(`${prefix}/wb/frame-src-theme`, mode, srcUrl.searchParams.get('theme'))
    check(`${prefix}/wb/frame-src-embed`, null, srcUrl.searchParams.get('embed'))
    check(`${prefix}/wb/frame-style-count`, 1, frame?.styleCount)
    check(`${prefix}/wb/frame-style-design`, designId, frame?.styleDesign)
    check(`${prefix}/wb/frame-style-has-rule`, true, String(frame?.styleText).includes(`html[data-theme="${mode}"] { `))
    check(`${prefix}/wb/frame-style-has-preset-rule`, true, String(frame?.styleText).includes(`html[data-theme="${mode}"][data-preset] { `))
    check(`${prefix}/wb/frame-style-has-host-var`, true, String(frame?.styleText).includes(`--bg: ${shell.vars['--bg']};`))
    eqColor(`${prefix}/wb/frame-bg`, exp.roles.bg, frame?.vars?.bg)
    eqColor(`${prefix}/wb/frame-panel`, exp.roles['bg-elev'], frame?.vars?.panel)
    eqColor(`${prefix}/wb/frame-text`, exp.roles.text, frame?.vars?.text)
    eqColor(`${prefix}/wb/frame-arrow`, exp.roles.accent, frame?.vars?.arrow)
    eqColor(`${prefix}/wb/frame-mask`, exp.roles.bg, frame?.vars?.mask)
    check(`${prefix}/wb/frame-title`, '演示仓库 Architecture', frame?.h1)
    shell = await probeShell(page)
    check(`${prefix}/wb/strip-tabs`, 4, await page.locator('.dap-strip [role="tab"]').count())
    // `.dap-viewer` 也带 `.dap-panel`（里面是图条 Tabs），检查器是它的兄弟面板
    const INSPECTOR = '.dap-wb > .dap-panel:not(.dap-viewer)'
    check(`${prefix}/wb/panel-tabs`, 2, await page.locator(`${INSPECTOR} [role="tab"]`).count())
    check(`${prefix}/wb/shared-tabs`, 2, shell?.counts?.tabs)
    check(`${prefix}/wb/insets`, 1, await page.locator('.dap-insets .dap-inset').count())
    check(`${prefix}/wb/viewer-links`, 2, await page.locator('.dap-viewer__head a.ds-btn').count())
    const oldWb = Object.fromEntries(Object.entries(shell?.oldSkin ?? {}).filter(([, value]) => value > 0))
    check(`${prefix}/wb/no-old-skin`, {}, oldWb)

    // ---------- 2b. 宿主切明暗：iframe 内主题与变量跟随，不换 src
    const srcBefore = frame?.src
    await page.evaluate((dark) => {
      if (dark) document.body.setAttribute('data-ds-dark-theme', '')
      else document.body.removeAttribute('data-ds-dark-theme')
    }, otherMode === 'dark')
    await waitFrameTheme(page, otherMode)
    await page.waitForTimeout(400)
    const toggled = await probeFrame(page)
    check(`${prefix}/toggle/theme`, otherMode, toggled?.theme)
    check(`${prefix}/toggle/src-unchanged`, srcBefore, toggled?.src)
    check(`${prefix}/toggle/preset`, 'signal-flow', toggled?.preset)
    check(`${prefix}/toggle/style-has-rule`, true, String(toggled?.styleText).includes(`html[data-theme="${otherMode}"] { `))
    eqColor(`${prefix}/toggle/bg`, expOther.roles.bg, toggled?.vars?.bg)
    eqColor(`${prefix}/toggle/panel`, expOther.roles['bg-elev'], toggled?.vars?.panel)
    eqColor(`${prefix}/toggle/text`, expOther.roles.text, toggled?.vars?.text)
    // 回到本次会话的模式，后续截图与断言仍按 mode
    await page.evaluate((dark) => {
      if (dark) document.body.setAttribute('data-ds-dark-theme', '')
      else document.body.removeAttribute('data-ds-dark-theme')
    }, mode === 'dark')
    await waitFrameTheme(page, mode)

    // ---------- 2c. 提问页签（问答线程 + 共享按钮/徽标/输入）
    await page.locator('.dap-panel [role="tab"]', { hasText: '提问' }).first().click()
    await page.waitForSelector('.dap-qa', { timeout: 5000 })
    await page.waitForTimeout(200)
    await shot(page, designId, mode, '03-workbench-qa')
    const qa = await page.evaluate((inspectorSelector) => {
      const panel = document.querySelector(inspectorSelector)
      if (panel === null) return null
      return {
        msgs: panel.querySelectorAll('.dap-msg').length,
        mine: panel.querySelectorAll('.dap-msg--me').length,
        bubbles: panel.querySelectorAll('.dap-msg__bubble').length,
        applied: panel.querySelectorAll('.ds-badge').length,
        actions: panel.querySelectorAll('.dap-msg__acts .ds-btn').length,
        textareas: panel.querySelectorAll('.ds-textarea').length,
        send: [...panel.querySelectorAll('.ds-btn')].map((node) => ({
          text: (node.textContent ?? '').trim(),
          disabled: node.disabled,
        })),
        activeTab: panel.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim() ?? null,
      }
    }, INSPECTOR)
    check(`${prefix}/qa/messages`, 2, qa?.msgs)
    check(`${prefix}/qa/messages`, 1, qa?.mine)
    check(`${prefix}/qa/bubbles`, 2, qa?.bubbles)
    check(`${prefix}/qa/actions`, 2, qa?.actions)
    check(`${prefix}/qa/textarea`, 1, qa?.textareas)
    check(`${prefix}/qa/send-disabled-empty`, true, qa?.send?.some((item) => item.text === '发送' && item.disabled === true))
    check(`${prefix}/qa/active-tab`, true, String(qa?.activeTab).includes('提问'))
    await page.locator('.dap-panel [role="tab"]', { hasText: '状态' }).first().click()
    await page.waitForTimeout(200)

    // ---------- 3. 新建图对话框
    await page.locator('.dap-strip__new').click()
    await page.waitForSelector('.ds-dialog[role="dialog"]', { timeout: 5000 })
    await page.waitForTimeout(250)
    if (full) await shot(page, designId, mode, '04-dialog-new-diagram')
    let dialog = await probeDialog(page)
    check(`${prefix}/newdiagram/title`, '新建图', dialog?.title)
    check(`${prefix}/newdiagram/aria-modal`, 'true', dialog?.ariaModal)
    check(`${prefix}/newdiagram/scrim`, 1, dialog?.scrim)
    check(`${prefix}/newdiagram/stack`, 1, dialog?.stack)
    check(`${prefix}/newdiagram/fields`, 1, dialog?.fields)
    check(`${prefix}/newdiagram/textarea`, 1, dialog?.textareas)
    check(`${prefix}/newdiagram/seg`, 2, dialog?.segs)
    check(`${prefix}/newdiagram/chips`, true, (dialog?.chips ?? 0) >= 9)
    check(`${prefix}/newdiagram/tabs`, 4, dialog?.tabs?.length)
    check(`${prefix}/newdiagram/autofocus-textarea`, 'textarea', dialog?.activeTag)
    check(`${prefix}/newdiagram/autofocus-inside`, true, dialog?.activeInDialog)
    check(`${prefix}/newdiagram/auto-hint`, true, String(dialog?.typeDetail).includes('不选也行'))
    check(`${prefix}/newdiagram/close-label`, '关闭', dialog?.closeLabel)
    check(`${prefix}/newdiagram/submit-disabled-empty`, true, dialog?.footButtons?.some((b) => b.text === '创建并分析' && b.disabled === true))
    const dialogRadius = expectedComponent(designId, 'dialog', 'lg')
    const dialogBox = await page.evaluate(() => {
      const dlg = document.querySelector('.ds-dialog[role="dialog"]')
      if (dlg === null) return null
      const s = getComputedStyle(dlg)
      return { borderRadius: s.borderTopLeftRadius, maxWidth: s.maxWidth }
    })
    // 共享 kit 的 `.ds-dialog` 取 `--r-lg`；设计数据 ui-spec 的 dialog 配方写的是 `--r-md`（共享层既有
    // 不一致，不是本次迁移引入）。这里按 kit 实际口径断言，并把差异记进 notes 交给 lead。
    eqLen(`${prefix}/newdiagram/radius-token`, expectedDesign(designId, mode).scales['--r-lg'], dialogBox?.borderRadius)
    // 选「时序图」：autoHint 换成 sequence.fit，chip 状态切换
    await page.locator('.ds-dialog .ds-chip', { hasText: '时序图' }).first().click()
    await page.waitForTimeout(200)
    dialog = await probeDialog(page)
    check(`${prefix}/newdiagram/sequence-fit`, true, String(dialog?.typeDetail).includes('一次请求在模块之间怎么往返'))
    check(`${prefix}/newdiagram/sequence-chip`, true, String(dialog?.text).includes('时序图'))
    if (full) await shot(page, designId, mode, '05-dialog-new-diagram-sequence')
    // 遮罩关闭
    await page.locator('.ds-dialog__scrim').click({ position: { x: 8, y: 8 } })
    await page.waitForSelector('.ds-dialog[role="dialog"]', { state: 'detached', timeout: 5000 })

    // ---------- 4. 设置对话框
    await page.locator('.dap-iconbtn').click()
    await page.waitForSelector('.ds-dialog[role="dialog"]', { timeout: 5000 })
    await page.waitForTimeout(250)
    if (full) await shot(page, designId, mode, '06-dialog-settings')
    dialog = await probeDialog(page)
    check(`${prefix}/settings/title`, '设置', dialog?.title)
    check(`${prefix}/settings/aria-modal`, 'true', dialog?.ariaModal)
    check(`${prefix}/settings/fields`, 1, dialog?.fields)
    check(`${prefix}/settings/select`, 1, dialog?.selects)
    check(`${prefix}/settings/no-input`, 0, dialog?.inputs)
    check(`${prefix}/settings/no-textarea`, 0, dialog?.textareas)
    check(`${prefix}/settings/autofocus-select`, 'select', dialog?.activeTag)
    check(`${prefix}/settings/close-label`, '关闭', dialog?.closeLabel)
    check(`${prefix}/settings/hint`, true, String(dialog?.fieldHints?.join(' ')).includes('选项来自你在 DSH'))
    check(`${prefix}/settings/selected-desc`, true, String(dialog?.hints?.join(' ')).includes('默认路由'))
    const selectOptions = await page.locator('.ds-dialog select option').count()
    check(`${prefix}/settings/options`, 3, selectOptions)
    await page.locator('.ds-dialog__x').click()
    await page.waitForSelector('.ds-dialog[role="dialog"]', { state: 'detached', timeout: 5000 })

    // ---------- 5. 回图册：新增项目对话框（校验 / 焦点归还 / 提交中 / 失败保留）
    await page.getByRole('button', { name: /返回图册/ }).click()
    await page.waitForSelector('.dap-tile', { timeout: 5000 })
    await page.waitForTimeout(300)
    const openerText = await page.locator('.dap-head__actions .ds-btn--primary').innerText()
    await page.locator('.dap-head__actions .ds-btn--primary').click()
    await page.waitForSelector('.ds-dialog[role="dialog"]', { timeout: 5000 })
    await page.waitForTimeout(250)
    if (full) await shot(page, designId, mode, '07-dialog-project')
    dialog = await probeDialog(page)
    check(`${prefix}/project/title`, '新增项目', dialog?.title)
    check(`${prefix}/project/aria-modal`, 'true', dialog?.ariaModal)
    check(`${prefix}/project/fields`, 2, dialog?.fields)
    check(`${prefix}/project/inputs`, 2, dialog?.inputs)
    check(`${prefix}/project/autofocus-input`, 'input', dialog?.activeTag)
    check(`${prefix}/project/autofocus-inside`, true, dialog?.activeInDialog)
    check(`${prefix}/project/close-label`, '关闭', dialog?.closeLabel)
    // 空路径提交 → aria-invalid + aria-describedby + role=alert
    await page.locator('.ds-dialog__foot .ds-btn--primary').click()
    await page.waitForSelector('.ds-dialog [role="alert"]', { timeout: 3000 })
    dialog = await probeDialog(page)
    const pathControl = dialog?.controls?.[1]
    check(`${prefix}/project/path-invalid`, 'true', pathControl?.invalid)
    check(`${prefix}/project/path-describedby`, dialog?.errors?.[0]?.id, pathControl?.describedby)
    check(`${prefix}/project/path-error-text`, '请填写代码库路径', dialog?.errors?.[0]?.text)
    if (full) await shot(page, designId, mode, '08-dialog-project-error')
    // Esc 关闭 → 焦点回到触发按钮
    await page.keyboard.press('Escape')
    await page.waitForSelector('.ds-dialog[role="dialog"]', { state: 'detached', timeout: 5000 })
    const focusBack = await page.evaluate(() => {
      const active = document.activeElement
      return { text: active === null ? null : (active.textContent ?? '').trim(), cls: active === null ? null : active.className }
    })
    check(`${prefix}/project/focus-returned`, true, String(focusBack.text).includes('新增项目') && String(focusBack.cls).includes('ds-btn'))

    // 提交中 + 失败保留：挂住 POST /projects
    mock.holdCreate = true
    await page.locator('.dap-head__actions .ds-btn--primary').click()
    await page.waitForSelector('.ds-dialog[role="dialog"]', { timeout: 5000 })
    await page.waitForTimeout(200)
    await page.locator('.ds-dialog input').nth(0).fill('证据项目')
    await page.locator('.ds-dialog input').nth(1).fill('/work/demo')
    await page.locator('.ds-dialog__foot .ds-btn--primary').click()
    await page.waitForSelector('.ds-dialog[aria-busy="true"]', { timeout: 5000 })
    await page.waitForTimeout(150)
    dialog = await probeDialog(page)
    check(`${prefix}/project/busy-aria-busy`, 'true', dialog?.ariaBusy)
    check(`${prefix}/project/busy-submit-disabled`, true, dialog?.footButtons?.some((b) => b.text === '创建并分析' && b.disabled === true && b.loading === true && b.busy === 'true'))
    check(`${prefix}/project/busy-cancel-disabled`, true, dialog?.footButtons?.some((b) => b.text === '取消' && b.disabled === true))
    await page.keyboard.press('Escape')
    await page.waitForTimeout(250)
    check(`${prefix}/project/busy-esc-blocked`, 1, await page.locator('.ds-dialog[role="dialog"]').count())
    if (full) await shot(page, designId, mode, '09-dialog-project-busy')
    // 放行 → 服务端失败：对话框保留 + 页面错误提示
    mock.holdCreate = false
    const held = mock.held
    mock.held = null
    await held.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ ok: false, error: { code: 'internal', message: '模拟：创建失败' } }),
    })
    await page.waitForSelector('.ds-dialog[role="dialog"]:not([aria-busy="true"])', { timeout: 5000 })
    await page.waitForSelector('.ds-alert--danger', { timeout: 5000 })
    dialog = await probeDialog(page)
    check(`${prefix}/project/error-dialog-kept`, true, dialog !== null)
    const noticeText = await page.locator('.ds-alert--danger').first().innerText()
    check(`${prefix}/project/error-notice`, true, noticeText.includes('模拟：创建失败'))
    check(`${prefix}/project/error-busy-cleared`, null, dialog?.ariaBusy)
    if (full) await shot(page, designId, mode, '10-dialog-project-error-server')
    await page.keyboard.press('Escape')
    await page.waitForSelector('.ds-dialog[role="dialog"]', { state: 'detached', timeout: 5000 })

    // ---------- 6. 空态
    mock.projects = []
    await openArchify()
    await page.waitForSelector('.ds-empty', { timeout: 8000 })
    await page.waitForTimeout(300)
    await shot(page, designId, mode, '11-empty')
    shell = await probeShell(page)
    check(`${prefix}/empty/title`, '还没有项目', await page.locator('.ds-empty__title, .ds-empty h2, .ds-empty h3').first().innerText().catch(() => ''))
    check(`${prefix}/empty/shared`, 1, shell?.counts?.empty)
    check(`${prefix}/empty/action-btn`, 1, await page.locator('.ds-empty .ds-btn--primary').count())
    check(`${prefix}/empty/no-old-skin`, {}, Object.fromEntries(Object.entries(shell?.oldSkin ?? {}).filter(([, value]) => value > 0)))
    eqColor(`${prefix}/empty/role-bg`, exp.roles.bg, shell?.vars?.['--bg'])

    // ---------- 7. 读取失败
    mock.projects = 'error'
    await openArchify()
    await page.waitForSelector('.ds-alert--danger', { timeout: 8000 })
    await page.waitForTimeout(300)
    await shot(page, designId, mode, '12-error')
    shell = await probeShell(page)
    const errorText = await page.locator('.ds-alert--danger').first().innerText()
    check(`${prefix}/error/notice-text`, true, errorText.includes('模拟：台账读取失败'))
    check(`${prefix}/error/alert-count`, 1, shell?.globalCounts?.alertDanger)
    check(`${prefix}/error/no-old-skin`, {}, Object.fromEntries(Object.entries(shell?.oldSkin ?? {}).filter(([, value]) => value > 0)))
    eqColor(`${prefix}/error/role-bg`, exp.roles.bg, shell?.vars?.['--bg'])

    // ---------- 8. 运行中：RunBar（Progress + Spinner）+ TodoList
    mock.projects = [PROJECT_RUNNING]
    await openArchify()
    await page.waitForSelector('.dap-tile', { timeout: 8000 })
    await page.locator('.dap-tile').first().click()
    await page.waitForSelector('.dap-runbar', { timeout: 8000 })
    await page.waitForTimeout(400)
    await shot(page, designId, mode, '13-running')
    shell = await probeShell(page)
    const running = await page.evaluate(() => {
      const bar = document.querySelector('.dap-runbar')
      const todos = document.querySelector('.dap-todos')
      const viewer = document.querySelector('.dap-frame')
      return {
        runbar: bar !== null,
        progress: bar === null ? 0 : bar.querySelectorAll('.ds-progress').length,
        spinner: bar === null ? 0 : bar.querySelectorAll('.ds-spinner').length,
        step: bar?.querySelector('.dap-runbar__step')?.textContent?.trim() ?? null,
        pct: bar?.querySelector('.dap-runbar__pct')?.textContent?.trim() ?? null,
        todos: todos === null ? 0 : todos.querySelectorAll('.dap-todo').length,
        done: todos === null ? 0 : todos.querySelectorAll('.dap-todo--done').length,
        now: todos === null ? 0 : todos.querySelectorAll('.dap-todo--now').length,
        viewerEmpty: viewer === null ? 0 : viewer.querySelectorAll('.ds-empty').length,
        viewerSpinner: viewer === null ? 0 : viewer.querySelectorAll('.ds-spinner').length,
      }
    })
    check(`${prefix}/running/runbar`, true, running.runbar)
    check(`${prefix}/running/progress`, 1, running.progress)
    check(`${prefix}/running/spinner`, 1, running.spinner)
    check(`${prefix}/running/step`, true, String(running.step).includes('抽取架构概念'))
    check(`${prefix}/running/pct`, '33%', running.pct)
    check(`${prefix}/running/todos`, 3, running.todos)
    check(`${prefix}/running/todo-done`, 1, running.done)
    check(`${prefix}/running/todo-now`, 1, running.now)
    check(`${prefix}/running/viewer-empty`, 1, running.viewerEmpty)
    check(`${prefix}/running/viewer-spinner`, 0, running.viewerSpinner)
    check(`${prefix}/running/shared-progress`, 1, shell?.counts?.progress)
    check(`${prefix}/running/shared-spinner`, 2, shell?.counts?.spinner)
    eqColor(`${prefix}/running/role-accent`, exp.roles.accent, shell?.vars?.['--accent'])

    // ---------- 控制台错误
    // 两次故意的 503（读取失败 / 创建失败）会被浏览器记一条资源错误；其余控制台错误必须为 0。
    const expectedResourceErrors = session.consoleErrors.filter((line) =>
      line.startsWith('Failed to load resource: the server responded with a status of 503'),
    )
    const unexpectedErrors = session.consoleErrors.filter((line) => !expectedResourceErrors.includes(line))
    check(`${prefix}/console-errors`, [], unexpectedErrors)
    check(`${prefix}/console-503-count`, 2, expectedResourceErrors.length)
  })
}

// ------------------------------------------------------------------ 主流程

function sha16(file) {
  if (!fs.existsSync(file)) return null
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 16)
}

function fingerprint() {
  const files = [
    'packages/dsh-harness/dist/client.ArchifyPage.js',
    'packages/dsh-harness/dist/client.src.js',
    'packages/dsh-harness/dist/client.js',
    'modules/archify/src/client/page.tsx',
    'modules/archify/src/client/components.tsx',
    'modules/archify/src/client/styles.ts',
    'modules/archify/src/client/preview-theme.ts',
    'modules/archify/skills/archify/assets/template.html',
  ]
  return Object.fromEntries(
    files.map((file) => [file, { sha16: sha16(path.join(HERE, '../../../../..', file)), bytes: fs.existsSync(path.join(HERE, '../../../../..', file)) ? fs.statSync(path.join(HERE, '../../../../..', file)).size : null }]),
  )
}

const t0 = Date.now()
for (const designId of DESIGNS) {
  for (const mode of MODES) {
    console.log(`\n=== ${designId} / ${mode}`)
    await runSession(designId, mode)
  }
}

const passed = checks.filter((item) => item.pass).length
const failed = checks.filter((item) => !item.pass).length
note(
  '共享层既有不一致（非本次迁移引入）：kit 的 `.ds-dialog` 圆角取 `--r-lg`，而 `libs/ui/design/ui-spec.json` 的 dialog 配方写 `--r-md`；证据里按 kit 实际值断言，未改共享层。',
)
let gitHead = null
try {
  gitHead = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: HERE, encoding: 'utf8' }).trim()
} catch {
  gitHead = null
}
const result = {
  stage: 'DSG6/migrate-archify',
  startedAt,
  durationMs: Date.now() - t0,
  designs: DESIGNS,
  modes: MODES,
  passed,
  failed,
  checks,
  screenshots,
  notes,
  env: {
    baseUrl: 'http://127.0.0.1:3080',
    node: process.version,
    gitHead,
    fingerprint: fingerprint(),
    designData: buildFingerprint(),
  },
}
fs.writeFileSync(path.join(HERE, 'result.json'), `${JSON.stringify(result, null, 2)}\n`)
console.log(`\n${passed} passed, ${failed} failed; ${screenshots.length} screenshots → ${path.relative(process.cwd(), path.join(HERE, 'result.json'))}`)
if (failed > 0) process.exitCode = 1
