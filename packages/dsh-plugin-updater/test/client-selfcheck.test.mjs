import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import vm from 'node:vm'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CLIENT = path.join(HERE, '..', 'client', 'client.js')

function loadBundle() {
  let registration
  const styles = []
  const localeRegisters = []
  const slotRegisters = []
  const effectCleanups = []
  const React = {
    createElement: (...args) => ({ type: args[0], props: args[1] ?? {} }),
    Fragment: Symbol('Fragment'),
    useState: (initial) => [initial, () => {}],
    useEffect: () => {},
    useCallback: (fn) => fn,
    useRef: (initial) => ({ current: initial }),
  }
  const documentStub = {
    visibilityState: 'visible',
    createElement: (tag) => ({
      tag,
      textContent: '',
      attributes: {},
      setAttribute(key, value) {
        this.attributes[key] = value
      },
      remove() {
        this.removed = true
      },
    }),
    head: { appendChild: (node) => styles.push(node) },
    addEventListener: () => {},
    removeEventListener: () => {},
  }
  const windowStub = {
    __ModuleLoader__: {
      load(entry) {
        registration = entry
      },
    },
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
    run: async () => {
      vm.runInNewContext(await readFile(CLIENT, 'utf8'), context)
      return { registration, styles, localeRegisters, slotRegisters, effectCleanups }
    },
  }
}

test('client bundle registers the plugins.tab tab and uses only react', async () => {
  const source = await readFile(CLIENT, 'utf8')
  assert.equal(/require\(['"]@deepseek-ai\//.test(source), false)
  assert.match(source, /id: '@xirizhi\/dsh-plugin-updater'/)

  const loader = loadBundle()
  const loaded = await loader.run()
  assert.ok(loaded.registration)
  assert.equal(loaded.registration.id, '@xirizhi/dsh-plugin-updater')

  let pluginModule
  const requireStub = (id) => {
    assert.equal(id, 'react')
    return {
      createElement: () => null,
      Fragment: Symbol('Fragment'),
      useState: (value) => [value, () => {}],
      useEffect: () => {},
      useCallback: (fn) => fn,
      useRef: (value) => ({ current: value }),
    }
  }
  pluginModule = loaded.registration.factory(requireStub)
  assert.equal(pluginModule.name, '@xirizhi/dsh-plugin-updater')
  assert.deepEqual(Array.from(pluginModule.inject), ['slots', 'locale', 'remote'])

  const ctx = {
    effect(fn) {
      const cleanup = fn()
      if (typeof cleanup === 'function') loaded.effectCleanups.push(cleanup)
      return cleanup
    },
    locale: {
      register(namespace, dictionaries) {
        loaded.localeRegisters.push({ namespace, dictionaries })
        return () => {}
      },
      bind() {
        return (key) => key
      },
    },
    remote: { $on: () => () => {} },
    on: () => () => {},
    slots: {
      inject(owner, callback) {
        assert.equal(owner, 'plugins.tab')
        return callback()
      },
      register(config, component) {
        loaded.slotRegisters.push({ config, component })
        return () => {}
      },
    },
  }
  pluginModule.apply(ctx)
  assert.equal(loaded.styles.length, 1)
  assert.equal(loaded.styles[0].attributes['data-dsh-plugin-updater'], '')
  assert.match(loaded.styles[0].textContent, /\.dsh-pu\{/)
  assert.equal(loaded.localeRegisters.length, 1)
  assert.equal(loaded.localeRegisters[0].namespace, 'pluginUpdater')
  assert.equal(loaded.slotRegisters.length, 1)
  const { config, component } = loaded.slotRegisters[0]
  assert.equal(config.name, 'plugins.tab')
  assert.equal(config.id, 'plugin-updater')
  assert.equal(config.locale, 'pluginUpdater')
  assert.equal(config.label(), 'title')
  assert.equal(typeof config.inject, 'function')
  const face = config.inject()
  assert.equal(typeof face.subscribe, 'function')
  const off = face.subscribe(() => {})
  assert.equal(typeof off, 'function')
  off()
  assert.equal(typeof component, 'function')
  for (const cleanup of loaded.effectCleanups) cleanup()
  assert.equal(loaded.styles[0].removed, true)
})
