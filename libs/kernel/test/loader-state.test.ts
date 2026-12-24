/**
 * `loader-state.ts`：DSH Loader 行状态判定的唯一实现（`libs/kernel` 与根行内核共用）。
 *
 * 这里逐项钉真实 DSH 的契约（`@deepseek-ai/cordis` 的 `FiberState` 0–5、
 * `cordis-plugin-loader` 的 `Entry.disabled` getter / `options.disabled`，
 * 以及序列化载荷里才出现的字符串状态），并做一条**双入口一致性**断言：
 * 同一行喂给 `getActiveModules`（模块注册表入口）与 `isRowActive`（根行内核入口）
 * 必须得到同一个活跃结论。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { createModuleRegistry, getActiveModules } from '../src/registry.ts'
import {
  FIBER_STATE_NAMES,
  fiberStateLabel,
  isFiberStateActive,
  isRowActive,
  isRowDisabled,
  normalizeFiberState,
  rowMatchesToken,
  rowTokens,
  type LoaderRow,
} from '../src/loader-state.ts'

void test('normalizeFiberState：cordis 数字枚举 0–5、越界数字、字符串大小写、无 fiber', () => {
  // 真实枚举：PENDING=0 LOADING=1 ACTIVE=2 FAILED=3 DISPOSED=4 UNLOADING=5
  for (const [index, name] of FIBER_STATE_NAMES.entries()) {
    assert.equal(normalizeFiberState(index), name, `fiber.state=${String(index)} → ${name}`)
  }
  assert.equal(FIBER_STATE_NAMES[2], 'ACTIVE')

  // 越界 / 非整数：仍是数字状态，不能吞成「没有 fiber」
  assert.equal(normalizeFiberState(99), 'STATE_99')
  assert.equal(normalizeFiberState(-1), 'STATE_-1')
  assert.equal(normalizeFiberState(2.5), 'STATE_2.5')

  // 字符串状态来自序列化 / 桥接载荷：trim + 大写，'active' 与 'ACTIVE' 等价
  assert.equal(normalizeFiberState('ACTIVE'), 'ACTIVE')
  assert.equal(normalizeFiberState('active'), 'ACTIVE')
  assert.equal(normalizeFiberState(' Active '), 'ACTIVE')
  assert.equal(normalizeFiberState('weird'), 'WEIRD')

  // 没有 fiber / 空字符串 / 其它形状
  assert.equal(normalizeFiberState(undefined), 'NO_FIBER')
  assert.equal(normalizeFiberState(null), 'NO_FIBER')
  assert.equal(normalizeFiberState(''), 'NO_FIBER')
  assert.equal(normalizeFiberState('   '), 'NO_FIBER')
  assert.equal(normalizeFiberState({ state: 2 }), 'NO_FIBER')

  assert.equal(fiberStateLabel({ fiber: { state: 2 } }), 'ACTIVE')
  assert.equal(fiberStateLabel({ fiber: { state: 'active' } }), 'ACTIVE')
  assert.equal(fiberStateLabel({ fiber: null }), 'NO_FIBER')
  assert.equal(fiberStateLabel({}), 'NO_FIBER')
  assert.equal(fiberStateLabel(undefined), 'NO_FIBER')

  assert.equal(isFiberStateActive(2), true)
  assert.equal(isFiberStateActive('ACTIVE'), true)
  assert.equal(isFiberStateActive(' ACTIVE '), true)
  assert.equal(isFiberStateActive(0), false)
  assert.equal(isFiberStateActive(undefined), false)
})

void test('isRowDisabled：getter 布尔优先、options.disabled 回退、null/缺省不算停用', () => {
  // 真实 Entry：`disabled` 是 getter（含父行继承与 !!js 求值），拿到布尔就以它为准
  assert.equal(isRowDisabled({ disabled: true }), true)
  assert.equal(isRowDisabled({ disabled: false }), false)
  // getter 说开着，就不能被 opaque 的 options.disabled 顶翻
  assert.equal(isRowDisabled({ disabled: false, options: { disabled: true } }), false)
  // 没有 getter 的形态（序列化配置 / 夹具）：退回 options.disabled
  assert.equal(isRowDisabled({ options: { disabled: true } }), true)
  assert.equal(isRowDisabled({ options: { disabled: false } }), false)
  assert.equal(isRowDisabled({ options: { disabled: null } }), false)
  assert.equal(isRowDisabled({ options: {} }), false)
  assert.equal(isRowDisabled({}), false)
  assert.equal(isRowDisabled(undefined), false)

  // class 上的 getter 形态（与 `Entry.disabled` 同为原型 getter）
  class GetterRow {
    options = { disabled: true }
    get disabled(): boolean {
      return false
    }
    fiber = { state: 2 }
  }
  assert.equal(isRowDisabled(new GetterRow()), false)
})

void test('isRowActive：ACTIVE（数字 2 / 字符串）+ 没被关才算活跃；缺失行不活跃', () => {
  const active = { id: 'harness-x', options: { name: 'dsh-harness/x' }, fiber: { state: 2 } }
  assert.equal(isRowActive(active), true)
  assert.equal(isRowActive({ ...active, fiber: { state: 'ACTIVE' } }), true)
  assert.equal(isRowActive({ ...active, fiber: { state: 'active' } }), true)

  for (const state of [0, 1, 3, 4, 5] as const) {
    assert.equal(isRowActive({ ...active, fiber: { state } }), false, `fiber.state=${String(state)} 不活跃`)
  }
  assert.equal(isRowActive({ ...active, fiber: null }), false)
  assert.equal(isRowActive({ ...active, fiber: {} }), false)
  assert.equal(isRowActive({ ...active, disabled: true }), false)
  assert.equal(isRowActive({ ...active, options: { name: 'dsh-harness/x', disabled: true } }), false)
  // 行缺失（没登记）不活跃
  assert.equal(isRowActive(undefined), false)
  assert.equal(isRowActive(null), false)
})

void test('rowTokens / rowMatchesToken：id、options.id、name、options.name 任一 token 都能回行', () => {
  const row = {
    id: 'row-id',
    name: 'row-name',
    options: { id: 'options-id', name: 'dsh-harness/x' },
    fiber: { state: 2 },
  }
  assert.deepEqual(rowTokens(row), ['row-id', 'options-id', 'row-name', 'dsh-harness/x'])
  assert.deepEqual(rowTokens({ options: { id: 'options-id' } }), ['options-id'])
  assert.deepEqual(rowTokens(undefined), [])
  assert.equal(rowMatchesToken(row, 'dsh-harness/x'), true)
  assert.equal(rowMatchesToken(row, 'options-id'), true)
  assert.equal(rowMatchesToken(row, 'missing'), false)
  assert.equal(rowMatchesToken(row, ''), false)
  assert.equal(rowMatchesToken(undefined, 'row-id'), false)
})

/**
 * 双入口一致性夹具：同一行分别从注册表入口（`getActiveModules`）与根行入口
 * （`isRowActive`，`packages/dsh-harness/src/kernel.ts` 用的就是它）读，结论必须一致。
 */
const CONSISTENCY_FIXTURES: readonly { name: string; row: LoaderRow }[] = [
  { name: 'fiber.state=2 + 没关', row: { id: 'row-a', options: { name: 'dsh-harness/x' }, fiber: { state: 2 } } },
  { name: "字符串 'ACTIVE'", row: { id: 'row-a', options: { name: 'dsh-harness/x' }, fiber: { state: 'ACTIVE' } } },
  { name: "字符串 'active'", row: { id: 'row-a', options: { name: 'dsh-harness/x' }, fiber: { state: 'active' } } },
  { name: 'disabled getter = true', row: { id: 'row-a', options: { name: 'dsh-harness/x' }, disabled: true, fiber: { state: 2 } } },
  { name: 'options.disabled = true', row: { id: 'row-a', options: { name: 'dsh-harness/x', disabled: true }, fiber: { state: 2 } } },
  { name: 'fiber.state=0（PENDING）', row: { id: 'row-a', options: { name: 'dsh-harness/x' }, fiber: { state: 0 } } },
  { name: 'fiber.state=1（LOADING）', row: { id: 'row-a', options: { name: 'dsh-harness/x' }, fiber: { state: 1 } } },
  { name: 'fiber.state=5（UNLOADING）', row: { id: 'row-a', options: { name: 'dsh-harness/x' }, fiber: { state: 5 } } },
  { name: '没有 fiber', row: { id: 'row-a', options: { name: 'dsh-harness/x' } } },
  { name: 'fiber 为 null', row: { id: 'row-a', options: { name: 'dsh-harness/x' }, fiber: null } },
]

void test('双入口一致：注册表 getActiveModules 与共享 isRowActive 对同一行结论相同', () => {
  const registry = createModuleRegistry([{ id: 'x', name: 'X', rows: ['row-a'], pages: ['x-page'] }])

  for (const fixture of CONSISTENCY_FIXTURES) {
    const snapshot = getActiveModules({ entries: () => [fixture.row] }, registry)
    const expectedActive = isRowActive(fixture.row)
    const status = [...snapshot.modules, ...snapshot.inactive][0]?.rows[0]
    assert.ok(status !== undefined, `${fixture.name}：行状态要出现在快照里`)
    assert.equal(status.active, expectedActive, `${fixture.name}：两入口活跃结论必须一致`)
    assert.equal(status.disabled, isRowDisabled(fixture.row), `${fixture.name}：disabled 一致`)
    assert.equal(status.fiberState, normalizeFiberState(fixture.row.fiber?.state), `${fixture.name}：状态名一致`)
    assert.deepEqual(
      snapshot.modules.map((module) => module.id),
      expectedActive ? ['x'] : [],
      `${fixture.name}：模块活跃列表与 isRowActive 一致`,
    )
  }

  // 行缺失：注册表给 present=false / active=false，与 isRowActive(undefined) 一致
  const missing = getActiveModules({ entries: () => [] }, registry)
  assert.equal(isRowActive(undefined), false)
  assert.equal(missing.modules.length, 0)
  assert.equal(missing.inactive[0]?.rows[0]?.present, false)
})
