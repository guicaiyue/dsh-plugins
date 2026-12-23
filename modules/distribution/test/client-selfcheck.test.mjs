// 「插件更新」页的客户端自检（旧包 client-selfcheck.test.mjs 的 2 条行为的合包版）：
// 页面模块只用 react + 共享件、根挂设计系统作用域与 .ds-* kit；文案/视图/API/安装器逐项行为。
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { fetchState, requestUpdate } from '../src/client/api.ts'
import { AUTO_CHECK_MS, STYLE_ATTRIBUTE, UPDATER_CSS } from '../src/client/styles.ts'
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
  flatDictionaries,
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
  // 组件类来自 kit；局部布局类仍是旧前缀
  assert.match(item, /className="ds-card dsh-pu-item"/)
  assert.match(item, /className="ds-btn ds-btn--primary"/)
  assert.match(page, /className="ds-btn"/)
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
  // 新增本合包文案；删掉六个旧兄弟插件的标题/描述
  assert.ok(UPDATER_MESSAGES.pkgHarness)
  assert.ok(UPDATER_MESSAGES.descHarness)
  for (const removed of [
    'pkgLeftpanel',
    'pkgContextDomains',
    'pkgArchify',
    'pkgHoron',
    'pkgCredentialsVaultwarden',
    'pkgCockpit',
    'descLeftpanel',
    'descHoron',
    'descCockpit',
  ]) {
    assert.equal(UPDATER_MESSAGES[removed], undefined, `${removed} 不该再出现`)
  }
  // 文案不再写「其它插件」，改成合包自更新
  for (const [key, entry] of Object.entries(UPDATER_MESSAGES)) {
    assert.equal(entry.zh.includes('其它插件'), false, `${key}.zh 不该再写「其它插件」`)
    assert.equal(entry.en.includes('other plugins'), false, `${key}.en 不该再写 other plugins`)
  }
  assert.match(UPDATER_MESSAGES.lede.zh, /dsh-harness/)
  assert.match(UPDATER_MESSAGES.lede.en, /dsh-harness/)
  // locale 命名空间沿用旧值，扁平字典覆盖全部键
  assert.ok(PACKAGE_COPY['dsh-harness'])
  assert.equal(PACKAGE_COPY['dsh-leftpanel'], undefined)
  const flat = flatDictionaries()
  assert.equal(Object.keys(flat.zh).length, Object.keys(UPDATER_MESSAGES).length)
  assert.equal(Object.keys(flat.en).length, Object.keys(UPDATER_MESSAGES).length)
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

test('页面刷新与清理：5 分钟定时 + 可见性刷新 + 更新后刷新 + 样式注入与移除', async () => {
  // 刷新参数与样式属性
  assert.equal(AUTO_CHECK_MS, 5 * 60 * 1000)
  assert.equal(STYLE_ATTRIBUTE, 'data-dsh-plugin-updater')
  const page = await read('PluginUpdaterPage.tsx')
  assert.match(page, /AUTO_CHECK_MS/)
  assert.match(page, /document\.visibilityState !== 'hidden'/)
  assert.match(page, /addEventListener\('visibilitychange'/)
  assert.match(page, /style\.setAttribute\(STYLE_ATTRIBUTE, ''\)/)
  assert.match(page, /style\.remove\(\)/)
  assert.match(page, /REFRESH_DEBOUNCE_MS/)
  assert.match(page, /requestUpdate\(\{ name: pkg\.name \}\)/)
  assert.match(page, /setStatus\(outcomeToStatus\(outcome, title, t\)\)/)
  assert.match(page, /window\.clearInterval\(timer\)/)
  assert.match(page, /removeEventListener\('visibilitychange'/)
  // 文案表是页面译者的唯一来源（locale 键冻结）；文案表的 zh/en 与旧命名空间一致
  assert.equal(flatDictionaries().zh.title, '插件更新')
  assert.equal(flatDictionaries().en.title, 'Plugin updates')
})
