// 「凭证库」页（模块页面，旧包 `client/client.js` 的页面半边）自检：
//   - 旧包 `ui-selfcheck.test.mjs` 的 10 条行为逐条搬到这里（旧 8 条页面行为 + 2 条源码/文案契约）；
//   - 新架构的差别：页面是 `dsh-harness` 的按需块 `dist/client.CredentialsPage.js`，用
//     `window.__ModuleLoader__.load({ id: 'dsh-harness', chunk: 'client.CredentialsPage.js', factory })`
//     加载，factory 只允许 `react` 与 `react/jsx-runtime`；文案取自 `src/shared/messages.ts` 的
//     `zh`/`en`（不再是 `ctx.locale`）；样式由页面 `useEffect` 注入并在卸载时移除。
//   - 在 node:vm 里真跑构建产物：旧测试的状态化迷你 React 渲染器（`createHarness`）原样搬入，
//     只是 React stub 多了 `react/jsx-runtime` 的 `jsx`/`jsxs`，因为新页面是 TSX 编译出来的。
//   - CR2 新增测试：默认关（`backend: 'local'`）提示、首屏加载/样式注入/卸载清理、按需块与入口、
//     状态读取失败的错误横幅 + 重试（不显示空态）。
//
// 运行前先构建产物：`pnpm -s nx run dsh-harness:build`。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { en, zh } from '../src/shared/messages.ts'
import { CREDENTIALS_CSS, STYLE_ATTRIBUTE } from '../src/client/styles.ts'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const MODULE_DIR = path.join(HERE, '..')
const CLIENT_DIR = path.join(MODULE_DIR, 'src', 'client')
const MESSAGES_FILE = path.join(MODULE_DIR, 'src', 'shared', 'messages.ts')
const HARNESS_DIR = path.join(MODULE_DIR, '..', '..', 'packages', 'dsh-harness')
const DIST_DIR = path.join(HARNESS_DIR, 'dist')
const CHUNK_FILE = path.join(DIST_DIR, 'client.CredentialsPage.js')
const ENTRY_FILE = path.join(DIST_DIR, 'client.js')
const MANIFEST_FILE = path.join(MODULE_DIR, 'module.json')
const README_FILE = path.join(MODULE_DIR, 'README.md')

const BUILD_HINT = '缺少 packages/dsh-harness/dist 产物；先跑 `pnpm -s nx run dsh-harness:build`'

/** 页面根的选择器与旧页面一致。 */
const PAGE_CLASS = 'dsh-cv-page dsh-ds'
const PAGE_MARKER = 'credentials:credentials-vaultwarden'

// ---------------------------------------------------------------------------
// 源码读取 / 断言辅助
// ---------------------------------------------------------------------------
async function readClientSources() {
  const names = (await readdir(CLIENT_DIR)).sort()
  const parts = []
  for (const name of names) {
    const file = path.join(CLIENT_DIR, name)
    const stat = await fs.promises.stat(file)
    if (!stat.isFile()) continue
    parts.push(`// ── src/client/${name}\n${await readFile(file, 'utf8')}`)
  }
  const messages = await readFile(MESSAGES_FILE, 'utf8')
  parts.push(`// ── src/shared/messages.ts\n${messages}`)
  return parts.join('\n')
}

/** 去掉块注释与整行 `//` 注释：契约查的是代码，不是注释里提到的词。 */
function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
}

/** 文案插值（与 `translate.ts` 的规则一致：`{name}` → 参数，缺的占位符原样保留）。 */
function fill(template, params = {}) {
  return template.replace(/\{([A-Za-z0-9_.-]+)\}/g, (match, name) => {
    const value = params[name]
    return value === undefined ? match : String(value)
  })
}

/** 错误码 → 页面文案（与 `view.ts` 的 `errorText` 规则一致）。 */
function errorText(code) {
  return fill(zh.errorWithCode, { message: zh.errVaultwardenUnavailable, code })
}

// ---------------------------------------------------------------------------
// 源码/文案契约（旧 2 条：bundle 注册 + 文案同步）
// ---------------------------------------------------------------------------
test('页面块只用 react / react/jsx-runtime，源码无旧全局与明文落盘路径，8 条路由与方法配对冻结，样式无字面色，只登记 cockpit.page', async () => {
  assert.ok(fs.existsSync(CHUNK_FILE), BUILD_HINT)
  assert.ok(fs.existsSync(ENTRY_FILE), BUILD_HINT)

  const raw = await readClientSources()
  const code = stripComments(raw)

  // 不依赖任何 DSH 客户端包；明文不碰持久化或环境面。
  assert.equal(/@deepseek-ai\//.test(code), false, '客户端源码不许引用 @deepseek-ai/*')
  assert.equal(/localStorage|sessionStorage/.test(code), false, '不许用 localStorage/sessionStorage')
  assert.equal(/document\.cookie/.test(code), false, '不许碰 document.cookie')
  assert.equal(/console\.(log|info|warn|error|debug)/.test(code), false, '客户端不许打 console')
  assert.equal(
    /location\.(href|assign|replace)|history\.(pushState|replaceState)/.test(code),
    false,
    '不许导航或写 history',
  )
  assert.equal(/URLSearchParams|\?key=/.test(code), false, '明文 key 不许进 URL/query')
  // 文案不再来自 ctx.locale，也不再有 locale/*.json。
  assert.equal(/ctx\.locale|locale\/(zh|en)\.json/.test(code), false, '页面文案不来自 ctx.locale / locale/*.json')

  // 列表默认掩码、复制走剪贴板；可访问性契约仍在。
  assert.match(code, /valueMasked/)
  assert.match(code, /navigator\.clipboard\.writeText/)
  assert.match(code, /role="dialog"/)
  assert.match(code, /aria-modal="true"/)
  assert.match(code, /role="tablist"/)
  assert.match(code, /role="tab"/)
  assert.match(code, /ArrowRight/)
  assert.match(code, /ArrowLeft/)
  assert.match(code, /event\.key === 'Escape'/)
  assert.match(code, /role="alert"/)

  // 8 条冻结路由写在 api.ts；调用方法与路由配对（state/credentials/records 是 GET，其余是 POST）。
  const apiSource = await readFile(path.join(CLIENT_DIR, 'api.ts'), 'utf8')
  const routes = [
    '/api/credentials-vaultwarden/state',
    '/api/credentials-vaultwarden/credentials',
    '/api/credentials-vaultwarden/credentials/reveal',
    '/api/credentials-vaultwarden/credentials/create',
    '/api/credentials-vaultwarden/credentials/update',
    '/api/credentials-vaultwarden/credentials/delete',
    '/api/credentials-vaultwarden/private-records',
    '/api/credentials-vaultwarden/private-records/get',
  ]
  for (const route of routes) {
    assert.ok(apiSource.includes(route), `api.ts 引用 ${route}`)
  }
  const apiRoutesInSource = apiSource.match(/\/api\/credentials-vaultwarden\/[A-Za-z0-9/_-]+/g) ?? []
  assert.deepEqual(
    [...new Set(apiRoutesInSource)].sort(),
    [...routes].sort(),
    'api.ts 只暴露这 8 条冻结路由',
  )
  for (const [method, key] of [
    ['GET', 'state'],
    ['GET', 'credentials'],
    ['GET', 'records'],
    ['POST', 'reveal'],
    ['POST', 'create'],
    ['POST', 'update'],
    ['POST', 'delete'],
    ['POST', 'record'],
  ]) {
    assert.match(code, new RegExp(`callApi\\('${method}', API\\.${key}`), `callApi('${method}', API.${key})`)
  }
  assert.match(code, /callApi\('POST', API\.state, \{ action: 'refresh' \}\)/)
  assert.match(code, /callApi\('POST', API\.state, \{ action: 'setReadOnly'/)
  assert.equal(/callApi\('POST', API\.credentials\b/.test(code), false, '列表读取必须是 GET')
  assert.equal(/callApi\('GET', API\.reveal\b/.test(code), false, '明文只能走 POST reveal')
  // fetch 契约：同源、不缓存、JSON。
  assert.match(apiSource, /credentials: 'same-origin'/)
  assert.match(apiSource, /cache: 'no-store'/)
  assert.match(apiSource, /accept: 'application\/json'/)

  // 样式走设计 token，不写死颜色。
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(CREDENTIALS_CSS), false, 'CSS 里没有字面十六进制颜色')
  assert.equal(/rgba?\(|hsla?\(/.test(CREDENTIALS_CSS), false, 'CSS 里没有 rgb()/hsl() 字面量')
  assert.match(CREDENTIALS_CSS, /var\(--dsw-alias-label-primary\)/)
  assert.match(CREDENTIALS_CSS, /@media \(max-width:720px\)/)
  assert.match(CREDENTIALS_CSS, /\.dsh-cv-page\{/)
  assert.equal(STYLE_ATTRIBUTE, 'data-dsh-credentials-vaultwarden')

  // 页面只登记到 cockpit.page：module.json 是单一真源，客户端源码里没有别的插槽/设置节登记。
  const manifest = JSON.parse(await readFile(MANIFEST_FILE, 'utf8'))
  assert.equal(manifest.id, 'credentials')
  assert.equal(manifest.pages.length, 1)
  assert.deepEqual(manifest.pages[0], {
    key: 'credentials-vaultwarden',
    label: '凭证库',
    order: 30,
    component: 'src/client/CredentialsPage.tsx',
    export: 'CredentialsPage',
  })
  assert.equal(manifest.client.slot, 'cockpit.page')
  assert.deepEqual(manifest.client.inject, [])
  assert.equal(/sidebar\.panellist|settings\.section/.test(code), false, '不许登记侧栏/设置节')
  assert.equal(/['"]main['"]/.test(code), false, '不许登记 main 面板')
  assert.equal(/\.slots\b|slots\.(inject|register)/.test(code), false, '页面源码不自己做插槽登记')

  // 构建产物：加载壳 id/chunk 固定，factory 只 require react 与 react/jsx-runtime，导出 CredentialsPage。
  const loaded = await mountPage(baseHandler(READY_STATE))
  assert.equal(loaded.registration.id, 'dsh-harness')
  assert.equal(loaded.registration.chunk, 'client.CredentialsPage.js')
  assert.deepEqual(loaded.required, ['react', 'react/jsx-runtime'])
  assert.equal(typeof loaded.component, 'function')
  assert.equal(loaded.exports.CredentialsPage, loaded.component)

  // 根元素仍是旧选择器 + 模块页面标记。
  const tree = loaded.harness.render(loaded.component, {})
  const root = findNode(tree, (node) => node.props?.className === PAGE_CLASS)
  assert.ok(root, '页面根是 .dsh-cv-page.dsh-ds')
  assert.equal(root.props['data-harness-page'], PAGE_MARKER)
})

test('文案表 zh/en 键集同步且非空；页面契约文案在；README 诚实说明明文密码、回退与默认关', async () => {
  const keysZh = Object.keys(zh).sort()
  const keysEn = Object.keys(en).sort()
  assert.deepEqual(keysZh, keysEn, 'zh 与 en 的键集逐项相等')
  for (const key of keysZh) {
    assert.equal(typeof zh[key], 'string', `zh.${key}`)
    assert.equal(typeof en[key], 'string', `en.${key}`)
    assert.ok(zh[key].length > 0, `zh.${key} 非空`)
    assert.ok(en[key].length > 0, `en.${key} 非空`)
  }

  // 旧测试列出的那批键：两种语言里都必须在（一个都不能少）。
  for (const key of [
    'nav', 'pageTitle', 'tabCredentials', 'tabPrivate', 'connectionSettings',
    'stateUnconfigured', 'stateConnecting', 'stateReady', 'stateDegraded', 'stateError',
    'server', 'account', 'lastSync', 'never', 'refs', 'records', 'legacy', 'legacyAvailable',
    'legacyUnavailable', 'legacyImported', 'legacyNotImported', 'readOnly', 'readOnlyHint',
    'refresh', 'refreshing', 'retry', 'loading', 'error', 'unknown',
    'addCredential', 'searchLabel', 'searchPlaceholder', 'clearSearch',
    'emptyTitle', 'emptyHint', 'noMatchTitle', 'noMatchHint', 'loadingCredentials',
    'show', 'hide', 'copyValue', 'copyKey', 'view', 'edit', 'delete', 'cancel', 'close', 'save',
    'createTitle', 'editTitle', 'viewTitle', 'deleteTitle',
    'fieldKey', 'fieldValue', 'fieldDescription', 'valueMasked',
    'deleteConfirm', 'deleteSoftNote', 'copyFailed', 'privateIntro', 'recordTitle',
    'readOnlyBanner', 'writeDisabledReadOnly', 'writeDisabledUnavailable',
    'errInvalidRequest', 'errCredentialExists', 'errCredentialNotFound', 'errInvalidKey',
    'errInvalidValue', 'errInvalidDescription', 'errReadOnly', 'errVaultwardenUnavailable',
    'errVaultwardenConflict', 'errVaultwardenAuthFailed', 'errPrivateRecordReadonly',
  ]) {
    assert.ok(key in en, `en has ${key}`)
    assert.ok(key in zh, `zh has ${key}`)
  }
  // CR2 新增的默认关口径键。
  for (const key of ['backendLabel', 'backendLocal', 'backendVaultwarden', 'backendOffTitle', 'backendOffHint', 'backendUnavailableTitle']) {
    assert.ok(key in zh, `zh has ${key}`)
    assert.ok(key in en, `en has ${key}`)
  }

  assert.equal(zh.nav, '凭证库')
  assert.equal(en.nav, 'Credential vault')
  assert.equal(zh.tabCredentials, '凭证')
  assert.equal(zh.tabPrivate, '插件私有状态')
  assert.match(zh.deleteSoftNote, /软删除/)
  assert.match(zh.deleteSoftNote, /\.credentials\.yaml/)
  assert.match(zh.privateIntro, /只读/)
  assert.match(zh.readOnlyHint, /只读/)
  assert.match(zh.backendOffHint, /local/)
  assert.match(zh.backendOffHint, /serverUrl/)
  assert.match(zh.backendOffHint, /account/)
  assert.match(zh.backendOffHint, /password/)
  assert.match(en.backendOffHint, /local/)
  assert.match(en.backendOffHint, /vaultwarden/i)

  // 旧的「市场页 meta description 必须诚实说明」改成对模块 README 断言：
  // 明文密码随 profile（dump-config 可见）、Vaultwarden 默认关（backend 默认 local，要 backend: vaultwarden +
  // serverUrl/account/password 齐全才切）、以及两条回退路径的事实（L3）：
  // 停用 `harness-credentials` 行 → 没有凭证 provider；卸载/移除装配包 → 回到 DSH 内置 local credentials。
  const readme = await readFile(README_FILE, 'utf8')
  assert.match(readme, /cordis\.patch\.yml/, 'README 提到 cordis.patch.yml')
  assert.match(readme, /dump-config/, 'README 说明 --dump-config 可见明文密码')
  assert.match(readme, /回退/, 'README 说明回退口径')
  assert.match(readme, /停用/, 'README 说明停用行的后果')
  assert.match(readme, /卸载|移除/, 'README 说明卸载/移除装配包的后果')
  assert.match(readme, /harness-credentials/, 'README 点名回退要停用的行')
  assert.match(readme, /内置/ , 'README 说明卸载后回到内置 credentials')
  assert.match(readme, /默认关/, 'README 写明 Vaultwarden 默认关')
  assert.match(readme, /backend/)
  assert.match(readme, /serverUrl/)
  assert.match(readme, /account/)
  assert.match(readme, /password/)
  assert.match(readme, /local/)
  assert.match(readme, /vaultwarden/)
})

// ---------------------------------------------------------------------------
// 一个状态化的迷你渲染器（无 DOM、不装 React）：组件按位置各有一份 hook 状态，
// 所以嵌套子组件（Modal / 两个面板）行为接近 React。旧 `ui-selfcheck` 原样搬入，
// 只多了 `react/jsx-runtime` 的 jsx/jsxs（新页面是 TSX 编译的）。
// ---------------------------------------------------------------------------
function createHarness(initialFetch) {
  const instances = new Map()
  let current = null
  let pending = []
  const calls = []
  const styles = []
  let fetchImpl = initialFetch
  const changed = (a, b) => {
    if (a === undefined || b === undefined) return true
    if (a.length !== b.length) return true
    return a.some((value, index) => value !== b[index])
  }
  const hookAt = (init) => {
    const inst = current
    const i = inst.cursor++
    if (!(i in inst.hooks)) inst.hooks[i] = typeof init === 'function' ? init() : init
    return { inst, i }
  }
  const toChildren = (value) => (value === undefined ? [] : Array.isArray(value) ? value : [value])
  const jsx = (type, props, key) => {
    const merged = { ...(props ?? {}) }
    if (key !== undefined) merged.key = key
    return { type, props: merged, children: toChildren(merged.children) }
  }
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: Symbol('Fragment'),
    useState(init) {
      const { inst, i } = hookAt(init)
      return [inst.hooks[i], (next) => { inst.hooks[i] = typeof next === 'function' ? next(inst.hooks[i]) : next }]
    },
    useRef(init) {
      const { inst, i } = hookAt(undefined)
      if (!(i in inst.hooks) || inst.hooks[i] === undefined) inst.hooks[i] = { current: init }
      return inst.hooks[i]
    },
    useCallback(fn, deps) {
      const { inst, i } = hookAt(null)
      const prev = inst.hooks[i]
      if (prev && !changed(prev.deps, deps)) return prev.fn
      inst.hooks[i] = { fn, deps }
      return fn
    },
    useMemo(fn, deps) {
      const { inst, i } = hookAt(null)
      const prev = inst.hooks[i]
      if (prev && !changed(prev.deps, deps)) return prev.value
      const value = fn()
      inst.hooks[i] = { value, deps }
      return value
    },
    useEffect(fn, deps) {
      const { inst, i } = hookAt(null)
      const prev = inst.hooks[i]
      if (prev && !changed(prev.deps, deps)) return
      inst.hooks[i] = { deps, cleanup: typeof prev?.cleanup === 'function' ? prev.cleanup : null, dirty: true }
      pending.push({ inst, i, fn })
    },
  }
  const jsxRuntime = { jsx, jsxs: jsx, Fragment: React.Fragment }
  const documentStub = {
    documentElement: { lang: 'zh-CN' },
    activeElement: null,
    createElement: (tag) => ({
      tag, textContent: '', attributes: {},
      setAttribute(key, value) { this.attributes[key] = value },
      remove() { this.removed = true },
    }),
    head: { appendChild: (node) => styles.push(node) },
  }
  const fetchStub = async (url, init = {}) => {
    calls.push({ url, method: init.method ?? 'GET', body: init.body === undefined ? undefined : JSON.parse(init.body) })
    return fetchImpl(url, init)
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
      if (!inst) { inst = { hooks: [], cursor: 0 }; instances.set(key, inst) }
      inst.cursor = 0
      const previous = current
      current = inst
      let output
      try { output = type({ ...props, children }) } finally { current = previous }
      return { type, props, children: [renderNode(output, `${key}/out`)] }
    }
    return { ...node, props, children: children.map((child, index) => renderNode(child, `${nodePath}/i${index}`)) }
  }
  return {
    React,
    jsxRuntime,
    calls,
    document: documentStub,
    styles,
    fetch: fetchStub,
    setFetch(next) { fetchImpl = next },
    render(component, props) {
      pending = []
      const tree = renderNode({ type: component, props, children: [] }, 'root')
      const effects = pending.slice()
      pending = []
      for (const effect of effects) {
        if (typeof effect.inst.hooks[effect.i].cleanup === 'function') effect.inst.hooks[effect.i].cleanup()
        const cleanup = effect.fn()
        effect.inst.hooks[effect.i].cleanup = typeof cleanup === 'function' ? cleanup : null
      }
      return tree
    },
    async settle(component, props, rounds = 4) {
      let tree = this.render(component, props)
      for (let i = 0; i < rounds; i += 1) {
        await flush()
        tree = this.render(component, props)
      }
      return tree
    },
    unmount() {
      for (const inst of instances.values()) {
        for (const hook of inst.hooks) {
          if (hook && typeof hook.cleanup === 'function') hook.cleanup()
        }
      }
    },
  }
}

function walk(node, visit) {
  if (node === null || node === undefined || typeof node === 'string' || typeof node === 'number') return
  if (typeof node !== 'object') return
  if (Array.isArray(node)) { for (const item of node) walk(item, visit); return }
  visit(node)
  for (const child of node.children ?? []) walk(child, visit)
}

function findNode(tree, predicate) {
  let found = null
  walk(tree, (node) => { if (found === null && predicate(node)) found = node })
  return found
}

function findNodes(tree, predicate) {
  const found = []
  walk(tree, (node) => { if (predicate(node)) found.push(node) })
  return found
}

function textOf(node) {
  if (node === null || node === undefined || node === false || node === true) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return (node.children ?? []).map(textOf).join('')
}

function jsonResponse(payload, status = 200) {
  return { ok: status >= 200 && status < 300, status, async json() { return payload } }
}

/** 加载构建产物：只允许 react 与 react/jsx-runtime 两个 require。 */
async function mountPage(handler, extraGlobals = {}) {
  assert.ok(fs.existsSync(CHUNK_FILE), BUILD_HINT)
  const harness = createHarness(handler)
  let registration
  const context = {
    window: { __ModuleLoader__: { load(entry) { registration = entry } } },
    document: harness.document,
    fetch: harness.fetch,
    console,
    navigator: { language: 'zh-CN', clipboard: { writeText: async () => {} } },
    TextEncoder,
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {},
    ...extraGlobals,
  }
  vm.runInNewContext(await readFile(CHUNK_FILE, 'utf8'), context)
  assert.ok(registration, 'chunk 必须调用 window.__ModuleLoader__.load')
  const required = []
  const exports = registration.factory((specifier) => {
    required.push(specifier)
    if (specifier === 'react') return harness.React
    if (specifier === 'react/jsx-runtime') return harness.jsxRuntime
    throw new Error(`unexpected require('${specifier}')`)
  })
  return { harness, registration, required, exports, component: exports.CredentialsPage, context }
}

const READY_STATE = {
  state: 'ready', backend: 'vaultwarden', configured: true, serverUrl: 'https://vault.example', account: 'user@example',
  writable: true, readOnly: false, lastSyncAt: null, lastError: null,
  counts: { refs: 2, records: 1 }, legacy: { available: true, imported: true, importedAt: null },
}
const LOCAL_STATE = {
  state: 'unconfigured', backend: 'local', configured: false, serverUrl: '', account: '',
  writable: false, readOnly: false, lastSyncAt: null, lastError: null,
  counts: { refs: 0, records: 0, credentials: 0 }, legacy: { available: false, imported: false, importedAt: null },
}
const LIST = [
  { key: 'API_TOKEN', description: 'demo', hasValue: true, updatedAt: '2026-01-02T03:04:05.000Z' },
  { key: 'DB_URL', description: '', hasValue: true },
]
const RECORDS = [{ key: 'plugin.record', kind: 'browser-session', updatedAt: null }]
const SENTINEL = 'SECRET-SENTINEL'

function baseHandler(state, overrides = {}) {
  return async (url, init = {}) => {
    if (overrides[url]) return overrides[url](init)
    if (url.endsWith('/state')) return jsonResponse({ ok: true, value: state })
    if (url.endsWith('/credentials')) return jsonResponse({ ok: true, value: LIST })
    if (url.endsWith('/private-records')) return jsonResponse({ ok: true, value: RECORDS })
    if (url.endsWith('/credentials/reveal')) return jsonResponse({ ok: true, value: { key: 'API_TOKEN', value: SENTINEL } })
    if (url.endsWith('/private-records/get')) {
      return jsonResponse({ ok: true, value: { key: 'plugin.record', kind: 'browser-session', updatedAt: null, summary: { hasKey: true, hasEnv: true, envNames: ['A', 'B'] } } })
    }
    return jsonResponse({ ok: false, error: { code: 'invalid-request', message: 'no' } }, 400)
  }
}

const EMPTY_STATE_OVERRIDE = '/api/credentials-vaultwarden/state'

// ---------------------------------------------------------------------------
// 旧 8 条页面行为
// ---------------------------------------------------------------------------
test('page: loading first, then masked rows; reveal is POST-only and clears on tab switch', async () => {
  const { harness, component } = await mountPage(baseHandler(READY_STATE))

  const first = harness.render(component, {})
  assert.equal(textOf(first).includes(zh.emptyTitle), false, 'no empty state while loading')
  assert.ok(textOf(first).includes(zh.loadingCredentials))

  const tree = await harness.settle(component, {})
  const text = textOf(tree)
  assert.ok(text.includes('API_TOKEN'))
  assert.ok(text.includes('DB_URL'))
  assert.ok(text.includes(zh.valueMasked), 'values are masked by default')
  assert.equal(text.includes(SENTINEL), false, 'plaintext never arrives with the list')

  const readPaths = harness.calls.map((call) => `${call.method} ${call.url}`)
  assert.ok(readPaths.includes('GET /api/credentials-vaultwarden/state'))
  assert.ok(readPaths.includes('GET /api/credentials-vaultwarden/credentials'))
  assert.ok(readPaths.includes('GET /api/credentials-vaultwarden/private-records'))
  assert.equal(harness.calls.some((call) => call.url.includes('/credentials/reveal')), false, 'no reveal before user action')

  // Click Show on the first row.
  const rows = findNodes(tree, (node) => node.props?.className === 'dsh-cv-trow')
  assert.equal(rows.length, 2)
  const showButton = findNode(rows[0], (node) => node.type === 'button' && textOf(node) === zh.show)
  assert.ok(showButton)
  showButton.props.onClick()
  const revealedTree = await harness.settle(component, {})
  const revealCall = harness.calls.find((call) => call.url.endsWith('/credentials/reveal'))
  assert.ok(revealCall, 'reveal requested on Show')
  assert.equal(revealCall.method, 'POST')
  assert.deepEqual(revealCall.body, { key: 'API_TOKEN' })
  assert.ok(textOf(revealedTree).includes(SENTINEL), 'value shown after reveal')

  // Switching tabs clears the revealed value from memory.
  const privateTab = findNode(revealedTree, (node) => node.props?.role === 'tab' && textOf(node).includes(zh.tabPrivate))
  assert.ok(privateTab)
  privateTab.props.onClick()
  const switched = await harness.settle(component, {})
  assert.equal(textOf(switched).includes(SENTINEL), false, 'plaintext dropped on tab switch')

  // Private-state detail shows only non-secret summary fields.
  const recordButton = findNode(switched, (node) => node.type === 'button' && textOf(node) === zh.viewRecord)
  assert.ok(recordButton)
  recordButton.props.onClick()
  const detail = await harness.settle(component, {})
  const dialog = findNode(detail, (node) => node.props?.role === 'dialog')
  assert.ok(dialog, 'detail dialog opened')
  assert.equal(dialog.props['aria-modal'], 'true')
  const detailText = textOf(dialog)
  assert.ok(detailText.includes('browser-session'))
  assert.ok(detailText.includes(zh.summaryHasKey))
  assert.ok(detailText.includes(zh.recordReadonly))
  assert.equal(detailText.includes(SENTINEL), false)
})

test('page: search filters by key and description only, and never by value', async () => {
  const { harness, component } = await mountPage(baseHandler(READY_STATE, {
    '/api/credentials-vaultwarden/credentials/reveal': () => jsonResponse({ ok: true, value: { key: 'API_TOKEN', value: SENTINEL } }),
  }))
  let tree = await harness.settle(component, {})
  const search = findNode(tree, (node) => node.type === 'input' && node.props?.type === 'search')
  assert.ok(search)
  search.props.onChange({ target: { value: 'demo' } })
  tree = await harness.settle(component, {})
  let rows = findNodes(tree, (node) => node.props?.className === 'dsh-cv-trow')
  assert.equal(rows.length, 1)
  assert.ok(textOf(rows[0]).includes('API_TOKEN'))

  // Searching for the secret value must not match (list does not carry it).
  const search2 = findNode(tree, (node) => node.type === 'input' && node.props?.type === 'search')
  search2.props.onChange({ target: { value: SENTINEL } })
  tree = await harness.settle(component, {})
  rows = findNodes(tree, (node) => node.props?.className === 'dsh-cv-trow')
  assert.equal(rows.length, 0)
  assert.ok(textOf(tree).includes(zh.noMatchTitle))
})

test('page: read-only disables writes but keeps reveal and copy', async () => {
  const readOnlyState = { ...READY_STATE, readOnly: true, writable: false }
  const { harness, component } = await mountPage(baseHandler(readOnlyState))
  const tree = await harness.settle(component, {})
  const text = textOf(tree)
  assert.ok(text.includes(zh.readOnlyBanner))
  const addButton = findNode(tree, (node) => node.type === 'button' && textOf(node) === zh.addCredential)
  assert.ok(addButton)
  assert.equal(addButton.props.disabled, true)
  assert.ok(text.includes(zh.writeDisabledReadOnly))
  const editButtons = findNodes(tree, (node) => node.type === 'button' && textOf(node) === zh.edit)
  assert.ok(editButtons.length > 0)
  for (const button of editButtons) assert.equal(button.props.disabled, true)
  const deleteButtons = findNodes(tree, (node) => node.type === 'button' && textOf(node) === zh.delete)
  for (const button of deleteButtons) assert.equal(button.props.disabled, true)
  const showButtons = findNodes(tree, (node) => node.type === 'button' && textOf(node) === zh.show)
  for (const button of showButtons) assert.equal(button.props.disabled, false)
})

test('page: connection settings dialog holds status, legacy, read-only toggle and refresh', async () => {
  let state = { ...READY_STATE }
  const handler = baseHandler(state, {
    [EMPTY_STATE_OVERRIDE]: (init) => {
      if (init.method === 'POST') {
        const body = JSON.parse(init.body)
        if (body.action === 'setReadOnly') {
          state = { ...state, readOnly: body.readOnly, writable: !body.readOnly }
          return jsonResponse({ ok: true, value: state })
        }
        if (body.action === 'refresh') return jsonResponse({ ok: true, value: state })
      }
      return jsonResponse({ ok: true, value: state })
    },
  })
  const { harness, component } = await mountPage(handler)
  let tree = await harness.settle(component, {})
  const settingsButton = findNode(tree, (node) => node.type === 'button' && textOf(node) === zh.connectionSettings)
  assert.ok(settingsButton, 'connection settings entry exists on the page')
  settingsButton.props.onClick()
  tree = await harness.settle(component, {})
  let dialog = findNode(tree, (node) => node.props?.role === 'dialog')
  assert.ok(dialog, 'connection settings dialog opened')
  const dialogText = textOf(dialog)
  assert.ok(dialogText.includes(zh.connectionSettings))
  assert.ok(dialogText.includes('https://vault.example'))
  assert.ok(dialogText.includes('user@example'))
  assert.ok(dialogText.includes(zh.lastSync))
  assert.ok(dialogText.includes(zh.legacy))
  assert.ok(dialogText.includes(zh.readOnlyHint))

  let toggle = findNode(dialog, (node) => node.type === 'button' && node.props?.role === 'switch')
  assert.ok(toggle)
  assert.equal(toggle.props['aria-checked'], 'false')
  toggle.props.onClick()
  tree = await harness.settle(component, {})
  dialog = findNode(tree, (node) => node.props?.role === 'dialog')
  toggle = findNode(dialog, (node) => node.type === 'button' && node.props?.role === 'switch')
  assert.equal(toggle.props['aria-checked'], 'true')
  const readOnlyCall = harness.calls.find((call) => call.url.endsWith('/state') && call.method === 'POST' && call.body.action === 'setReadOnly')
  assert.deepEqual(readOnlyCall.body, { action: 'setReadOnly', readOnly: true })

  const refreshButton = findNode(dialog, (node) => node.type === 'button' && textOf(node) === zh.refresh)
  assert.ok(refreshButton)
  refreshButton.props.onClick()
  tree = await harness.settle(component, {})
  const refreshCall = harness.calls.find((call) => call.url.endsWith('/state') && call.method === 'POST' && call.body.action === 'refresh')
  assert.ok(refreshCall)
})

test('page: create posts key/value/description, delete asks for confirmation with soft-delete note', async () => {
  let created = null
  let deleted = null
  const handler = baseHandler(READY_STATE, {
    '/api/credentials-vaultwarden/credentials/create': (init) => {
      created = JSON.parse(init.body)
      return jsonResponse({ ok: true, value: { key: created.key, description: created.description, hasValue: true } })
    },
    '/api/credentials-vaultwarden/credentials/delete': (init) => {
      deleted = JSON.parse(init.body)
      return jsonResponse({ ok: true, value: { deleted: true } })
    },
  })
  const { harness, component } = await mountPage(handler)
  let tree = await harness.settle(component, {})

  // Open the create dialog.
  const add = findNode(tree, (node) => node.type === 'button' && textOf(node) === zh.addCredential)
  add.props.onClick()
  tree = await harness.settle(component, {})
  let dialog = findNode(tree, (node) => node.props?.role === 'dialog')
  assert.ok(dialog)
  const keyInput = findNode(dialog, (node) => node.type === 'input' && node.props?.id === 'dsh-cv-create-key')
  const valueInput = findNode(dialog, (node) => node.type === 'textarea' && node.props?.id === 'dsh-cv-create-value')
  const descInput = findNode(dialog, (node) => node.type === 'input' && node.props?.id === 'dsh-cv-create-desc')
  assert.ok(keyInput && valueInput && descInput)
  keyInput.props.onChange({ target: { value: '  NEW_KEY  ' } })
  valueInput.props.onChange({ target: { value: 'line1\nline2' } })
  descInput.props.onChange({ target: { value: 'created by test' } })
  tree = await harness.settle(component, {})
  dialog = findNode(tree, (node) => node.props?.role === 'dialog')
  const save = findNode(dialog, (node) => node.type === 'button' && textOf(node) === zh.save)
  assert.ok(save)
  save.props.onClick()
  tree = await harness.settle(component, {})
  assert.ok(created, 'create called')
  assert.deepEqual(created, { key: 'NEW_KEY', value: 'line1\nline2', description: 'created by test' })
  assert.equal(findNode(tree, (node) => node.props?.role === 'dialog'), null, 'dialog closed on success')
  assert.ok(textOf(tree).includes(zh.created))

  // Delete: confirmation copy mentions soft delete and the legacy file.
  const deleteButton = findNode(tree, (node) => node.type === 'button' && textOf(node) === zh.delete)
  deleteButton.props.onClick()
  tree = await harness.settle(component, {})
  dialog = findNode(tree, (node) => node.props?.role === 'dialog')
  assert.ok(dialog)
  const dialogText = textOf(dialog)
  assert.ok(dialogText.includes(zh.deleteSoftNote))
  assert.ok(dialogText.includes(fill(zh.deleteConfirm, { key: 'API_TOKEN' })))
  const confirm = findNode(dialog, (node) => node.type === 'button' && textOf(node) === zh.delete)
  assert.ok(confirm)
  confirm.props.onClick()
  tree = await harness.settle(component, {})
  assert.deepEqual(deleted, { key: 'API_TOKEN' })
  assert.equal(findNode(tree, (node) => node.props?.role === 'dialog'), null)
})

test('page: Escape closes the dialog; list failure offers retry without showing the empty state', async () => {
  let failList = true
  const handler = baseHandler(READY_STATE, {
    '/api/credentials-vaultwarden/credentials': () => failList
      ? jsonResponse({ ok: false, error: { code: 'vaultwarden-unavailable', message: 'down' } }, 503)
      : jsonResponse({ ok: true, value: LIST }),
  })
  const { harness, component } = await mountPage(handler)
  let tree = await harness.settle(component, {})
  const text = textOf(tree)
  const listFailure = fill(zh.credentialsLoadFailed, { message: errorText('vaultwarden-unavailable') })
  assert.ok(text.includes(listFailure), 'list failure shows the error copy')
  assert.ok(text.includes(zh.retry))
  assert.equal(text.includes(zh.emptyTitle), false, 'failure is not an empty state')
  const retry = findNode(tree, (node) => node.type === 'button' && textOf(node) === zh.retry)
  assert.ok(retry)
  failList = false
  retry.props.onClick()
  tree = await harness.settle(component, {})
  assert.ok(textOf(tree).includes('API_TOKEN'))

  // Escape closes the dialog.
  const view = findNode(tree, (node) => node.type === 'button' && textOf(node) === zh.view)
  view.props.onClick()
  tree = await harness.settle(component, {})
  let dialog = findNode(tree, (node) => node.props?.role === 'dialog')
  assert.ok(dialog)
  let prevented = false
  dialog.props.onKeyDown({ key: 'Escape', preventDefault() { prevented = true }, stopPropagation() {} })
  tree = await harness.settle(component, {})
  assert.equal(prevented, true)
  assert.equal(findNode(tree, (node) => node.props?.role === 'dialog'), null)
})

test('page: reveal failure surfaces an error and keeps the value masked', async () => {
  const handler = baseHandler(READY_STATE, {
    '/api/credentials-vaultwarden/credentials/reveal': () => jsonResponse({ ok: false, error: { code: 'read-only', message: 'no' } }, 403),
  })
  const { harness, component } = await mountPage(handler)
  const tree = await harness.settle(component, {})
  const show = findNode(tree, (node) => node.type === 'button' && textOf(node) === zh.show)
  show.props.onClick()
  const after = await harness.settle(component, {})
  const text = textOf(after)
  assert.ok(text.includes(zh.errReadOnly))
  assert.ok(text.includes(zh.valueMasked))
})

test('page: tab keyboard switches panels; Escape on a dirty form asks before discarding', async () => {
  const { harness, component } = await mountPage(baseHandler(READY_STATE))
  let tree = await harness.settle(component, {})

  const credTab = findNode(tree, (node) => node.props?.role === 'tab' && node.props?.id === 'dsh-cv-tab-credentials')
  assert.ok(credTab)
  assert.equal(credTab.props['aria-selected'], 'true')
  let prevented = false
  credTab.props.onKeyDown({ key: 'ArrowRight', preventDefault() { prevented = true }, stopPropagation() {} })
  assert.equal(prevented, true)
  tree = await harness.settle(component, {})
  const privateTab = findNode(tree, (node) => node.props?.role === 'tab' && node.props?.id === 'dsh-cv-tab-private')
  assert.equal(privateTab.props['aria-selected'], 'true')
  const panel = findNode(tree, (node) => node.props?.role === 'tabpanel')
  assert.equal(panel.props.id, 'dsh-cv-panel-private')
  assert.equal(panel.props['aria-labelledby'], 'dsh-cv-tab-private')

  // Back to credentials, open create, type something, then Escape.
  const back = findNode(tree, (node) => node.props?.role === 'tab' && node.props?.id === 'dsh-cv-tab-credentials')
  back.props.onClick()
  tree = await harness.settle(component, {})
  const add = findNode(tree, (node) => node.type === 'button' && textOf(node) === zh.addCredential)
  add.props.onClick()
  tree = await harness.settle(component, {})
  let dialog = findNode(tree, (node) => node.props?.role === 'dialog')
  const keyInput = findNode(dialog, (node) => node.type === 'input' && node.props?.id === 'dsh-cv-create-key')
  keyInput.props.onChange({ target: { value: 'DRAFT' } })
  tree = await harness.settle(component, {})
  dialog = findNode(tree, (node) => node.props?.role === 'dialog')
  dialog.props.onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
  tree = await harness.settle(component, {})
  dialog = findNode(tree, (node) => node.props?.role === 'dialog')
  assert.ok(dialog, 'dirty form stays open')
  assert.ok(textOf(dialog).includes(zh.discardTitle))
  const keep = findNode(dialog, (node) => node.type === 'button' && textOf(node) === zh.keepEditing)
  assert.ok(keep)
  keep.props.onClick()
  tree = await harness.settle(component, {})
  dialog = findNode(tree, (node) => node.props?.role === 'dialog')
  assert.ok(dialog)
  assert.equal(textOf(dialog).includes(zh.discardTitle), false)
  const discard = findNode(tree, (node) => node.props?.role === 'dialog')
  discard.props.onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
  tree = await harness.settle(component, {})
  dialog = findNode(tree, (node) => node.props?.role === 'dialog')
  const confirmDiscard = findNode(dialog, (node) => node.type === 'button' && textOf(node) === zh.discardConfirm)
  assert.ok(confirmDiscard)
  confirmDiscard.props.onClick()
  tree = await harness.settle(component, {})
  assert.equal(findNode(tree, (node) => node.props?.role === 'dialog'), null)
})

// ---------------------------------------------------------------------------
// CR2 新增：默认关、首屏/样式生命周期、按需块、错误态
// ---------------------------------------------------------------------------
test('page: default backend local shows the backend-off hint instead of the empty state; settings shows the backend row', async () => {
  const handler = baseHandler(LOCAL_STATE, {
    '/api/credentials-vaultwarden/credentials': () => jsonResponse({ ok: true, value: [] }),
    '/api/credentials-vaultwarden/private-records': () => jsonResponse({ ok: true, value: [] }),
  })
  const { harness, component } = await mountPage(handler)
  let tree = await harness.settle(component, {})
  const text = textOf(tree)
  assert.ok(text.includes(zh.backendOffTitle), 'backend-off title')
  assert.ok(text.includes(zh.backendOffHint), 'backend-off hint')
  assert.equal(text.includes(zh.emptyTitle), false, 'local backend is not an empty vault')
  assert.equal(text.includes(zh.emptyHint), false)
  // L1：默认 local 后端下不再同时显示旧的 `unconfiguredHint`（它漏了 backend 条件）。
  assert.equal(text.includes(zh.unconfiguredHint), false, 'local backend must not show the legacy unconfiguredHint')

  // 连接设置里有一行「后端」= local。
  const settingsButton = findNode(tree, (node) => node.type === 'button' && textOf(node) === zh.connectionSettings)
  assert.ok(settingsButton)
  settingsButton.props.onClick()
  tree = await harness.settle(component, {})
  const dialog = findNode(tree, (node) => node.props?.role === 'dialog')
  assert.ok(dialog)
  const dialogText = textOf(dialog)
  assert.ok(dialogText.includes(zh.backendLabel))
  assert.ok(dialogText.includes(zh.backendLocal))
  assert.ok(dialogText.includes(zh.backendOffHint))
  assert.equal(dialogText.includes(zh.unconfiguredHint), false, 'settings dialog must not show the legacy unconfiguredHint')
  const backendRow = findNode(
    dialog,
    (node) => node.props?.className === 'dsh-cv-row' && textOf(node).includes(zh.backendLabel),
  )
  assert.ok(backendRow, 'settings dialog has a backend row')
  assert.ok(textOf(backendRow).includes(zh.backendLocal), 'backend row says local')
  assert.equal(textOf(backendRow).includes(zh.backendVaultwarden), false, 'backend row is not vaultwarden')
})

test('page: no available backend (backend: null) shows the unavailable panel, not the empty state; settings says unavailable', async () => {
  const NONE_STATE = {
    state: 'error', backend: null, configured: false, serverUrl: '', account: '',
    writable: false, readOnly: false, lastSyncAt: null,
    lastError: { code: 'vaultwarden-unavailable', message: 'no credentials backend is active' },
    counts: { refs: 0, records: 0, credentials: 0 }, legacy: { available: false, imported: false, importedAt: null },
  }
  const handler = baseHandler(NONE_STATE, {
    '/api/credentials-vaultwarden/credentials': () => jsonResponse({ ok: true, value: [] }),
    '/api/credentials-vaultwarden/private-records': () => jsonResponse({ ok: true, value: [] }),
  })
  const { harness, component } = await mountPage(handler)
  let tree = await harness.settle(component, {})
  const text = textOf(tree)
  assert.ok(text.includes(zh.backendUnavailableTitle), 'unavailable title is rendered when backend is null')
  assert.ok(text.includes(zh.errVaultwardenUnavailable), 'unavailable hint names the failure')
  assert.equal(text.includes(zh.emptyTitle), false, 'no backend must not pretend the vault is empty')
  assert.equal(text.includes(zh.backendOffTitle), false, 'no backend is not the backend-off (local) state')

  // 连接设置：后端行写「凭证后端不可用」，不是 local / vaultwarden。
  const settingsButton = findNode(tree, (node) => node.type === 'button' && textOf(node) === zh.connectionSettings)
  assert.ok(settingsButton)
  settingsButton.props.onClick()
  tree = await harness.settle(component, {})
  const dialog = findNode(tree, (node) => node.props?.role === 'dialog')
  assert.ok(dialog)
  const dialogText = textOf(dialog)
  assert.ok(dialogText.includes(zh.backendUnavailableTitle))
  assert.ok(dialogText.includes(zh.errVaultwardenUnavailable))
  // 只看「后端」那一行：它写 unavailable，不写 local / vaultwarden（对话框别处可能带
  // `vaultwarden-unavailable` 错误码，不能按整段文本判）。
  const backendRow = findNode(
    dialog,
    (node) => node.props?.className === 'dsh-cv-row' && textOf(node).includes(zh.backendLabel),
  )
  assert.ok(backendRow, 'settings dialog has a backend row')
  assert.ok(textOf(backendRow).includes(zh.backendUnavailableTitle), 'backend row says unavailable')
  assert.equal(textOf(backendRow).includes(zh.backendLocal), false, 'backend row is not local')
  assert.equal(textOf(backendRow).includes(zh.backendVaultwarden), false, 'backend row is not vaultwarden')
})

test('page: first paint is the loading shell, style is injected once with the frozen attribute, unmount removes it', async () => {
  const pending = () => new Promise(() => {})
  const { harness, component, registration } = await mountPage(pending)
  assert.equal(registration.chunk, 'client.CredentialsPage.js')

  const first = harness.render(component, {})
  const firstText = textOf(first)
  assert.ok(firstText.includes(zh.loadingCredentials), 'first paint shows the loading placeholder')
  assert.equal(firstText.includes(zh.emptyTitle), false, 'no empty state before the fetch returns')
  const root = findNode(first, (node) => node.props?.className === PAGE_CLASS)
  assert.ok(root, 'page root')
  assert.equal(root.props['data-harness-page'], PAGE_MARKER)

  assert.equal(harness.styles.length, 1, 'exactly one style element injected')
  const style = harness.styles[0]
  assert.ok(Object.prototype.hasOwnProperty.call(style.attributes, STYLE_ATTRIBUTE))
  assert.match(style.textContent, /\.dsh-cv-page\{/)

  harness.unmount()
  assert.equal(style.removed, true, 'style removed on unmount')
})

test('bundle: dist/client.js references the page chunk via require.async and carries no page code', async () => {
  assert.ok(fs.existsSync(ENTRY_FILE), BUILD_HINT)
  const entry = fs.readFileSync(ENTRY_FILE, 'utf8')
  assert.match(entry, /require\.async\("\.\/client\.CredentialsPage\.js"\)/)
  assert.equal(entry.includes('dsh-cv-page'), false, 'entry carries no CredentialsPage DOM code')

  const chunk = fs.readFileSync(CHUNK_FILE, 'utf8')
  assert.ok(chunk.includes('dsh-cv-page'), 'chunk carries the page DOM')
  assert.ok(chunk.includes(PAGE_MARKER), 'chunk carries the page marker')
  assert.ok(chunk.length > 400, 'chunk is not a stub')
})

test('page: state read failure (503 or network) shows the error banner with retry and no empty state', async () => {
  const fail = (kind) => async () => {
    if (kind === 'network') throw new Error('network down')
    return jsonResponse({ ok: false, error: { code: 'vaultwarden-unavailable', message: 'down' } }, 503)
  }
  const errorBanner = (tree) =>
    findNode(
      tree,
      (node) => node.props?.role === 'alert' && String(node.props?.className ?? '').includes('dsh-cv-banner-error'),
    )
  // 只有 /state 失败（503 / 网络错）：状态错误横幅 + 重试；列表照常显示，不冒充空态。
  for (const kind of ['http', 'network']) {
    const { harness, component } = await mountPage(baseHandler(READY_STATE, { [EMPTY_STATE_OVERRIDE]: fail(kind) }))
    const tree = await harness.settle(component, {})
    const text = textOf(tree)
    const banner = errorBanner(tree)
    assert.ok(banner, `${kind}: state failure renders an error banner`)
    assert.ok(textOf(banner).includes(zh.errVaultwardenUnavailable), `${kind}: banner names the failure`)
    assert.ok(
      findNode(banner, (node) => node.type === 'button' && textOf(node) === zh.retry),
      `${kind}: banner offers retry`,
    )
    assert.ok(text.includes('API_TOKEN'), `${kind}: the credential list still renders`)
    assert.equal(text.includes(zh.emptyTitle), false, `${kind}: state failure is not an empty state`)
  }
  // 整个后端不可用（state 与列表都失败）：错误横幅 + 重试，列表给错误而不是空态。
  for (const kind of ['http', 'network']) {
    const { harness, component } = await mountPage(fail(kind))
    const tree = await harness.settle(component, {})
    const text = textOf(tree)
    const banner = errorBanner(tree)
    assert.ok(banner, `${kind}: state failure renders an error banner`)
    assert.ok(textOf(banner).includes(zh.errVaultwardenUnavailable), `${kind}: banner names the failure`)
    assert.ok(
      findNode(banner, (node) => node.type === 'button' && textOf(node) === zh.retry),
      `${kind}: banner offers retry`,
    )
    const listFailure = fill(zh.credentialsLoadFailed, { message: errorText('vaultwarden-unavailable') })
    assert.ok(text.includes(listFailure), `${kind}: list failure shows the error copy`)
    assert.equal(text.includes(zh.emptyTitle), false, `${kind}: failure is not an empty state`)
    assert.ok(
      findNodes(tree, (node) => node.type === 'button' && textOf(node) === zh.retry).length >= 2,
      `${kind}: both the state banner and the list failure offer retry`,
    )
  }
})
