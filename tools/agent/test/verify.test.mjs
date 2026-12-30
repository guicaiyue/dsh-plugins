// agent:verify 的 Nx 项目列表解析自测（G3 复核：Codex 环境下 `nx show projects` 输出单行
// JSON 数组，旧实现按换行拆，把九个验证包全判成「没有 verify target」→ 门禁假红）。
// 两种形态都要认：单行 JSON 数组（`--json` 正规输出）与逐行项目名（兜底）；
// 认不出来一律返回 null（红灯），不静默当成空集。
import test from 'node:test'
import assert from 'node:assert/strict'
import { SIMPLE_GATES, parseProjectList } from '../lib/verify.mjs'

const NAMES = ['kernel', 'dsh-harness', 'ui', 'mod-shell', 'mod-credentials']

test('单行 JSON 数组（Codex 环境的输出形态）解析成项目名', () => {
  assert.deepEqual(parseProjectList(JSON.stringify(NAMES)), NAMES)
  // 带尾随换行 / 首尾空白也认
  assert.deepEqual(parseProjectList(`  ${JSON.stringify(NAMES)}\n`), NAMES)
})

test('排版过的 JSON 数组（多行）同样解析成项目名', () => {
  const pretty = JSON.stringify(NAMES, null, 2)
  assert.deepEqual(parseProjectList(pretty), NAMES)
})

test('逐行项目名（兜底形态）解析成项目名，并丢掉 nx 的 "> " 回显行与空行', () => {
  const stdout = ['> nx run-many -t verify', ...NAMES, '', '  mod-memory  ', ''].join('\n')
  assert.deepEqual(parseProjectList(stdout), [...NAMES, 'mod-memory'])
})

test('空数组是合法的「没有项目」，不是 null', () => {
  assert.deepEqual(parseProjectList('[]'), [])
})

test('认不出来返回 null（红灯），不静默当成空集', () => {
  assert.equal(parseProjectList(''), null)
  assert.equal(parseProjectList('   \n'), null)
  assert.equal(parseProjectList('[kernel,'), null, '坏 JSON')
  assert.equal(parseProjectList('["kernel", 42]'), null, 'JSON 数组里不是字符串')
  assert.equal(parseProjectList('{"projects":["kernel"]}'), null, 'JSON 对象不是项目列表')
  assert.equal(parseProjectList('> nx run-many -t verify\n'), null, '只有回显行')
  assert.equal(
    parseProjectList('NX   Some warning\n["kernel","ui"]'),
    null,
    'JSON 前混了别的内容：既不按 JSON 解析，也不把 JSON 片段当项目名',
  )
  assert.equal(parseProjectList('kernel\n{"json":true}'), null, '逐行输出里混了 JSON 片段')
})

test('门禁计划包含无缓存设计生成物检查、静态页面接线和设计规则', () => {
  const names = SIMPLE_GATES.map((gate) => gate.name)
  assert.deepEqual(
    names,
    [
      'design:inventory',
      'workspace-tools:boundaries',
      'workspace-tools:dsh-compat',
      'workspace-tools:selftest',
      'workspace-tools:pages',
      'workspace-tools:tracer',
      'contract-guard:verify',
      'design:lint',
      'design:baseline',
      'design:tokens',
    ],
    '简单门禁的顺序与集合（另有 nx-verify 与 agent:selftest）',
  )
  assert.equal(new Set(names).size, names.length, '门禁名不能重复')
  assert.deepEqual(SIMPLE_GATES[0], { name: 'design:inventory', command: 'pnpm', args: ['-s', 'verify:inventory'] })
  // 设计三件：lint 走 nx run-many -t lint:design，另外两件直接跑脚本。
  const designLint = SIMPLE_GATES.find((gate) => gate.name === 'design:lint')
  assert.deepEqual(designLint.args, ['-s', 'nx', 'run-many', '-t', 'lint:design', '--outputStyle=static'])
  assert.deepEqual(SIMPLE_GATES.find((gate) => gate.name === 'design:baseline').args, [
    'tools/design/cli.mjs',
    'baseline',
    '--check',
  ])
  assert.deepEqual(SIMPLE_GATES.find((gate) => gate.name === 'design:tokens').args, [
    'tools/design/tokens.mjs',
    'audit',
  ])
  // 页面接线门禁必须显式在计划里（不是只靠 nx 依赖）。
  assert.ok(names.includes('workspace-tools:pages'))
  // 全仓 tracer 扫描从 kernel:verify 拆出来后必须仍有人跑（根 verify + agent:verify）。
  assert.ok(names.includes('workspace-tools:tracer'))
})
