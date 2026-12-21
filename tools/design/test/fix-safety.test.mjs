/**
 * Tests for the fix-safety hardening: diff-scoped edits (`changedLines`),
 * per-rule auto/suggest policy, atomic writes, and idempotence.
 *
 * Run with: node --test tools/design/test/fix-safety.test.mjs
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { loadModel } from '../cli.mjs'
import { extractFile } from '../lib/extract/index.mjs'
import {
  DEFAULT_FIX_POLICY,
  atomicWrite,
  buildEdits,
  lineAtOffset,
  planFixes,
  resolveRulePolicy,
} from '../lib/fix/index.mjs'
import { runRules } from '../lib/rules/index.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))

function violation(overrides) {
  return {
    file: 'packages/demo/client.js',
    line: 1,
    rule: 'no-raw-color',
    message: 'test finding',
    confidence: 0.95,
    fixable: true,
    ...overrides,
  }
}

function editAt(text, needle, replacement) {
  const start = text.indexOf(needle)
  assert.ok(start >= 0, `fixture must contain ${needle}`)
  return { start, end: start + needle.length, text: replacement }
}

// ---------------------------------------------------------------------------
// changedLines: PR-scoped fixes only touch lines in the diff
// ---------------------------------------------------------------------------

test('changedLines: skips an edit outside the diff and keeps one inside', () => {
  const text = 'a {\n  color: #fff;\n  font-size: 11.5px;\n}\n'
  const colorEdit = editAt(text, '#fff', 'var(--text)')
  const fsEdit = editAt(text, '11.5px', 'var(--fs-2xs)')
  const color = violation({ rule: 'no-raw-color', line: 2, edit: colorEdit })
  const fontSize = violation({ rule: 'fs-on-scale', line: 3, edit: fsEdit })

  assert.equal(lineAtOffset(text, colorEdit.start), 2)
  assert.equal(lineAtOffset(text, fsEdit.start), 3)

  const onlyLine3 = planFixes(text, [color, fontSize], { changedLines: [3] })
  assert.equal(onlyLine3.applied.length, 1)
  assert.equal(onlyLine3.applied[0].violation.rule, 'fs-on-scale')
  assert.deepEqual(
    onlyLine3.skipped.map((item) => [item.violation.rule, item.reason]),
    [['no-raw-color', 'out-of-diff']],
  )
  assert.ok(onlyLine3.text.includes('color: #fff;'), 'untouched line keeps its literal')
  assert.ok(onlyLine3.text.includes('font-size: var(--fs-2xs);'))

  // Ranges work too, and both ends are inclusive.
  const onlyLine2Range = planFixes(text, [color, fontSize], { changedLines: [[2, 2]] })
  assert.equal(onlyLine2Range.applied.length, 1)
  assert.equal(onlyLine2Range.applied[0].violation.rule, 'no-raw-color')
  assert.deepEqual(
    onlyLine2Range.skipped.map((item) => item.reason),
    ['out-of-diff'],
  )

  // Without violation.line, the computed edit line still decides.
  const noLine = violation({ rule: 'no-raw-color', edit: colorEdit })
  delete noLine.line
  const computed = planFixes(text, [noLine], { changedLines: [3] })
  assert.equal(computed.applied.length, 0)
  assert.deepEqual(computed.skipped.map((item) => item.reason), ['out-of-diff'])

  // An empty set allows nothing; an absent option disables the gate.
  assert.equal(planFixes(text, [fontSize], { changedLines: [] }).applied.length, 0)
  assert.equal(planFixes(text, [color, fontSize]).applied.length, 2)
})

// ---------------------------------------------------------------------------
// policy: auto vs suggestion-only per rule
// ---------------------------------------------------------------------------

test('policy: suggest skips no-fixed-width and keeps fs-on-scale', () => {
  const text = 'a {\n  width: 320px;\n  font-size: 11.5px;\n}\n'
  const width = violation({
    rule: 'no-fixed-width',
    line: 2,
    edit: editAt(text, '320px', 'min(320px, 100%)'),
  })
  const fontSize = violation({
    rule: 'fs-on-scale',
    line: 3,
    edit: editAt(text, '11.5px', 'var(--fs-2xs)'),
  })

  const plan = planFixes(text, [width, fontSize], { policy: DEFAULT_FIX_POLICY })
  assert.equal(plan.applied.length, 1)
  assert.equal(plan.applied[0].violation.rule, 'fs-on-scale')
  assert.deepEqual(
    plan.skipped.map((item) => [item.violation.rule, item.reason]),
    [['no-fixed-width', 'suggestion-only']],
  )
  assert.ok(plan.text.includes('width: 320px;'), 'a suggestion-only rule is not rewritten')
  assert.ok(plan.text.includes('font-size: var(--fs-2xs);'))

  assert.equal(resolveRulePolicy(DEFAULT_FIX_POLICY, width), 'suggest')
  assert.equal(resolveRulePolicy(DEFAULT_FIX_POLICY, fontSize), 'auto')
  assert.equal(resolveRulePolicy(undefined, width), 'auto', 'no policy option = legacy auto')
})

test('policy: no-raw-color auto only for exact tier or opaque single-literal near', () => {
  const edit = { start: 0, end: 4, text: 'var(--text)' }
  const cases = [
    { name: 'exact', fields: { tier: 'exact' }, auto: true },
    {
      name: 'near + opaque + single literal',
      fields: { tier: 'near', alpha: 1, literalCount: 1 },
      auto: true,
    },
    {
      name: 'near + translucent',
      fields: { tier: 'near', alpha: 0.5, literalCount: 1 },
      auto: false,
    },
    {
      name: 'near + multiple literals',
      fields: { tier: 'near', alpha: 1, literalCount: 2 },
      auto: false,
    },
    {
      name: 'near + alpha missing',
      fields: { tier: 'near', literalCount: 1 },
      auto: false,
    },
    {
      name: 'unsafe',
      fields: { tier: 'unsafe', alpha: 1, literalCount: 1 },
      auto: false,
    },
    {
      name: 'missing tier',
      fields: { alpha: 1, literalCount: 1 },
      auto: false,
    },
  ]

  for (const item of cases) {
    const finding = violation({ rule: 'no-raw-color', line: 1, edit, ...item.fields })
    const plan = planFixes('#fff', [finding], { policy: DEFAULT_FIX_POLICY })
    if (item.auto) {
      assert.equal(plan.applied.length, 1, item.name)
      assert.equal(plan.text, 'var(--text)', item.name)
      assert.deepEqual(plan.skipped, [], item.name)
    } else {
      assert.equal(plan.applied.length, 0, item.name)
      assert.equal(plan.text, '#fff', item.name)
      assert.deepEqual(
        plan.skipped.map((entry) => entry.reason),
        ['suggestion-only'],
        item.name,
      )
    }
  }
})

// ---------------------------------------------------------------------------
// idempotence: plan → apply → re-plan yields no more edits
// ---------------------------------------------------------------------------

test('idempotence: applying the plan and re-planning yields zero edits', () => {
  const file = 'tools/design/test/fixtures/fix-safety/plan.css'
  const text = fs.readFileSync(path.join(HERE, 'fixtures', 'fix-safety', 'plan.css'), 'utf8')
  const model = loadModel({ quiet: true })
  const violationsOf = (source) => {
    const blocks = extractFile(file, source)
    return runRules({ model, file, blocks, source })
  }

  for (const options of [{}, { policy: DEFAULT_FIX_POLICY }]) {
    const first = planFixes(text, violationsOf(text), options)
    assert.ok(first.applied.length > 0, 'the fixture must produce at least one fix')
    assert.ok(
      first.applied.some((item) => item.violation.rule === 'fs-on-scale'),
      'fs-on-scale is auto-fixable under both the legacy and policy paths',
    )
    assert.notEqual(first.text, text)

    const second = planFixes(first.text, violationsOf(first.text), options)
    assert.equal(second.applied.length, 0, 'second plan has nothing left to apply')
    assert.equal(second.text, first.text, 'second plan returns the text unchanged')
    assert.equal(buildEdits(first.text, violationsOf(first.text), options).edits.length, 0)
  }
})

// ---------------------------------------------------------------------------
// atomicWrite
// ---------------------------------------------------------------------------

test('atomicWrite: writes content, preserves mode, and leaves no temp files', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-design-atomic-'))
  try {
    const file = path.join(root, 'client.js')
    fs.writeFileSync(file, 'before\n')
    fs.chmodSync(file, 0o640)

    const returned = atomicWrite(file, 'after\n')
    assert.equal(returned, file)
    assert.equal(fs.readFileSync(file, 'utf8'), 'after\n')
    assert.equal(fs.statSync(file).mode & 0o777, 0o640, 'existing file mode is preserved')
    assert.deepEqual(fs.readdirSync(root), ['client.js'], 'no temp file survives')

    const fresh = path.join(root, 'fresh.js')
    atomicWrite(fresh, 'new\n')
    assert.equal(fs.readFileSync(fresh, 'utf8'), 'new\n')
    assert.deepEqual(fs.readdirSync(root).sort(), ['client.js', 'fresh.js'])

    // A failure (rename over a directory) must remove the temp file it created.
    const blocked = path.join(root, 'blocked')
    fs.mkdirSync(blocked)
    assert.throws(() => atomicWrite(blocked, 'nope\n'))
    assert.deepEqual(fs.readdirSync(root).sort(), ['blocked', 'client.js', 'fresh.js'])
    assert.deepEqual(fs.readdirSync(blocked), [])
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
