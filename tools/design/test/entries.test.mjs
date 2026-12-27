/**
 * Entry consistency tests: `module.json` pages ↔ `data-harness-page` root
 * markers ↔ K13 page catalog ↔ `tools/design/visual/targets.json`.
 *
 * Run with: node --test tools/design/test/entries.test.mjs
 */

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { checkEntries, formatEntries } from '../lib/entries.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(HERE, '..', '..', '..')
const CLI = path.join(ROOT, 'tools', 'design', 'cli.mjs')
const FIXTURES = path.join(HERE, 'fixtures', 'entries')

function runCli(args) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, NODE_ENV: 'test' },
  })
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

const surfaceOf = (issues, surface) => issues.filter((issue) => issue.surface === surface)

test('entries: a consistent root passes (all three surfaces agree)', async () => {
  const result = await checkEntries({ root: path.join(FIXTURES, 'good') })
  assert.equal(result.ok, true)
  assert.equal(result.errors.length, 0)
  assert.equal(result.issues.length, 0)
  assert.equal(result.total, 2)
  assert.deepEqual(
    result.modules.map((item) => item.id),
    ['demo'],
  )
  assert.deepEqual(result.surfaces, {
    markers: 2,
    catalog: 2,
    visual: 2,
    catalogExists: true,
    targetsExists: true,
    keylessTargets: 0,
  })
  assert.deepEqual(
    result.pages.map((page) => page.key),
    ['demo-home', 'demo-extra'],
  )
  for (const page of result.pages) {
    assert.equal(page.module, 'demo')
    assert.ok(page.marker, `${page.key} has a root marker`)
    assert.ok(page.catalog, `${page.key} is in the K13 catalog`)
    assert.ok(page.visual, `${page.key} has a visual target`)
    assert.deepEqual(page.issues, [])
  }
  const home = result.pages[0]
  assert.equal(home.marker.file, 'modules/demo/src/client/HomePage.tsx')
  assert.equal(home.marker.line, 3)
  assert.equal(home.catalog.module, 'modules/demo')
  assert.equal(home.visual.module, 'demo')
  // `module: 'modules/demo'` in the catalog and `module: 'modules/demo'` in the
  // visual targets normalize to `demo` and match module.json.
  assert.match(formatEntries(result), /所有入口表面一致/)
})

test('entries: every disagreement between the surfaces is reported', async () => {
  const result = await checkEntries({ root: path.join(FIXTURES, 'bad') })
  assert.equal(result.ok, false)
  assert.equal(result.errors.length, 0)
  assert.equal(result.total, 6)

  assert.deepEqual(
    result.issues.map((issue) => `${issue.surface}:${issue.key}`),
    [
      'marker:missing-marker',
      'catalog:missing-marker',
      'visual:missing-marker',
      'catalog:missing-catalog',
      'visual:missing-target',
      'catalog:label-drift',
      'visual:label-drift',
      'catalog:order-drift',
      'visual:order-drift',
      'visual:keyless-target',
      'catalog:ghost-catalog',
      'visual:ghost-target',
      'marker:ghost-marker',
    ],
  )

  const markerMissing = surfaceOf(result.issues, 'marker').find((i) => i.key === 'missing-marker')
  assert.match(markerMissing.message, /data-harness-page="demo:missing-marker"/)
  assert.equal(markerMissing.file, undefined, 'a missing marker has no file/line to point at')

  const catalogMissing = surfaceOf(result.issues, 'catalog').find((i) => i.key === 'missing-catalog')
  assert.match(catalogMissing.message, /K13 page-catalog 没登记 key=missing-catalog/)
  assert.equal(catalogMissing.file, 'packages/dsh-harness/tests/pages/page-catalog.mjs')

  const visualMissing = surfaceOf(result.issues, 'visual').find((i) => i.key === 'missing-target')
  assert.match(visualMissing.message, /visual\/targets\.json 没有登记 key=missing-target/)
  assert.equal(visualMissing.file, 'tools/design/visual/targets.json')

  assert.match(
    surfaceOf(result.issues, 'catalog').find((i) => i.key === 'label-drift').message,
    /label 与 module\.json 不一致："标签漂移X" ≠ "标签漂移"/,
  )
  assert.match(
    surfaceOf(result.issues, 'visual').find((i) => i.key === 'label-drift').message,
    /label 与 module\.json 不一致："标签漂移Y" ≠ "标签漂移"/,
  )
  assert.match(
    surfaceOf(result.issues, 'catalog').find((i) => i.key === 'order-drift').message,
    /order 与 module\.json 不一致：51 ≠ 50/,
  )
  assert.match(
    surfaceOf(result.issues, 'visual').find((i) => i.key === 'order-drift').message,
    /order 与 module\.json 不一致：52 ≠ 50/,
  )
  assert.match(
    surfaceOf(result.issues, 'visual').find((i) => i.key === 'keyless-target').message,
    /同 label 条目缺 key 字段/,
  )

  // Extras on each surface point at a page key module.json does not declare.
  assert.match(
    surfaceOf(result.issues, 'marker').find((i) => i.key === 'ghost-marker').message,
    /根标记 demo:ghost-marker 没有对应的 module\.json 页面/,
  )
  assert.match(
    surfaceOf(result.issues, 'catalog').find((i) => i.key === 'ghost-catalog').message,
    /page-catalog 多了 key=ghost-catalog/,
  )
  assert.match(
    surfaceOf(result.issues, 'visual').find((i) => i.key === 'ghost-target').message,
    /targets\.json 多了 key=ghost-target/,
  )

  // Per-page rows carry exactly the issues that concern that page.
  const row = result.pages.find((page) => page.key === 'missing-marker')
  assert.equal(row.marker, null)
  assert.equal(row.catalog, null)
  assert.equal(row.visual, null)
  assert.equal(row.issues.length, 3)

  const text = formatEntries(result)
  assert.match(text, /✖/)
  assert.match(text, /待清项 13 条/)
})

test('entries: missing catalog / targets files are errors, not per-page noise', async () => {
  const result = await checkEntries({ root: path.join(FIXTURES, 'empty') })
  assert.equal(result.ok, false)
  assert.equal(result.issues.length, 0)
  assert.deepEqual(
    result.errors.map((error) => error.surface),
    ['catalog', 'visual'],
  )
  assert.equal(result.surfaces.catalogExists, false)
  assert.equal(result.surfaces.targetsExists, false)
  assert.equal(result.surfaces.markers, 1)
  // The marker alone is not enough: surfaces that could not be read fail the root.
  assert.equal(formatEntries(result).includes('✖'), true)
})

test('entries: CLI --check is the default, --json prints the result, exit 1 on failure', () => {
  const good = runCli(['entries', '--check', '--root', path.join(FIXTURES, 'good'), '--json'])
  assert.equal(good.status, 0, good.stderr)
  const parsedGood = JSON.parse(good.stdout)
  assert.equal(parsedGood.ok, true)
  assert.equal(parsedGood.total, 2)

  const bad = runCli(['entries', '--root', path.join(FIXTURES, 'bad'), '--json'])
  assert.equal(bad.status, 1)
  const parsedBad = JSON.parse(bad.stdout)
  assert.equal(parsedBad.ok, false)
  assert.equal(parsedBad.issues.length, 13)
  assert.match(bad.stderr, /待清项 13 条/, 'the entry summary goes to stderr in --json mode')
})

test('entries: CLI human output lists each issue and exits 1', () => {
  const bad = runCli(['entries', '--check', '--root', path.join(FIXTURES, 'bad')])
  assert.equal(bad.status, 1)
  assert.match(bad.stdout, /✖/)
  assert.match(bad.stdout, /missing-marker/)
  assert.match(bad.stdout, /ghost-target/)
})

test('entries: the real repo is consistent and lint --all --json stays valid', () => {
  const entries = runCli(['entries', '--check', '--json'])
  assert.equal(entries.status, 0, entries.stdout)
  const parsed = JSON.parse(entries.stdout)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.total, 12)
  assert.equal(parsed.issues.length, 0)

  // `lint --all` runs the entries check: clean today, so JSON stdout is untouched
  // and nothing about entries reaches stderr.
  const lint = runCli(['lint', '--all', '--json'])
  assert.ok([0, 1].includes(lint.status), lint.stderr)
  const payload = JSON.parse(lint.stdout)
  assert.ok(payload.files.length > 0)
  assert.doesNotMatch(lint.stderr, /入口一致性/)
})
