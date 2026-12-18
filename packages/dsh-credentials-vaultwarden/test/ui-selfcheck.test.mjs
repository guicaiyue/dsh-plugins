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

function loadBundle() {
  let registration
  const styles = []
  const documentStub = {
    visibilityState: 'visible',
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

test('client bundle registers the Vaultwarden settings section and requires only react', async () => {
  const source = await readFile(CLIENT, 'utf8')
  assert.match(source, /window\.__ModuleLoader__\.load\(/)
  assert.match(source, /id: '@xirizhi\/dsh-credentials-vaultwarden'/)
  assert.equal(/require\(['"]@deepseek-ai\//.test(source), false)
  assert.equal(/require\(['"](?!react['"])/.test(source), false)
  assert.match(source, /\/api\/credentials-vaultwarden\/state/)
  assert.equal(/type:\s*['"]password['"]/.test(source), false)
  assert.equal(/<input|h\(\s*['"]input['"]/.test(source), false)

  const loaded = await loadBundle().run()
  assert.ok(loaded.registration)
  assert.equal(loaded.registration.id, '@xirizhi/dsh-credentials-vaultwarden')

  const ReactStub = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: Symbol('Fragment'),
    useState: value => [value, () => {}],
    useEffect: () => {},
    useCallback: fn => fn,
    useRef: value => ({ current: value }),
  }
  const requireStub = id => {
    assert.equal(id, 'react')
    return ReactStub
  }
  const pluginModule = loaded.registration.factory(requireStub)
  assert.equal(pluginModule.name, '@xirizhi/dsh-credentials-vaultwarden')
  assert.deepEqual(Array.from(pluginModule.inject), ['slots', 'locale'])

  const localeRegisters = []
  const slotRegisters = []
  const cleanups = []
  let injectedOwner
  const t = key => `t:${key}`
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
        injectedOwner = owner
        return callback()
      },
      register(config, component) {
        slotRegisters.push({ config, component })
        return () => {}
      },
    },
  }
  pluginModule.apply(ctx)

  assert.equal(injectedOwner, 'settings.section')
  assert.equal(localeRegisters.length, 1)
  assert.equal(localeRegisters[0].namespace, NS)
  assert.deepEqual(Object.keys(localeRegisters[0].dictionaries).sort(), ['en', 'zh'])
  assert.equal(slotRegisters.length, 1)
  const { config, component } = slotRegisters[0]
  assert.equal(config.name, 'settings.section')
  assert.equal(config.id, 'credentials-vaultwarden')
  assert.equal(config.order, 40)
  assert.equal(config.locale, NS)
  assert.equal(typeof config.label, 'function')
  assert.equal(config.label(), 't:sectionTitle')
  assert.equal(typeof component, 'function')

  // The component renders the loading shell with only the injected t.
  const tree = component({ t })
  assert.equal(tree.type, 'div')
  assert.equal(tree.props.className, 'dsh-cv')

  // Style cleanup removes the injected style element.
  assert.equal(loaded.styles.length, 1)
  assert.ok(loaded.styles[0].attributes['data-dsh-credentials-vaultwarden'] !== undefined)
  for (const cleanup of cleanups) cleanup()
  assert.equal(loaded.styles[0].removed, true)
})

test('client locale dictionaries and locale/*.json stay key-synchronized', async () => {
  const loaded = await loadBundle().run()
  const pluginModule = loaded.registration.factory(() => ({
    createElement: () => null,
    useState: value => [value, () => {}],
    useEffect: () => {},
    useCallback: fn => fn,
    useRef: value => ({ current: value }),
  }))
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
  for (const key of [
    'sectionTitle', 'stateUnconfigured', 'stateConnecting', 'stateReady', 'stateDegraded', 'stateError',
    'server', 'account', 'lastSync', 'never', 'refs', 'records', 'legacy', 'legacyAvailable',
    'legacyUnavailable', 'legacyImported', 'legacyNotImported', 'readOnly', 'readOnlyHint',
    'refresh', 'refreshing', 'retry', 'loadFailed', 'error', 'unknown',
  ]) {
    assert.ok(key in en, `en has ${key}`)
    assert.ok(key in zh, `zh has ${key}`)
  }
  // The metadata must disclose the plaintext-password tradeoff and bundle-level rollback.
  for (const description of [localeEn.meta.description, localeZh.meta.description]) {
    assert.match(description, /cordis\.patch\.yml/)
    assert.match(description, /dump-config/)
    assert.match(description, /bundle/i)
  }
})
