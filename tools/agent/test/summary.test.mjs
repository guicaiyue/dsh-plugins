// agent:verify 的汇总解析自测：这三件事真做错了，门禁就会变成「只看 nx 退出码」。
//   1. node --test / vitest / jest 三种汇总行都要真解析（含 ANSI 颜色包裹的情况）
//   2. skip / todo / cancelled 必须能抓出来（对应 M1-RULES 禁止 skip 通过验收）
//   3. 与基线的比对必须「少了就红、多了放行并提示基线可更新」
import test from 'node:test'
import assert from 'node:assert/strict'
import { compareWithBaseline, parseVerifyOutput } from '../lib/summary.mjs'

const ANSI = (text) => `\u001b[34m${text}\u001b[39m`

const NX_OUTPUT = [
  ' NX   Running target verify for 3 projects and 5 tasks they depend on:',
  '',
  '- dsh-cockpit',
  '- dsh-archify-projects',
  '- dsh-horon',
  '',
  '> nx run dsh-cockpit:verify',
  '',
  ANSI('ℹ tests 15'),
  ANSI('ℹ suites 0'),
  ANSI('ℹ pass 15'),
  ANSI('ℹ fail 0'),
  ANSI('ℹ cancelled 0'),
  ANSI('ℹ skipped 0'),
  ANSI('ℹ todo 0'),
  '',
  '> nx run dsh-archify-projects:test',
  '',
  '      Tests  217 passed (217)',
  '   Duration  1.92s',
  '',
  '> nx run dsh-horon:verify',
  '',
  ANSI('ℹ tests 360'),
  ANSI('ℹ pass 360'),
  ANSI('ℹ fail 0'),
  ANSI('ℹ skipped 0'),
  'behaviour tests ok: tests 360, fail 0, skipped 0',
  '',
  ' NX   Successfully ran target verify for 3 projects',
].join('\n')

test('解析 node --test 与 vitest 的汇总行（ANSI 颜色不影响）', () => {
  const parsed = parseVerifyOutput(NX_OUTPUT)
  assert.equal(parsed.success, true)
  assert.deepEqual(parsed.announcedProjects, ['dsh-cockpit', 'dsh-archify-projects', 'dsh-horon'])
  assert.equal(parsed.projects['dsh-cockpit'].tests, 15)
  assert.equal(parsed.projects['dsh-cockpit'].passed, 15)
  assert.equal(parsed.projects['dsh-cockpit'].failed, 0)
  assert.equal(parsed.projects['dsh-archify-projects'].tests, 217)
  assert.equal(parsed.projects['dsh-archify-projects'].passed, 217)
  assert.equal(parsed.projects['dsh-horon'].tests, 360)
  assert.deepEqual(parsed.failedTasks, [])
})

test('解析 jest 的 Tests: N passed, M total（通用格式，仓库当前已无 jest 项目）', () => {
  const parsed = parseVerifyOutput(
    [
      '> nx run legacy-jest-app:verify',
      'Tests:       692 passed, 692 total',
      'Snapshots:   0 total',
    ].join('\n'),
  )
  assert.equal(parsed.projects['legacy-jest-app'].tests, 692)
  assert.equal(parsed.projects['legacy-jest-app'].passed, 692)
})

test('vitest 的 failed/skipped/todo 会被计入', () => {
  const parsed = parseVerifyOutput(
    ['> nx run pkg:test', '      Tests  1 failed | 2 skipped | 214 passed (217)'].join('\n'),
  )
  assert.equal(parsed.projects.pkg.tests, 217)
  assert.equal(parsed.projects.pkg.failed, 1)
  assert.equal(parsed.projects.pkg.skipped, 2)
})

test('缓存命中的输出照样能解析，并记录 cache 计数', () => {
  const parsed = parseVerifyOutput(
    [
      '> nx run dsh-cockpit:verify  [existing outputs match the cache, left as is]',
      ANSI('ℹ tests 15'),
      ANSI('ℹ fail 0'),
      ANSI('ℹ skipped 0'),
      ' NX   Successfully ran target verify for project dsh-cockpit and 4 tasks it depends on',
      '  Cache:             5/5 hit (100%)',
    ].join('\n'),
  )
  assert.equal(parsed.projects['dsh-cockpit'].tests, 15)
  assert.equal(parsed.cacheReplay, true)
  assert.deepEqual(parsed.cache, { hit: 5, total: 5 })
})

test('Failed tasks 列表会被解析', () => {
  const parsed = parseVerifyOutput(
    [
      '> nx run dsh-cockpit:verify',
      ' NX   Running target verify for 2 projects and 1 tasks they depend on failed',
      '',
      'Failed tasks:',
      '',
      '- dsh-cockpit:verify',
      '- dsh-horon:verify',
    ].join('\n'),
  )
  assert.deepEqual(parsed.failedTasks, ['dsh-cockpit:verify', 'dsh-horon:verify'])
  assert.equal(parsed.success, false)
})

// ── 基线比对 ────────────────────────────────────────────────────────────────

const BASELINE = {
  expectedPerPackage: { 'dsh-cockpit': 4, 'dsh-archify-projects': 217 },
}

test('实际数少于基线期望：红，并指出掉了多少', () => {
  const parsed = parseVerifyOutput(
    ['> nx run dsh-archify-projects:test', '      Tests  216 passed (216)'].join('\n'),
  )
  const comparison = compareWithBaseline(parsed, BASELINE, { scope: ['dsh-archify-projects'] })
  const error = comparison.errors.find((entry) => entry.code === 'baseline-regression')
  assert.ok(error, '少了 1 个测试必须报 baseline-regression')
  assert.match(error.message, /216 < 基线期望 217/)
})

test('实际数多于基线期望：绿，并提示基线可更新', () => {
  const parsed = parseVerifyOutput(
    ['> nx run dsh-cockpit:verify', ANSI('ℹ tests 15')].join('\n'),
  )
  const comparison = compareWithBaseline(parsed, BASELINE, { scope: ['dsh-cockpit'] })
  assert.deepEqual(comparison.errors, [])
  assert.deepEqual(comparison.baselineUpdateable, [{ name: 'dsh-cockpit', expected: 4, actual: 15 }])
})

test('被 skip 的测试：红（即使 nx 退出码是 0）', () => {
  const parsed = parseVerifyOutput(
    [
      '> nx run dsh-cockpit:verify',
      ANSI('ℹ tests 15'),
      ANSI('ℹ fail 0'),
      ANSI('ℹ skipped 15'),
    ].join('\n'),
  )
  const comparison = compareWithBaseline(parsed, BASELINE, { scope: ['dsh-cockpit'] })
  assert.ok(comparison.errors.some((entry) => entry.code === 'tests-skipped'))
})

test('范围内该跑却没解析到汇总：红', () => {
  const parsed = parseVerifyOutput('> nx run dsh-cockpit:verify\n(no summary here)')
  const comparison = compareWithBaseline(parsed, BASELINE, {
    scope: ['dsh-cockpit', 'dsh-archify-projects'],
  })
  assert.ok(
    comparison.errors.some(
      (entry) => entry.code === 'package-missing' && entry.message.includes('dsh-archify-projects'),
    ),
  )
})

test('基线里没有的新包：只报计数，不做棘轮', () => {
  const parsed = parseVerifyOutput(
    ['> nx run new-project:verify', ANSI('ℹ tests 3'), ANSI('ℹ fail 0')].join('\n'),
  )
  const comparison = compareWithBaseline(parsed, BASELINE, { scope: ['new-project'] })
  assert.deepEqual(comparison.errors, [])
  assert.equal(comparison.packages[0].expected, null)
  assert.deepEqual(comparison.baselineUpdateable, [])
})

test('基线期望 > 0 但一个测试都没解析到：报 verify-empty（区别于「少了几个」）', () => {
  const parsed = parseVerifyOutput(
    ['> nx run dsh-cockpit:verify', '(verify 被改成空操作，没有任何汇总行)'].join('\n'),
  )
  const comparison = compareWithBaseline(parsed, BASELINE, { scope: ['dsh-cockpit'] })
  const error = comparison.errors.find((entry) => entry.code === 'verify-empty')
  assert.ok(error, '期望 4 个测试却解析到 0 个必须报 verify-empty')
  assert.match(error.message, /基线期望 4 个测试，实际一个都没跑出来/)
  assert.equal(comparison.packages[0].status, 'fail')
  assert.ok(!comparison.errors.some((entry) => entry.code === 'baseline-regression'))
})

test('基线期望 0 的包解析到 0 也要红：验收口径要求每包 tests>0', () => {
  // 旧基线里 dsh-horon 记 0（verify 本来不跑测试），verify 被换成空操作时 0==0 会漏判；
  // 所以 tests===0 一律 verify-empty，不看期望值。
  const baseline = { expectedPerPackage: { 'dsh-horon': 0 } }
  const parsed = parseVerifyOutput('> nx run dsh-horon:verify\n(没有汇总)')
  const comparison = compareWithBaseline(parsed, baseline, { scope: ['dsh-horon'] })
  const error = comparison.errors.find((entry) => entry.code === 'verify-empty')
  assert.ok(error, 'tests=0 必须报 verify-empty')
  assert.match(error.message, /没解析到任何测试汇总（tests=0）/)
  assert.equal(comparison.packages[0].status, 'fail')
})

test('基线里没有的包解析到 0 也红（tests>0 是验收口径，不是棘轮）', () => {
  const parsed = parseVerifyOutput('> nx run test-fixtures:verify\n(node --check 不跑测试)')
  const comparison = compareWithBaseline(parsed, BASELINE, { scope: ['test-fixtures'] })
  assert.ok(comparison.errors.some((entry) => entry.code === 'verify-empty'))
})

test('checkTotals：整份基线范围都跑了才比合计，合计少了要红', () => {
  const baseline = {
    expectedPerPackage: { 'dsh-cockpit': 15, 'dsh-horon': 360 },
    expectedTotals: { tests: 375 },
  }
  const short = parseVerifyOutput(
    ['> nx run dsh-cockpit:verify', ANSI('ℹ tests 15'), '> nx run dsh-horon:verify'].join('\n'),
  )
  const withTotals = compareWithBaseline(short, baseline, {
    scope: ['dsh-cockpit', 'dsh-horon'],
    checkTotals: true,
  })
  // 逐包已经能抓到 horon 的 verify-empty，合计兜底再报一条
  assert.ok(withTotals.errors.some((entry) => entry.code === 'verify-empty'))
  assert.ok(withTotals.errors.some((entry) => entry.code === 'baseline-total-regression'))

  // affected 模式（只跑子集）不比合计：15 < 375 不应报错
  const subset = compareWithBaseline(short, baseline, { scope: ['dsh-cockpit'] })
  assert.ok(!subset.errors.some((entry) => entry.code === 'baseline-total-regression'))
})

test('GitHub Actions 的 ::group:: 前缀不影响任务头解析（CI 实测回归）', () => {
  const parsed = parseVerifyOutput(
    [
      ' NX   Running target verify for 1 projects and 2 tasks they depend on:',
      '- kernel',
      '',
      '::group::✅ > nx run kernel:"test:unit"',
      'ℹ tests 7',
      'ℹ pass 7',
      'ℹ fail 0',
      '::endgroup::',
    ].join('\n'),
  )
  assert.equal(parsed.projects.kernel.tests, 7)
  assert.equal(parsed.projects.kernel.passed, 7)
  assert.equal(parsed.projects.kernel.failed, 0)
})
