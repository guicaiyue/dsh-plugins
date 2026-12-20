import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import vm from 'node:vm'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PACKAGE = path.join(HERE, '..')
const CLIENT = path.join(PACKAGE, 'client', 'client.js')
const NS = 'credentialsVaultwarden'
const PANEL_ID = 'credentials-vaultwarden'

function loadBundle() {
  let registration
  const styles = []
  const documentStub = {
    visibilityState: 'visible',
    activeElement: null,
    createElement: tag => ({
      tag,
      textContent: '',
      attributes: {},
      setAttribute(key, value) { this.attributes[key] = value },
      remove() { this.removed = true },
    }),
    head: { appendChild: node => styles.push(node) },
  }
  const windowStub = {
    __ModuleLoader__: { load(entry) { registration = entry } },
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {},
  }
  const context = {
    window: windowStub,
    document: documentStub,
    console,
    setInterval: windowStub.setInterval,
    clearInterval: windowStub.clearInterval,
    setTimeout: windowStub.setTimeout,
    clearTimeout: windowStub.clearTimeout,
  }
  return {
    async run() {
      vm.runInNewContext(await readFile(CLIENT, 'utf8'), context)
      return { registration, styles }
    },
  }
}

function makeReactStub() {
  return {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: Symbol('Fragment'),
    useState: value => [value, () => {}],
    useEffect: () => {},
    useCallback: fn => fn,
    useRef: value => ({ current: value }),
    useMemo: fn => fn(),
  }
}

function makeApplyContext() {
  const localeRegisters = []
  const slotRegisters = []
  const cleanups = []
  const injectedOwners = []
  const t = (key, params) => {
    if (params === undefined) return `t:${key}`
    return `t:${key}:${JSON.stringify(params)}`
  }
  const ctx = {
    effect(fn) {
      const cleanup = fn()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
      return cleanup
    },
    locale: {
      register(namespace, dictionaries) {
        localeRegisters.push({ namespace, dictionaries })
        return () => {}
      },
      bind() {
        return t
      },
    },
    slots: {
      inject(owner, callback) {
        injectedOwners.push(owner)
        return callback()
      },
      register(config, component) {
        slotRegisters.push({ config, component })
        return () => {}
      },
    },
  }
  return { ctx, localeRegisters, slotRegisters, cleanups, injectedOwners, t }
}

test('client bundle registers the console page and requires only react', async () => {
  const source = await readFile(CLIENT, 'utf8')
  assert.match(source, /window\.__ModuleLoader__\.load\(/)
  assert.match(source, /id: '@xirizhi\/dsh-credentials-vaultwarden'/)
  assert.equal(/require\(['"]@deepseek-ai\//.test(source), false)
  assert.equal(/require\(['"](?!react['"])/.test(source), false)

  // Host routes: lists and status only; plaintext only over POST.
  for (const route of [
    '/api/credentials-vaultwarden/state',
    '/api/credentials-vaultwarden/credentials',
    '/api/credentials-vaultwarden/credentials/reveal',
    '/api/credentials-vaultwarden/credentials/create',
    '/api/credentials-vaultwarden/credentials/update',
    '/api/credentials-vaultwarden/credentials/delete',
    '/api/credentials-vaultwarden/private-records',
    '/api/credentials-vaultwarden/private-records/get',
  ]) {
    assert.ok(source.includes(route), `client references ${route}`)
  }
  assert.match(source, /callApi\('POST', API\.reveal/)
  assert.match(source, /callApi\('GET', API\.credentials\)/)
  assert.match(source, /callApi\('GET', API\.records\)/)

  // Plaintext never touches persistent or ambient surfaces.
  assert.equal(/localStorage|sessionStorage/.test(source), false)
  assert.equal(/document\.cookie/.test(source), false)
  assert.equal(/console\.(log|info|warn|error|debug)/.test(source), false)
  assert.equal(/location\.(href|assign|replace)|history\.(pushState|replaceState)/.test(source), false)
  assert.equal(/URLSearchParams|\?key=/.test(source), false)

  // The list value is masked by default and only revealed through the POST route.
  assert.match(source, /valueMasked/)
  assert.match(source, /navigator\.clipboard\.writeText/)

  // Accessibility contracts the page relies on.
  assert.match(source, /role: 'dialog'/)
  assert.match(source, /'aria-modal': 'true'/)
  assert.match(source, /'role': 'tablist'|role: 'tablist'/)
  assert.match(source, /role: 'tab'/)
  assert.match(source, /ArrowRight/)
  assert.match(source, /ArrowLeft/)
  assert.match(source, /event\.key === 'Escape'/)
  assert.match(source, /role: 'alert'/)

  // CSS stays on the .dsh-cv-* prefix with host tokens, never literal colors.
  const cssMatch = /const CSS = `([\s\S]*?)`/.exec(source)
  assert.ok(cssMatch, 'CSS template literal present')
  const css = cssMatch[1]
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(css), false)
  assert.equal(/rgb\(|rgba\(|hsl\(|hsla\(/.test(css), false)
  assert.match(css, /var\(--dsw-alias-label-primary\)/)
  assert.match(css, /@media \(max-width:720px\)/)

  const loaded = await loadBundle().run()
  assert.ok(loaded.registration)
  assert.equal(loaded.registration.id, '@xirizhi/dsh-credentials-vaultwarden')

  const requireStub = id => {
    assert.equal(id, 'react')
    return makeReactStub()
  }
  const pluginModule = loaded.registration.factory(requireStub)
  assert.equal(pluginModule.name, '@xirizhi/dsh-credentials-vaultwarden')
  assert.deepEqual(Array.from(pluginModule.inject), ['slots', 'locale'])

  const { ctx, localeRegisters, slotRegisters, cleanups, injectedOwners, t } = makeApplyContext()
  pluginModule.apply(ctx)

  assert.deepEqual(injectedOwners, ['cockpit.page'])
  assert.equal(localeRegisters.length, 1)
  assert.equal(localeRegisters[0].namespace, NS)
  assert.deepEqual(Object.keys(localeRegisters[0].dictionaries).sort(), ['en', 'zh'])
  assert.equal(slotRegisters.length, 1)
  assert.equal(slotRegisters.some(entry => entry.config.name === 'sidebar.panellist'), false)
  assert.equal(slotRegisters.some(entry => entry.config.name === 'main'), false)

  const consolePage = slotRegisters.find(entry => entry.config.name === 'cockpit.page')
  assert.ok(consolePage)
  assert.equal(consolePage.config.key, PANEL_ID)
  assert.equal(consolePage.config.order, 30)
  assert.equal(consolePage.config.locale, NS)
  assert.equal(consolePage.config.label(), 't:nav')
  assert.equal(typeof consolePage.config.inject, 'function')
  assert.equal(consolePage.config.inject().t('nav'), 't:nav')
  assert.equal(typeof consolePage.component, 'function')

  // First render is the loading shell: no empty state before data arrives.
  const pageTree = consolePage.component({ t })
  assert.equal(pageTree.type, 'div')
  assert.equal(pageTree.props.className, 'dsh-cv-page')

  // Connection settings now live inside the page, not in DSH Settings.
  assert.equal(slotRegisters.some(entry => entry.config.name === 'settings.section'), false)

  // Style cleanup removes the injected style element.
  assert.equal(loaded.styles.length, 1)
  assert.ok(loaded.styles[0].attributes['data-dsh-credentials-vaultwarden'] !== undefined)
  for (const cleanup of cleanups) cleanup()
  assert.equal(loaded.styles[0].removed, true)
})

test('client locale dictionaries and locale/*.json stay key-synchronized', async () => {
  const loaded = await loadBundle().run()
  const pluginModule = loaded.registration.factory(() => makeReactStub())
  const dictionaries = []
  pluginModule.apply({
    effect: fn => fn(),
    locale: {
      register(namespace, value) {
        dictionaries.push(value)
        return () => {}
      },
      bind: () => key => key,
    },
    slots: { inject: (_owner, callback) => callback(), register: () => () => {} },
  })
  const { en, zh } = dictionaries[0]
  const localeEn = JSON.parse(await readFile(path.join(PACKAGE, 'locale', 'en.json'), 'utf8'))
  const localeZh = JSON.parse(await readFile(path.join(PACKAGE, 'locale', 'zh.json'), 'utf8'))
  assert.equal(typeof localeEn.meta.title, 'string')
  assert.equal(typeof localeEn.meta.description, 'string')
  assert.equal(typeof localeZh.meta.title, 'string')
  assert.equal(typeof localeZh.meta.description, 'string')

  const uiKeys = object => Object.keys(object).filter(key => key !== 'meta').sort()
  assert.deepEqual(Object.keys(en).sort(), uiKeys(localeEn))
  assert.deepEqual(Object.keys(zh).sort(), uiKeys(localeZh))
  assert.deepEqual(uiKeys(localeEn), uiKeys(localeZh))
  for (const key of Object.keys(en)) {
    assert.equal(typeof en[key], 'string', `en.${key}`)
    assert.equal(typeof zh[key], 'string', `zh.${key}`)
    assert.equal(en[key], localeEn[key], `client en.${key} matches locale/en.json`)
    assert.equal(zh[key], localeZh[key], `client zh.${key} matches locale/zh.json`)
  }

  // Copy required by the page contract: navigation, tabs, states, dialogs, errors.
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
  assert.equal(zh.nav, '凭证库')
  assert.equal(en.nav, 'Credential vault')
  assert.equal(zh.tabCredentials, '凭证')
  assert.equal(zh.tabPrivate, '插件私有状态')
  assert.match(zh.deleteSoftNote, /软删除/)
  assert.match(zh.deleteSoftNote, /\.credentials\.yaml/)
  assert.match(zh.privateIntro, /只读/)
  assert.match(zh.readOnlyHint, /只读/)

  // The metadata must disclose the plaintext-password tradeoff and bundle-level rollback.
  for (const description of [localeEn.meta.description, localeZh.meta.description]) {
    assert.match(description, /cordis\.patch\.yml/)
    assert.match(description, /dump-config/)
    assert.match(description, /bundle/i)
  }
})

// ---------------------------------------------------------------------------
// A tiny stateful renderer (no DOM, no React install) so the page's render
// paths, fetch wiring, and plaintext lifecycle can be exercised. Each function
// component instance keeps its own hook store, keyed by its position in the
// tree, so nested components (the modal) behave like they do under React.
// ---------------------------------------------------------------------------
function createHarness(initialFetch) {
  const instances = new Map()
  let current = null
  let pending = []
  const calls = []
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
  const documentStub = {
    activeElement: null,
    createElement: tag => ({
      tag, textContent: '', attributes: {},
      setAttribute(key, value) { this.attributes[key] = value },
      remove() { this.removed = true },
    }),
    head: { appendChild: () => {} },
  }
  const fetchStub = async (url, init = {}) => {
    calls.push({ url, method: init.method ?? 'GET', body: init.body === undefined ? undefined : JSON.parse(init.body) })
    return fetchImpl(url, init)
  }
  const flush = async () => {
    for (let i = 0; i < 20; i += 1) {
      await Promise.resolve()
      await new Promise(resolve => setImmediate(resolve))
    }
  }
  const renderNode = (node, path) => {
    if (node === null || node === undefined || typeof node !== 'object') return node
    if (Array.isArray(node)) return node.map((child, index) => renderNode(child, `${path}/${index}`))
    const { type, props, children } = node
    if (typeof type === 'function') {
      const key = `${path}:${type.name || 'fn'}`
      let inst = instances.get(key)
      if (!inst) { inst = { hooks: [], cursor: 0 }; instances.set(key, inst) }
      inst.cursor = 0
      const previous = current
      current = inst
      let output
      try { output = type({ ...props, children }) } finally { current = previous }
      return { type, props, children: [renderNode(output, `${key}/out`)] }
    }
    const next = { ...node, props, children: children.map((child, index) => renderNode(child, `${path}/i${index}`)) }
    return next
  }
  return {
    React,
    calls,
    document: documentStub,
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
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return (node.children ?? []).map(textOf).join('')
}

function jsonResponse(payload, status = 200) {
  return { ok: status >= 200 && status < 300, status, async json() { return payload } }
}

async function mountPage(handler, extraGlobals = {}) {
  const harness = createHarness(handler)
  let registration
  const context = {
    window: { __ModuleLoader__: { load(entry) { registration = entry } } },
    document: harness.document,
    fetch: harness.fetch,
    console,
    navigator: { clipboard: { writeText: async () => {} } },
    TextEncoder,
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {},
    ...extraGlobals,
  }
  vm.runInNewContext(await readFile(CLIENT, 'utf8'), context)
  const pluginModule = registration.factory(() => harness.React)
  const slots = []
  pluginModule.apply({
    effect: fn => fn(),
    locale: { register: () => () => {}, bind: () => key => key },
    slots: {
      inject: (_owner, callback) => callback(),
      register: (config, component) => { slots.push({ config, component }); return () => {} },
    },
  })
  const component = slots.find(entry => entry.config.name === 'cockpit.page').component
  return { harness, component, context }
}

const READY_STATE = {
  state: 'ready', configured: true, serverUrl: 'https://vault.example', account: 'user@example',
  writable: true, readOnly: false, lastSyncAt: null, lastError: null,
  counts: { refs: 2, records: 1 }, legacy: { available: true, imported: true, importedAt: null },
}
const LIST = [
  { key: 'API_TOKEN', description: 'demo', hasValue: true, updatedAt: '2026-01-02T03:04:05.000Z' },
  { key: 'DB_URL', description: '', hasValue: true },
]
const RECORDS = [{ key: 'plugin.record', kind: 'browser-session', updatedAt: null }]
const SENTINEL = 'SECRET-SENTINEL'

function baseHandler(state, overrides = {}) {
  return async (url, init) => {
    const path = url.replace('https://x', '')
    if (overrides[path]) return overrides[path](init)
    if (path.endsWith('/state')) return jsonResponse({ ok: true, value: state })
    if (path.endsWith('/credentials')) return jsonResponse({ ok: true, value: LIST })
    if (path.endsWith('/private-records')) return jsonResponse({ ok: true, value: RECORDS })
    if (path.endsWith('/credentials/reveal')) return jsonResponse({ ok: true, value: { key: 'API_TOKEN', value: SENTINEL } })
    if (path.endsWith('/private-records/get')) {
      return jsonResponse({ ok: true, value: { key: 'plugin.record', kind: 'browser-session', updatedAt: null, summary: { hasKey: true, hasEnv: true, envNames: ['A', 'B'] } } })
    }
    return jsonResponse({ ok: false, error: { code: 'invalid-request', message: 'no' } }, 400)
  }
}

const t = (key, params) => (params === undefined ? key : `${key}(${params.message ?? params.code ?? ''})`)

test('page: loading first, then masked rows; reveal is POST-only and clears on tab switch', async () => {
  const { harness, component } = await mountPage(baseHandler(READY_STATE))

  const first = harness.render(component, { t })
  assert.equal(textOf(first).includes('emptyTitle'), false, 'no empty state while loading')
  assert.ok(textOf(first).includes('loadingCredentials'))

  const tree = await harness.settle(component, { t })
  const text = textOf(tree)
  assert.ok(text.includes('API_TOKEN'))
  assert.ok(text.includes('DB_URL'))
  assert.ok(text.includes('valueMasked'), 'values are masked by default')
  assert.equal(text.includes(SENTINEL), false, 'plaintext never arrives with the list')

  const readPaths = harness.calls.map(call => `${call.method} ${call.url}`)
  assert.ok(readPaths.includes('GET /api/credentials-vaultwarden/state'))
  assert.ok(readPaths.includes('GET /api/credentials-vaultwarden/credentials'))
  assert.ok(readPaths.includes('GET /api/credentials-vaultwarden/private-records'))
  assert.equal(harness.calls.some(call => call.url.includes('/credentials/reveal')), false, 'no reveal before user action')

  // Click Show on the first row.
  const rows = findNodes(tree, node => node.props.className === 'dsh-cv-trow')
  assert.equal(rows.length, 2)
  const showButton = findNode(rows[0], node => node.type === 'button' && textOf(node) === 'show')
  assert.ok(showButton)
  showButton.props.onClick()
  const revealedTree = await harness.settle(component, { t })
  const revealCall = harness.calls.find(call => call.url.endsWith('/credentials/reveal'))
  assert.ok(revealCall, 'reveal requested on Show')
  assert.equal(revealCall.method, 'POST')
  assert.deepEqual(revealCall.body, { key: 'API_TOKEN' })
  assert.ok(textOf(revealedTree).includes(SENTINEL), 'value shown after reveal')

  // Switching tabs clears the revealed value from memory.
  const privateTab = findNode(revealedTree, node => node.props.role === 'tab' && textOf(node).includes('tabPrivate'))
  assert.ok(privateTab)
  privateTab.props.onClick()
  const switched = await harness.settle(component, { t })
  assert.equal(textOf(switched).includes(SENTINEL), false, 'plaintext dropped on tab switch')

  // Private-state detail shows only non-secret summary fields.
  const recordButton = findNode(switched, node => node.type === 'button' && textOf(node) === 'viewRecord')
  assert.ok(recordButton)
  recordButton.props.onClick()
  const detail = await harness.settle(component, { t })
  const dialog = findNode(detail, node => node.props.role === 'dialog')
  assert.ok(dialog, 'detail dialog opened')
  assert.equal(dialog.props['aria-modal'], 'true')
  const detailText = textOf(dialog)
  assert.ok(detailText.includes('browser-session'))
  assert.ok(detailText.includes('summaryHasKey'))
  assert.ok(detailText.includes('recordReadonly'))
  assert.equal(detailText.includes(SENTINEL), false)
})

test('page: search filters by key and description only, and never by value', async () => {
  const { harness, component } = await mountPage(baseHandler(READY_STATE, {
    '/api/credentials-vaultwarden/credentials/reveal': () => jsonResponse({ ok: true, value: { key: 'API_TOKEN', value: SENTINEL } }),
  }))
  let tree = await harness.settle(component, { t })
  const search = findNode(tree, node => node.type === 'input' && node.props.type === 'search')
  assert.ok(search)
  search.props.onChange({ target: { value: 'demo' } })
  tree = await harness.settle(component, { t })
  let rows = findNodes(tree, node => node.props.className === 'dsh-cv-trow')
  assert.equal(rows.length, 1)
  assert.ok(textOf(rows[0]).includes('API_TOKEN'))

  // Searching for the secret value must not match (list does not carry it).
  const search2 = findNode(tree, node => node.type === 'input' && node.props.type === 'search')
  search2.props.onChange({ target: { value: SENTINEL } })
  tree = await harness.settle(component, { t })
  rows = findNodes(tree, node => node.props.className === 'dsh-cv-trow')
  assert.equal(rows.length, 0)
  assert.ok(textOf(tree).includes('noMatchTitle'))
})

test('page: read-only disables writes but keeps reveal and copy', async () => {
  const readOnlyState = { ...READY_STATE, readOnly: true, writable: false }
  const { harness, component } = await mountPage(baseHandler(readOnlyState))
  const tree = await harness.settle(component, { t })
  const text = textOf(tree)
  assert.ok(text.includes('readOnlyBanner'))
  const addButton = findNode(tree, node => node.type === 'button' && textOf(node) === 'addCredential')
  assert.ok(addButton)
  assert.equal(addButton.props.disabled, true)
  assert.ok(text.includes('writeDisabledReadOnly'))
  const editButtons = findNodes(tree, node => node.type === 'button' && textOf(node) === 'edit')
  assert.ok(editButtons.length > 0)
  for (const button of editButtons) assert.equal(button.props.disabled, true)
  const deleteButtons = findNodes(tree, node => node.type === 'button' && textOf(node) === 'delete')
  for (const button of deleteButtons) assert.equal(button.props.disabled, true)
  const showButtons = findNodes(tree, node => node.type === 'button' && textOf(node) === 'show')
  for (const button of showButtons) assert.equal(button.props.disabled, false)
})

test('page: connection settings dialog holds status, legacy, read-only toggle and refresh', async () => {
  let state = { ...READY_STATE }
  const handler = baseHandler(state, {
    '/api/credentials-vaultwarden/state': (init) => {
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
  let tree = await harness.settle(component, { t })
  const settingsButton = findNode(tree, node => node.type === 'button' && textOf(node) === 'connectionSettings')
  assert.ok(settingsButton, 'connection settings entry exists on the page')
  settingsButton.props.onClick()
  tree = await harness.settle(component, { t })
  let dialog = findNode(tree, node => node.props.role === 'dialog')
  assert.ok(dialog, 'connection settings dialog opened')
  const dialogText = textOf(dialog)
  assert.ok(dialogText.includes('connectionSettings'))
  assert.ok(dialogText.includes('https://vault.example'))
  assert.ok(dialogText.includes('user@example'))
  assert.ok(dialogText.includes('lastSync'))
  assert.ok(dialogText.includes('legacy'))
  assert.ok(dialogText.includes('readOnlyHint'))

  let toggle = findNode(dialog, node => node.type === 'button' && node.props.role === 'switch')
  assert.ok(toggle)
  assert.equal(toggle.props['aria-checked'], 'false')
  toggle.props.onClick()
  tree = await harness.settle(component, { t })
  dialog = findNode(tree, node => node.props.role === 'dialog')
  toggle = findNode(dialog, node => node.type === 'button' && node.props.role === 'switch')
  assert.equal(toggle.props['aria-checked'], 'true')
  const readOnlyCall = harness.calls.find(call => call.url.endsWith('/state') && call.method === 'POST' && call.body.action === 'setReadOnly')
  assert.deepEqual(readOnlyCall.body, { action: 'setReadOnly', readOnly: true })

  const refreshButton = findNode(dialog, node => node.type === 'button' && textOf(node) === 'refresh')
  assert.ok(refreshButton)
  refreshButton.props.onClick()
  tree = await harness.settle(component, { t })
  const refreshCall = harness.calls.find(call => call.url.endsWith('/state') && call.method === 'POST' && call.body.action === 'refresh')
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
  let tree = await harness.settle(component, { t })

  // Open the create dialog.
  const add = findNode(tree, node => node.type === 'button' && textOf(node) === 'addCredential')
  add.props.onClick()
  tree = await harness.settle(component, { t })
  let dialog = findNode(tree, node => node.props.role === 'dialog')
  assert.ok(dialog)
  const keyInput = findNode(dialog, node => node.type === 'input' && node.props.id === 'dsh-cv-create-key')
  const valueInput = findNode(dialog, node => node.type === 'textarea' && node.props.id === 'dsh-cv-create-value')
  const descInput = findNode(dialog, node => node.type === 'input' && node.props.id === 'dsh-cv-create-desc')
  keyInput.props.onChange({ target: { value: '  NEW_KEY  ' } })
  valueInput.props.onChange({ target: { value: 'line1\nline2' } })
  descInput.props.onChange({ target: { value: 'created by test' } })
  tree = await harness.settle(component, { t })
  dialog = findNode(tree, node => node.props.role === 'dialog')
  const save = findNode(dialog, node => node.type === 'button' && textOf(node) === 'save')
  assert.ok(save)
  save.props.onClick()
  tree = await harness.settle(component, { t })
  assert.ok(created, 'create called')
  assert.deepEqual(created, { key: 'NEW_KEY', value: 'line1\nline2', description: 'created by test' })
  assert.equal(findNode(tree, node => node.props.role === 'dialog'), null, 'dialog closed on success')
  assert.ok(textOf(tree).includes('created'))

  // Delete: confirmation copy mentions soft delete and the legacy file.
  const deleteButton = findNode(tree, node => node.type === 'button' && textOf(node) === 'delete')
  deleteButton.props.onClick()
  tree = await harness.settle(component, { t })
  dialog = findNode(tree, node => node.props.role === 'dialog')
  assert.ok(dialog)
  const dialogText = textOf(dialog)
  assert.ok(dialogText.includes('deleteSoftNote'))
  assert.ok(dialogText.includes('deleteConfirm'))
  const confirm = findNode(dialog, node => node.type === 'button' && textOf(node) === 'delete')
  assert.ok(confirm)
  confirm.props.onClick()
  tree = await harness.settle(component, { t })
  assert.deepEqual(deleted, { key: 'API_TOKEN' })
  assert.equal(findNode(tree, node => node.props.role === 'dialog'), null)
})

test('page: Escape closes the dialog; list failure offers retry without showing the empty state', async () => {
  let failList = true
  const handler = baseHandler(READY_STATE, {
    '/api/credentials-vaultwarden/credentials': () => failList
      ? jsonResponse({ ok: false, error: { code: 'vaultwarden-unavailable', message: 'down' } }, 503)
      : jsonResponse({ ok: true, value: LIST }),
  })
  const { harness, component } = await mountPage(handler)
  let tree = await harness.settle(component, { t })
  const text = textOf(tree)
  assert.ok(text.includes('credentialsLoadFailed'))
  assert.equal(text.includes('emptyTitle'), false, 'failure is not an empty state')
  const retry = findNode(tree, node => node.type === 'button' && textOf(node) === 'retry')
  assert.ok(retry)
  failList = false
  retry.props.onClick()
  tree = await harness.settle(component, { t })
  assert.ok(textOf(tree).includes('API_TOKEN'))

  // Escape closes the dialog.
  const view = findNode(tree, node => node.type === 'button' && textOf(node) === 'view')
  view.props.onClick()
  tree = await harness.settle(component, { t })
  let dialog = findNode(tree, node => node.props.role === 'dialog')
  assert.ok(dialog)
  let prevented = false
  dialog.props.onKeyDown({ key: 'Escape', preventDefault() { prevented = true }, stopPropagation() {} })
  tree = await harness.settle(component, { t })
  assert.equal(prevented, true)
  assert.equal(findNode(tree, node => node.props.role === 'dialog'), null)
})

test('page: reveal failure surfaces an error and keeps the value masked', async () => {
  const handler = baseHandler(READY_STATE, {
    '/api/credentials-vaultwarden/credentials/reveal': () => jsonResponse({ ok: false, error: { code: 'read-only', message: 'no' } }, 403),
  })
  const { harness, component } = await mountPage(handler)
  const tree = await harness.settle(component, { t })
  const show = findNode(tree, node => node.type === 'button' && textOf(node) === 'show')
  show.props.onClick()
  const after = await harness.settle(component, { t })
  const text = textOf(after)
  assert.ok(text.includes('errReadOnly'))
  assert.ok(text.includes('valueMasked'))
})

test('page: tab keyboard switches panels; Escape on a dirty form asks before discarding', async () => {
  const { harness, component } = await mountPage(baseHandler(READY_STATE))
  let tree = await harness.settle(component, { t })

  const credTab = findNode(tree, node => node.props.role === 'tab' && node.props.id === 'dsh-cv-tab-credentials')
  assert.ok(credTab)
  assert.equal(credTab.props['aria-selected'], 'true')
  let prevented = false
  credTab.props.onKeyDown({ key: 'ArrowRight', preventDefault() { prevented = true }, stopPropagation() {} })
  assert.equal(prevented, true)
  tree = await harness.settle(component, { t })
  const privateTab = findNode(tree, node => node.props.role === 'tab' && node.props.id === 'dsh-cv-tab-private')
  assert.equal(privateTab.props['aria-selected'], 'true')
  const panel = findNode(tree, node => node.props.role === 'tabpanel')
  assert.equal(panel.props.id, 'dsh-cv-panel-private')
  assert.equal(panel.props['aria-labelledby'], 'dsh-cv-tab-private')

  // Back to credentials, open create, type something, then Escape.
  const back = findNode(tree, node => node.props.role === 'tab' && node.props.id === 'dsh-cv-tab-credentials')
  back.props.onClick()
  tree = await harness.settle(component, { t })
  const add = findNode(tree, node => node.type === 'button' && textOf(node) === 'addCredential')
  add.props.onClick()
  tree = await harness.settle(component, { t })
  let dialog = findNode(tree, node => node.props.role === 'dialog')
  const keyInput = findNode(dialog, node => node.type === 'input' && node.props.id === 'dsh-cv-create-key')
  keyInput.props.onChange({ target: { value: 'DRAFT' } })
  tree = await harness.settle(component, { t })
  dialog = findNode(tree, node => node.props.role === 'dialog')
  dialog.props.onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
  tree = await harness.settle(component, { t })
  dialog = findNode(tree, node => node.props.role === 'dialog')
  assert.ok(dialog, 'dirty form stays open')
  assert.ok(textOf(dialog).includes('discardTitle'))
  const keep = findNode(dialog, node => node.type === 'button' && textOf(node) === 'keepEditing')
  assert.ok(keep)
  keep.props.onClick()
  tree = await harness.settle(component, { t })
  dialog = findNode(tree, node => node.props.role === 'dialog')
  assert.ok(dialog)
  assert.equal(textOf(dialog).includes('discardTitle'), false)
  const discard = findNode(tree, node => node.props.role === 'dialog')
  discard.props.onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
  tree = await harness.settle(component, { t })
  dialog = findNode(tree, node => node.props.role === 'dialog')
  const confirmDiscard = findNode(dialog, node => node.type === 'button' && textOf(node) === 'discardConfirm')
  assert.ok(confirmDiscard)
  confirmDiscard.props.onClick()
  tree = await harness.settle(component, { t })
  assert.equal(findNode(tree, node => node.props.role === 'dialog'), null)
})
