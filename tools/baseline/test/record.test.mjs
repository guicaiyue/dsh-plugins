// tools/baseline/record.mjs 的夹具测试：全部跑在临时目录 + 注入假 runner 上，
// 不真跑 nx、不清缓存、不读写仓库里的 verify-baseline.json / verify-run.log。
// 验收口径：
//   - 默认只报告，连基线 JSON 和日志文件都不写；
//   - --write 时未测 / 缺包 / 下降（低于旧 floor）/ 失败 / skip / todo / cancelled / 缓存回放一律不写；
//   - 成功时原子写入「实测值」（不是硬编码期望），且当前基线 JSON 结构保持兼容。
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  PACKAGES,
  buildVerifyCommand,
  formatReport,
  main,
  recordBaseline,
} from '../record.mjs'
import { loadVerifyBaseline, parseBaselineFloors } from '../../agent/lib/projects.mjs'

const FIXTURE_PACKAGES = ['kernel', 'ui-react', 'dsh-api']

const OLD_BASELINE = {
  recordedAt: '2026-12-25T00:00:00.000Z',
  packages: [
    { name: 'kernel', tests: 121 },
    { name: 'ui-react', tests: 90 },
    { name: 'dsh-api', tests: 5 },
  ],
  totals: { tests: 216, passed: 216, failed: 0, skipped: 0 },
  expectedBaseline: { tests: 216, passed: 216, failed: 0, skipped: 0 },
  expectedPerPackage: { kernel: 121, 'ui-react': 90, 'dsh-api': 5 },
}

function nodeSummaryBlock(project, counts) {
  const {
    tests = 10,
    pass = tests,
    fail = 0,
    skipped = 0,
    todo = 0,
    cancelled = 0,
    target = 'test',
  } = counts ?? {}
  return [
    `> nx run ${project}:${target}`,
    `ℹ tests ${tests}`,
    `ℹ pass ${pass}`,
    `ℹ fail ${fail}`,
    `ℹ cancelled ${cancelled}`,
    `ℹ skipped ${skipped}`,
    `ℹ todo ${todo}`,
    '',
  ].join('\n')
}

// ui-react 的真实形态：node --test（19 条）+ vitest（74 条）在同一次 test 里先后打印
function uiReactBlock(extra = '') {
  return [
    '> nx run ui-react:test',
    'ℹ tests 19',
    'ℹ pass 19',
    'ℹ fail 0',
    'ℹ skipped 0',
    '      Tests  74 passed (74)',
    extra,
    '',
  ].filter(Boolean).join('\n') + '\n'
}

function wrapNx(blocks, { exitOk = true, failedTasks = [], tail = '' } = {}) {
  const lines = [
    ` NX   Running target verify for ${blocks.length} projects:`,
    '',
    ...blocks,
  ]
  if (failedTasks.length > 0) {
    lines.push('Failed tasks:', '', ...failedTasks.map((task) => `- ${task}`), '')
  }
  lines.push(
    exitOk
      ? ` NX   Successfully ran target verify for ${blocks.length} projects`
      : ` NX   Running target verify for ${blocks.length} projects failed`,
    '  Cache:             Skipped (--skip-nx-cache)',
    tail,
  )
  return lines.join('\n')
}

function goodOutput(overrides = {}) {
  const blocks = [
    overrides.kernel ?? nodeSummaryBlock('kernel', { tests: 121, pass: 121 }),
    overrides['ui-react'] ?? uiReactBlock(),
    overrides['dsh-api'] ?? nodeSummaryBlock('dsh-api', { tests: 5, pass: 5, target: 'verify' }),
  ]
  return wrapNx(blocks, overrides.wrap ?? {})
}

function makeRunner(output, status = 0) {
  const calls = []
  const runner = (command, args, cwd) => {
    calls.push({ command, args, cwd })
    return { status, stdout: output, stderr: '' }
  }
  return { runner, calls }
}

function setupTempBaseline(t, oldBaseline = OLD_BASELINE) {
  const rootDir = mkdtempSync(path.join(os.tmpdir(), 'baseline-record-test-'))
  t.after(() => rmSync(rootDir, { recursive: true, force: true }))
  const dir = path.join(rootDir, 'tools', 'baseline')
  mkdirSync(dir, { recursive: true })
  const jsonPath = path.join(dir, 'verify-baseline.json')
  const logPath = path.join(dir, 'verify-run.log')
  const originalJson = `${JSON.stringify(oldBaseline, null, 2)}\n`
  writeFileSync(jsonPath, originalJson, 'utf8')
  return { rootDir, dir, jsonPath, logPath, originalJson }
}

function assertBaselineUntouched(state) {
  assert.equal(readFileSync(state.jsonPath, 'utf8'), state.originalJson, '原基线 JSON 字节不应被改动')
  assert.equal(existsSync(state.logPath), false, '失败/默认模式不应写 verify-run.log')
  assert.deepEqual(readdirSync(state.dir), ['verify-baseline.json'], '不应残留任何临时或日志文件')
}

test('PACKAGES 纳入 ui-react 与 dsh-api，verify 命令带 --skip-nx-cache 且不再 nx reset', () => {
  assert.ok(PACKAGES.includes('ui-react'))
  assert.ok(PACKAGES.includes('dsh-api'))
  assert.equal(new Set(PACKAGES).size, PACKAGES.length)
  const command = buildVerifyCommand(PACKAGES)
  assert.match(command, /--skip-nx-cache/)
  assert.doesNotMatch(command, /nx reset/)
})

test('默认只报告：成功且增长时报告实测值，但不写基线 JSON 也不写日志', (t) => {
  const state = setupTempBaseline(t)
  const { runner, calls } = makeRunner(goodOutput())
  const result = recordBaseline({
    rootDir: state.rootDir,
    packageNames: FIXTURE_PACKAGES,
    runner,
  })
  assert.equal(result.ok, true)
  assert.equal(result.wrote, false)
  assert.deepEqual(result.problems, [])
  assert.deepEqual(result.baseline.expectedPerPackage, { kernel: 121, 'ui-react': 93, 'dsh-api': 5 })
  assert.equal(result.baseline.expectedBaseline.tests, 219)
  assert.equal(calls.length, 1)
  assert.ok(calls[0].args.includes('--skip-nx-cache'))
  assert.ok(!calls[0].args.includes('reset'))
  assertBaselineUntouched(state)
})

test('--write 成功时原子写入实测计数，且 verify-baseline.json 结构兼容 loadVerifyBaseline', (t) => {
  const state = setupTempBaseline(t)
  const grown = goodOutput({
    kernel: nodeSummaryBlock('kernel', { tests: 125, pass: 125, target: 'verify' }),
  })
  const { runner } = makeRunner(grown)
  const result = recordBaseline({
    rootDir: state.rootDir,
    packageNames: FIXTURE_PACKAGES,
    write: true,
    runner,
  })
  assert.equal(result.ok, true)
  assert.equal(result.wrote, true)

  const written = JSON.parse(readFileSync(state.jsonPath, 'utf8'))
  assert.deepEqual(written.expectedPerPackage, { kernel: 125, 'ui-react': 93, 'dsh-api': 5 })
  assert.deepEqual(written.expectedBaseline, { tests: 223, passed: 223, failed: 0, skipped: 0 })
  assert.deepEqual(written.totals, { tests: 223, passed: 223, failed: 0, skipped: 0 })
  assert.equal(written.verifyExitCode, 0)
  assert.equal(written.matchesBaseline, true)
  assert.deepEqual(written.mismatches, [])
  assert.ok(written.commands.verify.includes('--skip-nx-cache'))

  // 与 loadVerifyBaseline 消费契约兼容
  const loaded = loadVerifyBaseline(state.jsonPath)
  assert.deepEqual(loaded.expectedPerPackage, written.expectedPerPackage)
  assert.equal(loaded.expectedTotals.tests, 223)
  assert.deepEqual(loaded.packageOrder, ['kernel', 'ui-react', 'dsh-api'])

  assert.equal(existsSync(state.logPath), true, '--write 成功时可写未跟踪日志')
  assert.deepEqual(readdirSync(state.dir).sort(), ['verify-baseline.json', 'verify-run.log'])
})

test('--write 未测（有任务头无汇总 / 整包缺失）时不写', (t) => {
  const cases = {
    '有头无汇总': goodOutput({ kernel: '> nx run kernel:verify\n(no summary)\n' }),
    '整包缺失': wrapNx([
      nodeSummaryBlock('ui-react', { tests: 93, pass: 93 }),
      nodeSummaryBlock('dsh-api', { tests: 5, pass: 5 }),
    ]),
  }
  for (const [label, output] of Object.entries(cases)) {
    const state = setupTempBaseline(t)
    const { runner } = makeRunner(output)
    const result = recordBaseline({
      rootDir: state.rootDir,
      packageNames: FIXTURE_PACKAGES,
      write: true,
      runner,
    })
    assert.equal(result.ok, false, label)
    assert.equal(result.wrote, false, label)
    assert.ok(result.problems.length > 0, label)
    assertBaselineUntouched(state)
  }
})

test('--write 低于旧 floor（下降）时不写；allowDrop 也被拒绝且不执行命令', (t) => {
  const state = setupTempBaseline(t)
  const dropped = goodOutput({
    kernel: nodeSummaryBlock('kernel', { tests: 120, pass: 120 }),
  })
  const { runner } = makeRunner(dropped)
  const result = recordBaseline({
    rootDir: state.rootDir,
    packageNames: FIXTURE_PACKAGES,
    write: true,
    runner,
  })
  assert.equal(result.ok, false)
  assert.equal(result.wrote, false)
  assert.ok(result.problems.some((item) => item.includes('低于旧 floor')))
  assertBaselineUntouched(state)

  const refuseDrop = recordBaseline({
    rootDir: state.rootDir,
    packageNames: FIXTURE_PACKAGES,
    write: true,
    allowDrop: true,
    runner: () => {
      throw new Error('allowDrop 必须在跑命令前拒绝')
    },
  })
  assert.equal(refuseDrop.ok, false)
  assert.equal(refuseDrop.wrote, false)
  assertBaselineUntouched(state)
})

test('--write 旧基线登记包被移出录制集合时不写', (t) => {
  const oldWithExtra = {
    ...OLD_BASELINE,
    expectedPerPackage: { ...OLD_BASELINE.expectedPerPackage, 'mod-shell': 95 },
  }
  const state = setupTempBaseline(t, oldWithExtra)
  const { runner } = makeRunner(goodOutput())
  const result = recordBaseline({
    rootDir: state.rootDir,
    packageNames: FIXTURE_PACKAGES, // 故意不含 mod-shell
    write: true,
    runner,
  })
  assert.equal(result.ok, false)
  assert.equal(result.wrote, false)
  assert.ok(result.problems.some((item) => item.includes('mod-shell')))
  assertBaselineUntouched(state)
})

test('--write 测试失败 / 退出码非 0 / Failed tasks 时不写', (t) => {
  const state = setupTempBaseline(t)
  const failedOutput = wrapNx(
    [
      nodeSummaryBlock('kernel', { tests: 121, pass: 120, fail: 1, target: 'verify' }),
      uiReactBlock(),
      nodeSummaryBlock('dsh-api', { tests: 5, pass: 5 }),
    ],
    { exitOk: false, failedTasks: ['kernel:verify'] },
  )
  const { runner } = makeRunner(failedOutput, 1)
  const result = recordBaseline({
    rootDir: state.rootDir,
    packageNames: FIXTURE_PACKAGES,
    write: true,
    runner,
  })
  assert.equal(result.ok, false)
  assert.equal(result.wrote, false)
  assertBaselineUntouched(state)
})

test('--write 即使退出码为 0，skip / todo / cancelled 任一非零也不写', (t) => {
  const variants = [
    nodeSummaryBlock('kernel', { tests: 121, pass: 120, skipped: 1, target: 'verify' }),
    nodeSummaryBlock('kernel', { tests: 121, pass: 120, todo: 1, target: 'verify' }),
    nodeSummaryBlock('kernel', { tests: 121, pass: 120, cancelled: 1, target: 'verify' }),
  ]
  for (const kernel of variants) {
    const state = setupTempBaseline(t)
    const { runner } = makeRunner(goodOutput({ kernel }), 0)
    const result = recordBaseline({
      rootDir: state.rootDir,
      packageNames: FIXTURE_PACKAGES,
      write: true,
      runner,
    })
    assert.equal(result.ok, false)
    assert.equal(result.wrote, false)
    assertBaselineUntouched(state)
  }
})

test('CLI main：默认退出码反映校验结果且不写文件；--allow-drop 直接拒绝', (t) => {
  const okState = setupTempBaseline(t)
  const okRunner = makeRunner(goodOutput()).runner
  assert.equal(
    main([], { rootDir: okState.rootDir, packageNames: FIXTURE_PACKAGES, runner: okRunner }),
    0,
  )
  assertBaselineUntouched(okState)
  const okReport = formatReport(recordBaseline({ rootDir: okState.rootDir, packageNames: FIXTURE_PACKAGES, runner: okRunner }))
  assert.match(okReport, /未写入基线 JSON 与录制日志/)
  assert.match(okReport, /dist/)
  assert.doesNotMatch(okReport, /未写入任何文件/)

  const badState = setupTempBaseline(t)
  const badRunner = makeRunner(goodOutput({ kernel: nodeSummaryBlock('kernel', { tests: 1, pass: 1 }) })).runner
  assert.equal(
    main(['--write'], { rootDir: badState.rootDir, packageNames: FIXTURE_PACKAGES, runner: badRunner }),
    1,
  )
  assertBaselineUntouched(badState)
  assert.equal(main(['--write', '--allow-drop']), 1)
})

test('fail closed：旧基线缺失、坏 JSON、非对象时，默认与 --write 都在跑命令前拒绝且不改文件', (t) => {
  for (const mode of ['missing', 'broken-json', 'array-json']) {
    const state = setupTempBaseline(t)
    let expectedContent = null
    if (mode === 'missing') {
      unlinkSync(state.jsonPath)
    } else {
      expectedContent = mode === 'broken-json' ? '{ not valid json' : '[]'
      writeFileSync(state.jsonPath, expectedContent, 'utf8')
    }
    for (const write of [false, true]) {
      const { runner, calls } = makeRunner(goodOutput())
      const result = recordBaseline({
        rootDir: state.rootDir,
        packageNames: FIXTURE_PACKAGES,
        write,
        runner,
      })
      assert.equal(result.ok, false, `${mode} write=${write}`)
      assert.equal(result.wrote, false)
      assert.equal(calls.length, 0, '旧基线无效时不应真跑 verify')
      assert.match(result.problems[0], /fail closed/)
    }
    assert.equal(existsSync(state.logPath), false)
    if (mode === 'missing') {
      assert.equal(existsSync(state.jsonPath), false, '缺失旧基线时不应自动新建')
    } else {
      assert.equal(readFileSync(state.jsonPath, 'utf8'), expectedContent, '坏基线原样保留')
    }
  }
})

test('fail closed：旧基线无正整数 floors（空、0、负数、小数、字符串）时不写', (t) => {
  const badFloors = [
    { expectedPerPackage: {} },
    { expectedPerPackage: { kernel: 0 } },
    { expectedPerPackage: { kernel: -3 } },
    { expectedPerPackage: { kernel: 12.5 } },
    { expectedPerPackage: { kernel: '121' } },
  ]
  for (const patch of badFloors) {
    const badBaseline = { ...OLD_BASELINE, packages: [], expectedPerPackage: patch.expectedPerPackage }
    const state = setupTempBaseline(t, badBaseline)
    const { runner, calls } = makeRunner(goodOutput())
    const result = recordBaseline({
      rootDir: state.rootDir,
      packageNames: FIXTURE_PACKAGES,
      write: true,
      runner,
    })
    assert.equal(result.ok, false, JSON.stringify(patch))
    assert.equal(result.wrote, false)
    assert.equal(calls.length, 0)
    assertBaselineUntouched(state)
  }
})

test('loadVerifyBaseline 与 recorder 共用 parseBaselineFloors：坏 floors 返回 null（fail closed）', (t) => {
  const badBaselines = [
    {},
    [],
    null,
    { expectedPerPackage: {} },
    { expectedPerPackage: { kernel: 0 } },
    { expectedPerPackage: { kernel: -1 } },
    { expectedPerPackage: { kernel: 2.5 } },
    { expectedPerPackage: { kernel: Number.MAX_SAFE_INTEGER + 1 } },
    { expectedPerPackage: { kernel: '121' } },
    { expectedPerPackage: [] },
    { packages: [] },
    { packages: [{ name: 'kernel', tests: 0 }] },
    { packages: [{ name: 'kernel', tests: 10.5 }] },
    { packages: [{ name: 'kernel', tests: 121 }, { name: 'kernel', tests: 1 }] },
  ]
  for (const bad of badBaselines) {
    assert.equal(parseBaselineFloors(bad), null, JSON.stringify(bad))
    const state = setupTempBaseline(t, bad)
    assert.equal(loadVerifyBaseline(state.jsonPath), null, `loadVerifyBaseline 应拒绝 ${JSON.stringify(bad)}`)
  }
  // 文件本身不存在或坏 JSON 同样返回 null
  const state = setupTempBaseline(t)
  unlinkSync(state.jsonPath)
  assert.equal(loadVerifyBaseline(state.jsonPath), null)
  writeFileSync(state.jsonPath, '{ bad json', 'utf8')
  assert.equal(loadVerifyBaseline(state.jsonPath), null)
})

test('loadVerifyBaseline 保留旧版 packages[].tests fallback 与正整数 floors 兼容', (t) => {
  const fallbackOnly = {
    recordedAt: '2026-12-25T00:00:00.000Z',
    packages: [{ name: 'kernel', tests: 121 }, { name: 'ui', tests: 13 }],
    totals: { tests: 134 },
  }
  const state = setupTempBaseline(t, fallbackOnly)
  const loaded = loadVerifyBaseline(state.jsonPath)
  assert.ok(loaded !== null)
  assert.deepEqual(loaded.expectedPerPackage, { kernel: 121, ui: 13 })
  assert.deepEqual(loaded.packageOrder, ['kernel', 'ui'])
  assert.deepEqual(loaded.expectedTotals, { tests: 134 })
  assert.deepEqual(parseBaselineFloors({ expectedPerPackage: {}, packages: fallbackOnly.packages }), { kernel: 121, ui: 13 })

  // recorder 同样接受 packages fallback 的有效基线（实测 ≥ 旧 floor 时可通过）
  const { runner } = makeRunner(
    wrapNx([
      nodeSummaryBlock('kernel', { tests: 121, pass: 121 }),
      nodeSummaryBlock('ui', { tests: 13, pass: 13 }),
    ]),
  )
  const result = recordBaseline({ rootDir: state.rootDir, packageNames: ['kernel', 'ui'], write: false, runner })
  assert.equal(result.ok, true, JSON.stringify(result.problems))
})

test('--write 出现 Nx 缓存回放或缓存命中时不写', (t) => {
  const outputs = [
    goodOutput({ kernel: nodeSummaryBlock('kernel', { tests: 121 }).replace('> nx run kernel:test', '> nx run kernel:verify  [existing outputs match the cache, left as is]') }),
    goodOutput({ wrap: { tail: '  Cache:             11/11 hit (100%)' } }),
  ]
  for (const output of outputs) {
    const state = setupTempBaseline(t)
    const { runner } = makeRunner(output, 0)
    const result = recordBaseline({
      rootDir: state.rootDir,
      packageNames: FIXTURE_PACKAGES,
      write: true,
      runner,
    })
    assert.equal(result.ok, false)
    assert.equal(result.wrote, false)
    assertBaselineUntouched(state)
  }
})
