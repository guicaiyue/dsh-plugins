// 「插件更新」页的客户端自检（旧包 client-selfcheck.test.mjs 的 2 条行为的合包版）：
// 页面模块只用 react + 共享件、根挂设计系统作用域与 .ds-* kit；文案/视图/API 逐项行为；
// 并在 node:vm 里真跑构建产物（样式的注入/清理、定时与可见性刷新是运行时断言，不是源码 grep）。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { fetchState, requestUpdate } from '../src/client/api.ts'
import { AUTO_CHECK_MS, REFRESH_DEBOUNCE_MS, STYLE_ATTRIBUTE, UPDATER_CSS } from '../src/client/styles.ts'
import { createUpdaterTranslate } from '../src/client/translate.ts'
import {
  actionLabel,
  formatDate,
  formatTime,
  isReadyState,
  outcomeToStatus,
  packageDescription,
  packageTitle,
  sourceText,
  statusText,
  summarizePackages,
} from '../src/client/view.ts'
import {
  PACKAGE_COPY,
  STATUS_KEYS,
  SOURCE_KEYS,
  UPDATER_MESSAGES,
} from '../src/shared/messages.ts'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const clientDir = path.join(HERE, '..', 'src', 'client')
const read = (name) => readFile(path.join(clientDir, name), 'utf8')

const ENTRY = {
  dir: 'dsh-harness',
  name: 'dsh-harness',
  pack: 'dsh-harness',
}

function pkg(overrides = {}) {
  return {
    dir: ENTRY.dir,
    name: ENTRY.name,
    pack: ENTRY.pack,
    installed: true,
    installedVersion: '0.1.2',
    availability: 'profile',
    source: 'dsh-harness@0.1.2',
    sourceKind: 'npm',
    enabled: true,
    bundleError: null,
    status: 'update',
    action: 'update',
    latest: {
      version: '0.2.0',
      prerelease: false,
      tag: 'dsh-harness-v0.2.0',
      assetName: 'dsh-harness-0.2.0.tgz',
      assetUrl: 'https://example.test/dsh-harness-0.2.0.tgz',
      assetSize: 1,
      releaseUrl: null,
      releaseId: 1,
      publishedAt: '2026-12-23T00:00:00Z',
      updatedAt: null,
      versionedTag: true,
    },
    ...overrides,
  }
}

test('客户端模块：只用 react 与共享件，页面根挂 .dsh-ds 作用域与 .ds-* kit，无旧全局/硬编码颜色', async () => {
  const files = [
    'PluginUpdaterPage.tsx',
    'UpdaterItem.tsx',
    'api.ts',
    'styles.ts',
    'translate.ts',
    'view.ts',
  ]
  for (const file of files) {
    const source = await read(file)
    assert.equal(/from ['"]@deepseek-ai\//.test(source), false, `${file} 不许依赖 DSH 客户端包`)
    assert.equal(/require\(['"]@deepseek-ai\//.test(source), false, `${file} 不许 require DSH 包`)
    assert.equal(source.includes('--dsw-alias-'), false, `${file} 不许写旧宿主别名变量`)
    assert.equal(source.includes('dsh-pu-button'), false, `${file} 不许自造按钮组件类`)
    assert.equal(source.includes('findDOMNode'), false)
    assert.equal(source.includes('ReactDOM.render'), false)
  }

  const page = await read('PluginUpdaterPage.tsx')
  const item = await read('UpdaterItem.tsx')
  // 页面根：设计系统作用域 + 页面标记（模块测试按它找根）
  assert.match(page, /className="dsh-pu-cockpit dsh-ds"/)
  assert.match(page, /data-harness-page="distribution:plugin-updater"/)
  assert.match(page, /data-plugin-tab="plugin-updater"/)
  // 阶段 2 试点：按钮/状态徽标/卡片/空态/加载态/提示走共享组件库（@dsh-harness/ui-react），
  // 页面不再自己写 .ds-btn / .ds-card 皮肤；局部布局类仍是旧前缀。
  assert.match(page, /from '@dsh-harness\/ui-react'/)
  assert.match(page, /<Button/)
  assert.match(page, /<StatusAlert/)
  assert.match(page, /<EmptyState/)
  assert.match(page, /<Loading/)
  assert.match(item, /from '@dsh-harness\/ui-react'/)
  assert.match(item, /<Card className="dsh-pu-item">/)
  assert.match(item, /<Badge tone=/)
  assert.match(item, /<Button\s+variant="primary"/s)
  assert.match(item, /data-plugin-action=/)
  assert.match(item, /className="dsh-pu-row"/)
  // 页面不再自造按钮/徽标/卡片/提示皮肤（已删）
  for (const skin of ['dsh-pu-status', 'dsh-pu-notice', 'dsh-pu-empty', 'dsh-pu-loading']) {
    assert.equal(page.includes(skin), false, `页面组件不再用旧自造皮肤类 ${skin}`)
    assert.equal(UPDATER_CSS.includes(`.${skin}`), false, `styles.ts 不再保留重复皮肤 .${skin}`)
  }
  assert.equal(UPDATER_CSS.includes('.ds-btn'), false, '按钮皮肤由 kit/组件库提供')
  assert.equal(UPDATER_CSS.includes('.ds-card'), false, '卡片皮肤由 kit/组件库提供')
  // 样式走设计 token，不写死颜色
  assert.match(UPDATER_CSS, /\.dsh-pu\{/)
  assert.match(UPDATER_CSS, /var\(--sp-3\)/)
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(UPDATER_CSS), false, '样式里没有写死颜色')
  assert.equal(/rgba?\(/.test(UPDATER_CSS), false, '样式里没有 rgba 字面量')
  // 页面文案/状态说明走 translator，不在 JSX 里硬编码中文
  assert.match(page, /createUpdaterTranslate\(\)/)
  const pageCode = page.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  assert.equal(/[\u4e00-\u9fa5]/.test(pageCode), false, '页面组件正文不写死中文')
  // 宿主路由只走这两个冻结/新增路径（由 api.ts 拼）
  const api = await read('api.ts')
  assert.match(api, /STATE_PATH/)
  assert.match(api, /UPDATE_PATH/)
})

test('文案与 locale 键：旧键齐全、受管文案只写 dsh-harness、兄弟插件文案删除', () => {
  const legacyKeys = [
    'title',
    'lede',
    'refresh',
    'checking',
    'lastChecked',
    'never',
    'loadFailed',
    'retry',
    'staleWarning',
    'managerUnavailable',
    'installUnavailable',
    'installStart',
    'installDone',
    'installRestart',
    'installFailed',
    'installFailedGeneric',
    'empty',
    'updatesAvailable',
    'allCurrent',
    'noReleasesYet',
    'nothingInstalled',
    'installedAt',
    'notInstalled',
    'latestAt',
    'noRelease',
    'publishedAt',
    'actionUpdate',
    'actionInstall',
    'actionReinstall',
    'details',
    'localNote',
    'noReleaseNote',
    'statusUpdate',
    'statusCurrent',
    'statusNotInstalled',
    'statusLocal',
    'statusMissing',
    'statusAhead',
    'statusUnavailable',
    'statusUnknown',
    'sourceNpm',
    'sourceRelease',
    'sourceLocal',
    'sourceGit',
    'sourceBuiltin',
    'sourceUrl',
    'sourceUnknown',
    'repoUnknown',
  ]
  for (const key of legacyKeys) {
    assert.ok(UPDATER_MESSAGES[key], `locale key ${key} 必须保留`)
    assert.equal(typeof UPDATER_MESSAGES[key].zh, 'string')
    assert.equal(typeof UPDATER_MESSAGES[key].en, 'string')
  }
  // 新增本合包文案；删掉六个旧兄弟插件的 12 个标题/描述键
  assert.ok(UPDATER_MESSAGES.pkgHarness)
  assert.ok(UPDATER_MESSAGES.descHarness)
  assert.equal(legacyKeys.length, 48, '旧包保留的键应恰好 48 个')
  const removedKeys = [
    'pkgLeftpanel',
    'pkgContextDomains',
    'pkgArchify',
    'pkgHoron',
    'pkgCredentialsVaultwarden',
    'pkgCockpit',
    'descLeftpanel',
    'descContextDomains',
    'descArchify',
    'descHoron',
    'descCredentialsVaultwarden',
    'descCockpit',
  ]
  assert.equal(removedKeys.length, 12)
  for (const removed of removedKeys) {
    assert.equal(UPDATER_MESSAGES[removed], undefined, `${removed} 不该再出现`)
  }
  // 键集合钉死：恰好 48 个旧键 + 2 个新键 = 50，不多不少（旧包 60 = 48 保留 + 12 删除）
  assert.equal(legacyKeys.length + removedKeys.length, 60)
  assert.equal(Object.keys(UPDATER_MESSAGES).length, 50)
  assert.deepEqual(
    Object.keys(UPDATER_MESSAGES).sort(),
    [...legacyKeys, 'pkgHarness', 'descHarness'].sort(),
    '文案键集合 = 48 个旧键 + 2 个新键（不多不少）',
  )
  for (const [key, entry] of Object.entries(UPDATER_MESSAGES)) {
    assert.notEqual(entry.zh, '', `${key}.zh 不能为空`)
    assert.notEqual(entry.en, '', `${key}.en 不能为空`)
  }
  // 文案不再写「其它插件」，改成合包自更新
  for (const [key, entry] of Object.entries(UPDATER_MESSAGES)) {
    assert.equal(entry.zh.includes('其它插件'), false, `${key}.zh 不该再写「其它插件」`)
    assert.equal(entry.en.includes('other plugins'), false, `${key}.en 不该再写 other plugins`)
  }
  assert.match(UPDATER_MESSAGES.lede.zh, /dsh-harness/)
  assert.match(UPDATER_MESSAGES.lede.en, /dsh-harness/)
  // 受管包文案表只留本合包（兄弟插件不再有标题/描述映射）
  assert.ok(PACKAGE_COPY['dsh-harness'])
  assert.equal(PACKAGE_COPY['dsh-leftpanel'], undefined)
  assert.deepEqual(Object.keys(PACKAGE_COPY), ['dsh-harness'])
  assert.deepEqual(
    Object.keys(STATUS_KEYS).sort(),
    ['ahead', 'current', 'local', 'missing', 'not-installed', 'unavailable', 'unknown', 'update'],
  )
  assert.deepEqual(
    Object.keys(SOURCE_KEYS).sort(),
    ['built-in', 'git', 'local', 'npm', 'release', 'unknown', 'url'],
  )

  // 翻译器：中英按 locale 取词，占位符插值；未知 key 返回 key
  const zh = createUpdaterTranslate('zh')
  const en = createUpdaterTranslate('en')
  assert.equal(zh('title'), '插件更新')
  assert.equal(en('title'), 'Plugin updates')
  assert.equal(zh('installedAt', { version: '1.2.3' }), '已安装 1.2.3')
  assert.equal(en('installedAt', { version: '1.2.3' }), 'Installed 1.2.3')
  assert.equal(zh('no-such-key'), 'no-such-key')
})

test('视图逻辑：标题/状态/来源/动作/摘要/时间与安装状态映射', () => {
  const zh = createUpdaterTranslate('zh')
  const en = createUpdaterTranslate('en')
  const base = pkg()
  assert.equal(packageTitle(base, zh), 'DSH Harness 合包')
  assert.equal(packageTitle(base, en), 'DSH Harness bundle')
  assert.equal(packageTitle(pkg({ dir: 'unknown-pkg', name: 'unknown-pkg' }), zh), 'unknown-pkg')
  assert.equal(packageDescription(base, zh), UPDATER_MESSAGES.descHarness.zh)
  assert.equal(packageDescription(pkg({ dir: 'unknown-pkg' }), zh), '')

  assert.equal(statusText(pkg({ status: 'update' }), zh), '可更新')
  assert.equal(statusText(pkg({ status: 'current' }), zh), '已是最新')
  assert.equal(statusText(pkg({ status: 'not-installed' }), zh), '未安装')
  assert.equal(statusText(pkg({ status: 'local' }), zh), '本地安装')
  assert.equal(statusText(pkg({ status: 'missing' }), zh), '文件缺失')
  assert.equal(statusText(pkg({ status: 'ahead' }), zh), '高于 Release')
  assert.equal(statusText(pkg({ status: 'unavailable' }), zh), '尚未发布')
  assert.equal(statusText(pkg({ status: 'unknown' }), zh), '无法判断')
  assert.equal(statusText(pkg({ status: 'weird' }), zh), 'weird')

  assert.equal(sourceText(pkg({ sourceKind: 'npm' }), zh), '来源：npm')
  assert.equal(sourceText(pkg({ sourceKind: 'release' }), zh), '来源：GitHub Release')
  assert.equal(sourceText(pkg({ sourceKind: 'local' }), zh), '来源：本地路径')
  assert.equal(sourceText(pkg({ sourceKind: 'git' }), zh), '来源：Git')
  assert.equal(sourceText(pkg({ sourceKind: 'built-in' }), zh), '来源：宿主内置')
  assert.equal(sourceText(pkg({ sourceKind: 'url' }), zh), '来源：URL')
  assert.equal(sourceText(pkg({ sourceKind: 'unknown' }), zh), '来源：未知')
  assert.equal(sourceText(pkg({ sourceKind: 'mystery' }), zh), '来源：未知')

  assert.equal(actionLabel(pkg({ action: 'update' }), zh), '更新到 0.2.0')
  assert.equal(actionLabel(pkg({ action: 'install' }), zh), '安装 0.2.0')
  assert.equal(actionLabel(pkg({ status: 'missing' }), zh), '重新安装 0.2.0')
  assert.equal(actionLabel(pkg({ latest: null }), zh), '更新到 ')

  assert.equal(formatTime('2026-12-23T00:00:00Z') === '', false)
  assert.equal(formatTime('not-a-date'), '')
  assert.equal(formatTime(undefined), '')
  assert.equal(formatDate('not-a-date'), '')
  assert.equal(formatDate(20261223), '')

  const updatePkg = pkg()
  const currentPkg = pkg({ status: 'current', action: null, latest: pkg().latest })
  const unreleased = pkg({ status: 'unavailable', action: null, latest: null })
  const notInstalled = pkg({ installed: false, installedVersion: null, status: 'not-installed', action: 'install' })
  assert.equal(summarizePackages([], zh), UPDATER_MESSAGES.empty.zh)
  assert.equal(summarizePackages([updatePkg], zh), '1 项更新可用')
  assert.equal(summarizePackages([currentPkg], zh), '已安装的版本是最新版')
  assert.equal(summarizePackages([unreleased], zh), '尚无已发布的 Release')
  assert.equal(summarizePackages([notInstalled], zh), '受管的合包尚未安装')

  assert.equal(isReadyState(null), false)
  assert.equal(isReadyState({ packages: [] }), true)
  assert.equal(isReadyState({ packages: 'no' }), false)

  // 更新结果 → 页面提示（旧 CockpitUpdaterPage 的判定口径）
  assert.equal(outcomeToStatus(undefined, 'X', zh).phase, 'error')
  assert.deepEqual(outcomeToStatus({ status: 'failed', name: 'dsh-harness', error: 'boom' }, 'X', zh), {
    phase: 'error',
    title: 'X',
    version: 'dsh-harness',
    message: 'boom',
  })
  assert.equal(
    outcomeToStatus({ status: 'failed', name: 'dsh-harness' }, 'X', zh).message,
    UPDATER_MESSAGES.installFailedGeneric.zh,
  )
  assert.deepEqual(
    outcomeToStatus({ status: 'updated', name: 'dsh-harness', to: '0.2.0', result: { application: 'applied' } }, 'X', zh),
    { phase: 'done', title: 'X', version: '0.2.0' },
  )
  assert.equal(
    outcomeToStatus(
      { status: 'updated', name: 'dsh-harness', to: '0.2.0', result: { application: 'restart-required' } },
      'X',
      zh,
    ).phase,
    'restart',
  )
  assert.deepEqual(
    outcomeToStatus(
      { status: 'updated', name: 'dsh-harness', to: '0.2.0', result: { application: 'failed', error: { message: 'nope' } } },
      'X',
      zh,
    ),
    { phase: 'error', title: 'X', version: '0.2.0', message: 'nope' },
  )
  assert.equal(
    outcomeToStatus(
      { status: 'updated', name: 'dsh-harness', to: '0.2.0', result: { application: 'cancelled' } },
      'X',
      zh,
    ).phase,
    'error',
  )
  assert.deepEqual(
    outcomeToStatus({ status: 'up-to-date', name: 'dsh-harness', latestVersion: '0.2.0' }, 'X', zh),
    { phase: 'done', title: 'X', version: '0.2.0' },
  )
})

test('API 层：状态读取与更新请求的路径/方法/参数/错误消息', async () => {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    if (String(url).startsWith('/api/plugin-updater/update')) {
      return new Response(
        JSON.stringify({
          ok: true,
          value: {
            results: [
              { status: 'updated', name: 'dsh-harness', from: '0.1.2', to: '0.2.0', sourceUrl: 'u', result: { application: 'applied' } },
            ],
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    return new Response(
      JSON.stringify({ ok: true, value: { schemaVersion: 1, repo: 'guicaiyue/dsh-plugins', packages: [] } }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )
  }

  const state = await fetchState({ fetchImpl })
  assert.equal(state.repo, 'guicaiyue/dsh-plugins')
  assert.equal(calls[0].url, '/api/plugin-updater/state')
  assert.equal(calls[0].init.cache, 'no-store')
  assert.equal(calls[0].init.credentials, 'same-origin')
  assert.equal(calls[0].init.headers.accept, 'application/json')
  assert.equal(calls[0].init.method, undefined)

  await fetchState({ fetchImpl, refresh: true })
  assert.equal(calls[1].url, '/api/plugin-updater/state?refresh=1')

  const envelope = await requestUpdate({ fetchImpl, name: 'dsh-harness' })
  assert.equal(envelope.ok, true)
  assert.equal(envelope.results[0].status, 'updated')
  assert.equal(envelope.results[0].to, '0.2.0')
  const updateCall = calls[2]
  assert.equal(updateCall.url, '/api/plugin-updater/update')
  assert.equal(updateCall.init.method, 'POST')
  assert.equal(updateCall.init.headers['content-type'], 'application/json')
  assert.deepEqual(JSON.parse(updateCall.init.body), { name: 'dsh-harness' })

  await requestUpdate({ fetchImpl, name: 'dsh-harness', refresh: true, all: true })
  assert.deepEqual(JSON.parse(calls[3].init.body), { name: 'dsh-harness', all: true, refresh: true })

  // 错误消息：优先 payload.error.message，否则 HTTP status
  const errorFetch = async () =>
    new Response(JSON.stringify({ ok: false, error: { code: 'state-failed', message: 'backend down' } }), {
      status: 500,
      headers: { 'content-type': 'application/json' },
    })
  await assert.rejects(() => fetchState({ fetchImpl: errorFetch }), /backend down/)
  const plainErrorFetch = async () => new Response('nope', { status: 503 })
  await assert.rejects(() => fetchState({ fetchImpl: plainErrorFetch }), /HTTP 503/)
  await assert.rejects(
    () => requestUpdate({ fetchImpl: plainErrorFetch, name: 'dsh-harness' }),
    /HTTP 503/,
  )
  const oddFetch = async () => new Response(JSON.stringify({ ok: true }), { status: 200 })
  await assert.rejects(() => fetchState({ fetchImpl: oddFetch }), /HTTP 200/)
  await assert.rejects(
    () => requestUpdate({ fetchImpl: oddFetch, name: 'dsh-harness' }),
    /unexpected update response/,
  )
  const failedItemFetch = async () =>
    new Response(
      JSON.stringify({ ok: false, value: { results: [{ status: 'failed', name: 'dsh-harness', error: 'x' }] } }),
      { status: 200 },
    )
  const failedEnvelope = await requestUpdate({ fetchImpl: failedItemFetch, name: 'dsh-harness' })
  assert.equal(failedEnvelope.ok, false)
  assert.equal(failedEnvelope.results[0].status, 'failed')
})

test('页面刷新与会话清理：常量 + 更新后刷新契约（运行时行为见下面的 node:vm 测试）', async () => {
  assert.equal(AUTO_CHECK_MS, 5 * 60 * 1000)
  assert.equal(REFRESH_DEBOUNCE_MS, 250)
  assert.equal(STYLE_ATTRIBUTE, 'data-dsh-plugin-updater')
  assert.equal(createUpdaterTranslate('zh')('title'), '插件更新')
  assert.equal(createUpdaterTranslate('en')('title'), 'Plugin updates')
  const page = await read('PluginUpdaterPage.tsx')
  assert.match(page, /REFRESH_DEBOUNCE_MS/)
  assert.match(page, /requestUpdate\(\{ name: pkg\.name \}\)/)
  assert.match(page, /setStatus\(outcomeToStatus\(outcome, title, t\)\)/)
})

/** 在 node:vm 里跑真实构建产物（状态化迷你 React 渲染器，参考 modules/credentials/test/credentials.client-selfcheck.test.mjs）。 */
function loadPage({ fetchImpl } = {}) {
  const distFile = path.join(HERE, '..', '..', '..', 'packages/dsh-harness/dist/client.PluginUpdaterPage.js')
  assert.ok(
    fs.existsSync(distFile),
    '缺少 packages/dsh-harness/dist/client.PluginUpdaterPage.js；先跑 `pnpm -s nx run dsh-harness:build`',
  )
  const source = fs.readFileSync(distFile, 'utf8')
  const state = {
    styles: [],
    intervals: [],
    clearedIntervals: [],
    timeouts: [],
    listeners: new Map(),
    fetches: [],
  }
  let nextFetch = fetchImpl
  const document = {
    documentElement: { lang: 'zh-CN' },
    body: {},
    visibilityState: 'visible',
    head: {
      appendChild(node) {
        state.styles.push(node)
      },
    },
    createElement(tag) {
      return {
        tag,
        textContent: '',
        attributes: {},
        setAttribute(key, value) {
          this.attributes[key] = value
        },
        remove() {
          this.removed = true
        },
      }
    },
    addEventListener(type, listener) {
      state.listeners.set(type, listener)
    },
    removeEventListener(type) {
      state.listeners.delete(type)
    },
  }
  const windowStub = {
    __ModuleLoader__: { load(entry) { state.loaded = entry } },
    setInterval(fn, ms) {
      state.intervals.push({ fn, ms })
      return state.intervals.length
    },
    clearInterval(id) {
      state.clearedIntervals.push(id)
    },
    setTimeout(fn, ms) {
      state.timeouts.push({ fn, ms })
      return state.timeouts.length
    },
    clearTimeout() {},
  }
  const DEFAULT_STATE = {
    schemaVersion: 1,
    repo: 'guicaiyue/dsh-plugins',
    checkedAt: '2026-12-23T00:00:00Z',
    fetchedAt: '2026-12-23T00:00:00Z',
    fromCache: false,
    stale: false,
    rateLimitRemaining: 9,
    allowPrerelease: false,
    manager: { available: true, error: null },
    errors: [],
    packages: [],
  }
  // 有状态迷你 React：useState 的 setter 记下新值并在下一次 settle 重渲染。
  const instances = new Map()
  const pending = []
  let current = null
  const sameDeps = (a, b) =>
    Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, index) => Object.is(value, b[index]))
  const hookAt = (initial) => {
    const inst = current
    const index = inst.cursor
    inst.cursor += 1
    if (!(index in inst.hooks)) inst.hooks[index] = typeof initial === 'function' ? initial() : initial
    return { inst, index }
  }
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: Symbol('Fragment'),
    forwardRef: (render) => (props) => render(props, null),
    useState(initial) {
      const { inst, index } = hookAt(initial)
      const set = (next) => {
        const value = typeof next === 'function' ? next(inst.hooks[index]) : next
        inst.hooks[index] = value
      }
      return [inst.hooks[index], set]
    },
    useRef(initial) {
      const { inst, index } = hookAt(undefined)
      if (!(index in inst.hooks) || inst.hooks[index] === undefined) inst.hooks[index] = { current: initial }
      return inst.hooks[index]
    },
    useCallback(fn, deps) {
      const { inst, index } = hookAt(null)
      const prev = inst.hooks[index]
      if (prev && sameDeps(prev.deps, deps)) return prev.fn
      inst.hooks[index] = { fn, deps }
      return fn
    },
    useMemo(fn, deps) {
      const { inst, index } = hookAt(null)
      const prev = inst.hooks[index]
      if (prev && sameDeps(prev.deps, deps)) return prev.value
      const value = fn()
      inst.hooks[index] = { value, deps }
      return value
    },
    useEffect(fn, deps) {
      const { inst, index } = hookAt(null)
      const prev = inst.hooks[index]
      if (prev && sameDeps(prev.deps, deps)) return
      inst.hooks[index] = { deps, cleanup: typeof prev?.cleanup === 'function' ? prev.cleanup : null }
      pending.push({ inst, index, fn })
    },
  }
  const jsx = (type, props, key) => ({
    type,
    props: { ...(props ?? {}), ...(key === undefined ? {} : { key }) },
    children: toChildren(props?.children),
  })
  const jsxRuntime = { jsx, jsxs: jsx, Fragment: React.Fragment }
  const fetchStub = async (url, init) => {
    state.fetches.push({ url, init })
    if (nextFetch !== undefined) return nextFetch(url, init)
    return {
      ok: true,
      status: 200,
      json: async () => ({ ok: true, value: { ...DEFAULT_STATE } }),
    }
  }
  const flush = async () => {
    for (let i = 0; i < 20; i += 1) {
      await Promise.resolve()
      await new Promise((resolve) => setImmediate(resolve))
    }
  }
  const renderNode = (node, nodePath) => {
    if (node === null || node === undefined || typeof node !== 'object') return node
    if (Array.isArray(node)) return node.map((child, index) => renderNode(child, `${nodePath}/${index}`))
    const { type, props, children } = node
    if (typeof type === 'function') {
      const key = `${nodePath}:${type.name || 'fn'}`
      let inst = instances.get(key)
      if (!inst) {
        inst = { hooks: [], cursor: 0 }
        instances.set(key, inst)
      }
      inst.cursor = 0
      const previous = current
      current = inst
      let output
      try {
        output = type({ ...props, children })
      } finally {
        current = previous
      }
      return { type, props, children: [renderNode(output, `${key}/out`)] }
    }
    return { ...node, props, children: toChildren(children).map((child, index) => renderNode(child, `${nodePath}/i${index}`)) }
  }
  const sandbox = {
    console,
    document,
    navigator: { language: 'zh-CN' },
    window: windowStub,
    fetch: fetchStub,
    setInterval: windowStub.setInterval,
    clearInterval: windowStub.clearInterval,
    setTimeout: windowStub.setTimeout,
    clearTimeout: windowStub.clearTimeout,
  }
  vm.createContext(sandbox)
  vm.runInContext(source, sandbox, { filename: 'client.PluginUpdaterPage.js' })
  assert.ok(state.loaded, '块必须调用 window.__ModuleLoader__.load')
  assert.equal(state.loaded.id, 'dsh-harness')
  assert.equal(state.loaded.chunk, 'client.PluginUpdaterPage.js')
  // 宿主模块表（页面块与共享块都只从这里 require；不内联第二份 React）。
  const hostRequire = (specifier) => {
    if (specifier === 'react') return React
    if (specifier === 'react/jsx-runtime') return jsxRuntime
    if (specifier === 'react-dom') {
      return { createPortal: (node) => node }
    }
    if (specifier === '@deepseek-ai/dsh-client-ui-primitives') {
      return {
        useModalLayer: () => {},
        useDismissOnOutsidePointer: () => {},
        focusWithoutRing: () => {},
        closeTopModal: () => {},
        isBehindModal: () => false,
        modalSelector: '',
      }
    }
    throw new Error(`unexpected require('${specifier}')`)
  }
  // 两个迁移页共用 `@dsh-harness/ui-react`：tsdown 把它拆成同目录共享块 `client.src.js`，
  // 页面块用 `deps: ['./client.src.js']` 声明、按宿主加载约定 require 它。
  let shared = null
  const loadShared = () => {
    if (shared !== null) return shared
    const sharedFile = path.join(path.dirname(distFile), 'client.src.js')
    assert.ok(
      fs.existsSync(sharedFile),
      '缺少 packages/dsh-harness/dist/client.src.js（页面块 deps 声明的共享块）；先跑 `pnpm -s nx run dsh-harness:build`',
    )
    let sharedLoaded
    const sharedSandbox = {
      console,
      document,
      navigator: { language: 'zh-CN' },
      window: { __ModuleLoader__: { load(entry) { sharedLoaded = entry } } },
    }
    vm.createContext(sharedSandbox)
    vm.runInContext(fs.readFileSync(sharedFile, 'utf8'), sharedSandbox, { filename: 'client.src.js' })
    assert.ok(sharedLoaded, '共享块必须调用 window.__ModuleLoader__.load')
    assert.equal(sharedLoaded.id, 'dsh-harness')
    assert.equal(sharedLoaded.chunk, 'client.src.js')
    shared = sharedLoaded.factory(hostRequire)
    return shared
  }
  const required = []
  const exports = state.loaded.factory((specifier) => {
    required.push(specifier)
    if (specifier === './client.src.js') return loadShared()
    return hostRequire(specifier)
  })
  const harness = {
    render() {
      pending.length = 0
      const tree = renderNode({ type: exports.PluginUpdaterPage, props: {}, children: [] }, 'root')
      const effects = pending.slice()
      pending.length = 0
      for (const effect of effects) {
        const hook = effect.inst.hooks[effect.index]
        if (typeof hook.cleanup === 'function') hook.cleanup()
        const cleanup = effect.fn()
        hook.cleanup = typeof cleanup === 'function' ? cleanup : null
      }
      return tree
    },
    async settle(rounds = 5) {
      let tree = this.render()
      for (let i = 0; i < rounds; i += 1) {
        await flush()
        tree = this.render()
      }
      return tree
    },
    cleanup() {
      for (const inst of instances.values()) {
        for (const hook of inst.hooks) {
          if (hook && typeof hook.cleanup === 'function') hook.cleanup()
        }
      }
    },
  }
  return { state, document, required, harness, setFetch(next) { nextFetch = next } }
}

function toChildren(value) {
  if (value === undefined) return []
  return Array.isArray(value) ? value : [value]
}

function collect(node, predicate, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const child of node) collect(child, predicate, out)
    return out
  }
  if (predicate(node)) out.push(node)
  for (const child of toChildren(node.children)) collect(child, predicate, out)
  return out
}

function textOf(node) {
  if (node === null || node === undefined || node === false || node === true) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return toChildren(node.children).map(textOf).join('')
}

test('产物运行时（node:vm）：加载壳、宿主依赖 require 表、首屏、样式注入/清理、5 分钟定时与可见性刷新', async () => {
  const run = loadPage()
  // 页面块只 require 宿主模块表与构建器声明的共享块（`./client.src.js` 是 ui-react 的构建产物，
  // 由它再去 require 宿主的行为层/portal）；不内联第二份 React。
  assert.deepEqual(
    [...new Set(run.required)].sort(),
    ['./client.src.js', 'react', 'react/jsx-runtime'],
  )
  assert.deepEqual([...run.state.loaded.deps], ['./client.src.js'])

  const tree = run.harness.render()
  const root = collect(tree, (node) => node.props?.className === 'dsh-pu-cockpit dsh-ds')[0]
  assert.equal(root.type, 'div')
  assert.equal(root.props['data-harness-page'], 'distribution:plugin-updater')
  const loading = collect(tree, (node) => node.props?.className === 'ds-loading')
  assert.equal(loading.length, 1, '首屏只有加载占位（共享 Loading）')
  assert.equal(loading[0].props.role, 'status')
  assert.equal(textOf(loading[0]).includes('检查中…'), true, '加载文案走 translator')
  const tab = collect(tree, (node) => node.props?.['data-plugin-tab'] === 'plugin-updater')
  assert.equal(tab.length, 1, '页面根仍带旧 data-plugin-tab 标记')

  // 首次打开强制检查：GET /api/plugin-updater/state?refresh=1，同源 cookie、no-store
  assert.equal(run.state.fetches.length, 1)
  assert.equal(run.state.fetches[0].url, '/api/plugin-updater/state?refresh=1')
  assert.equal(run.state.fetches[0].init.cache, 'no-store')
  assert.equal(run.state.fetches[0].init.credentials, 'same-origin')
  assert.equal(run.state.fetches[0].init.headers.accept, 'application/json')

  // 样式真的注入：一个 <style data-dsh-plugin-updater>，带页面布局规则
  assert.equal(run.state.styles.length, 1)
  assert.deepEqual(run.state.styles[0].attributes, { [STYLE_ATTRIBUTE]: '' })
  assert.match(run.state.styles[0].textContent, /\.dsh-pu\{/)
  assert.match(run.state.styles[0].textContent, /\.dsh-pu-cockpit\{/)

  // 5 分钟定时 + 可见性监听
  assert.equal(run.state.intervals.length, 1)
  assert.equal(run.state.intervals[0].ms, AUTO_CHECK_MS)
  assert.equal(run.state.listeners.has('visibilitychange'), true)
  // 可见性回调：document 可见时切回标签静默刷新（不强制 refresh）；隐藏时不发请求
  run.state.fetches.length = 0
  run.document.visibilityState = 'hidden'
  run.state.listeners.get('visibilitychange')()
  assert.equal(run.state.fetches.length, 0, '隐藏时不发请求')
  run.document.visibilityState = 'visible'
  run.state.listeners.get('visibilitychange')()
  assert.equal(run.state.fetches.length, 1, '可见时切回标签触发一次静默刷新')
  assert.equal(run.state.fetches[0].url, '/api/plugin-updater/state')
  assert.equal(run.state.fetches[0].init.cache, 'no-store')

  // 等状态读取结果写回并重渲染：默认状态没有受管包 → 共享空态，不再停在加载占位
  const ready = await run.harness.settle()
  assert.ok(textOf(ready).includes('没有可更新的受管条目。'), '状态读取后渲染共享空态文案')
  assert.equal(collect(ready, (node) => node.props?.className === 'ds-empty').length, 1, '空态用共享 EmptyState')
  assert.equal(collect(ready, (node) => node.props?.className === 'ds-loading').length, 0, '加载占位已消失')

  // 卸载清理：样式移除、定时器清掉、可见性监听解绑
  run.harness.cleanup()
  assert.equal(run.state.styles[0].removed, true, '样式在清理时被移除')
  assert.deepEqual(run.state.clearedIntervals, [1])
  assert.equal(run.state.listeners.has('visibilitychange'), false)
})

test('产物运行时（node:vm）：状态读取失败显示共享 Alert + 重试按钮，点重试后恢复', async () => {
  let fail = true
  const run = loadPage({
    fetchImpl: async () => {
      if (fail) return { ok: false, status: 503, json: async () => ({}) }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          value: {
            schemaVersion: 1,
            repo: 'guicaiyue/dsh-plugins',
            checkedAt: '2026-12-23T00:00:00Z',
            fetchedAt: '2026-12-23T00:00:00Z',
            fromCache: false,
            stale: false,
            rateLimitRemaining: 9,
            allowPrerelease: false,
            manager: { available: true, error: null },
            errors: [],
            packages: [],
          },
        }),
      }
    },
  })
  const first = run.harness.render()
  assert.equal(
    collect(first, (node) => node.props?.['data-harness-page'] === 'distribution:plugin-updater').length,
    1,
  )
  let tree = await run.harness.settle()
  const alerts = collect(tree, (node) => node.props?.className === 'ds-alert ds-alert--danger')
  assert.equal(alerts.length, 1, '失败时显示共享 StatusAlert（danger）')
  assert.equal(alerts[0].props.role, 'alert')
  assert.equal(textOf(alerts[0]).includes('读取更新状态失败：HTTP 503'), true, '错误消息进入 Alert 文案')
  const retry = collect(alerts[0], (node) => node.type === 'button' && textOf(node) === '重试')
  assert.equal(retry.length, 1, 'Alert 里有重试按钮')
  const fetchesBefore = run.state.fetches.length
  assert.equal(
    run.state.fetches.some((call) => call.url === '/api/plugin-updater/state?refresh=1'),
    true,
    '重试按钮走强制刷新（refresh=1）',
  )

  // 恢复：点重试 → 再次 GET（refresh=1）→ 渲染共享空态，错误提示消失。
  fail = false
  retry[0].props.onClick()
  tree = await run.harness.settle()
  assert.equal(run.state.fetches.length, fetchesBefore + 1, '点重试后重新请求状态')
  assert.equal(collect(tree, (node) => node.props?.className === 'ds-alert ds-alert--danger').length, 0, '成功后错误提示消失')
  assert.ok(textOf(tree).includes('没有可更新的受管条目。'), '成功后渲染共享空态')
  run.harness.cleanup()
})
