// modules/shell/test/shell.design-page.test.mjs —— 设计系统页的纯模块与生成器契约（不启动 DSH、不碰 DOM）。
// 覆盖：
//   - 生成物（usage/catalog）的写入 / 检查 / 过期退出码 / 确定性，以及「设计系统页自己不再是旧皮肤」；
//   - 资料库客户端（可注入 fetch）的路径、方法、响应包封与失败收敛（401/403/404/409/400/5xx/超时/网络/坏包封）；
//   - 预览沙箱拼装（CSP 在 head 最前、显示层变量、未审只给源码、sandbox 恒为 allow-scripts）；
//   - 纯状态辅助（过期判定、分页、409 版本对齐、脏检查、标签 → 生产组件推断）。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  buildDesignInput,
  createLibraryClient,
  parseListInput,
} from '../src/client/design/api.ts'
import {
  COMPONENT_SECTIONS,
  CONTRACT_PAGE_SIZE,
  DEFAULT_COMPONENT_SECTION,
  DEFAULT_VIEW,
  LIBRARY_PAGE_SIZE,
  LIBRARY_PREFIX,
  PREVIEW_SANDBOX_ALLOW,
  PREVIEW_IFRAME_TITLE,
  USAGE_STALE_AFTER_MS,
  VIEWS,
} from '../src/client/design/constants.ts'
import {
  FALLBACK_PREVIEW_CSP,
  buildPreviewFrame,
  displayVarsCss,
  injectIntoHead,
  previewHeadTags,
} from '../src/client/design/sandbox.ts'
import { createPreviewStore, previewKey } from '../src/client/design/preview-store.ts'
import {
  alignRevision,
  clampOffset,
  currentRevisionFromMessage,
  formatGeneratedAt,
  formatTimestamp,
  inferContracts,
  isDirty,
  pageCount,
  pageOfOffset,
  pageOffset,
  usageFreshness,
} from '../src/client/design/state.ts'
import {
  ACTIVE_DESIGN,
  CONTRACTS,
  CONTRACT_TOTALS,
  DESIGNS,
  KIT_GAPS,
  MAINTAIN_FLOW,
  ROLE_TOKENS,
  SCALE_GROUPS,
  SPEC_RULES,
  designName,
  designRoleVars,
  designTokenVars,
  displayTokenNames,
  designById,
} from '../src/client/design/tokens.ts'
import { DESIGN_PAGE_CSS } from '../src/client/design/styles.ts'
import { USAGE, USAGE_GENERATED_AT, USAGE_CHECK_COMMAND } from '../src/client/generated/usage.ts'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const MODULE_DIR = path.join(HERE, '..')
const ROOT_DIR = path.resolve(MODULE_DIR, '..', '..')
const INVENTORY = path.join(ROOT_DIR, 'tools/design/system/inventory.mjs')

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsg-inventory-'))
after(() => {
  fs.rmSync(tempDir, { recursive: true, force: true })
})

function runInventory(args) {
  const result = spawnSync(process.execPath, [INVENTORY, ...args], {
    cwd: ROOT_DIR,
    encoding: 'utf8',
    timeout: 60_000,
  })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

// ---------------------------------------------------------------------------
// 生成物（usage / catalog）与生成器
// ---------------------------------------------------------------------------

test('生成物：16 页、设计系统页使用共享组件，51 项契约 43 ready + 8 planned', () => {
  assert.equal(USAGE.totals.pages, 16, '16 个模块页')
  assert.equal(USAGE.pages.find((entry) => entry.key === 'notification-center')?.marker, 'shell:notification-center')
  assert.equal(USAGE.pages.find((entry) => entry.key === 'gitnexus-watch')?.marker, 'shell:gitnexus-watch')
  const page = USAGE.pages.find((entry) => entry.key === 'design-system')
  assert.ok(page, 'usage 里有设计系统页')
  assert.equal(page.marker, 'shell:design-system')
  assert.ok(page.sharedComponentCount >= 10, `共享组件引用数应 ≥ 10（实得 ${page.sharedComponentCount}）`)
  for (const name of ['Tabs', 'Table', 'Button', 'Dialog', 'SegmentedControl', 'StatusAlert', 'Select']) {
    assert.ok(
      page.sharedComponents.some((item) => item.name === name),
      `设计系统页用了 @dsh-harness/ui-react 的 ${name}`,
    )
  }
  assert.equal(page.customControlCount, 0, '不手写原生控件 / 自造类名')
  assert.equal(page.legacySignalCount, 0, '不再有旧皮肤线索（gallery / ui-theme / 宿主 token / localStorage）')
  assert.deepEqual(page.migration, [], '设计系统页的迁移清单已清空')
  assert.ok(page.styleInjectionCount >= 1, '页面仍注入自己的布局 CSS（styleInjections 单独统计）')
  assert.ok(page.files.some((file) => file.endsWith('generated/usage.ts')), '文件清单保留生成物（页面运行时 import 它）')
  assert.equal(USAGE_CHECK_COMMAND, 'node tools/design/system/inventory.mjs --check')
  assert.ok(Number.isFinite(Date.parse(USAGE_GENERATED_AT)), 'generatedAt 可解析')

  assert.equal(CONTRACTS.length, 51, '51 项生产组件契约')
  assert.deepEqual(CONTRACT_TOTALS, { total: 51, ready: 43, planned: 8 }, '43 ready + 8 planned')
  assert.equal(new Set(CONTRACTS.map((item) => item.name)).size, 51, '契约名唯一')
  assert.equal(KIT_GAPS.length, 15, '15 条 kit 缺口')
  assert.equal(MAINTAIN_FLOW.length, 4, '维护流程 4 步')
  assert.equal(SPEC_RULES.length, 15, '15 条规则（9 程序检查 + 6 模型规则）')
  assert.equal(ACTIVE_DESIGN, 'stone', '默认设计是暖石墨')
  assert.deepEqual(DESIGNS.map((design) => design.id), ['mist', 'paper', 'stone'])
  assert.deepEqual(DESIGNS.map((design) => design.name), ['冷雾', '纸本', '暖石墨'])
  assert.equal(designName('paper'), '纸本')
  assert.equal(designName('missing'), 'missing', '未知设计 id 回落为 id')
  assert.ok(designById('paper'), '按 id 取设计')

  for (const id of ['mist', 'paper', 'stone']) {
    for (const mode of ['light', 'dark']) {
      const vars = designTokenVars(id, mode)
      assert.ok(Object.keys(vars).length >= 158, `${id}/${mode} 至少 158 个自定义属性`)
      assert.match(vars['--bg'], /^#|^rgb|^hsl|^oklch/, `${id}/${mode} 的 --bg 是颜色`)
    }
  }
  assert.notEqual(designTokenVars('stone', 'light')['--bg'], designTokenVars('paper', 'light')['--bg'], '不同设计底色不同')
  assert.notEqual(designTokenVars('stone', 'light')['--bg'], designTokenVars('stone', 'dark')['--bg'], '浅/深底色不同')
  assert.equal(ROLE_TOKENS.length, 21, '21 个角色 token')
  const roleVars = designRoleVars('paper', 'light')
  assert.equal(Object.keys(roleVars).length, ROLE_TOKENS.length, '角色变量齐全')
  assert.ok(SCALE_GROUPS.map((group) => group.key).join(',') === 'fs,radius,space,ctl', '四组刻度')
  const roleAndScaleNames = displayTokenNames()
  assert.equal(roleAndScaleNames.length, ROLE_TOKENS.length + SCALE_GROUPS.reduce((sum, group) => sum + group.steps.length, 0), '展示 token 名 = 角色 + 全部刻度步骤')
  assert.equal(new Set(roleAndScaleNames).size, roleAndScaleNames.length, '展示 token 名不重复')
  assert.equal(roleAndScaleNames.includes('--bg'), true)
  assert.equal(roleAndScaleNames.includes('--interactive-text'), true)
  assert.equal(roleAndScaleNames.includes('--fs-md'), true)
  assert.equal(DEFAULT_VIEW, 'theme', '默认视图是主题')
  assert.deepEqual(VIEWS.map((view) => view.id), ['theme', 'components', 'library'], '三个顶层标签（顺序 = 标签栏顺序）')
  assert.deepEqual(VIEWS.map((view) => view.label), ['主题', '组件与规范', '设计库'], '顶层标签文案')
  assert.equal(new Set(VIEWS.map((view) => view.label)).size, 3, '视图标签唯一')
  // 「组件与规范」内的二级目录：三个子段常驻挂载、hidden 切换（默认组件浏览）。
  assert.deepEqual(
    COMPONENT_SECTIONS.map((section) => section.id),
    ['browse', 'rules', 'usage'],
    '组件与规范内二级目录（顺序 = 左目录顺序）',
  )
  assert.equal(DEFAULT_COMPONENT_SECTION, 'browse', '默认停在组件浏览')
  assert.deepEqual(
    COMPONENT_SECTIONS.map((section) => section.label),
    ['组件浏览', '基础规范', '页面检查'],
    '二级目录文案',
  )
  assert.equal(CONTRACT_PAGE_SIZE > 0, true, '契约目录分页每页条数为正')
  assert.match(DESIGN_PAGE_CSS, /\.dsg-root/, '页面外壳 CSS 作用域在 .dsg-root')
  assert.match(DESIGN_PAGE_CSS, /\[hidden\]/, '视图切换用 hidden 时页面 CSS 要处理它')
})

test('生成器：写入 → 检查通过；篡改 digest 或正文（摘要不变）→ 退出 1；合法 metadata 差异 → 绿；缺文件 → 退出 1；两次输出确定', () => {
  const usageA = path.join(tempDir, 'a/usage.ts')
  const catalogA = path.join(tempDir, 'a/catalog.ts')
  const write = runInventory(['--write-usage', usageA, '--write-catalog', catalogA])
  assert.equal(write.status, 0, `写入应成功：\n${write.stderr}`)
  assert.ok(fs.existsSync(usageA) && fs.existsSync(catalogA), '写出两个生成物')

  const check = runInventory(['--check-usage', usageA, '--check-catalog', catalogA])
  assert.equal(check.status, 0, `刚写完检查应通过：\n${check.stdout}\n${check.stderr}`)
  const checked = JSON.parse(check.stdout)
  assert.equal(checked.ok, true)
  assert.deepEqual(checked.results.map((item) => item.action), ['check', 'check'])

  // 确定性：只差 generatedAt（digest 对除 generatedAt/gitHead 外的数据取 sha256）。
  const usageB = path.join(tempDir, 'b/usage.ts')
  const catalogB = path.join(tempDir, 'b/catalog.ts')
  const writeB = runInventory(['--write-usage', usageB, '--write-catalog', catalogB])
  assert.equal(writeB.status, 0, writeB.stderr)
  const stripVolatile = (text) =>
    text
      .replace(/^\/\/ generatedAt: .*$/m, '')
      .replace(/^\/\/ gitHead: .*$/m, '')
      .replace(/^export const (?:USAGE|CATALOG)_GENERATED_AT = .*$/m, '')
      .replace(/^export const (?:USAGE|CATALOG)_GIT_HEAD = .*$/m, '')
  assert.equal(stripVolatile(fs.readFileSync(usageA, 'utf8')), stripVolatile(fs.readFileSync(usageB, 'utf8')))
  assert.equal(stripVolatile(fs.readFileSync(catalogA, 'utf8')), stripVolatile(fs.readFileSync(catalogB, 'utf8')))

  // 合法 metadata 差异（generatedAt/gitHead 注释与导出常量行不同，digest 行不变）→ 仍通过。
  const originalUsage = fs.readFileSync(usageA, 'utf8')
  const originalCatalog = fs.readFileSync(catalogA, 'utf8')
  const rewriteMetadata = (text, kind) =>
    text
      .replace(/^\/\/ generatedAt: .*$/m, '// generatedAt: 2099-01-02T03:04:05.000Z')
      .replace(/^\/\/ gitHead: .*$/m, '// gitHead: deadbee')
      .replace(new RegExp(`^export const ${kind}_GENERATED_AT = .*$`, 'm'), `export const ${kind}_GENERATED_AT = "2099-01-02T03:04:05.000Z"`)
      .replace(new RegExp(`^export const ${kind}_GIT_HEAD = .*$`, 'm'), `export const ${kind}_GIT_HEAD = "deadbee"`)
  fs.writeFileSync(usageA, rewriteMetadata(originalUsage, 'USAGE'))
  fs.writeFileSync(catalogA, rewriteMetadata(originalCatalog, 'CATALOG'))
  assert.notEqual(fs.readFileSync(usageA, 'utf8'), originalUsage, 'usage metadata 确实被改过')
  const metaGreen = runInventory(['--check-usage', usageA, '--check-catalog', catalogA])
  assert.equal(metaGreen.status, 0, `仅 metadata 不同应检查通过：\n${metaGreen.stdout}\n${metaGreen.stderr}`)
  assert.equal(JSON.parse(metaGreen.stdout).ok, true)

  // 篡改 digest：检查必须失败并报出 expected/actual；文件还在（missing:false）。
  fs.writeFileSync(usageA, originalUsage.replace(/^\/\/ digest: [0-9a-f]{64}/m, `// digest: ${'0'.repeat(64)}`))
  const stale = runInventory(['--check-usage', usageA, '--check-catalog', catalogA])
  assert.equal(stale.status, 1, 'digest 不匹配应退出 1')
  const staleResult = JSON.parse(stale.stdout)
  assert.equal(staleResult.ok, false)
  const usageCheck = staleResult.results.find((item) => item.kind === 'usage')
  assert.equal(usageCheck.ok, false)
  assert.equal(usageCheck.missing, false)
  assert.notEqual(usageCheck.expected, usageCheck.actual)
  assert.match(stale.stderr, /生成物已过期/, 'stderr 给出重新生成命令')
  assert.equal(staleResult.results.find((item) => item.kind === 'catalog').ok, true, 'catalog 仍通过')

  // 手改正文但保留 digest 注释：usage 与 catalog 都必须判过期（退出 1），不能假绿。
  const bodyEdits = [
    {
      kind: 'usage',
      file: usageA,
      original: originalUsage,
      tampered: originalUsage.replace('  "pages": [', '  "handEdited": true,\n  "pages": ['),
    },
    {
      kind: 'catalog',
      file: catalogA,
      original: originalCatalog,
      tampered: originalCatalog.replace('export const CATALOG_SCHEMA_VERSION = 1', 'export const CATALOG_SCHEMA_VERSION = 99'),
    },
  ]
  for (const item of bodyEdits) {
    assert.notEqual(item.tampered, item.original, `${item.kind} 正文替换命中`)
    fs.writeFileSync(usageA, originalUsage)
    fs.writeFileSync(catalogA, originalCatalog)
    fs.writeFileSync(item.file, item.tampered)
    const bodyStale = runInventory(['--check-usage', usageA, '--check-catalog', catalogA])
    assert.equal(bodyStale.status, 1, `${item.kind} 正文被手改（digest 不变）应退出 1`)
    const bodyResult = JSON.parse(bodyStale.stdout)
    assert.equal(bodyResult.ok, false)
    const failed = bodyResult.results.find((entry) => entry.kind === item.kind)
    assert.equal(failed.ok, false)
    assert.equal(failed.missing, false, '文件存在，不是 missing')
    assert.equal(failed.expected, failed.actual, 'digest 注释与重算摘要相同，靠正文比较抓住篡改')
    assert.equal(bodyResult.results.find((entry) => entry.kind !== item.kind).ok, true, '另一份未改生成物仍通过')
  }

  // 非 metadata 的普通注释行改动也属于正文差异，不能豁免。
  fs.writeFileSync(usageA, originalUsage.replace(/^export const USAGE = /m, '// 手改注释\nexport const USAGE = '))
  const extraLine = runInventory(['--check-usage', usageA, '--check-catalog', catalogA])
  assert.equal(extraLine.status, 1, '新增普通注释行属于正文差异，应判过期')
  fs.writeFileSync(usageA, originalUsage.replace(/^export const USAGE_GIT_HEAD = .*$/m, '$& // 非生成信息'))
  const extraMetadata = runInventory(['--check-usage', usageA, '--check-catalog', catalogA])
  assert.equal(extraMetadata.status, 1, '只忽略合法元数据，不忽略同行的其他内容')
  fs.writeFileSync(usageA, originalUsage)
  fs.writeFileSync(catalogA, originalCatalog)

  // 缺文件：退出 1 且 missing:true。
  fs.rmSync(catalogA)
  const missing = runInventory(['--check-usage', usageA, '--check-catalog', catalogA])
  assert.equal(missing.status, 1, '缺文件应退出 1')
  const missingResult = JSON.parse(missing.stdout)
  const catalogCheck = missingResult.results.find((item) => item.kind === 'catalog')
  assert.equal(catalogCheck.ok, false)
  assert.equal(catalogCheck.missing, true)
  assert.equal(missingResult.results.find((item) => item.kind === 'usage').ok, true)

  // 仓内当前产物是否过期不在此缓存测试里断言（由独立无缓存门禁负责）。
})

// ---------------------------------------------------------------------------
// 资料库客户端（api.ts）
// ---------------------------------------------------------------------------

function jsonResponse(body, status = 200, contentType = 'application/json') {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': contentType },
  })
}

function clientWith(handler, options = {}) {
  const calls = []
  const fetchImpl = async (input, init) => {
    calls.push({ url: String(input), init: init ?? {} })
    return handler(String(input), init ?? {})
  }
  const client = createLibraryClient({
    fetchImpl,
    prefix: '/api/harness/design-library',
    timeoutMs: options.timeoutMs ?? 200,
  })
  return { client, calls }
}

const sampleView = { id: 'mine', name: '我的设计', tags: ['按钮'], aliases: [], summary: '', usage: '', caution: '', hint: '', inspiration: '', related: [], createdAt: 1, updatedAt: 2, origin: 'user', source: 'user', reviewStatus: 'unreviewed', edited: false, revision: 3 }

test('客户端：路径与方法（list/get/preview/guide/create/update/delete）与 JSON 包封剥离', async () => {
  const { client, calls } = clientWith((url) => {
    if (url.includes('/list')) {
      return jsonResponse({ ok: true, value: { designs: [sampleView], total: 1, libraryTotal: 974, offset: 0, limit: 24, mode: 'all', tags: [{ tag: '按钮', count: 3 }] } })
    }
    if (url.includes('/get')) return jsonResponse({ ok: true, value: { design: sampleView, prompt: '提示词', related: [] } })
    if (url.includes('/preview')) {
      return jsonResponse({ ok: true, value: { id: 'mine', name: '我的设计', revision: 3, origin: 'user', source: 'user', reviewStatus: 'unreviewed', executable: false, mode: 'source', html: null, sourceText: '<div>源码</div>', sandbox: null, csp: null, bytes: 12, signals: { hasScript: false, hasForm: false, hasIframe: false, hasInlineHandler: false, hasJavascriptUrl: false, externalUrls: [] } } })
    }
    if (url.includes('/guide')) return jsonResponse({ ok: true, value: { text: '指南正文', available: true } })
    if (url.includes('/create')) return jsonResponse({ ok: true, value: { design: sampleView, revision: 1 } })
    if (url.includes('/update')) return jsonResponse({ ok: true, value: { design: sampleView, revision: 4 } })
    if (url.includes('/delete')) return jsonResponse({ ok: true, value: { deleted: [{ id: 'mine', name: '我的设计', revision: 4 }], missing: [], conflicts: [] } })
    return jsonResponse({ ok: false, error: { code: 'not-found', message: 'nope' } }, 404)
  })

  const list = await client.list({ q: ' 卡片 ', tag: '按钮', offset: 24, limit: 24 })
  assert.equal(list.ok, true)
  assert.equal(list.value.total, 1)
  assert.equal(list.value.libraryTotal, 974)
  assert.equal('ok' in list.value, false, 'ok 包封不进入 value')
  assert.equal(calls.at(-1).url, '/api/harness/design-library/list?q=%E5%8D%A1%E7%89%87&tag=%E6%8C%89%E9%92%AE&offset=24&limit=24')
  assert.equal(calls.at(-1).init.method, 'GET')
  assert.equal(calls.at(-1).init.credentials, 'same-origin')
  assert.equal(calls.at(-1).init.headers.accept, 'application/json')
  assert.ok(calls.at(-1).init.signal instanceof AbortSignal, '请求带超时信号')

  const listDefault = await client.list()
  assert.equal(calls.at(-1).url, '/api/harness/design-library/list?offset=0', '默认不传 q/tag/limit')

  const detail = await client.get('paper')
  assert.equal(detail.ok, true)
  assert.equal(calls.at(-1).url, '/api/harness/design-library/get?id=paper')
  assert.equal(detail.value.prompt, '提示词')

  const preview = await client.preview('mine')
  assert.equal(preview.ok, true)
  assert.equal(calls.at(-1).url, '/api/harness/design-library/preview?id=mine')
  assert.equal(preview.value.executable, false)

  const guide = await client.guide()
  assert.equal(guide.ok, true)
  assert.equal(calls.at(-1).url, '/api/harness/design-library/guide')

  const input = buildDesignInput({
    id: ' mine ',
    name: ' 我的设计 ',
    tags: '按钮，弹窗',
    aliases: '',
    related: 'paper',
    summary: '',
    usage: '',
    caution: '',
    hint: '',
    inspiration: '',
    prompt: '提示词',
    demoHtml: '<div>demo</div>',
    includeId: true,
  })
  const created = await client.create(input)
  assert.equal(created.ok, true)
  assert.equal(calls.at(-1).url, '/api/harness/design-library/create')
  assert.equal(calls.at(-1).init.method, 'POST')
  assert.equal(calls.at(-1).init.headers['content-type'], 'application/json')
  const createdBody = JSON.parse(calls.at(-1).init.body)
  assert.equal(createdBody.id, 'mine')
  assert.equal(createdBody.name, '我的设计')
  assert.deepEqual(createdBody.tags, ['按钮', '弹窗'])
  assert.deepEqual(createdBody.related, ['paper'])
  assert.equal(createdBody.aliases.length, 0)

  const updateInput = buildDesignInput({
    id: '',
    name: '我的设计',
    tags: '按钮，弹窗',
    aliases: '',
    related: 'paper',
    summary: '',
    usage: '',
    caution: '',
    hint: '',
    inspiration: '',
    prompt: '提示词',
    demoHtml: '<div>demo</div>',
    includeId: false,
  })
  assert.equal('id' in updateInput, false, '更新表单不带 id')
  const updated = await client.update('mine', 3, updateInput)
  assert.equal(updated.ok, true)
  assert.equal(calls.at(-1).url, '/api/harness/design-library/update')
  const updateBody = JSON.parse(calls.at(-1).init.body)
  assert.equal(updateBody.id, 'mine', '更新请求由客户端补上路径目标 id')
  assert.equal(updateBody.expectedRevision, 3)

  const removed = await client.remove('mine', 4)
  assert.equal(removed.ok, true)
  assert.equal(calls.at(-1).url, '/api/harness/design-library/delete')
  assert.deepEqual(JSON.parse(calls.at(-1).init.body), { id: 'mine', expectedRevision: 4 })
  assert.equal(removed.value.deleted[0].id, 'mine')
})

test('客户端：失败收敛（401/403/404/409 细分/400/503/非包封/坏 JSON/网络/超时）', async () => {
  const cases = [
    { status: 401, body: 'unauthorized', contentType: 'text/plain', code: 'unauthorized', retryable: false, serverCode: 'unauthorized' },
    { status: 403, body: 'forbidden', contentType: 'text/plain', code: 'forbidden', retryable: false },
    { status: 404, body: { ok: false, error: { code: 'not-found', message: '这条设计不存在' } }, code: 'not-found', retryable: false, serverCode: 'not-found' },
    { status: 409, body: { ok: false, error: { code: 'revision-conflict', message: '保存失败：当前是 5，不是 2' } }, code: 'revision-conflict', retryable: false, serverCode: 'revision-conflict', message: /当前是 5/ },
    { status: 409, body: { ok: false, error: { code: 'id-exists', message: 'id 已存在' } }, code: 'id-exists', retryable: false },
    { status: 409, body: { ok: false, error: { code: 'duplicate-name', message: '同名' } }, code: 'duplicate-name', retryable: false },
    { status: 409, body: { ok: false, error: { code: 'something-else', message: '冲突' } }, code: 'revision-conflict', retryable: false },
    { status: 400, body: { ok: false, error: { code: 'invalid', message: 'name 不能为空' } }, code: 'invalid', retryable: false },
    { status: 503, body: 'service unavailable', contentType: 'text/plain', code: 'service-unavailable', retryable: true },
    { status: 500, body: { ok: false, error: { code: 'internal', message: '内部错误' } }, code: 'service-unavailable', retryable: true },
    { status: 418, body: 'teapot', contentType: 'text/plain', code: 'http-error', retryable: false },
  ]
  for (const item of cases) {
    const { client } = clientWith(() => jsonResponse(item.body, item.status, item.contentType ?? 'application/json'))
    const result = await client.get('mine')
    assert.equal(result.ok, false, `${item.status} 应失败`)
    assert.equal(result.error.code, item.code, `${item.status} → ${item.code}`)
    assert.equal(result.error.status, item.status)
    assert.equal(result.error.retryable, item.retryable, `${item.status} retryable`)
    assert.ok(result.error.message.length > 0, '错误有可读文案')
    if (item.serverCode !== undefined) assert.equal(result.error.serverCode, item.serverCode)
    if (item.message !== undefined) assert.match(result.error.message, item.message)
  }

  // 200 但包封 { ok:false } → 按错误处理（不吞）。
  {
    const { client } = clientWith(() => jsonResponse({ ok: false, error: { code: 'revision-conflict', message: '当前是 7' } }))
    const result = await client.create({ name: 'x', prompt: 'p', demoHtml: 'd' })
    assert.equal(result.ok, false)
    assert.equal(result.error.code, 'revision-conflict')
    assert.equal(result.error.status, 409, '200 包封里的 revision-conflict 按冲突状态映射')
    assert.equal(currentRevisionFromMessage(result.error.message), 7, '409 文案能读出版本号')
  }

  // 200 但不是对象 / 不是 JSON → bad-response。
  for (const body of ['<html>oops</html>', [1, 2, 3], 'null']) {
    const { client } = clientWith(() => jsonResponse(body, 200, 'text/plain'))
    const result = await client.list()
    assert.equal(result.ok, false)
    assert.equal(result.error.code, 'bad-response')
    assert.equal(result.error.retryable, true)
  }

  // 网络异常（fetch reject）→ network，可重试。
  {
    const client = createLibraryClient({
      fetchImpl: async () => {
        throw new TypeError('fetch failed')
      },
      timeoutMs: 200,
    })
    const result = await client.list()
    assert.equal(result.ok, false)
    assert.equal(result.error.code, 'network')
    assert.equal(result.error.retryable, true)
    assert.equal(result.error.status, 0)
  }

  // 超时：fetch 等 abort 后 reject（与真实 fetch 一致）→ timeout，可重试。
  {
    const client = createLibraryClient({
      fetchImpl: (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const error = new Error('aborted')
            error.name = 'AbortError'
            reject(error)
          })
        }),
      timeoutMs: 15,
    })
    const started = Date.now()
    const result = await client.list()
    assert.equal(result.ok, false)
    assert.equal(result.error.code, 'timeout')
    assert.equal(result.error.retryable, true)
    assert.ok(Date.now() - started < 2000, '超时很快返回，不挂住页面')
  }

  // 鉴权失败文案指向重新登录，不暴露原始包封。
  {
    const { client } = clientWith(() => jsonResponse('unauthorized', 401, 'text/plain'))
    const result = await client.list()
    assert.equal(result.ok, false)
    assert.match(result.error.message, /登录/)
    assert.equal(JSON.stringify(result).includes('unauthorized'), true)
  }
})

test('parseListInput / buildDesignInput：CSV 去重去空、可选字段与 id 只在新建带上', () => {
  assert.deepEqual(parseListInput(' 按钮 , 弹窗，按钮\n表单 ,, '), ['按钮', '弹窗', '表单'])
  assert.deepEqual(parseListInput(''), [])
  assert.deepEqual(parseListInput(' , ， '), [])

  const base = {
    id: '  my-card ',
    name: '  我的卡片  ',
    tags: ' 弹窗, 按钮 ',
    aliases: 'card, 卡片 ',
    related: 'paper,, stone',
    summary: '  摘要  ',
    usage: '',
    caution: '  ',
    hint: '提示',
    inspiration: '',
    prompt: '完整提示词',
    demoHtml: '<div>demo</div>',
    includeId: true,
  }
  const withId = buildDesignInput(base)
  assert.equal(withId.id, 'my-card')
  assert.equal(withId.name, '我的卡片')
  assert.deepEqual(withId.tags, ['弹窗', '按钮'])
  assert.deepEqual(withId.aliases, ['card', '卡片'])
  assert.deepEqual(withId.related, ['paper', 'stone'])
  assert.equal(withId.summary, '摘要')
  assert.equal(withId.usage, '', '空可选字段传空串')
  assert.equal(withId.caution, '', '空白可选字段传空串')
  assert.equal(withId.hint, '提示')
  assert.equal(withId.inspiration, '')
  assert.equal(withId.prompt, '完整提示词', 'prompt 原样保留（不 trim）')
  assert.equal(withId.demoHtml, '<div>demo</div>')

  const withoutId = buildDesignInput({ ...base, includeId: false })
  assert.equal('id' in withoutId, false, '更新不带 id')
  const blankId = buildDesignInput({ ...base, id: '   ', includeId: true })
  assert.equal('id' in blankId, false, '新建不填 id 时交给宿主生成（不带空 id）')
})

// ---------------------------------------------------------------------------
// 预览沙箱拼装（sandbox.ts）
// ---------------------------------------------------------------------------

const ROLE_VARS_FOR_TEST = { '--bg': '#f6f1e8', '--text': '#222222', '--accent': '#aa3300', '--border': '#ddccbb', '--bad': 'a;b' }
const EXEC_PREVIEW = {
  executable: true,
  html: '<!doctype html><html><head><title>x</title><style>:root{--ui-bg:#000}</style></head><body><button>hi</button></body></html>',
  sourceText: '源码应被忽略',
  sandbox: 'allow-scripts allow-same-origin',
  csp: "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'",
}

test('沙箱：可执行示例 → srcdoc 里 CSP 在 head 最前、配色变量映射、sandbox 恒为 allow-scripts（忽略宿主的 allow-same-origin）', () => {
  const spec = buildPreviewFrame(EXEC_PREVIEW, { roleVars: ROLE_VARS_FOR_TEST })
  assert.equal(spec.executable, true)
  assert.equal(spec.sandbox, 'allow-scripts', 'sandbox 用固定常量，不采信宿主响应')
  assert.equal(spec.sandbox, PREVIEW_SANDBOX_ALLOW)
  assert.equal(spec.sourceText, null, '可执行示例不再给源码文本')
  assert.equal(spec.title, PREVIEW_IFRAME_TITLE)
  assert.equal(spec.csp, EXEC_PREVIEW.csp)
  assert.equal(spec.srcdoc.includes('allow-same-origin'), false, 'srcdoc / 规格里不出现 allow-same-origin')

  const head = spec.srcdoc.indexOf('<head>')
  const meta = spec.srcdoc.indexOf('<meta http-equiv="Content-Security-Policy"')
  const themeStyle = spec.srcdoc.indexOf('<style data-dsh-preview-theme>')
  const exampleStyle = spec.srcdoc.indexOf('<style>:root{--ui-bg:#000}')
  assert.ok(head >= 0 && meta > head, 'CSP meta 注入在 <head> 打开之后')
  assert.ok(themeStyle > meta, '配色样式在 CSP 之后')
  assert.ok(exampleStyle > themeStyle, '配色样式在示例自身样式之前（靠更具体的 html:root 覆盖）')
  assert.match(spec.srcdoc, /<meta http-equiv="Content-Security-Policy" content="[^"]*default-src 'none'[^"]*">/)
  assert.match(spec.srcdoc, /<style data-dsh-preview-theme>html:root\{[^}]*--ui-bg:#f6f1e8[^}]*\}<\/style>/, '角色 token 映射到 --ui-* 显示层变量')
  assert.match(spec.srcdoc, /--ui-brand:#aa3300/, '--accent 映射到 --ui-brand')
  assert.equal(spec.srcdoc.includes('--bad:a;b'), false, '不安全/带分号的值被跳过（不破坏样式块）')
  assert.equal(spec.srcdoc.includes('--bad'), false)
  assert.ok(spec.srcdoc.includes('<button>hi</button>'), '示例 HTML 原样保留（不做正则消毒）')

  // 外部输入 html 里如果已经带 CSP，我们不信任任何现成 meta：始终在 head 最前注入自己的那一段。
  const withOwnMeta = buildPreviewFrame({
    executable: true,
    html: '<html><head><meta http-equiv="Content-Security-Policy" content="script-src *"><meta charset="utf-8"><title>t</title></head><body>x</body></html>',
    sourceText: null,
    sandbox: null,
    csp: FALLBACK_PREVIEW_CSP,
  })
  assert.ok(withOwnMeta.srcdoc.indexOf('<head><meta http-equiv="Content-Security-Policy"') === withOwnMeta.srcdoc.indexOf('<head>'), '第一条就是我们的 CSP')
  assert.match(withOwnMeta.srcdoc, /script-src \*/, '示例自带的 meta 留着（sandbox + 我们的 CSP 先解析）')
})

test('沙箱：未审 / 缺 html / 非 executable → 不生成 srcdoc，只给源码文本；CSP 兜底', () => {
  for (const preview of [
    { executable: false, html: '<div>危险</div>', sourceText: '<div>源码</div>', sandbox: 'allow-scripts', csp: 'script-src *' },
    { executable: true, html: null, sourceText: '<div>源码</div>', sandbox: null, csp: null },
    { executable: true, html: '', sourceText: '<div>源码</div>', sandbox: null, csp: null },
    { executable: 'true', html: '<div>x</div>', sourceText: '源码', sandbox: null, csp: null },
    null,
  ]) {
    const spec = buildPreviewFrame(preview ?? {})
    assert.equal(spec.executable, false, '只有 executable===true 且 html 非空才可执行')
    assert.equal(spec.srcdoc, null, '未审示例不生成 srcdoc')
    assert.equal(spec.sandbox, null, '未审示例不给 iframe sandbox')
    assert.equal(spec.csp, null)
    assert.equal(typeof spec.sourceText, 'string', '仍给源码文本（可能为空串）')
  }
  const noHtml = buildPreviewFrame({ executable: false, sourceText: undefined })
  assert.equal(noHtml.sourceText, '', 'sourceText 缺失时是空串')
  const noSource = buildPreviewFrame({ executable: false, sourceText: null, html: null })
  assert.equal(noSource.sourceText, '')

  // 缺 csp → 兜底只允许内联脚本/样式与 data/blob 资源，断开网络与导航。
  const fallback = buildPreviewFrame({ executable: true, html: '<html><body>x</body></html>' })
  assert.equal(fallback.csp, FALLBACK_PREVIEW_CSP)
  assert.match(fallback.srcdoc, /Content-Security-Policy/)
  assert.match(fallback.srcdoc, /connect-src 'none'/)
  assert.match(fallback.srcdoc, /form-action 'none'/)
  assert.match(fallback.srcdoc, /object-src 'none'/)
  assert.match(fallback.srcdoc, /base-uri 'none'/)
  assert.match(fallback.srcdoc, /frame-src 'none'/)

  const escaped = buildPreviewFrame({ executable: true, html: '<html><body>x</body></html>', csp: 'default-src none; img-src "data:"' })
  assert.match(escaped.srcdoc, /content="default-src none; img-src &quot;data:&quot;"/, 'CSP 属性值转义引号')
  assert.equal(escaped.srcdoc.includes('"><script'), false, '不因引号逃逸出 CSP meta')
})

test('沙箱：injectIntoHead 处理有/无 head、无 html 与 doctype；displayVarsCss 空输入', () => {
  assert.equal(injectIntoHead('<p>x</p>', '<meta>'), '<head><meta></head><p>x</p>', '没 html/head 时补 head')
  assert.equal(injectIntoHead('<!DOCTYPE html><p>x</p>', '<meta>'), '<!DOCTYPE html><head><meta></head><p>x</p>', 'doctype 之后补 head')
  assert.equal(injectIntoHead('<html lang="zh"><body>x</body></html>', '<meta>'), '<html lang="zh"><head><meta></head><body>x</body></html>', '有 html 没 head')
  assert.equal(injectIntoHead('<html><HEAD class="a"><body>x</body></html>', '<meta>'), '<html><HEAD class="a"><meta><body>x</body></html>', 'head 大小写/属性保留')
  assert.equal(injectIntoHead('<head><title>x</title></head>', ''), '<head><title>x</title></head>', '空注入不改原文')
  assert.equal(displayVarsCss(undefined), '')
  assert.equal(displayVarsCss({}), '')
  assert.equal(displayVarsCss({ '--bg': '   ' }), '')
  assert.equal(previewHeadTags('', {}), `<meta http-equiv="Content-Security-Policy" content="${FALLBACK_PREVIEW_CSP}">`, '空 csp 用兜底，且不生成空 style')
})

// ---------------------------------------------------------------------------
// 纯状态辅助（state.ts）
// ---------------------------------------------------------------------------

test('状态：生成物过期判定、时间格式、分页边界与 409 版本对齐', () => {
  const now = Date.parse('2026-12-26T12:00:00.000Z')
  const fresh = usageFreshness('2026-12-25T12:00:00.000Z', now)
  assert.equal(fresh.stale, false)
  assert.equal(fresh.ageMs, 24 * 60 * 60 * 1000)
  assert.equal(fresh.ageDays, 1)

  const edge = usageFreshness('2026-12-19T12:00:00.000Z', now)
  assert.equal(edge.stale, false, '刚好等于阈值不算过期')
  assert.equal(edge.ageDays, 7)

  const stale = usageFreshness('2026-12-18T11:59:59.000Z', now)
  assert.equal(stale.stale, true, '超过 7 天（USAGE_STALE_AFTER_MS）算过期')
  assert.equal(stale.ageDays, 8)
  assert.equal(USAGE_STALE_AFTER_MS, 7 * 24 * 60 * 60 * 1000)

  const future = usageFreshness('2026-12-27T12:00:00.000Z', now)
  assert.equal(future.stale, false, '时钟偏差导致的未来时间不算过期')
  assert.equal(future.ageMs, 0)
  assert.equal(future.ageDays, 0)

  const invalid = usageFreshness('not-a-date', now)
  assert.deepEqual(invalid, { stale: true, ageMs: null, ageDays: null }, '不可解析按过期处理')

  assert.equal(formatGeneratedAt('not-a-date'), 'not-a-date', '不可解析原样返回')
  const formatted = formatGeneratedAt('2026-12-26T12:34:00.000Z')
  assert.match(formatted, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
  const expected = formatTimestamp(Date.parse('2026-12-26T12:34:00.000Z'))
  assert.equal(formatted, expected)
  const local = new Date(Date.parse('2026-01-02T03:04:00.000Z'))
  const localText = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, '0')}-${String(local.getDate()).padStart(2, '0')} ${String(local.getHours()).padStart(2, '0')}:${String(local.getMinutes()).padStart(2, '0')}`
  assert.equal(formatTimestamp(Date.parse('2026-01-02T03:04:00.000Z')), localText, '固定 YYYY-MM-DD HH:mm（本地时区）')
  assert.equal(formatTimestamp(Number.NaN), formatTimestamp(0), '非法时间戳回落 epoch，不输出 NaN')

  assert.equal(LIBRARY_PAGE_SIZE, 24)
  assert.equal(pageCount(0), 1, '空列表也算 1 页')
  assert.equal(pageCount(24), 1)
  assert.equal(pageCount(25), 2)
  assert.equal(pageCount(974), 41)
  assert.equal(pageCount(10, 0), 1, 'limit<=0 回落 24')
  assert.equal(pageOffset(1), 0)
  assert.equal(pageOffset(3), 48)
  assert.equal(pageOffset(0), 0, '页号下限 1')
  assert.equal(pageOfOffset(0), 1)
  assert.equal(pageOfOffset(24), 2)
  assert.equal(pageOfOffset(-10), 1, '负 offset 也算第 1 页')
  assert.equal(clampOffset(100, 30), 24, '总数变小后回到最后一页起点')
  assert.equal(clampOffset(-5, 30), 0)
  assert.equal(clampOffset(48, 0), 0, '空列表 offset 归零')
  assert.equal(clampOffset(20, 30), 20, '范围内不变')

  assert.equal(alignRevision(2, 5), 5)
  assert.equal(alignRevision(2, 0), 0, '0 是合法版本')
  assert.equal(alignRevision(2, Number.NaN), 2, '非法新版本保持原值')
  assert.equal(alignRevision(2, -1), 2)

  assert.equal(currentRevisionFromMessage('保存失败：当前是 5，不是 2'), 5)
  assert.equal(currentRevisionFromMessage('当前是0'), 0)
  assert.equal(currentRevisionFromMessage('没有版本号'), null)
  assert.equal(currentRevisionFromMessage('当前是 很多'), null)

  assert.equal(isDirty({ a: '1', b: '2' }, { a: '1', b: '2' }), false)
  assert.equal(isDirty({ a: '1' }, { a: '2' }), true)
  assert.equal(isDirty({}, { a: 'x' }), true, '新增字段算脏')
  assert.equal(isDirty({ a: '1' }, {}), true, '删除字段算脏')
  assert.equal(isDirty({ a: '1' }, { a: '1', b: '' }), false, '新增空字段与缺失等价')
  assert.equal(isDirty({ a: '1' }, { a: '1', b: 'x' }), true, '新增有值字段算脏')
})

test('状态：标签 → 生产组件推断（ready / planned 分档、去重、未知标签跳过）', () => {
  const { ready, planned } = inferContracts(['按钮', '弹窗'])
  assert.deepEqual(ready, ['button', 'dialog', 'drawer', 'icon-button', 'popover', 'toggle-group'])
  assert.deepEqual(planned, ['command-palette', 'context-menu', 'hover-card'])
  assert.deepEqual([...ready].sort(), ready, '结果按字母序（排序稳定）')
  assert.equal(new Set([...ready, ...planned]).size, ready.length + planned.length, '去重')
  assert.equal(ready.includes('popover'), true, 'popover 在契约里是 ready')
  assert.equal(planned.includes('command-palette'), true, 'command-palette 是 planned')

  assert.deepEqual(inferContracts([]), { ready: [], planned: [] })
  assert.deepEqual(inferContracts(['不存在的标签']), { ready: [], planned: [] })
  assert.deepEqual(inferContracts(['媒体', '动画']), { ready: [], planned: [] }, '映射为空集的标签不硬凑')
  // 所有映射名都必须是真实契约（避免映射表写错名字，页面显示幽灵组件）。
  const contractNames = new Set(CONTRACTS.map((item) => item.name))
  const all = inferContracts(['按钮', '表单', '选择', '弹窗', '对话', '提示', '加载', '进度', '分页', '筛选', '导航', '切换', '展开', '遮罩', '搜索', '数据', '布局', '拖拽', '日期', '对话气泡', '目录'])
  for (const name of [...all.ready, ...all.planned]) assert.ok(contractNames.has(name), `映射到未知契约 ${name}`)
  assert.ok(all.ready.length > 0 && all.planned.length > 0, '全量标签能推出 ready 与 planned 两档')
})

// ---------------------------------------------------------------------------
// 预览懒加载队列（preview-store.ts）
// ---------------------------------------------------------------------------

test('预览队列：并发闸、id@revision 缓存、失败不缓存、priority 插队、invalidate 丢弃旧结果', async () => {
  const flush = async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve()
  }
  const calls = []
  const pending = []
  const client = {
    preview: (id) => new Promise((resolve) => {
      calls.push(id)
      pending.push({ id, resolve })
    }),
  }
  const okPreview = (id, revision) => ({
    ok: true,
    value: { id, revision, executable: true, html: '<p>x</p>', sourceText: null },
  })
  const store = createPreviewStore(client, { concurrency: 2 })
  assert.equal(previewKey('a', 3), 'a@3')

  for (const id of ['a', 'b', 'c', 'd']) store.request(id, 0)
  await flush()
  assert.deepEqual(calls, ['a', 'b'], '同时最多 2 个 /preview（并发闸）')
  assert.equal(store.getEntry('a', 0)?.status, 'loading')
  assert.equal(store.getEntry('c', 0), undefined, '排队中的条目还没建条目')

  // 解决 a → 队列补 c；缓存按 id@revision 命中，重复 request 不再发请求。
  pending.shift().resolve(okPreview('a', 0))
  await flush()
  assert.deepEqual(calls, ['a', 'b', 'c'])
  assert.equal(store.getEntry('a', 0)?.status, 'ok')
  assert.equal(store.getEntry('a', 1), undefined, '不同 revision 是不同缓存键')
  store.request('a', 0)
  await flush()
  assert.equal(calls.filter((id) => id === 'a').length, 1, '命中缓存不重复请求')

  // priority：详情弹窗的请求插到队首（d 还在排队）。
  store.request('p', 0, { priority: true })
  pending.shift().resolve(okPreview('b', 0))
  await flush()
  assert.equal(calls.at(-1), 'p', 'priority 请求插到队首')
  assert.equal(calls.includes('d'), false, '普通排队项 d 还没轮到')

  // 收尾：把所有在途请求解决，d 最后被发出。
  while (pending.length > 0) {
    pending.shift().resolve(okPreview('x', 0))
    await flush()
  }
  assert.equal(calls.includes('d'), true)

  // 失败：条目为 error，不自动重试；显式 retry 才重新请求。
  let failCalls = 0
  const failing = createPreviewStore(
    {
      preview: async () => {
        failCalls += 1
        return { ok: false, error: { code: 'service-unavailable', status: 503, message: 'preview unavailable', retryable: true } }
      },
    },
    { concurrency: 2 },
  )
  failing.request('e', 0)
  await flush()
  assert.equal(failing.getEntry('e', 0)?.status, 'error')
  assert.equal(failing.getEntry('e', 0)?.error?.message, 'preview unavailable')
  failing.request('e', 0)
  await flush()
  assert.equal(failCalls, 1, '失败条目不自动重试')
  failing.retry('e', 0)
  await flush()
  assert.equal(failCalls, 2, 'retry 才重新请求')

  // ensure：已 ok 直接返回；并发 ensure 共用一次请求。
  const ensured = await failing.ensure('e', 0)
  assert.equal(ensured.status, 'error')
  let ensureCalls = 0
  const slow = createPreviewStore(
    {
      preview: async (id) => {
        ensureCalls += 1
        return okPreview(id, 0)
      },
    },
    { concurrency: 2 },
  )
  const [first, second] = await Promise.all([slow.ensure('z', 0), slow.ensure('z', 0)])
  assert.equal(ensureCalls, 1, '并发 ensure 去重成一次请求')
  assert.equal(first.status, 'ok')
  assert.equal(second.status, 'ok')
  assert.equal((await slow.ensure('z', 0)).status, 'ok')
  assert.equal(ensureCalls, 1, '已 ok 的 ensure 不发请求')

  // invalidate：编辑 / 删除后旧条目清掉、在途结果丢弃、重新请求会再发一次。
  const stale = []
  const invalidating = createPreviewStore(
    {
      preview: (id) => new Promise((resolve) => {
        stale.push({ id, resolve })
      }),
    },
    { concurrency: 2 },
  )
  invalidating.request('m', 0)
  await flush()
  assert.equal(stale.length, 1)
  invalidating.invalidate('m')
  stale.shift().resolve(okPreview('m', 0))
  await flush()
  assert.equal(invalidating.getEntry('m', 0), undefined, 'invalidate 后旧结果被丢弃')
  invalidating.request('m', 0)
  await flush()
  assert.equal(stale.length, 1, 'invalidate 后重新请求')
  stale.shift().resolve(okPreview('m', 0))
  await flush()
  assert.equal(invalidating.getEntry('m', 0)?.status, 'ok')
})
