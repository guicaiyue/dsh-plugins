/**
 * Design data and the runtime switch.
 *
 * `client.mjs` greps the generated bundle and `spec.mjs` runs the validator and
 * freshness check. This file pins the behaviour those artifacts have to obey:
 *
 *   - the three designs (stone / mist / paper) in `design/designs/*.json` are
 *     what the client embeds, with the same names, descriptions and swatches;
 *   - the host token map carries a light/dark pair for every design and
 *     resolves the DSH alias/radius/focus mapping from `design/dsh-map.json`;
 *   - `dsh-design-system:design` is the only storage key: a stored, valid id
 *     boots that design, an unknown/blank/wrong-key value falls back to
 *     `design.active`, and a sandboxed storage still boots and switches;
 *   - clicking a settings card switches the design (html dataset, storage key,
 *     host tokens with disposal of the previous map, and subscribers);
 *   - the cockpit page shows the current design name and follows the host's
 *     dark attribute.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { findAll, readClientData, ROOT, runDesignClient } from './helpers/browser.mjs'

const readJson = (relative) => JSON.parse(fs.readFileSync(path.join(ROOT, relative), 'utf8'))
const designFiles = fs
  .readdirSync(path.join(ROOT, 'design', 'designs'))
  .filter((name) => name.endsWith('.json'))
  .map((name) => readJson(`design/designs/${name}`))

const sameJson = (value, expected) => assert.deepEqual(JSON.parse(JSON.stringify(value)), expected)

const radios = (tree) => findAll(tree, (node) => node.props?.role === 'radio')
const radioFor = (tree, id) => radios(tree).find((node) => node.props.key === id)

test('the client embeds the three designs from design/designs with their swatches', () => {
  const { meta } = readClientData()
  const active = readJson('design/active.json')

  assert.equal(meta.active, active.id, 'the default design comes from design/active.json')
  assert.deepEqual(
    meta.designs.map((design) => design.id).sort(),
    designFiles.map((design) => design.id).sort(),
    'exactly stone / mist / paper',
  )
  assert.deepEqual(meta.designs.map((design) => design.id).sort(), ['mist', 'paper', 'stone'])

  for (const design of designFiles) {
    const embedded = meta.designs.find((candidate) => candidate.id === design.id)
    assert.ok(embedded, `${design.id} is embedded`)
    assert.equal(embedded.name, design.name || design.id)
    assert.equal(embedded.desc, design.desc || '')
    assert.deepEqual(
      embedded.swatch.light,
      [design.palette.light.bg, design.palette.light['bg-elev'], design.palette.light.accent],
      `${design.id} light swatch follows the palette`,
    )
    assert.deepEqual(
      embedded.swatch.dark,
      [design.palette.dark.bg, design.palette.dark['bg-elev'], design.palette.dark.accent],
      `${design.id} dark swatch follows the palette`,
    )
  }
  assert.equal(new Set(meta.designs.map((design) => design.id)).size, meta.designs.length, 'design ids are unique')
})

test('the host token map covers every design with light/dark pairs resolved from dsh-map.json', () => {
  const { hostTokens } = readClientData()
  const map = readJson('design/dsh-map.json')
  const expectedNames = [
    ...Object.keys(map.aliases).map((name) => `--dsw-alias-${name}`),
    ...Object.keys(map.radii).map((name) => `--dsw-radius-${name}`),
    ...Object.keys(map.focus || {}),
  ].sort()

  for (const design of designFiles) {
    const tokens = hostTokens[design.id]
    assert.ok(tokens, `${design.id} host tokens`)
    assert.deepEqual(Object.keys(tokens).sort(), expectedNames, `${design.id} maps exactly the documented tokens`)
    for (const [name, pair] of Object.entries(tokens)) {
      assert.equal(typeof pair.light, 'string', `${design.id} ${name}.light`)
      assert.equal(typeof pair.dark, 'string', `${design.id} ${name}.dark`)
      assert.notEqual(pair.light, '', `${design.id} ${name}.light is not empty`)
      assert.notEqual(pair.dark, '', `${design.id} ${name}.dark is not empty`)
    }
    assert.equal(tokens['--dsw-alias-bg-base'].light, design.palette.light.bg)
    assert.equal(tokens['--dsw-alias-bg-base'].dark, design.palette.dark.bg)
    assert.equal(tokens['--dsw-alias-brand-primary'].light, design.palette.light.accent)
    assert.equal(tokens['--dsw-alias-brand-primary'].dark, design.palette.dark.accent)
    assert.equal(tokens['--dsw-radius-sm'].light, design.scales.radius.sm)
    assert.equal(tokens['--dsw-radius-sm'].dark, design.scales.radius.sm)
    assert.equal(tokens['--dsw-focus-ring-color'].light, design.palette.light.accent)
    assert.equal(tokens['--dsw-focus-ring-color'].dark, design.palette.dark.accent)
  }
})

test('a stored design boots that design, writes the key and applies its host tokens', () => {
  const { hostTokens } = readClientData()
  for (const id of ['stone', 'mist', 'paper']) {
    const run = runDesignClient({ stored: id })
    assert.equal(run.dataset.dsDesign, id, `${id} is applied to the html dataset`)
    assert.equal(run.store.get('dsh-design-system:design'), id)
    assert.equal(run.tokenCalls.length, 1, 'the host theme is overridden once at boot')
    assert.equal(run.tokenCalls[0].name, 'dsh-design-system')
    sameJson(run.tokenCalls[0].tokens, hostTokens[id])
    assert.deepEqual([...run.store.keys()], ['dsh-design-system:design'], 'no other storage key is written')
  }
})

test('an unusable stored value falls back to the active design', () => {
  const { meta, hostTokens } = readClientData()
  const cases = [
    {},
    { stored: 'neon' },
    { stored: '' },
    { stored: 'STONE' },
    { stored: 'stone ', },
    { seeds: { 'dsh-design-system:theme': 'mist' } },
  ]
  for (const options of cases) {
    const run = runDesignClient(options)
    assert.equal(run.dataset.dsDesign, meta.active, `stored=${JSON.stringify(options)} falls back to ${meta.active}`)
    assert.equal(run.store.get('dsh-design-system:design'), meta.active)
    sameJson(run.tokenCalls[0].tokens, hostTokens[meta.active])
  }
})

test('a sandboxed storage still boots the active design and switches for this mount', () => {
  const run = runDesignClient({ storageThrows: true })
  assert.equal(run.dataset.dsDesign, 'stone')
  assert.equal(run.store.size, 0, 'nothing could be written')

  const tree = run.render('settings.general.item')
  radioFor(tree, 'paper').props.onClick()
  assert.equal(run.dataset.dsDesign, 'paper', 'the switch still takes effect in memory')
  assert.ok(run.setCalls.includes('paper'), 'subscribers are notified')
  assert.equal(run.store.size, 0, 'the failed write stays contained')
})

test('clicking a settings card switches design, storage, host tokens and subscribers', () => {
  const { meta, hostTokens } = readClientData()
  const run = runDesignClient({ stored: 'stone' })
  assert.equal(run.tokenCalls.length, 1)

  const initial = run.render('settings.general.item')
  assert.deepEqual(radios(initial).map((node) => node.props.key), meta.designs.map((design) => design.id))
  assert.equal(radioFor(initial, 'stone').props['aria-checked'], 'true')
  assert.match(radioFor(initial, 'stone').props.className, /\bis-selected\b/)
  assert.equal(radioFor(initial, 'mist').props['aria-checked'], 'false')

  let switches = 0
  for (const id of ['mist', 'paper', 'stone']) {
    const tree = run.render('settings.general.item')
    radioFor(tree, id).props.onClick()
    switches += 1

    assert.equal(run.dataset.dsDesign, id)
    assert.equal(run.store.get('dsh-design-system:design'), id)
    assert.equal(run.tokenCalls.length, switches + 1, 'each switch applies the host tokens')
    assert.equal(run.tokenCalls.at(-1).name, 'dsh-design-system')
    sameJson(run.tokenCalls.at(-1).tokens, hostTokens[id])
    assert.equal(run.tokenDisposals.length, switches, 'the previous host token map is disposed')
    assert.ok(run.setCalls.includes(id), 'subscribers are notified')

    const after = run.render('settings.general.item')
    assert.equal(radioFor(after, id).props['aria-checked'], 'true', `${id} is marked selected`)
    assert.equal(
      radios(after).filter((node) => node.props['aria-checked'] === 'true').length,
      1,
      'exactly one design is selected',
    )
    assert.equal(findAll(radioFor(after, id), (node) => node.props?.className === 'dsg-set-check').length, 1)
  }
})

test('the cockpit page shows the current design name, gallery and the host light/dark mode', () => {
  const light = runDesignClient({ stored: 'mist' })
  const lightTree = light.render('cockpit.page')
  const lightRoot = findAll(lightTree, (node) => node.props?.className === 'dsh-ds dsg-root')[0]
  assert.ok(lightRoot, 'the page carries the design-system scope')
  assert.equal(lightRoot.props['data-dsh-design-system'], '')

  const lightMode = findAll(lightTree, (node) => node.props?.className === 'dsg-mode')[0]
  assert.equal(
    lightMode.children[0],
    'designSystem.currentTheme：冷雾 · designSystem.light · designSystem.followMode',
  )
  const gallery = findAll(lightTree, (node) => node.props?.dangerouslySetInnerHTML?.__html !== undefined)[0]
  assert.ok(gallery, 'the gallery is injected as one HTML block')
  for (const id of ['stone', 'mist', 'paper']) {
    assert.match(gallery.props.dangerouslySetInnerHTML.__html, new RegExp(`data-ds-design="${id}"`), `${id} preview`)
  }
  assert.match(gallery.props.dangerouslySetInnerHTML.__html, /dsg-themes/)

  const dark = runDesignClient({ stored: 'paper', dark: true })
  const darkMode = findAll(dark.render('cockpit.page'), (node) => node.props?.className === 'dsg-mode')[0]
  assert.equal(
    darkMode.children[0],
    'designSystem.currentTheme：纸本 · designSystem.dark · designSystem.followMode',
  )

  // Switching in the settings card is reflected by the page on its next render.
  radioFor(light.render('settings.general.item'), 'stone').props.onClick()
  const switched = findAll(light.render('cockpit.page'), (node) => node.props?.className === 'dsg-mode')[0]
  assert.match(switched.children[0], /暖石墨/)
})

test('apply registers the cockpit page and the settings item, with namespaced resources', () => {
  const run = runDesignClient()
  assert.equal(run.plugin.name, 'dsh-design-system')
  assert.deepEqual([...run.plugin.inject], ['slots', 'locale'])

  const settings = run.entries.find((entry) => entry.options.name === 'settings.general.item')
  assert.ok(settings)
  assert.equal(settings.options.id, 'dsh-design-theme')
  assert.equal(settings.options.order, 9)
  assert.equal(settings.options.locale, 'designSystem')
  assert.deepEqual(JSON.parse(JSON.stringify(settings.options.inject())), {})

  const cockpit = run.entries.find((entry) => entry.options.name === 'cockpit.page')
  assert.ok(cockpit)
  assert.equal(cockpit.options.key, 'design-system')
  assert.equal(cockpit.options.order, 5)
  assert.equal(cockpit.options.locale, 'designSystem')
  assert.equal(cockpit.options.label(), 'designSystem.nav')
  assert.equal(typeof cockpit.options.inject().t, 'function')

  assert.equal(run.styles.length, 1)
  assert.equal(run.styles[0]['data-dsh-design-system'], '')
  assert.match(run.styles[0].textContent, /\.dsh-ds/)
  assert.match(run.styles[0].textContent, /\.dsg-root/)
  assert.match(run.styles[0].textContent, /\.ds-btn/)

  assert.equal(run.localeRegistrations.length, 1)
  const { namespace, dictionaries } = run.localeRegistrations[0]
  assert.equal(namespace, 'designSystem')
  assert.deepEqual(Object.keys(dictionaries.zh).sort(), Object.keys(dictionaries.en).sort())
  for (const [key, value] of Object.entries(dictionaries.zh)) {
    assert.notEqual(value.trim(), '', `zh.${key}`)
    assert.notEqual(dictionaries.en[key].trim(), '', `en.${key}`)
  }

  assert.ok(run.effectLabels.length > 0)
  for (const label of run.effectLabels) assert.match(label, /^dsh-design-system: /)

  for (const cleanup of run.cleanups) cleanup()
  assert.equal(run.styles[0].removed, true, 'disposing removes the style element')
  assert.equal(run.tokenDisposals.length, 1, 'disposing releases the host token override')
})
