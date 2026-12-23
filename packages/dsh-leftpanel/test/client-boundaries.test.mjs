/**
 * Client-side boundary behaviour for the sidebar pass.
 *
 * The DOM-level pass itself is pinned by `dom-pass.mjs`. This file covers the
 * pure-ish boundaries the pass is built on:
 *
 *   - the panel projection (sort by order, one row per id, label resolution,
 *     empty/malformed ledgers);
 *   - the hidden set (duplicates/blank ids in the mirror, unknown ids never
 *     hide a row and surface as stale);
 *   - collection mode (empty panel list degrades to hiding nothing, a vanished
 *     `selectedId` degrades to "no selection", row-major two-column dealing,
 *     overflow entries appended after the panels);
 *   - the collection row click (first use never navigates) and the settings
 *     switches (each persists only its own half);
 *   - the host being the authority on boot (success overwrites the mirror,
 *     failure keeps the mirror and reports `load`).
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  COLLECTION_MIRROR_KEY,
  Element,
  MIRROR_KEY,
  STATE_PATH,
  findAll,
  reportRows,
  runLeftpanel,
} from './helpers/browser.mjs'

const okJson = (doc) => ({ ok: true, status: 200, json: async () => doc })

const panels = (...ids) => ids.map((id, order) => ({ id, label: id[0].toUpperCase() + id.slice(1), order }))
const rowsOf = (...ids) => ids.map((id) => id[0].toUpperCase() + id.slice(1))

test('the panel projection sorts by order, keeps one row per id and resolves labels', async () => {
  const run = runLeftpanel({
    entries: [
      { id: 'schedules', label: 'Schedules', order: 10 },
      { id: 'plugins', label: () => 'Plugins', order: 0 },
      { id: 'plugins', label: 'Plugins (duplicate)', order: 5 },
      { id: 'mcp', label: 'MCP', order: 5 },
      { label: 'No id', order: 1 },
      null,
      { id: 'bad-order', label: 'Bad order', order: 'nope' },
      { id: 'null-label', label: null, order: 20 },
      { id: 'number-label', label: 42, order: 21 },
      { id: 'throwing-label', label: () => { throw new Error('boom') }, order: 22 },
    ],
    rows: ['Plugins', 'MCP', 'Bad order', 'Schedules', 'null-label', 'number-label', 'throwing-label'],
  })
  const snapshot = run.snapshot()
  assert.deepEqual(
    Array.from(snapshot.panels, (panel) => ({ id: panel.id, label: panel.label })),
    [
      { id: 'plugins', label: 'Plugins' },
      { id: 'bad-order', label: 'Bad order' },
      { id: 'mcp', label: 'MCP' },
      { id: 'schedules', label: 'Schedules' },
      { id: 'null-label', label: 'null-label' },
      { id: 'number-label', label: '42' },
      { id: 'throwing-label', label: 'throwing-label' },
    ],
  )
  await run.flush()
  assert.equal(run.snapshot().error, 'load', 'the default fetch failure is reported, not swallowed')
})

test('the panel projection tolerates an empty ledger and entries without options', () => {
  const run = runLeftpanel({ entries: [], rows: [] })
  assert.deepEqual(Array.from(run.snapshot().panels), [])
  assert.deepEqual(reportRows(run.nav), [])
  assert.equal(run.collectionRow(), null, 'no row list means nothing to inject into')
  assert.equal(run.card(), null)

  const odd = runLeftpanel({
    entries: [null, undefined, { order: 1 }, { id: '', label: 'empty id', order: 2 }],
    rows: [],
  })
  assert.deepEqual(Array.from(odd.snapshot().panels), [])
})

test('an unknown hidden id never hides a row and is reported as stale', async () => {
  const doc = { version: 1, hidden: ['ghost', 'plugins'], collection: { enabled: false, selectedId: null } }
  const run = runLeftpanel({
    entries: panels('plugins', 'schedules'),
    rows: rowsOf('plugins', 'schedules'),
    hidden: ['ghost', 'plugins'],
    collection: { enabled: false, selectedId: null },
    fetchImpl: async (_url, init) => {
      if (init?.method === 'POST') {
        const patch = JSON.parse(init.body)
        if (patch.hidden !== undefined) doc.hidden = patch.hidden
        if (patch.collection !== undefined) doc.collection = patch.collection
      }
      return okJson({ ...doc })
    },
  })
  await run.flush()
  assert.deepEqual(reportRows(run.nav), [
    { label: 'Plugins', hidden: true },
    { label: 'Schedules', hidden: false },
  ])
  assert.deepEqual([...run.snapshot().hidden], ['ghost', 'plugins'])

  const tree = run.renderSection()
  const stale = findAll(tree, (node) => node.props?.['data-section'] === 'stale')
  assert.equal(stale.length, 1, 'the stale section lists ids that no longer have a panel')
  assert.ok(findAll(stale[0], (node) => node.children?.includes('ghost')).length > 0)

  const clear = findAll(stale[0], (node) => node.props?.className === 'lp-act')[0]
  assert.ok(clear, 'the stale section offers a clear action')
  clear.props.onClick()
  await run.flush()

  const post = run.fetchCalls.find((call) => call.init?.method === 'POST')
  assert.ok(post, 'clearing stale ids is persisted')
  assert.equal(post.url, STATE_PATH)
  assert.deepEqual(JSON.parse(post.init.body), { hidden: ['plugins'] })
  assert.deepEqual([...run.snapshot().hidden], ['plugins'])
  assert.equal(
    findAll(run.renderSection(), (node) => node.props?.['data-section'] === 'stale').length,
    0,
    'the stale section disappears once nothing is stale',
  )
})

test('the localStorage mirror is normalised: duplicates, blanks and non-strings are dropped', () => {
  const run = runLeftpanel({
    entries: panels('plugins', 'schedules'),
    rows: rowsOf('plugins', 'schedules'),
    rawHidden: JSON.stringify(['plugins', 'plugins', ' bad id ', '', 42, 'schedules']),
    rawCollection: JSON.stringify({ enabled: false, selectedId: null }),
  })
  assert.deepEqual([...run.snapshot().hidden], ['plugins', 'schedules'])
  assert.deepEqual(reportRows(run.nav), [
    { label: 'Plugins', hidden: true },
    { label: 'Schedules', hidden: true },
  ])

  const broken = runLeftpanel({
    entries: panels('plugins'),
    rows: rowsOf('plugins'),
    rawHidden: '{not json',
    rawCollection: JSON.stringify({ enabled: false, selectedId: null }),
  })
  assert.deepEqual([...broken.snapshot().hidden], [])
  assert.deepEqual({ ...broken.snapshot().collection }, { enabled: false, selectedId: null })
  assert.deepEqual(reportRows(broken.nav), [{ label: 'Plugins', hidden: false }])

  const brokenCollection = runLeftpanel({
    entries: panels('plugins'),
    rows: rowsOf('plugins'),
    rawHidden: '[]',
    rawCollection: '{not json',
  })
  assert.deepEqual({ ...brokenCollection.snapshot().collection }, { enabled: true, selectedId: null })
  assert.ok(brokenCollection.collectionRow() !== null, 'the broken collection mirror falls back to the default (on)')
})

test('collection mode with an empty panel list degrades to hiding nothing', () => {
  const run = runLeftpanel({
    entries: [],
    rows: [],
    collection: { enabled: true, selectedId: null },
  })
  assert.equal(run.nav.children.length, 0)
  assert.equal(run.collectionRow(), null, 'no row is injected without a row list')
  assert.equal(run.card(), null, 'and no card is mounted')
  assert.deepEqual(reportRows(run.nav), [])
})

test('a selection that points at a vanished entry degrades to no selection', () => {
  const ghost = runLeftpanel({
    entries: panels('plugins', 'schedules'),
    rows: rowsOf('plugins', 'schedules'),
    collection: { enabled: true, selectedId: 'ghost' },
  })
  const ghostRow = ghost.collectionRow()
  assert.ok(ghostRow, 'the collection row still mounts')
  assert.equal(ghostRow.getAttribute('aria-label'), 'leftPanel.collectionNav')
  assert.equal(ghostRow.getAttribute('data-has-selection'), 'false')
  const ghostCard = ghost.card()
  assert.equal(ghostCard.querySelectorAll('.lp-fly-item').filter((item) => item.getAttribute('data-selected') === 'true').length, 0)

  const live = runLeftpanel({
    entries: panels('plugins', 'schedules'),
    rows: rowsOf('plugins', 'schedules'),
    collection: { enabled: true, selectedId: 'plugins' },
  })
  const liveRow = live.collectionRow()
  assert.equal(liveRow.getAttribute('aria-label'), 'leftPanel.collectionNav / Plugins')
  assert.equal(liveRow.getAttribute('data-has-selection'), 'true')
  const selected = live
    .card()
    .querySelectorAll('.lp-fly-item')
    .filter((item) => item.getAttribute('data-selected') === 'true')
  assert.deepEqual(selected.map((item) => item.getAttribute('data-id')), ['plugins'])
})

test('the card deals rows into the two columns row by row', () => {
  for (const count of [1, 2, 3, 4]) {
    const ids = Array.from({ length: count }, (_, index) => `p${index}`)
    const run = runLeftpanel({
      entries: ids.map((id, order) => ({ id, label: `P${order}`, order })),
      rows: ids.map((_, index) => `P${index}`),
      collection: { enabled: true, selectedId: null },
    })
    const columns = run.card().firstElementChild.children
    const left = columns[0].children.map((item) => item.getAttribute('data-id'))
    const right = columns[1].children.map((item) => item.getAttribute('data-id'))
    assert.deepEqual(left, ids.filter((_, index) => index % 2 === 0), `left column for ${count} rows`)
    assert.deepEqual(right, ids.filter((_, index) => index % 2 === 1), `right column for ${count} rows`)
  }
})

test('overflow entries are appended after the panels and dealt in the same columns', async () => {
  const menuItems = ['Browse more', 'Create plugin'].map((label) => {
    const item = new Element('DIV')
    item.setAttribute('role', 'menuitem')
    item.setAttribute('aria-label', label)
    return item
  })
  const run = runLeftpanel({
    entries: panels('plugins', 'schedules', 'archify'),
    rows: rowsOf('plugins', 'schedules', 'archify'),
    launcher: true,
    menuItems,
    collection: { enabled: true, selectedId: null },
  })
  await run.wait(80)
  const columns = run.card().firstElementChild.children
  const left = columns[0].children
  const right = columns[1].children
  const reading = []
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    if (left[index] !== undefined) reading.push(left[index])
    if (right[index] !== undefined) reading.push(right[index])
  }
  assert.deepEqual(
    reading.map((item) => item.querySelector('.lp-fly-item-name').textContent),
    ['Plugins', 'Schedules', 'Archify', 'Browse more', 'Create plugin'],
  )
  assert.equal(run.nav.lastElementChild.getAttribute('data-dsh-leftpanel-more-hidden'), '')
})

test('clicking the collection row only opens the card until an entry is selected', async () => {
  const first = runLeftpanel({
    entries: panels('plugins', 'schedules'),
    rows: rowsOf('plugins', 'schedules'),
    collection: { enabled: true, selectedId: null },
    fetchImpl: async () => okJson({ version: 1, hidden: [], collection: { enabled: true, selectedId: null } }),
  })
  const row = first.collectionRow()
  row.click()
  assert.deepEqual(first.layoutCalls, [], 'first use must not navigate')
  assert.equal(first.card().hidden, false, 'it reveals the card instead')
  assert.equal(row.getAttribute('aria-expanded'), 'true')
  assert.equal(first.fetchCalls.filter((call) => call.init?.method === 'POST').length, 0)

  const second = runLeftpanel({
    entries: panels('plugins', 'schedules'),
    rows: rowsOf('plugins', 'schedules'),
    collection: { enabled: true, selectedId: 'plugins' },
    fetchImpl: async () => okJson({ version: 1, hidden: [], collection: { enabled: true, selectedId: 'plugins' } }),
  })
  second.collectionRow().click()
  assert.deepEqual(second.layoutCalls, ['plugins'], 'a selected row opens that panel')
  assert.equal(second.card().hidden, true, 'and closes the card')
  await second.flush()
  const post = second.fetchCalls.find((call) => call.init?.method === 'POST')
  assert.ok(post)
  assert.deepEqual(JSON.parse(post.init.body), { collection: { enabled: true, selectedId: 'plugins' } })
})

test('the settings switches persist only the half they own', async () => {
  const doc = { version: 1, hidden: [], collection: { enabled: true, selectedId: null } }
  const run = runLeftpanel({
    entries: panels('plugins', 'schedules'),
    rows: rowsOf('plugins', 'schedules'),
    fetchImpl: async (_url, init) => {
      if (init?.method === 'POST') {
        const patch = JSON.parse(init.body)
        if (patch.hidden !== undefined) doc.hidden = patch.hidden
        if (patch.collection !== undefined) doc.collection = patch.collection
      }
      return okJson({ ...doc })
    },
  })
  const switches = () => findAll(run.renderSection(), (node) => typeof node.props?.onToggle === 'function')

  const hidePlugins = switches().find((node) => String(node.props.label).startsWith('Plugins —'))
  assert.ok(hidePlugins, 'each panel row owns a switch')
  hidePlugins.props.onToggle()
  await run.flush()
  let posts = run.fetchCalls.filter((call) => call.init?.method === 'POST')
  assert.equal(posts.length, 1)
  assert.deepEqual(JSON.parse(posts[0].init.body), { hidden: ['plugins'] })
  assert.deepEqual([...run.snapshot().hidden], ['plugins'])

  const collectionSwitch = switches().find((node) => String(node.props.label).startsWith('collectionName'))
  assert.ok(collectionSwitch, 'collection mode owns a switch')
  collectionSwitch.props.onToggle()
  await run.flush()
  posts = run.fetchCalls.filter((call) => call.init?.method === 'POST')
  assert.equal(posts.length, 2)
  assert.deepEqual(JSON.parse(posts[1].init.body), { collection: { enabled: false, selectedId: null } })
  assert.deepEqual({ ...run.snapshot().collection }, { enabled: false, selectedId: null })
  assert.deepEqual([...run.snapshot().hidden], ['plugins'], 'the hidden set is untouched')
})

test('a successful host read is the authority and overwrites the localStorage mirror', async () => {
  const run = runLeftpanel({
    entries: panels('plugins', 'schedules'),
    rows: rowsOf('plugins', 'schedules'),
    hidden: ['plugins'],
    collection: { enabled: true, selectedId: 'plugins' },
    fetchImpl: async () => okJson({ version: 1, hidden: [], collection: { enabled: true, selectedId: null } }),
  })
  await run.flush()
  assert.deepEqual([...run.snapshot().hidden], [])
  assert.deepEqual({ ...run.snapshot().collection }, { enabled: true, selectedId: null })
  assert.equal(run.snapshot().error, null)
  assert.deepEqual(reportRows(run.nav), [
    { label: 'Plugins', hidden: true },
    { label: 'Schedules', hidden: true },
  ])
  assert.equal(
    run.collectionRow().getAttribute('aria-label'),
    'leftPanel.collectionNav',
    'the host selection wins over the mirrored one',
  )
  assert.deepEqual(JSON.parse(run.localStorage.getItem(MIRROR_KEY)), [])
  assert.deepEqual(JSON.parse(run.localStorage.getItem(COLLECTION_MIRROR_KEY)), { enabled: true, selectedId: null })
})

test('a failed host read keeps the mirror and reports the load error', async () => {
  const run = runLeftpanel({
    entries: panels('plugins', 'schedules'),
    rows: rowsOf('plugins', 'schedules'),
    hidden: ['plugins'],
    collection: { enabled: false, selectedId: null },
  })
  await run.flush()
  assert.equal(run.snapshot().error, 'load')
  assert.deepEqual([...run.snapshot().hidden], ['plugins'])
  assert.deepEqual(reportRows(run.nav), [
    { label: 'Plugins', hidden: true },
    { label: 'Schedules', hidden: false },
  ])
})
