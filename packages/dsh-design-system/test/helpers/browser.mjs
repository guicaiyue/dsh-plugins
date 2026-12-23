/**
 * Browser stub for the design-system client tests.
 *
 * The design-system client is a generated single-file bundle. This helper runs
 * it in `node:vm` against a minimal document/localStorage/React stub and
 * records what it registers, which host token maps it hands to
 * `ctx.theme.overrideTokens`, and whether it disposes the previous map.
 *
 * It lives under `test/helpers/` so `node --test "test/*.mjs"` does not treat
 * it as a test file.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const HERE = dirname(fileURLToPath(import.meta.url))
export const ROOT = join(HERE, '..', '..')
export const CLIENT = join(ROOT, 'client', 'client.js')

/** Pull a single-line `const NAME = <json>` constant out of the generated bundle. */
export function readConst(source, name) {
  const marker = `const ${name} = `
  const start = source.indexOf(marker)
  assert.ok(start >= 0, `client/client.js must carry ${name}`)
  const end = source.indexOf('\n', start)
  const raw = source.slice(start + marker.length, end).trim().replace(/;$/, '')
  return JSON.parse(raw)
}

export function readClientData() {
  const source = fs.readFileSync(CLIENT, 'utf8')
  return {
    source,
    meta: readConst(source, 'META'),
    hostTokens: readConst(source, 'HOST_TOKENS'),
    gallery: readConst(source, 'GALLERY'),
  }
}

/**
 * @param {{
 *   stored?: string,
 *   dark?: boolean,
 *   storageThrows?: boolean,
 *   seeds?: Record<string, string>,
 * }} [options]
 */
export function runDesignClient(options = {}) {
  const store = new Map(Object.entries(options.seeds ?? {}))
  if (options.stored !== undefined) store.set('dsh-design-system:design', options.stored)

  const localStorage = {
    store,
    getItem(key) {
      if (options.storageThrows === true) throw new Error('storage unavailable')
      return store.has(key) ? store.get(key) : null
    },
    setItem(key, value) {
      if (options.storageThrows === true) throw new Error('storage unavailable')
      store.set(key, String(value))
    },
  }

  const dark = options.dark === true
  const dataset = {}
  const body = {
    hasAttribute: (name) => dark && name === 'data-ds-dark-theme',
  }
  const styles = []
  const document = {
    documentElement: { dataset },
    body,
    head: {
      appendChild(node) {
        styles.push(node)
      },
    },
    createElement(tag) {
      return {
        tag,
        textContent: '',
        setAttribute(key, value) {
          this[key] = value
        },
        remove() {
          this.removed = true
        },
      }
    },
  }

  const setCalls = []
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: Symbol('Fragment'),
    useState: (initial) => {
      const value = typeof initial === 'function' ? initial() : initial
      return [value, (next) => setCalls.push(next)]
    },
    useEffect: (effect) => effect(),
    useMemo: (factory) => factory(),
    useCallback: (fn) => fn,
    useRef: (initial) => ({ current: initial }),
  }

  let loaded
  const sandbox = {
    React,
    console,
    document,
    localStorage,
    setTimeout,
    clearTimeout,
    window: {
      __ModuleLoader__: {
        load(entry) {
          loaded = entry
        },
      },
      localStorage,
    },
  }
  vm.createContext(sandbox)
  vm.runInContext(fs.readFileSync(CLIENT, 'utf8'), sandbox, { filename: 'client/client.js' })
  assert.ok(loaded, 'client must call window.__ModuleLoader__.load')
  assert.equal(loaded.id, 'dsh-design-system')

  const entries = []
  const localeRegistrations = []
  const tokenCalls = []
  const tokenDisposals = []
  const effectLabels = []
  const cleanups = []
  const localeListeners = []
  let plugin

  const slots = {
    inject: (_owner, callback) => callback(),
    register: (registerOptions, component) => {
      entries.push({ options: registerOptions, component })
      return () => {}
    },
    entriesOfSlot: () => [],
    subscribe: () => () => {},
  }
  const locale = {
    register(namespace, dictionaries) {
      localeRegistrations.push({ namespace, dictionaries })
      return () => {}
    },
    bind(namespace) {
      return (key) => `${namespace}.${key}`
    },
    subscribe(listener) {
      localeListeners.push(listener)
      return () => {}
    },
  }
  const ctx = {
    effect(factory, label) {
      effectLabels.push(label ?? 'unnamed')
      const dispose = factory()
      if (typeof dispose === 'function') cleanups.push(dispose)
      return () => {}
    },
    slots,
    locale,
    inject(names, callback) {
      assert.deepEqual([...names], ['theme'])
      callback({
        theme: {
          overrideTokens(name, tokens) {
            tokenCalls.push({ name, tokens })
            return () => tokenDisposals.push(name)
          },
        },
      })
    },
    logger: { warn: () => {} },
  }

  plugin = loaded.factory((specifier) => {
    if (specifier === 'react') return React
    throw new Error(`unexpected require('${specifier}')`)
  })
  plugin.apply(ctx)

  return {
    loaded,
    plugin,
    entries,
    localeRegistrations,
    tokenCalls,
    tokenDisposals,
    effectLabels,
    cleanups,
    styles,
    store,
    dataset,
    setCalls,
    React,
    render(name) {
      const entry = entries.find((candidate) => candidate.options.name === name)
      assert.ok(entry, `no registration for ${name}`)
      return entry.component({ t: (key) => `designSystem.${key}` })
    },
  }
}

export function findAll(node, predicate, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (predicate(node)) out.push(node)
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, predicate, out)
  } else if (node.children) {
    for (const child of node.children) findAll(child, predicate, out)
  }
  return out
}
