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
test('页面块只 require 宿主表模块与构建器共享块，源码无旧全局与明文落盘路径，8 条路由与方法配对冻结，样式无字面色，只登记 cockpit.page', async () => {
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
  // 阶段 2 试点：对话框/标签栏/表单字段/开关/表格/提示的可访问性改由共享组件
  // `@dsh-harness/ui-react` 提供（页面不再手写 role/aria-modal/键盘循环）；这里查页面是否真的
  // 用了这些组件，渲染出来的 role/aria/键盘行为在下面的运行时测试里断言。
  assert.match(code, /from '@dsh-harness\/ui-react'/)
  for (const component of [
    'Dialog',
    'ConfirmDialog',
    'Tabs',
    'Field',
    'Switch',
    'StatusAlert',
    'EmptyState',
    'Loading',
    'Table',
    'Input',
    'Textarea',
    'Button',
    'Badge',
    'SettingsGroup',
    'SettingsRow',
  ]) {
    assert.match(code, new RegExp(`<${component}[\\s>/]`), `页面源码使用共享组件 <${component}>`)
  }
  // 自造的弹窗外壳已删（改用共享 Dialog，模态行为走宿主 useModalLayer）。
  assert.equal(fs.existsSync(path.join(CLIENT_DIR, 'Modal.tsx')), false, 'Modal.tsx 已删除，改用共享 Dialog')
  // 页面自己还保留的 alert 语义只有「放弃确认」与删除错误这类动作性提示。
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
  assert.equal(CREDENTIALS_CSS.includes('--dsw-alias-'), false, '页面样式改用设计系统角色变量，不再用宿主 --dsw-alias-* 别名')
  assert.match(CREDENTIALS_CSS, /var\(--text\)/)
  assert.match(CREDENTIALS_CSS, /var\(--text-2\)/)
  assert.match(CREDENTIALS_CSS, /var\(--accent\)/)
  assert.match(CREDENTIALS_CSS, /var\(--danger\)/)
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

  // 构建产物：加载壳 id/chunk 固定；页面块只 require 宿主表模块与构建器声明的同目录共享块，
  // 导出 CredentialsPage。tsdown 把两页共用的 ui-react 拆成 `client.src.js`（`deps` 字段声明），
  // 页面块不再自己内联一份；共享块也只 require 宿主模块表里的模块，没有第二份 React。
  const loaded = await mountPage(baseHandler(READY_STATE))
  assert.equal(loaded.registration.id, 'dsh-harness')
  assert.equal(loaded.registration.chunk, 'client.CredentialsPage.js')
  assert.deepEqual([...loaded.registration.deps], ['./client.src.js'])
  assert.deepEqual(loaded.required, ['react', './client.src.js', 'react/jsx-runtime'])
  assert.deepEqual(loaded.sharedRequired, [
    'react',
    'react/jsx-runtime',
    'react-dom',
    '@deepseek-ai/dsh-client-ui-primitives',
  ])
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
  let visited = new Set()
  let nextId = 0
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
    // 共享组件（Field / Switch / Tabs / Dialog）用到的那几项 React API。
    useId() {
      const { inst, i } = hookAt(undefined)
      if (!(i in inst.hooks) || inst.hooks[i] === undefined) {
        nextId += 1
        inst.hooks[i] = `:r${nextId}:`
      }
      return inst.hooks[i]
    },
    forwardRef(render) {
      const Wrapped = (props) => render(props, null)
      Wrapped.displayName = render.name || 'ForwardRef'
      return Wrapped
    },
    cloneElement(element, extraProps) {
      return { ...element, props: { ...(element.props ?? {}), ...(extraProps ?? {}) } }
    },
    isValidElement(value) {
      return value !== null && typeof value === 'object' && 'type' in value && 'props' in value
    },
  }
  const jsxRuntime = { jsx, jsxs: jsx, Fragment: React.Fragment }
  const listeners = new Map()
  const documentStub = {
    documentElement: { lang: 'zh-CN' },
    activeElement: null,
    // Dialog 的 portal 目标（createPortal 在假 react-dom 里是直通，但组件会先读 document.body）。
    body: {},
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn)
    },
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
      visited.add(key)
      let inst = instances.get(key)
      if (!inst) { inst = { hooks: [], cursor: 0 }; instances.set(key, inst) }
      inst.cursor = 0
      const previous = current
      current = inst
      // 子节点按 JSX 传入的原样交给组件：单个子元素就是元素本身（Field 的 isValidElement /
      // cloneElement 依赖这一点），多个才是数组；没有 children 时是 undefined（与 React 一致）。
      const childArg = 'children' in props
        ? props.children
        : children.length === 0
          ? undefined
          : children.length === 1
            ? children[0]
            : children
      let output
      try { output = type({ ...props, children: childArg }) } finally { current = previous }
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
      visited = new Set()
      const tree = renderNode({ type: component, props, children: [] }, 'root')
      // 卸载清理：本轮没再渲染到的实例（例如关掉的 Dialog）跑掉 effect cleanup，
      // 焦点恢复（useModalLayer）与 keydown 监听解除才会发生 —— 与真实 React 卸载一致。
      for (const [key, inst] of [...instances.entries()]) {
        if (visited.has(key)) continue
        for (const hook of inst.hooks) {
          if (hook && typeof hook.cleanup === 'function') hook.cleanup()
        }
        instances.delete(key)
      }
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
    /** 模拟一次 document 上的 Escape（宿主 useModalLayer 的监听器会收到）。 */
    pressEscape() {
      const event = {
        key: 'Escape',
        prevented: false,
        stopped: false,
        preventDefault() { this.prevented = true },
        stopPropagation() { this.stopped = true },
      }
      for (const fn of listeners.get('keydown') ?? []) fn(event)
      return { prevented: event.prevented, stopped: event.stopped }
    },
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0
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

/** 表格数据行（`<tr>` 且单元格是 `<td>`；表头行是 `<th>`，不算）。 */
function tableRows(tree) {
  return findNodes(
    tree,
    (node) => node.type === 'tr' && (node.children ?? []).some((cell) => cell !== null && cell.type === 'td'),
  )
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

/**
 * 加载构建产物。
 *
 * 阶段 2 试点（DSG4）：页面块（`client.CredentialsPage.js`）只允许 require 宿主模块表里的
 * 模块（react / react/jsx-runtime / react-dom / `@deepseek-ai/dsh-client-ui-primitives`）以及
 * 构建器在 `deps` 里声明的同目录共享块（`./client.src.js`，两页共用的 `@dsh-harness/ui-react`）。
 * 宿主模块用假实现：
 *   - `react-dom` 只用到 `createPortal`（直通，不真挂 body）；
 *   - `@deepseek-ai/dsh-client-ui-primitives` 只用到 `useModalLayer`（按真实契约：open 时监听
 *     document keydown、Escape 调 close、卸载时把焦点还给打开前的元素）。
 */
async function mountPage(handler, extraGlobals = {}) {
  assert.ok(fs.existsSync(CHUNK_FILE), BUILD_HINT)
  const harness = createHarness(handler)
  const hostRequire = (specifier) => {
    if (specifier === 'react') return harness.React
    if (specifier === 'react/jsx-runtime') return harness.jsxRuntime
    if (specifier === 'react-dom') return { createPortal: (node) => node }
    if (specifier === '@deepseek-ai/dsh-client-ui-primitives') {
      return {
        useModalLayer(_ref, open, onClose) {
          const closeRef = harness.React.useRef(onClose)
          closeRef.current = onClose
          harness.React.useEffect(() => {
            if (!open) return undefined
            const previous = harness.document.activeElement
            const onKeyDown = (event) => {
              if (event.key !== 'Escape') return
              event.preventDefault?.()
              event.stopPropagation?.()
              closeRef.current?.()
            }
            harness.document.addEventListener('keydown', onKeyDown)
            return () => {
              harness.document.removeEventListener('keydown', onKeyDown)
              if (previous && typeof previous.focus === 'function') previous.focus()
            }
          }, [open])
        },
        useDismissOnOutsidePointer() {},
        focusWithoutRing() {},
        closeTopModal() {},
        isBehindModal() { return false },
        modalSelector: '',
      }
    }
    throw new Error(`unexpected require('${specifier}')`)
  }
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

  // 共享块（ui-react 的构建产物）：只在页面块真的 require 它时加载，记下它自己的 require 列表。
  let shared = null
  let sharedRequired = null
  const loadShared = () => {
    if (shared !== null) return shared
    const sharedFile = path.join(DIST_DIR, 'client.src.js')
    assert.ok(fs.existsSync(sharedFile), '缺少 dist/client.src.js（页面块 deps 声明的共享块）；先跑 dsh-harness:build')
    let sharedRegistration
    vm.runInNewContext(fs.readFileSync(sharedFile, 'utf8'), {
      window: { __ModuleLoader__: { load(entry) { sharedRegistration = entry } } },
      document: harness.document,
      console,
      navigator: { language: 'zh-CN' },
    })
    assert.ok(sharedRegistration, '共享块必须调用 window.__ModuleLoader__.load')
    const sharedReqs = []
    shared = sharedRegistration.factory((specifier) => {
      sharedReqs.push(specifier)
      return hostRequire(specifier)
    })
    sharedRequired = sharedReqs
    return shared
  }

  const required = []
  const exports = registration.factory((specifier) => {
    required.push(specifier)
    if (specifier === './client.src.js') return loadShared()
    return hostRequire(specifier)
  })
  return {
    harness,
    registration,
    required,
    get sharedRequired() { return sharedRequired },
    exports,
    component: exports.CredentialsPage,
    context,
  }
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
  const rows = tableRows(tree)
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
  let rows = tableRows(tree)
  assert.equal(rows.length, 1)
  assert.ok(textOf(rows[0]).includes('API_TOKEN'))

  // Searching for the secret value must not match (list does not carry it).
  const search2 = findNode(tree, (node) => node.type === 'input' && node.props?.type === 'search')
  search2.props.onChange({ target: { value: SENTINEL } })
  tree = await harness.settle(component, {})
  rows = tableRows(tree)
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
  assert.equal(toggle.props['aria-checked'], false)
  toggle.props.onClick()
  tree = await harness.settle(component, {})
  dialog = findNode(tree, (node) => node.props?.role === 'dialog')
  toggle = findNode(dialog, (node) => node.type === 'button' && node.props?.role === 'switch')
  assert.equal(toggle.props['aria-checked'], true)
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
  // Escape 由共享 Dialog 的宿主 useModalLayer 监听 document keydown 处理（不再由页面/弹窗自己写 onKeyDown）。
  const escaped = harness.pressEscape()
  tree = await harness.settle(component, {})
  assert.equal(escaped.prevented, true)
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

  // 共享 Tabs：role=tablist/tab、aria-controls 指向面板 id；面板用 aria-label（tab id 由库生成）。
  const tablist = findNode(tree, (node) => node.props?.role === 'tablist')
  assert.ok(tablist)
  assert.equal(tablist.props['aria-label'], zh.tabsLabel)
  const credTab = findNode(tree, (node) => node.props?.role === 'tab' && textOf(node).includes(zh.tabCredentials))
  assert.ok(credTab)
  assert.equal(credTab.props['aria-selected'], true)
  assert.ok(typeof credTab.props.id === 'string' && credTab.props.id.length > 0, '共享 Tabs 给 tab 生成 id')
  assert.equal(credTab.props['aria-controls'], 'dsh-cv-panel-credentials')
  const firstPanel = findNode(tree, (node) => node.props?.role === 'tabpanel')
  assert.equal(firstPanel.props.id, credTab.props['aria-controls'], 'tab 的 aria-controls 指向面板 id')
  assert.equal(firstPanel.props['aria-label'], zh.tabCredentials)
  let prevented = false
  credTab.props.onKeyDown({ key: 'ArrowRight', preventDefault() { prevented = true }, stopPropagation() {} })
  assert.equal(prevented, true)
  tree = await harness.settle(component, {})
  const privateTab = findNode(tree, (node) => node.props?.role === 'tab' && textOf(node).includes(zh.tabPrivate))
  assert.equal(privateTab.props['aria-selected'], true)
  const panel = findNode(tree, (node) => node.props?.role === 'tabpanel')
  assert.equal(panel.props.id, 'dsh-cv-panel-private')
  assert.equal(panel.props['aria-label'], zh.tabPrivate)
  assert.equal(privateTab.props['aria-controls'], panel.props.id)

  // Back to credentials, open create, type something, then Escape.
  const back = findNode(tree, (node) => node.props?.role === 'tab' && textOf(node).includes(zh.tabCredentials))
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
  harness.pressEscape()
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
  harness.pressEscape()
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
    (node) => String(node.props?.className ?? '').includes('ds-settings-row') && textOf(node).includes(zh.backendLabel),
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
    (node) => String(node.props?.className ?? '').includes('ds-settings-row') && textOf(node).includes(zh.backendLabel),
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
  // 状态错误横幅：共享 StatusAlert（danger → role=alert）+ 重试按钮；旧 `.dsh-cv-banner-error` 皮肤已删。
  const errorBanner = (tree) =>
    findNode(
      tree,
      (node) =>
        node.props?.role === 'alert'
        && String(node.props?.className ?? '').includes('ds-alert--danger')
        && textOf(node).includes(zh.errVaultwardenUnavailable)
        && (node.children ?? []).some((child) => textOf(child).includes(zh.retry)),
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

// ---------------------------------------------------------------------------
// 阶段 2 试点（DSG4）新增：焦点恢复、错误关联、提交中禁用、模态 a11y
// ---------------------------------------------------------------------------
test('page: dialog focus returns to the opener on close (delete confirm)', async () => {
  const { harness, component } = await mountPage(baseHandler(READY_STATE))
  let tree = await harness.settle(component, {})
  assert.equal(harness.listenerCount('keydown'), 0, '没有对话框时不挂 keydown 监听')

  const opener = { focused: 0, focus() { this.focused += 1 } }
  harness.document.activeElement = opener
  const deleteButton = findNode(tree, (node) => node.type === 'button' && textOf(node) === zh.delete)
  deleteButton.props.onClick()
  tree = await harness.settle(component, {})
  const dialog = findNode(tree, (node) => node.props?.role === 'dialog')
  assert.ok(dialog, 'delete confirmation opens as a shared Dialog')
  assert.equal(harness.listenerCount('keydown'), 1, 'Dialog 通过宿主 useModalLayer 挂一次 keydown 监听')
  assert.ok(textOf(dialog).includes(zh.deleteSoftNote))

  harness.pressEscape()
  tree = await harness.settle(component, {})
  assert.equal(findNode(tree, (node) => node.props?.role === 'dialog'), null)
  assert.equal(opener.focused, 1, '关闭后焦点回到打开前的元素')
  assert.equal(harness.listenerCount('keydown'), 0, '关闭后解除 keydown 监听')
})

test('page: client validation errors mark the field (aria-invalid + aria-describedby) and render role=alert', async () => {
  const { harness, component } = await mountPage(baseHandler(READY_STATE))
  let tree = await harness.settle(component, {})
  const add = findNode(tree, (node) => node.type === 'button' && textOf(node) === zh.addCredential)
  add.props.onClick()
  tree = await harness.settle(component, {})
  let dialog = findNode(tree, (node) => node.props?.role === 'dialog')
  let save = findNode(dialog, (node) => node.type === 'button' && textOf(node) === zh.save)
  save.props.onClick()
  tree = await harness.settle(component, {})
  dialog = findNode(tree, (node) => node.props?.role === 'dialog')

  // key 为空 → key 字段 aria-invalid + aria-describedby 指向错误文案（role=alert）。
  let keyInput = findNode(dialog, (node) => node.type === 'input' && node.props?.id === 'dsh-cv-create-key')
  assert.equal(keyInput.props['aria-invalid'], true)
  assert.equal(keyInput.props['aria-describedby'], 'dsh-cv-create-key-error')
  let errorNode = findNode(dialog, (node) => node.props?.id === 'dsh-cv-create-key-error')
  assert.ok(errorNode)
  assert.equal(errorNode.props.role, 'alert')
  assert.equal(textOf(errorNode), zh.clientKeyError)

  // key 合法、value 为空 → 错误落到 value 字段，key 不再 aria-invalid。
  keyInput.props.onChange({ target: { value: 'VALID_KEY' } })
  tree = await harness.settle(component, {})
  dialog = findNode(tree, (node) => node.props?.role === 'dialog')
  save = findNode(dialog, (node) => node.type === 'button' && textOf(node) === zh.save)
  save.props.onClick()
  tree = await harness.settle(component, {})
  dialog = findNode(tree, (node) => node.props?.role === 'dialog')
  const valueInput = findNode(dialog, (node) => node.type === 'textarea' && node.props?.id === 'dsh-cv-create-value')
  assert.equal(valueInput.props['aria-invalid'], true)
  assert.equal(valueInput.props['aria-describedby'], 'dsh-cv-create-value-error')
  errorNode = findNode(dialog, (node) => node.props?.id === 'dsh-cv-create-value-error')
  assert.ok(errorNode)
  assert.equal(errorNode.props.role, 'alert')
  assert.equal(textOf(errorNode), zh.clientValueError)
  keyInput = findNode(dialog, (node) => node.type === 'input' && node.props?.id === 'dsh-cv-create-key')
  assert.notEqual(keyInput.props['aria-invalid'], true, '改好 key 后不再标红')

  // description 含换行 → 错误落到 description 字段。
  valueInput.props.onChange({ target: { value: 'secret' } })
  tree = await harness.settle(component, {})
  dialog = findNode(tree, (node) => node.props?.role === 'dialog')
  const descInput = findNode(dialog, (node) => node.type === 'input' && node.props?.id === 'dsh-cv-create-desc')
  descInput.props.onChange({ target: { value: 'line1\nline2' } })
  tree = await harness.settle(component, {})
  dialog = findNode(tree, (node) => node.props?.role === 'dialog')
  save = findNode(dialog, (node) => node.type === 'button' && textOf(node) === zh.save)
  save.props.onClick()
  tree = await harness.settle(component, {})
  dialog = findNode(tree, (node) => node.props?.role === 'dialog')
  const descAfter = findNode(dialog, (node) => node.type === 'input' && node.props?.id === 'dsh-cv-create-desc')
  assert.equal(descAfter.props['aria-invalid'], true)
  assert.equal(descAfter.props['aria-describedby'], 'dsh-cv-create-desc-error')
  errorNode = findNode(dialog, (node) => node.props?.id === 'dsh-cv-create-desc-error')
  assert.ok(errorNode)
  assert.equal(textOf(errorNode), zh.clientDescriptionError)
})

test('page: submit in flight disables save/cancel/close and ignores Escape', async () => {
  let release = null
  const handler = baseHandler(READY_STATE, {
    '/api/credentials-vaultwarden/credentials/create': () =>
      new Promise((resolve) => {
        release = () => resolve(jsonResponse({ ok: true, value: { key: 'NEW_KEY' } }))
      }),
  })
  const { harness, component } = await mountPage(handler)
  let tree = await harness.settle(component, {})
  const add = findNode(tree, (node) => node.type === 'button' && textOf(node) === zh.addCredential)
  add.props.onClick()
  tree = await harness.settle(component, {})
  let dialog = findNode(tree, (node) => node.props?.role === 'dialog')
  const keyInput = findNode(dialog, (node) => node.type === 'input' && node.props?.id === 'dsh-cv-create-key')
  const valueInput = findNode(dialog, (node) => node.type === 'textarea' && node.props?.id === 'dsh-cv-create-value')
  keyInput.props.onChange({ target: { value: 'NEW_KEY' } })
  valueInput.props.onChange({ target: { value: 'secret' } })
  tree = await harness.settle(component, {})
  dialog = findNode(tree, (node) => node.props?.role === 'dialog')
  const save = findNode(dialog, (node) => node.type === 'button' && textOf(node) === zh.save)
  save.props.onClick()
  tree = await harness.settle(component, {})

  // POST 未返回：对话框 aria-busy、保存按钮 loading + disabled、取消/关闭禁用、Escape 不关。
  dialog = findNode(tree, (node) => node.props?.role === 'dialog')
  assert.ok(dialog, '提交中对话框保持打开')
  assert.equal(dialog.props['aria-busy'], true)
  const busySave = findNode(dialog, (node) => node.type === 'button' && textOf(node) === zh.creating)
  assert.ok(busySave, '保存按钮文案切到提交中')
  assert.equal(busySave.props.disabled, true)
  assert.equal(busySave.props['aria-busy'], true)
  const cancel = findNode(dialog, (node) => node.type === 'button' && textOf(node) === zh.cancel)
  assert.equal(cancel.props.disabled, true, '提交中取消被禁用')
  const closeButton = findNode(dialog, (node) => node.type === 'button' && node.props?.['aria-label'] === zh.close)
  assert.ok(closeButton, '对话框右上角关闭按钮在（共享 IconButton）')
  assert.equal(closeButton.props.disabled, true, '提交中关闭按钮被禁用')
  harness.pressEscape()
  tree = await harness.settle(component, {})
  assert.ok(findNode(tree, (node) => node.props?.role === 'dialog'), '提交中 Escape 不关闭')

  // 请求返回后正常收尾：对话框关闭、提示 created。
  assert.equal(typeof release, 'function', 'POST 已发出')
  release()
  tree = await harness.settle(component, {})
  assert.equal(findNode(tree, (node) => node.props?.role === 'dialog'), null)
  assert.ok(textOf(tree).includes(zh.created))
})

test('page: shared Dialog exposes role=dialog, aria-modal, aria-labelledby and a labelled title', async () => {
  const { harness, component } = await mountPage(baseHandler(READY_STATE))
  let tree = await harness.settle(component, {})
  const settingsButton = findNode(tree, (node) => node.type === 'button' && textOf(node) === zh.connectionSettings)
  settingsButton.props.onClick()
  tree = await harness.settle(component, {})
  const dialog = findNode(tree, (node) => node.props?.role === 'dialog')
  assert.ok(dialog)
  assert.equal(dialog.props['aria-modal'], 'true')
  const titleId = dialog.props['aria-labelledby']
  assert.ok(typeof titleId === 'string' && titleId.length > 0, '对话框标题通过 aria-labelledby 关联')
  const heading = findNode(dialog, (node) => node.props?.id === titleId)
  assert.ok(heading)
  assert.equal(heading.type, 'h2')
  assert.equal(textOf(heading), zh.connectionSettings)
  assert.equal(harness.listenerCount('keydown'), 1, '打开时挂一次 keydown 监听')

  const close = findNode(dialog, (node) => node.type === 'button' && node.props?.['aria-label'] === zh.close)
  assert.ok(close, '右上角关闭按钮带 aria-label')
  close.props.onClick()
  tree = await harness.settle(component, {})
  assert.equal(findNode(tree, (node) => node.props?.role === 'dialog'), null)
  assert.equal(harness.listenerCount('keydown'), 0, '关闭后解除监听')
})
