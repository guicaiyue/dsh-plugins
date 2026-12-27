/**
 * Tests for the P3 layer: patch generation (`lib/fix/`), baseline ratchet
 * (`lib/baseline.mjs`), report rendering (`lib/report.mjs`) and the CLI wiring
 * (`cli.mjs`).
 *
 * Run with: node --test tools/design/test/fix.test.mjs
 *
 * The CLI tests spawn the real entry point: they are the only place that proves
 * `--fail`, `--write` and `--out` behave end to end (exit codes included).
 */

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { RULES } from '../lib/contracts.mjs'
import { REPO_ROOT } from '../lib/discover.mjs'
import { extractFile } from '../lib/extract/index.mjs'
import {
  MIN_CONFIDENCE,
  applyEdits,
  buildEdits,
  countApplied,
  normalizeRuleFilter,
  planFixes,
  splitLines,
  unifiedDiff,
} from '../lib/fix/index.mjs'
import {
  compare,
  countsOf,
  isIsoDate,
  mergeScoped,
  readBaseline,
  scopedPackagesOf,
  summaryOf,
  writeBaseline,
} from '../lib/baseline.mjs'
import {
  FORMATS,
  duplicateComponents,
  fixableCount,
  render,
  renderAgent,
  renderJson,
  renderMarkdown,
  renderSarif,
  summarize,
} from '../lib/report.mjs'
import { applyAllowlist, buildResult, loadModel, parseArgs, scan } from '../cli.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const FIXTURES = path.join(HERE, 'fixtures', 'fix')
const CLI = path.join(HERE, '..', 'cli.mjs')

function fixture(...parts) {
  return path.join(FIXTURES, ...parts)
}

function readFixture(...parts) {
  return fs.readFileSync(fixture(...parts), 'utf8')
}

function tmpDir(prefix = 'dsh-design-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function runCli(args, options = {}) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd: options.cwd ?? REPO_ROOT,
    encoding: 'utf8',
    env: { ...process.env, NODE_ENV: 'test' },
  })
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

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

// ---------------------------------------------------------------------------
// lib/fix: planning
// ---------------------------------------------------------------------------

test('planFixes: static edits are applied at their absolute offsets', () => {
  const text = readFixture('plan.css')
  const color = text.indexOf('#ffffff')
  const fontSize = text.indexOf('11.5px')
  const radius = text.indexOf('8px')
  assert.ok(color > 0 && fontSize > color && radius > fontSize)

  const plan = planFixes(text, [
    violation({ line: 4, edit: { start: color, end: color + 7, text: 'var(--text)' } }),
    violation({
      rule: 'fs-on-scale',
      line: 5,
      edit: { start: fontSize, end: fontSize + 6, text: 'var(--fs-2xs)' },
    }),
    violation({
      rule: 'radius-on-scale',
      line: 6,
      edit: { start: radius, end: radius + 3, text: 'var(--r-sm)' },
    }),
  ])

  assert.equal(plan.applied.length, 3)
  assert.equal(plan.skipped.length, 0)
  assert.ok(plan.text.includes('color: var(--text);'))
  assert.ok(plan.text.includes('font-size: var(--fs-2xs);'))
  assert.ok(plan.text.includes('border-radius: var(--r-sm);'))
  assert.ok(!plan.text.includes('#ffffff'))
  assert.ok(plan.text.includes('width: 320px;'), 'a declaration without an edit is untouched')
  assert.ok(plan.text.includes('var(--bg, #eeeeee)'), 'untargeted literals survive')
  // Applied edits are reported in source order, regardless of input order.
  assert.deepEqual(
    plan.applied.map((edit) => edit.start),
    [color, fontSize, radius],
  )
})

test('planFixes: no surviving edit returns the original text unchanged', () => {
  const text = readFixture('plan.css')
  const plan = planFixes(text, [])
  assert.equal(plan.text, text)
  assert.deepEqual(plan.applied, [])
  assert.equal(planFixes(text, [violation({ fixable: false })]).text, text)
})

test('buildEdits: rejects findings that must never be auto-written', () => {
  const text = 'abcdefghij'
  const base = { start: 2, end: 4, text: 'XX' }
  const { edits, skipped } = buildEdits(
    text,
    [
      violation({ edit: base, confidence: MIN_CONFIDENCE - 0.05 }),
      violation({ fixable: false, edit: base }),
      violation({ edit: undefined }),
      violation({ rule: 'no-fixed-width', edit: base }),
      violation({ edit: { start: 2, end: 4, text: 'a\u0000b' } }),
      violation({ edit: { start: -1, end: 3, text: 'x' } }),
      violation({ edit: { start: 4, end: text.length + 5, text: 'x' } }),
      violation({ edit: base }),
    ],
    { rules: ['no-raw-color'] },
  )

  assert.equal(edits.length, 1, 'only the last finding is clean')
  const reasons = skipped.map((item) => item.reason).sort()
  assert.deepEqual(reasons, [
    'low-confidence',
    'no-edit',
    'not-fixable',
    'out-of-range',
    'out-of-range',
    'rule-filter',
    'sentinel-in-replacement',
  ])
})

test('planFixes: edits touching a dynamic span are skipped, static ones still apply', () => {
  const text = readFixture('dynamic.js')
  const blocks = extractFile('dynamic.js', text)
  assert.equal(blocks.length, 1)
  const [block] = blocks
  assert.equal(block.kind, 'template')
  assert.equal(block.dynamic.length, 1, 'one template expression → one dynamic range')
  const [from, to] = block.dynamic[0]
  assert.equal(text.slice(from, to).startsWith('${'), true)

  const fontSize = text.indexOf('11.5px')
  const plan = planFixes(
    text,
    [
      // Pretend a rule wants to replace the expression itself: must be refused.
      violation({ line: 6, edit: { start: from, end: to, text: 'var(--accent)' } }),
      violation({
        rule: 'fs-on-scale',
        line: 7,
        edit: { start: fontSize, end: fontSize + 6, text: 'var(--fs-2xs)' },
      }),
    ],
    { dynamicRanges: blocks.flatMap((item) => item.dynamic ?? []) },
  )

  assert.equal(plan.applied.length, 1)
  assert.equal(plan.applied[0].violation.rule, 'fs-on-scale')
  assert.deepEqual(
    plan.skipped.map((item) => item.reason),
    ['dynamic-span'],
  )
  assert.ok(plan.text.includes('${accent}'), 'the expression is kept verbatim')
  assert.ok(plan.text.includes('font-size: var(--fs-2xs);'))
})

test('applyEdits: the later of two overlapping edits is dropped', () => {
  const text = '0123456789'
  const first = { violation: violation({ line: 1 }), start: 2, end: 6, text: 'AA' }
  const second = { violation: violation({ line: 1 }), start: 4, end: 8, text: 'BB' }
  const result = applyEdits(text, [first, second])
  assert.equal(result.text, '0123BB89', 'descending application keeps higher offsets valid')
  assert.equal(result.applied.length, 1)
  assert.equal(result.applied[0].start, 4)
  assert.deepEqual(
    result.skipped.map((item) => item.reason),
    ['overlap'],
  )
})

test('normalizeRuleFilter: documented shorthands expand to rule ids', () => {
  assert.deepEqual(normalizeRuleFilter('color'), ['no-raw-color'])
  assert.deepEqual(
    normalizeRuleFilter('color,scale'),
    ['ctl-on-scale', 'fs-on-scale', 'no-raw-color', 'radius-on-scale'].sort(),
  )
  assert.deepEqual(normalizeRuleFilter('fs-on-scale'), ['fs-on-scale'])
  assert.deepEqual(normalizeRuleFilter(''), [])
  assert.deepEqual(normalizeRuleFilter('nope'), ['nope'], 'unknown names filter everything out')
})

test('countApplied: per-rule tallies of an applied plan', () => {
  const text = '#fff 10px'
  const plan = planFixes(text, [
    violation({ edit: { start: 0, end: 4, text: 'var(--text)' } }),
    violation({ rule: 'fs-on-scale', edit: { start: 5, end: 9, text: 'var(--fs-2xs)' } }),
  ])
  assert.deepEqual(countApplied(plan.applied), { 'no-raw-color': 1, 'fs-on-scale': 1 })
})

// ---------------------------------------------------------------------------
// unified diff
// ---------------------------------------------------------------------------

test('unifiedDiff: exact hunk for a one-line replacement', () => {
  const diff = unifiedDiff('x.css', 'a\nb\nc\n', 'a\nB\nc\n')
  assert.equal(
    diff,
    ['--- a/x.css', '+++ b/x.css', '@@ -1,3 +1,3 @@', ' a', '-b', '+B', ' c', ''].join('\n'),
  )
})

test('unifiedDiff: unchanged text produces no diff at all', () => {
  assert.equal(unifiedDiff('x.css', 'same\n', 'same\n'), '')
})

test('unifiedDiff: distant changes become separate hunks', () => {
  const lines = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`)
  const before = `${lines.join('\n')}\n`
  const after = [...lines]
  after[1] = 'line 2 changed'
  after[17] = 'line 18 changed'
  const diff = unifiedDiff('big.css', before, `${after.join('\n')}\n`)
  assert.equal(diff.match(/^@@/gm).length, 2)
  assert.ok(diff.includes('-line 2') && diff.includes('+line 2 changed'))
  assert.ok(diff.includes('-line 18') && diff.includes('+line 18 changed'))
})

test('unifiedDiff: pure insertion reports an empty old range', () => {
  const diff = unifiedDiff('x.css', '', 'new\n')
  assert.ok(diff.includes('@@ -0,0 +1,1 @@'), diff)
  assert.ok(diff.includes('+new'))
})

test('splitLines: trailing newline never produces a phantom line', () => {
  assert.deepEqual(splitLines('a\nb\n'), ['a', 'b'])
  assert.deepEqual(splitLines('a\nb'), ['a', 'b'])
  assert.deepEqual(splitLines(''), [])
})

// ---------------------------------------------------------------------------
// baseline
// ---------------------------------------------------------------------------

test('countsOf: groups findings by package, non-package files land in `other`', () => {
  const counts = countsOf([
    { file: 'packages/a/client.js', rule: 'no-raw-color' },
    { file: 'packages/a/client.js', rule: 'no-raw-color' },
    { file: 'packages/b/src/client/page.tsx', rule: 'fs-on-scale' },
    { file: 'tools/design/fixture/client.js', rule: 'radius-on-scale' },
  ])
  assert.deepEqual(counts, {
    other: { 'radius-on-scale': 1 },
    'packages/a': { 'no-raw-color': 2 },
    'packages/b': { 'fs-on-scale': 1 },
  })
})

test('compare: increases and decreases are reported per package+rule', () => {
  const current = {
    'packages/a': { 'no-raw-color': 3, 'fs-on-scale': 1 },
  }
  const baseline = {
    'packages/a': { 'no-raw-color': 5, 'fs-on-scale': 1 },
    'packages/b': { 'radius-on-scale': 2 },
  }
  const result = compare(current, baseline)
  assert.deepEqual(result.increased, [], 'nothing here grew: both changes are decreases')
  assert.equal(result.decreased.length, 2)
  assert.deepEqual(
    result.decreased.map((entry) => [entry.package, entry.rule, entry.baseline, entry.current]),
    [
      ['packages/a', 'no-raw-color', 5, 3],
      ['packages/b', 'radius-on-scale', 2, 0],
    ],
  )
  assert.equal(result.increasedTotal, 0)
  assert.equal(result.decreasedTotal, 4)
  assert.equal(result.currentTotal, 4)
  assert.equal(result.baselineTotal, 8)
})

test('compare: a new finding is an increase; equal counts are not', () => {
  const result = compare(
    { 'packages/a': { 'no-raw-color': 4 } },
    { 'packages/a': { 'no-raw-color': 3 } },
  )
  assert.deepEqual(result.increased, [
    { package: 'packages/a', rule: 'no-raw-color', current: 4, baseline: 3, delta: 1 },
  ])
  assert.equal(result.increasedTotal, 1)
  assert.equal(result.decreased.length, 0)
  assert.equal(
    compare({ 'packages/a': { 'no-raw-color': 3 } }, { 'packages/a': { 'no-raw-color': 3 } }).equal,
    1,
  )
})

test('baseline file: write/read roundtrip and missing file', () => {
  const root = tmpDir()
  try {
    const missing = readBaseline(root)
    assert.equal(missing.exists, false)
    assert.deepEqual(missing.packages, {})

    const written = writeBaseline({ 'packages/a': { 'no-raw-color': 2, 'fs-on-scale': 0 } }, root)
    assert.equal(written, path.join(root, 'design', 'lint-baseline.json'))
    const read = readBaseline(root)
    assert.equal(read.exists, true)
    assert.deepEqual(
      read.packages,
      { 'packages/a': { 'no-raw-color': 2 } },
      'zero entries are dropped',
    )
    assert.equal(fs.readFileSync(written, 'utf8').endsWith('\n'), true)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('mergeScoped: only the scanned packages are rewritten', () => {
  const existing = {
    'packages/a': { 'no-raw-color': 5 },
    'packages/b': { 'no-raw-color': 2 },
    'packages/c': { 'fs-on-scale': 1 },
  }
  const current = { 'packages/a': { 'no-raw-color': 3 } }
  const merged = mergeScoped(existing, current, ['packages/a', 'packages/b'])
  assert.deepEqual(
    merged,
    {
      'packages/a': { 'no-raw-color': 3 },
      'packages/c': { 'fs-on-scale': 1 },
    },
    'a scoped package that dropped to zero loses its key; unscanned packages stay',
  )
})

test('scopedPackagesOf / summaryOf / isIsoDate', () => {
  assert.deepEqual(scopedPackagesOf({ 'packages/b': { x: 1 } }, ['packages/a']), [
    'packages/a',
    'packages/b',
  ])
  assert.match(
    summaryOf(compare({ 'packages/a': { x: 2 } }, { 'packages/a': { x: 1 } })),
    /新增 1 条/,
  )
  assert.equal(isIsoDate('2026-12-31'), true)
  assert.equal(isIsoDate('2026-02-30'), false)
  assert.equal(isIsoDate('31.12.2026'), false)
  assert.equal(isIsoDate(undefined), false)
})

// ---------------------------------------------------------------------------
// report
// ---------------------------------------------------------------------------

function sampleIssues() {
  return [
    {
      file: 'packages/a/client.js',
      line: 3,
      rule: 'no-raw-color',
      message: '写死颜色 #ffffff',
      suggestion: '改用 var(--text)',
      confidence: 0.95,
      fixable: true,
      edit: { start: 10, end: 17, text: 'var(--text)' },
    },
    {
      file: 'packages/a/client.js',
      line: 9,
      rule: 'no-custom-component',
      message: '自造组件类 .a-card',
      confidence: 0.7,
      fixable: false,
    },
    {
      file: 'packages/b/client.js',
      line: 1,
      rule: 'fs-on-scale',
      message: '字号 11.5px 不在阶梯内',
      confidence: 0.6,
      fixable: true,
      edit: { start: 0, end: 6, text: 'var(--fs-2xs)' },
    },
  ]
}

function sampleResult(issues = sampleIssues()) {
  const files = [...new Set(issues.map((issue) => issue.file))]
  const byRule = {}
  const byFile = {}
  for (const issue of issues) {
    byRule[issue.rule] = (byRule[issue.rule] ?? 0) + 1
    byFile[issue.file] = (byFile[issue.file] ?? 0) + 1
  }
  return {
    total: issues.length,
    files,
    byRule,
    byFile,
    issues,
    omitted: 0,
    stats: summarize(issues),
  }
}

test('summarize: aggregates ignore confidence for counts, apply it for fixable', () => {
  const stats = summarize(sampleIssues())
  assert.equal(stats.total, 3)
  assert.equal(stats.fixable, 1, 'only fixable ∧ confidence ≥ 0.8 counts')
  assert.deepEqual(stats.byRule, { 'fs-on-scale': 1, 'no-custom-component': 1, 'no-raw-color': 1 })
  assert.deepEqual(stats.byPackage, { 'packages/a': 2, 'packages/b': 1 })
  assert.equal(fixableCount(sampleIssues()), 1)
})

test('renderMarkdown: totals, tables, fixable count, hints and allowlist section', () => {
  const md = renderMarkdown(sampleResult(), {
    allow: {
      exempted: 1,
      entries: [
        {
          package: 'packages/a',
          rule: 'no-raw-color',
          status: 'expired',
          until: '2025-01-01',
          owner: 'someone',
          reason: '宿主兜底色',
        },
      ],
    },
  })
  assert.ok(md.startsWith('# 设计检查报告'))
  assert.match(md, /\| 违规 \| 3 \|/)
  assert.match(md, /可自动修复（fixable ∧ confidence ≥ 0\.8） \| 1/)
  assert.match(md, /## 按规则/)
  assert.match(md, /`no-raw-color` \| 1/)
  assert.match(md, /## 按包/)
  assert.match(md, /`packages\/a` \| 2/)
  assert.match(md, /## 热点文件/)
  assert.match(md, /## 例外清单/)
  assert.match(md, /expired/)
  assert.match(md, /node tools\/design\/cli\.mjs lint --all --format=agent/)
})

test('renderMarkdown: a display cap never changes a count', () => {
  const issues = sampleIssues()
  const result = buildResult(['packages/a/client.js', 'packages/b/client.js'], issues, 1)
  const md = renderMarkdown(result, {})
  assert.match(md, /\| 违规 \| 3 \|/)
  assert.match(md, /可自动修复（fixable ∧ confidence ≥ 0\.8） \| 1/)
  assert.match(md, /另有 2 条违规因 --max 未列出/)
})

test('renderSarif: valid 2.1.0 skeleton with one rule descriptor per rule', () => {
  const sarif = JSON.parse(renderSarif(sampleResult()))
  assert.equal(sarif.version, '2.1.0')
  assert.ok(sarif.$schema.includes('sarif'))
  const [run] = sarif.runs
  assert.equal(run.tool.driver.name, 'dsh-design-lint')
  assert.equal(run.tool.driver.rules.length, RULES.length)
  assert.equal(run.results.length, 3)
  const result = run.results[0]
  assert.equal(result.ruleId, 'no-raw-color')
  assert.equal(result.level, 'warning')
  assert.equal(result.locations[0].physicalLocation.region.startLine, 3)
  assert.equal(result.locations[0].physicalLocation.artifactLocation.uri, 'packages/a/client.js')
  assert.equal(result.properties.fixable, true)
  assert.equal(result.properties.confidence, 0.95)
  assert.ok(run.artifacts.some((artifact) => artifact.location.uri === 'packages/b/client.js'))
})

test('renderAgent: JSON lines an agent can parse one by one', () => {
  const lines = renderAgent(sampleResult()).trim().split('\n')
  assert.equal(lines.length, 3)
  for (const line of lines) {
    const parsed = JSON.parse(line)
    assert.equal(parsed.type, 'violation')
    assert.equal(typeof parsed.file, 'string')
    assert.equal(typeof parsed.line, 'number')
    assert.ok(RULES.includes(parsed.rule))
    assert.equal(typeof parsed.message, 'string')
    assert.equal(typeof parsed.confidence, 'number')
    assert.equal(typeof parsed.fixable, 'boolean')
  }
  const first = JSON.parse(lines[0])
  assert.deepEqual(first.edit, { start: 10, end: 17, text: 'var(--text)' })
  assert.equal('edit' in JSON.parse(lines[1]), false, 'no edit → no edit key')
})

test('renderJson: totals, stats and baseline/allow sections survive stable stringify', () => {
  const payload = JSON.parse(
    renderJson(sampleResult(), {
      allow: { exempted: 0, entries: [] },
      baseline: compare(
        { 'packages/a': { 'no-raw-color': 2 } },
        { 'packages/a': { 'no-raw-color': 1 } },
      ),
    }),
  )
  assert.equal(payload.total, 3)
  assert.equal(payload.fixable, 1)
  assert.deepEqual(payload.byRule, {
    'fs-on-scale': 1,
    'no-custom-component': 1,
    'no-raw-color': 1,
  })
  assert.deepEqual(
    payload.issues.map((issue) => issue.line),
    [3, 9, 1],
  )
  assert.equal(payload.baseline.increasedTotal, 1)
  assert.ok(Array.isArray(payload.allow.entries))
})

test('render: dispatch + unknown format error', () => {
  for (const format of FORMATS) {
    assert.ok(render(sampleResult(), { format }).length > 0, format)
  }
  assert.throws(() => render(sampleResult(), { format: 'html' }), /未知的报告格式/)
})

// ---------------------------------------------------------------------------
// CLI helpers: args, allowlist, scan
// ---------------------------------------------------------------------------

test('parseArgs: repeatable --project, boolean flags, --flag=value', () => {
  const { flags, positionals, errors } = parseArgs([
    'lint',
    '--project',
    'packages/a',
    '--project=packages/b',
    '--json',
    '--format=sarif',
    '--max',
    '5',
  ])
  assert.deepEqual(positionals, ['lint'])
  assert.deepEqual(flags.project, ['packages/a', 'packages/b'])
  assert.equal(flags.json, true)
  assert.equal(flags.format, 'sarif')
  assert.equal(flags.max, '5')
  assert.deepEqual(errors, [])
  assert.deepEqual(parseArgs(['lint', '--json=1']).errors, ['--json 不接受值'])
  assert.deepEqual(parseArgs(['lint', '--project']).errors, ['--project 需要一个值'])
})

test('applyAllowlist: valid entries exempt one finding each, in file/line order', () => {
  const root = tmpDir()
  try {
    fs.mkdirSync(path.join(root, 'design'), { recursive: true })
    fs.writeFileSync(
      path.join(root, 'design', 'lint-allow.json'),
      JSON.stringify({
        version: 1,
        packages: {
          'packages/a': {
            rules: {
              'no-raw-color': [
                { reason: '宿主兜底色', owner: 'guicaiyue', until: '2999-01-01' },
                { reason: '缺 owner', until: '2999-01-01' },
                { reason: '已过期', owner: 'guicaiyue', until: '2000-01-01' },
              ],
              'not-a-rule': [{ reason: '拼错', owner: 'guicaiyue', until: '2999-01-01' }],
            },
          },
        },
      }),
    )
    const issues = [
      violation({ file: 'packages/a/client.js', line: 10, rule: 'no-raw-color' }),
      violation({ file: 'packages/a/client.js', line: 2, rule: 'no-raw-color' }),
      violation({ file: 'packages/b/client.js', line: 1, rule: 'no-raw-color' }),
    ]
    const result = applyAllowlist(issues, { root, today: '2026-01-01' })
    assert.equal(result.exempted, 1)
    assert.equal(result.kept.length, 2)
    assert.ok(!result.kept.some((issue) => issue.line === 2), 'first-come wins by line order')
    assert.equal(result.invalid, 2)
    assert.equal(result.expired, 1)
    assert.equal(result.active, 1)
    assert.deepEqual(
      result.entries.map((entry) => entry.status),
      ['active', 'invalid', 'expired', 'invalid'],
    )
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('scan + buildResult: real files produce a LintResult with full aggregates', () => {
  const model = loadModel({ quiet: true })
  const entries = [{ file: 'tools/design/test/fixtures/fix/sample/client.js', package: 'fixtures' }]
  const found = scan(entries, { model, quiet: true })
  assert.equal(found.files.length, 1)
  assert.ok(found.issues.length > 0, 'the fixture is deliberately off-spec')
  const result = buildResult(found.files, found.issues, 1)
  assert.equal(result.total, found.issues.length)
  assert.equal(result.issues.length, 1)
  assert.ok(result.omitted > 0)
  assert.equal(result.stats.total, found.issues.length)
  assert.ok(Object.keys(result.byRule).length > 0)
})

// ---------------------------------------------------------------------------
// CLI end to end
// ---------------------------------------------------------------------------

test('cli lint --project <fixture> --json --fail: violations → exit 1', () => {
  const { status, stdout } = runCli([
    'lint',
    '--project',
    'tools/design/test/fixtures/fix/sample',
    '--json',
    '--fail',
  ])
  assert.equal(status, 1)
  const payload = JSON.parse(stdout)
  assert.ok(payload.total > 0)
  assert.deepEqual(payload.files, ['tools/design/test/fixtures/fix/sample/client.js'])
  assert.equal(payload.fixable >= 0, true)
})

test('cli lint --project <clean fixture> --json --fail: exit 0, no findings', () => {
  const { status, stdout } = runCli([
    'lint',
    '--project',
    'tools/design/test/fixtures/fix/clean',
    '--json',
    '--fail',
  ])
  assert.equal(status, 0)
  const payload = JSON.parse(stdout)
  assert.equal(payload.total, 0)
  assert.deepEqual(payload.files, ['tools/design/test/fixtures/fix/clean/client.js'])
})

test('cli lint --project . from a package cwd reports repo-relative paths (Nx flow)', () => {
  const { status, stdout } = runCli(['lint', '--project', '.', '--json'], {
    cwd: path.join(REPO_ROOT, 'modules/context-domains'),
  })
  assert.ok([0, 1].includes(status), stdout)
  const payload = JSON.parse(stdout)
  assert.ok(payload.files.length > 0, 'the module owns frontend files')
  for (const file of payload.files) assert.ok(file.startsWith('modules/context-domains/'), file)
  // The module still carries phase-4 debt (self-made controls / `.ds-*`
  // overrides); the Nx flow's contract is repo-relative paths and valid rules.
  assert.equal(payload.total, payload.issues.length, 'no --max: every finding is listed')
  for (const issue of payload.issues) {
    assert.ok(issue.file.startsWith('modules/context-domains/'), issue.file)
    assert.ok(RULES.includes(issue.rule), issue.rule)
  }
})

test('cli lint/fix skip generated paths even when pointed at them directly', () => {
  const { status, stdout } = runCli([
    'lint',
    '--project',
    'tools/design/test/fixtures/fix/gen',
    '--json',
  ])
  assert.equal(status, 0)
  const payload = JSON.parse(stdout)
  assert.equal(payload.total, 0)
  assert.deepEqual(payload.files, [], 'lib/** is a generated output: not linted')

  const fixed = runCli(['fix', '--project', 'tools/design/test/fixtures/fix/gen', '--json'])
  assert.equal(fixed.status, 0)
  assert.deepEqual(JSON.parse(fixed.stdout).files, [])
})

test('cli lint --format=agent|sarif --max: parseable, capped, counts intact', () => {
  const agent = runCli([
    'lint',
    '--project',
    'tools/design/test/fixtures/fix/sample',
    '--format=agent',
    '--max',
    '1',
  ])
  assert.ok([0, 1].includes(agent.status))
  const lines = agent.stdout
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((line) => line.type === 'violation')
  assert.equal(lines.length, 1, '--max 1 caps the agent listing')
  assert.equal(lines[0].type, 'violation')

  const sarif = runCli([
    'lint',
    '--project',
    'tools/design/test/fixtures/fix/sample',
    '--format=sarif',
  ])
  const payload = JSON.parse(sarif.stdout)
  assert.equal(payload.version, '2.1.0')
  assert.ok(payload.runs[0].results.length > 0)
})

test('cli fix --dry-run: prints a diff, writes nothing', () => {
  const file = 'tools/design/test/fixtures/fix/sample/client.js'
  const before = fs.readFileSync(path.join(REPO_ROOT, file), 'utf8')
  const { status, stdout } = runCli([
    'fix',
    '--project',
    'tools/design/test/fixtures/fix/sample',
    '--json',
  ])
  assert.equal(status, 0)
  const payload = JSON.parse(stdout)
  assert.equal(payload.mode, 'dry-run')
  assert.ok(payload.files.length > 0)
  assert.ok(payload.files[0].diff.includes('--- a/' + file))
  assert.equal(fs.readFileSync(path.join(REPO_ROOT, file), 'utf8'), before)
})

test('cli fix --write: writes, is idempotent, and keeps counts from rising', () => {
  const dir = fixture('write-tmp')
  const file = path.join(dir, 'client.js')
  const relative = 'tools/design/test/fixtures/fix/write-tmp/client.js'
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(
    file,
    'const CSS = `\n.write-card {\n  color: #ffffff;\n  font-size: 11.5px;\n  border-radius: 8px;\n}\n`\n',
  )
  try {
    const before = JSON.parse(
      runCli(['lint', '--project', 'tools/design/test/fixtures/fix/write-tmp', '--json']).stdout,
    )
    const written = runCli([
      'fix',
      '--project',
      'tools/design/test/fixtures/fix/write-tmp',
      '--write',
      '--json',
    ])
    assert.equal(written.status, 0, written.stderr)
    const payload = JSON.parse(written.stdout)
    assert.equal(payload.mode, 'write')
    assert.deepEqual(payload.written, [relative])
    assert.ok(payload.appliedTotal > 0)

    const text = fs.readFileSync(file, 'utf8')
    assert.ok(!text.includes('font-size: 11.5px'), text)
    assert.ok(text.includes('var(--fs-'), text)

    const after = JSON.parse(
      runCli(['lint', '--project', 'tools/design/test/fixtures/fix/write-tmp', '--json']).stdout,
    )
    assert.ok(after.total < before.total, `${before.total} → ${after.total}`)

    const again = runCli([
      'fix',
      '--project',
      'tools/design/test/fixtures/fix/write-tmp',
      '--write',
      '--json',
    ])
    assert.equal(again.status, 0)
    assert.equal(JSON.parse(again.stdout).appliedTotal, 0, 'second pass has nothing left to fix')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('cli baseline: compare renders JSON; --update writes and --force is required to loosen', () => {
  const root = REPO_ROOT
  const baselineFile = path.join(root, 'design', 'lint-baseline.json')
  const existed = fs.existsSync(baselineFile)
  const backup = existed ? fs.readFileSync(baselineFile) : null
  if (existed) fs.rmSync(baselineFile)
  try {
    const compareOnly = runCli([
      'baseline',
      '--project',
      'tools/design/test/fixtures/fix/sample',
      '--json',
    ])
    assert.equal(compareOnly.status, 1, 'no baseline → everything counts as new')
    const payload = JSON.parse(compareOnly.stdout)
    assert.ok(payload.comparison.increased.length > 0)
    assert.equal(payload.exists, false)

    const update = runCli([
      'baseline',
      '--update',
      '--project',
      'tools/design/test/fixtures/fix/sample',
      '--json',
    ])
    assert.equal(update.status, 0, update.stderr)
    assert.equal(JSON.parse(update.stdout).update, 'written')
    assert.equal(fs.existsSync(baselineFile), true)

    const after = runCli([
      'baseline',
      '--project',
      'tools/design/test/fixtures/fix/sample',
      '--json',
    ])
    assert.equal(after.status, 0, 'baseline now equals current')

    // Loosening an existing entry needs --force.
    const parsed = JSON.parse(fs.readFileSync(baselineFile, 'utf8'))
    const pkg = Object.keys(parsed)[0]
    const rule = Object.keys(parsed[pkg])[0]
    parsed[pkg][rule] = 0
    fs.writeFileSync(baselineFile, JSON.stringify(parsed, null, 2) + '\n')
    const refuse = runCli([
      'baseline',
      '--update',
      '--project',
      'tools/design/test/fixtures/fix/sample',
    ])
    assert.equal(refuse.status, 1)
    assert.match(refuse.stderr, /--force/)
    const force = runCli([
      'baseline',
      '--update',
      '--project',
      'tools/design/test/fixtures/fix/sample',
      '--force',
    ])
    assert.equal(force.status, 0)
  } finally {
    if (backup) fs.writeFileSync(baselineFile, backup)
    else fs.rmSync(baselineFile, { force: true })
  }
})

test('cli report --format=markdown --out: writes the report file', () => {
  const out = path.join(tmpDir(), 'sub', 'report.md')
  const { status, stdout } = runCli([
    'report',
    '--project',
    'tools/design/test/fixtures/fix/sample',
    '--format=markdown',
    '--out',
    out,
  ])
  assert.equal(status, 0, stdout)
  assert.ok(fs.existsSync(out))
  assert.match(fs.readFileSync(out, 'utf8'), /^# 设计检查报告/)
  fs.rmSync(path.dirname(path.dirname(out)), { recursive: true, force: true })
})

test('cli model --out: writes the machine model', () => {
  const out = path.join(tmpDir(), 'model.json')
  const { status, stdout } = runCli(['model', '--out', out])
  assert.equal(status, 0, stdout)
  const model = JSON.parse(fs.readFileSync(out, 'utf8'))
  assert.equal(typeof model.active, 'string')
  assert.ok(Object.keys(model.roles).length > 0)
  assert.ok(Array.isArray(model.kitClasses))
  fs.rmSync(path.dirname(out), { recursive: true, force: true })
})

test('cli: unknown command and bad flag exit 2', () => {
  assert.equal(runCli(['nope']).status, 2)
  assert.equal(runCli(['lint', '--json=1']).status, 2)
  assert.equal(runCli(['--help']).status, 0)
})

test('duplicateComponents: the same custom component in two packages is a promotion candidate', () => {
  const issues = [
    { file: 'packages/a/client.js', rule: 'no-custom-component', message: '自造组件类 .x-card' },
    { file: 'packages/b/client.js', rule: 'no-custom-component', message: '自造组件类 .x-card' },
    { file: 'packages/a/client.js', rule: 'no-custom-component', message: '自造组件类 .only-a' },
    { file: 'packages/a/client.js', rule: 'no-raw-color', message: '#fff' },
  ]
  assert.deepEqual(duplicateComponents(issues), [{ class: 'x-card', packages: ['packages/a', 'packages/b'] }])
})
