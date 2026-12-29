// 压缩阈值接管：用假 store / 假引擎实测「预算 → thresholdTokens」这条换算。
//
// 这里不 mock 我们自己的实现，而是把 compaction-basic 两个版本里真正决定压不压的两段
// （resolveTargetPolicy / resolveCompactSpec）各照抄一份，喂给我们的控制器算出来的
// engine.config。这样测的是「重写 config 之后原生判定会怎么走」，而不是自说自话。
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createCompactionBudget, clampBudgetTokens, budgetOf, MIN_TOKENS, MAX_TOKENS } from '../src/host/compaction.ts'
import {
  DEFAULT_SCHEME,
  detectCompactionScheme,
  maxThresholdTokens,
  planCompactionPolicy,
  schemeForVersion,
} from '../src/host/compaction-policy.ts'

const WINDOW = 1_000_000
const RESERVED = 64_000

/** 0.4 摘要输出空间的估算余量（output-cap.ts）。 */
const SUMMARY_MARGIN_TOKENS = 32_768
/** 0.4 默认 minSummaryTokens 对应的最小房间：room - min(32768, room/4) >= 16384 的最小 room。 */
const MODERN_SUMMARY_ROOM = 21_846

/** 0.3.0（rc.1 / rc.4）的 resolveTargetPolicy 等价实现（按 exact provider/model 合并）。 */
function resolveTargetPolicyLegacy(config, target) {
  const override = (config.modelPolicies ?? []).find((p) => p.provider === target.provider && p.model === target.model)
  const retention = override?.retainTokens !== undefined
    ? { retainTokens: override.retainTokens }
    : config.retainTokens !== undefined
      ? { retainTokens: config.retainTokens }
      : { retainRatio: override?.retainRatio ?? config.retainRatio }
  return {
    target,
    thresholdRatio: override?.thresholdRatio ?? config.thresholdRatio,
    headroomTokens: override?.headroomTokens ?? config.headroomTokens,
    ...retention,
    maxTokens: override?.maxTokens ?? config.maxTokens,
  }
}

/** 0.3.0 的 resolveCompactSpec 等价实现（含它的三条硬校验）。 */
function resolveCompactSpecLegacy(policy, contextWindow, reserved) {
  if (!Number.isInteger(contextWindow) || contextWindow <= 0) throw new Error('bad contextWindow')
  if (!Number.isInteger(reserved) || reserved < 0) throw new Error('bad reserved')
  const messageBudget = contextWindow - reserved
  if (messageBudget <= 0) throw new Error('no message budget')
  const pressureBudget = messageBudget - policy.headroomTokens
  if (pressureBudget <= 0) throw new Error('no pressure budget')
  const thresholdTokens = Math.floor(Math.min(contextWindow * policy.thresholdRatio, pressureBudget))
  const retainTokens = policy.retainTokens ?? Math.floor(messageBudget * policy.retainRatio)
  if (retainTokens >= thresholdTokens) throw new Error(`retainTokens ${retainTokens} >= threshold ${thresholdTokens}`)
  return { thresholdTokens, retainTokens, contextWindow, retainTail: false }
}

/** 0.4.0-rc.1 的 fittedOutputCap（output-cap.ts）。 */
function fittedOutputCap(maxTokens, contextWindow, inputTokens) {
  const room = contextWindow - inputTokens
  return Math.min(maxTokens, Math.floor(room - Math.min(SUMMARY_MARGIN_TOKENS, room / 4)))
}

/** 0.4.0-rc.1 的 resolveTargetPolicy 等价实现。 */
function resolveTargetPolicyModern(config, target) {
  const override = (config.modelPolicies ?? []).find((p) => p.provider === target.provider && p.model === target.model)
  const retention = override?.retainTokens !== undefined
    ? { retainTokens: override.retainTokens }
    : override?.retainRatio !== undefined
      ? { retainRatio: override.retainRatio }
      : config.retainTokens !== undefined
        ? { retainTokens: config.retainTokens }
        : { retainRatio: config.retainRatio }
  return {
    target,
    thresholdRatio: override?.thresholdRatio ?? config.thresholdRatio,
    headroomTokens: override?.headroomTokens ?? config.headroomTokens,
    retainTail: override?.retainTail ?? config.retainTail,
    ...retention,
    summarizationProvider: override?.summarizationProvider ?? config.summarizationProvider ?? '',
    maxTokens: override?.maxTokens ?? config.maxTokens,
    minSummaryTokens: override?.minSummaryTokens ?? config.minSummaryTokens,
  }
}

/** 0.4.0-rc.1 的 resolveCompactSpec 等价实现（不扣 reserved；带摘要输出空间检查与 retainTail）。 */
function resolveCompactSpecModern(policy, contextWindow, reserved) {
  if (!Number.isInteger(contextWindow) || contextWindow <= 0) throw new Error('bad contextWindow')
  if (!Number.isInteger(reserved) || reserved < 0) throw new Error('bad reserved')
  const pressureBudget = contextWindow - policy.headroomTokens
  if (pressureBudget <= 0) throw new Error('no pressure budget')
  const thresholdTokens = Math.floor(Math.min(contextWindow * policy.thresholdRatio, pressureBudget))
  if (policy.summarizationProvider.length === 0) {
    const summaryTokens = fittedOutputCap(policy.maxTokens, contextWindow, thresholdTokens)
    if (summaryTokens < policy.minSummaryTokens) {
      throw new Error(`summary ${summaryTokens} < minSummaryTokens ${policy.minSummaryTokens}`)
    }
  }
  let retainTokens = 0
  if (policy.retainTail) {
    if (policy.retainTokens === undefined) {
      const messageBudget = contextWindow - reserved
      if (messageBudget <= 0) throw new Error('no message budget')
      retainTokens = Math.floor(messageBudget * policy.retainRatio)
    } else {
      retainTokens = policy.retainTokens
    }
    if (retainTokens >= thresholdTokens) throw new Error(`retainTokens ${retainTokens} >= threshold ${thresholdTokens}`)
  }
  return { thresholdTokens, retainTokens, contextWindow, retainTail: policy.retainTail }
}

/** 0.3 原生默认（profile 里 thresholdRatio 0.5 / retainRatio 0.16，headroom 走默认 65536）。 */
function nativeConfigLegacy() {
  return {
    thresholdRatio: 0.5, headroomTokens: 65536, retainRatio: 0.16, maxTokens: 65536,
    compactionRetries: 1, maxOverflowRetries: 1, auto: true, modelPolicies: [],
  }
}

/** 0.4 原生默认（preset 里 thresholdRatio 0.9 / retainTail 关 / minSummaryTokens 16384）。 */
function nativeConfigModern() {
  return {
    thresholdRatio: 0.9, headroomTokens: 32768, retainTail: false, retainRatio: 0.16,
    quoteRatio: 0.16, quoteTokens: 32768, quoteBeforeSummary: false, includeFailedToolCalls: false,
    summarizationProvider: '', summarizationModel: '', maxTokens: 65536, minSummaryTokens: 16384,
    maxSummaryOmissions: 3, summaryToolResultLimits: { thresholdChars: 2048, headChars: 1536, tailChars: 448 },
    maxPressureFailures: 3, maxOverflowRetries: 1, auto: true, modelPolicies: [],
  }
}

class FakeEngine {
  constructor({ scheme = 'legacy', window = WINDOW, reserved = RESERVED } = {}) {
    this.scheme = scheme
    this.window = window
    this.reserved = reserved
    this.config = scheme === 'legacy' ? nativeConfigLegacy() : nativeConfigModern()
    this.seen = []
  }
  compactPressure(_agent, header, signal, requireBelowThreshold) {
    const legacy = this.scheme === 'legacy'
    try {
      const policy = (legacy ? resolveTargetPolicyLegacy : resolveTargetPolicyModern)(this.config, header.config)
      const spec = (legacy ? resolveCompactSpecLegacy : resolveCompactSpecModern)(policy, this.window, this.reserved)
      this.seen.push({ requireBelowThreshold, ...spec })
    } catch (error) {
      this.seen.push({ requireBelowThreshold, error: error.message })
    }
    return null
  }
}

/** 只记录我们写进去的 config，用来测「形状认不出 → 按包版本兜底」。 */
class ProbeEngine {
  constructor(config) {
    this.config = config
  }
  compactPressure() {
    return null
  }
}

function fakeCtx(engine, { llm, profileContext } = {}) {
  const store = {
    [Symbol('compaction')]: { name: 'compaction', ctx: { fiber: { state: 2 } }, value: engine },
    [Symbol('tools')]: { name: 'tools', ctx: { fiber: { state: 2 } }, value: {} },
  }
  return {
    reflect: { store },
    get(name) {
      if (name === 'llm') return llm
      if (name === 'profileContext') return profileContext
      return undefined
    },
    logger: { info() {}, warn() {} },
  }
}

function fakeStore(budgetTokens) {
  let doc = budgetTokens === undefined ? {} : { compaction: { budgetTokens, at: 0 } }
  return {
    document: () => doc,
    set(next) {
      doc = next === undefined ? {} : { compaction: { budgetTokens: next, at: 0 } }
    },
  }
}

const header = { config: { provider: 'zifei', model: 'deepseek-v4.1-flash', maxTokens: undefined } }
const llm = {
  async resolveModelInfo() {
    return { context: { contextWindow: WINDOW }, defaultMaxTokens: RESERVED }
  },
}
const llmFor = (window, reserved) => ({
  async resolveModelInfo() {
    return { context: { contextWindow: window }, defaultMaxTokens: reserved }
  },
})

test('预算就是触发线：低于原生的 0.5 也能压，高于原生的 0.5 就晚压', async () => {
  const engine = new FakeEngine()
  const store = fakeStore(300_000)
  const budget = createCompactionBudget({ ctx: fakeCtx(engine, { llm }), store, logger: null })
  const stop = budget.start()
  try {
    await engine.compactPressure({}, header, undefined, false)
    assert.equal(engine.seen.at(-1).thresholdTokens, 300_000)
    // 原生是 500000：预算调到 800000 后必须真的晚压
    store.set(800_000)
    budget.refresh()
    await engine.compactPressure({}, header, undefined, false)
    assert.equal(engine.seen.at(-1).thresholdTokens, 800_000)
    assert.equal(engine.seen.at(-1).requireBelowThreshold, false)
    // 预算低于原生的方向同样成立
    store.set(MIN_TOKENS)
    budget.refresh()
    await engine.compactPressure({}, header, undefined, false)
    assert.equal(engine.seen.at(-1).thresholdTokens, MIN_TOKENS)
    // 保留尾巴必须小于阈值，否则原生直接抛「retainTokens >= threshold」
    for (const seen of engine.seen) assert.ok(seen.retainTokens >= 0 && seen.retainTokens < seen.thresholdTokens)
  } finally {
    stop()
  }
})

test('预算没变就不重写 config 对象；变了必须重写', async () => {
  const engine = new FakeEngine()
  const store = fakeStore(400_000)
  const budget = createCompactionBudget({ ctx: fakeCtx(engine, { llm }), store, logger: null })
  const stop = budget.start()
  try {
    await engine.compactPressure({}, header, undefined, false)
    const afterFirst = engine.config
    assert.equal(afterFirst.modelPolicies.length, 1)
    budget.refresh()
    budget.refresh()
    assert.equal(engine.config, afterFirst, '重复扫描不该换 config 对象')
    store.set(600_000)
    budget.refresh()
    assert.notEqual(engine.config, afterFirst, '预算变了必须重写')
    assert.equal(engine.config.modelPolicies[0].headroomTokens, WINDOW - RESERVED - 600_000)
  } finally {
    stop()
  }
})

test('插件卸载后把原生 config 还回去', async () => {
  const engine = new FakeEngine()
  const native = engine.config
  const budget = createCompactionBudget({ ctx: fakeCtx(engine, { llm }), store: fakeStore(300_000), logger: null })
  const stop = budget.start()
  await engine.compactPressure({}, header, undefined, false)
  assert.notEqual(engine.config, native)
  stop()
  assert.equal(engine.config, native)
})

test('预算超过模型窗口时贴住物理上限，并在 status 里标出来', async () => {
  const engine = new FakeEngine()
  const store = fakeStore(2_000_000)
  const budget = createCompactionBudget({ ctx: fakeCtx(engine, { llm }), store, logger: null })
  const stop = budget.start()
  try {
    await engine.compactPressure({}, header, undefined, false)
    assert.equal(engine.seen.at(-1).thresholdTokens, WINDOW - RESERVED)
    const status = budget.status()
    assert.equal(status.engines, 1)
    assert.equal(status.scheme, 'legacy')
    assert.equal(status.targets[0].clamped, true)
    assert.equal(status.targets[0].thresholdTokens, WINDOW - RESERVED)
  } finally {
    stop()
  }
})

test('模型窗口解析不到时降级回原生阈值，并如实写进 degraded', async () => {
  const engine = new FakeEngine()
  const store = fakeStore(300_000)
  const broken = { async resolveModelInfo() { throw new Error('NO_ADAPTER') } }
  const budget = createCompactionBudget({ ctx: fakeCtx(engine, { llm: broken }), store, logger: null })
  const stop = budget.start()
  try {
    await engine.compactPressure({}, header, undefined, false)
    // 原生：min(1e6 * 0.5, 936000 - 65536) = 500000
    assert.equal(engine.seen.at(-1).thresholdTokens, 500_000)
    const status = budget.status()
    assert.equal(status.targets.length, 0)
    assert.ok(status.degraded.some((item) => /NO_ADAPTER/.test(item.reason)))
  } finally {
    stop()
  }
})

test('模型切换那条路（requireBelowThreshold）照旧走原生判定', async () => {
  const engine = new FakeEngine()
  const store = fakeStore(800_000)
  const budget = createCompactionBudget({ ctx: fakeCtx(engine, { llm }), store, logger: null })
  const stop = budget.start()
  try {
    await engine.compactPressure({}, header, undefined, true)
    assert.equal(engine.seen.at(-1).requireBelowThreshold, true)
    assert.equal(engine.seen.at(-1).thresholdTokens, 800_000)
  } finally {
    stop()
  }
})

test('没有在线引擎时 refresh 不炸，并且 status 说明「还没挂载」', () => {
  const store = fakeStore(500_000)
  const ctx = { reflect: { store: {} }, get: () => undefined, logger: null }
  const budget = createCompactionBudget({ ctx, store, logger: null })
  const status = budget.refresh()
  assert.equal(status.engines, 0)
  assert.equal(status.scheme, DEFAULT_SCHEME)
  assert.ok(status.degraded.some((item) => /compaction 引擎/.test(item.reason)))
})

test('预算归一：最低 20 万、最高 1000 万、千位取整；文档缺失回落默认 50 万', () => {
  assert.equal(clampBudgetTokens(1), MIN_TOKENS)
  assert.equal(clampBudgetTokens(99_000_000), MAX_TOKENS)
  assert.equal(clampBudgetTokens(512_345), 512_000)
  assert.equal(clampBudgetTokens(Number.NaN), 500_000)
  assert.equal(budgetOf({}), 500_000)
  assert.equal(budgetOf({ compaction: { budgetTokens: 1_000_000 } }), 1_000_000)
})

test('0.4 公式：阈值钉在预算上，retainTail 打开，status 读数与引擎实际一致', async () => {
  const engine = new FakeEngine({ scheme: 'modern' })
  const store = fakeStore(300_000)
  const budget = createCompactionBudget({ ctx: fakeCtx(engine, { llm }), store, logger: null })
  const stop = budget.start()
  try {
    await engine.compactPressure({}, header, undefined, false)
    const first = engine.seen.at(-1)
    assert.equal(first.error, undefined)
    assert.equal(first.thresholdTokens, 300_000)
    assert.equal(first.retainTail, true)
    assert.equal(first.retainTokens, Math.floor(300_000 * 0.25))
    assert.ok(first.retainTokens < first.thresholdTokens)
    // 新版不再扣输出预留：headroom 是 window - budget，不是 (window - reserved) - budget
    const policy = engine.config.modelPolicies[0]
    assert.equal(policy.thresholdRatio, 1)
    assert.equal(policy.headroomTokens, WINDOW - 300_000)
    assert.equal(policy.retainTail, true)
    assert.equal(policy.maxTokens, 65_536)
    assert.equal(policy.minSummaryTokens, 16_384)
    assert.equal(policy.retainTokens, Math.floor(300_000 * 0.25))
    for (const [next, expected] of [[800_000, 800_000], [1_000_000, WINDOW - MODERN_SUMMARY_ROOM], [2_000_000, WINDOW - MODERN_SUMMARY_ROOM]]) {
      store.set(next)
      budget.refresh()
      await engine.compactPressure({}, header, undefined, false)
      const seen = engine.seen.at(-1)
      assert.equal(seen.error, undefined, `预算 ${next} 不该让原生抛错`)
      assert.equal(seen.thresholdTokens, expected, `预算 ${next}`)
      const status = budget.status()
      assert.equal(status.scheme, 'modern')
      assert.equal(status.targets[0].thresholdTokens, expected, `预算 ${next} 的 status 读数`)
      assert.equal(status.targets[0].clamped, next > WINDOW - MODERN_SUMMARY_ROOM, `预算 ${next} 的 clamped`)
    }
  } finally {
    stop()
  }
})

test('0.4 公式：小窗口模型配大预算、输出预留很大的模型都不抛错', async () => {
  for (const [window, reserved, budgetTokens] of [[128_000, 8_000, 500_000], [1_000_000, 256_000, 900_000]]) {
    const engine = new FakeEngine({ scheme: 'modern', window, reserved })
    const store = fakeStore(budgetTokens)
    const budget = createCompactionBudget({ ctx: fakeCtx(engine, { llm: llmFor(window, reserved) }), store, logger: null })
    const stop = budget.start()
    try {
      await engine.compactPressure({}, header, undefined, false)
      const seen = engine.seen.at(-1)
      assert.equal(seen.error, undefined, `窗口 ${window} 预留 ${reserved}`)
      const expected = Math.min(budgetTokens, window - MODERN_SUMMARY_ROOM)
      assert.equal(seen.thresholdTokens, expected, `窗口 ${window} 预留 ${reserved}`)
      assert.equal(budget.status().targets[0].thresholdTokens, expected)
      assert.equal(budget.status().targets[0].clamped, budgetTokens > window - MODERN_SUMMARY_ROOM)
      assert.ok(seen.retainTokens >= 0 && seen.retainTokens < seen.thresholdTokens)
    } finally {
      stop()
    }
  }
})

test('0.3 公式：输出预留很大的模型把阈值钳到 window - reserved，并标 clamped', async () => {
  const window = 1_000_000
  const reserved = 256_000
  const engine = new FakeEngine({ scheme: 'legacy', window, reserved })
  const store = fakeStore(900_000)
  const budget = createCompactionBudget({ ctx: fakeCtx(engine, { llm: llmFor(window, reserved) }), store, logger: null })
  const stop = budget.start()
  try {
    await engine.compactPressure({}, header, undefined, false)
    assert.equal(engine.seen.at(-1).error, undefined)
    assert.equal(engine.seen.at(-1).thresholdTokens, window - reserved)
    assert.equal(budget.status().targets[0].thresholdTokens, window - reserved)
    assert.equal(budget.status().targets[0].clamped, true)
    // 旧版不认 retainTail / minSummaryTokens，policy 里也不该写它们
    assert.equal('retainTail' in engine.config.modelPolicies[0], false)
    assert.equal('minSummaryTokens' in engine.config.modelPolicies[0], false)
  } finally {
    stop()
  }
})

test('0.3 公式：窗口不大于输出预留时不注入 policy，并在 degraded 里说明', async () => {
  const engine = new FakeEngine({ scheme: 'legacy', window: 128_000, reserved: 128_000 })
  const store = fakeStore(500_000)
  const budget = createCompactionBudget({ ctx: fakeCtx(engine, { llm: llmFor(128_000, 128_000) }), store, logger: null })
  const stop = budget.start()
  try {
    await engine.compactPressure({}, header, undefined, false)
    assert.equal(engine.config.modelPolicies.length, 0)
    const status = budget.status()
    assert.equal(status.targets.length, 0)
    assert.ok(status.degraded.some((item) => /输出预留/.test(item.reason)))
  } finally {
    stop()
  }
})

test('两套公式的组合矩阵：注入的 policy 喂给原生判定不抛错，阈值等于纯函数预期', () => {
  const combos = [
    { name: '预算小于窗口', window: 1_000_000, reserved: 64_000, budget: 300_000 },
    { name: '预算等于窗口', window: 1_000_000, reserved: 64_000, budget: 1_000_000 },
    { name: '预算大于窗口', window: 1_000_000, reserved: 64_000, budget: 2_000_000 },
    { name: '小窗口配大预算', window: 128_000, reserved: 8_000, budget: 500_000 },
    { name: '输出预留很大', window: 1_000_000, reserved: 256_000, budget: 900_000 },
    { name: '输出预留占满窗口', window: 128_000, reserved: 128_000, budget: 500_000 },
    { name: '最小预算配中等窗口', window: 256_000, reserved: 16_000, budget: 200_000 },
    { name: '小窗口贴住摘要下限', window: 32_000, reserved: 4_000, budget: 200_000 },
  ]
  for (const scheme of ['legacy', 'modern']) {
    for (const combo of combos) {
      const label = `${scheme}/${combo.name}`
      const plan = planCompactionPolicy({ provider: 'p', model: 'm', ...combo, scheme })
      const native = scheme === 'legacy' ? nativeConfigLegacy() : nativeConfigModern()
      const config = { ...native, modelPolicies: plan.ok ? [plan.policy] : [] }
      const policy = (scheme === 'legacy' ? resolveTargetPolicyLegacy : resolveTargetPolicyModern)(config, { provider: 'p', model: 'm' })
      let spec
      let error
      try {
        spec = (scheme === 'legacy' ? resolveCompactSpecLegacy : resolveCompactSpecModern)(policy, combo.window, combo.reserved)
      } catch (caught) {
        error = caught
      }
      if (!plan.ok) {
        // 这套公式在该模型上给不出合法阈值（如窗口 ≤ 输出预留）：不注入 policy，原生自己也会拒绝
        assert.ok(error !== undefined, `${label}: 不注入 policy 时原生应当报错`)
        continue
      }
      assert.equal(error, undefined, `${label}: ${error?.message}`)
      assert.equal(spec.thresholdTokens, plan.thresholdTokens, label)
      assert.ok(spec.retainTokens >= 0 && spec.retainTokens < spec.thresholdTokens, `${label} 尾巴`)
      if (scheme === 'modern') assert.equal(spec.retainTail, true, `${label} retainTail`)
      if (plan.clamped) assert.equal(plan.thresholdTokens, plan.maxThresholdTokens, `${label} 钳到最大值`)
      else assert.equal(plan.thresholdTokens, Math.min(combo.budget, plan.maxThresholdTokens), label)
    }
  }
})

test('纯函数：两套公式的 headroom / 阈值 / 钳制', () => {
  const base = { provider: 'p', model: 'm', window: 1_000_000, reserved: 64_000 }
  const legacy = planCompactionPolicy({ ...base, budget: 300_000, scheme: 'legacy' })
  assert.equal(legacy.ok, true)
  assert.deepEqual(legacy.policy, {
    provider: 'p', model: 'm', thresholdRatio: 1, headroomTokens: 936_000 - 300_000, retainTokens: 75_000,
  })
  assert.equal(legacy.thresholdTokens, 300_000)
  assert.equal(legacy.clamped, false)
  assert.equal(legacy.maxThresholdTokens, 936_000)

  const modern = planCompactionPolicy({ ...base, budget: 300_000, scheme: 'modern' })
  assert.equal(modern.ok, true)
  assert.deepEqual(modern.policy, {
    provider: 'p', model: 'm', thresholdRatio: 1, retainTokens: 75_000, headroomTokens: 700_000,
    retainTail: true, maxTokens: 65_536, minSummaryTokens: 16_384,
  })
  assert.equal(modern.thresholdTokens, 300_000)
  assert.equal(modern.clamped, false)
  assert.equal(modern.maxThresholdTokens, 1_000_000 - MODERN_SUMMARY_ROOM)

  const modernEqual = planCompactionPolicy({ ...base, budget: 1_000_000, scheme: 'modern' })
  assert.equal(modernEqual.ok, true)
  assert.equal(modernEqual.thresholdTokens, 1_000_000 - MODERN_SUMMARY_ROOM)
  assert.equal(modernEqual.policy.headroomTokens, MODERN_SUMMARY_ROOM)
  assert.equal(modernEqual.clamped, true)

  const legacyEqual = planCompactionPolicy({ ...base, budget: 1_000_000, scheme: 'legacy' })
  assert.equal(legacyEqual.ok, true)
  assert.equal(legacyEqual.thresholdTokens, 936_000)
  assert.equal(legacyEqual.policy.headroomTokens, 0)
  assert.equal(legacyEqual.clamped, true)

  const legacyBigReserved = planCompactionPolicy({ ...base, reserved: 256_000, budget: 900_000, scheme: 'legacy' })
  assert.equal(legacyBigReserved.thresholdTokens, 744_000)
  assert.equal(legacyBigReserved.clamped, true)
  const modernBigReserved = planCompactionPolicy({ ...base, reserved: 256_000, budget: 900_000, scheme: 'modern' })
  assert.equal(modernBigReserved.thresholdTokens, 900_000)
  assert.equal(modernBigReserved.clamped, false)

  // 边界：modern 的最小可用窗口、legacy 的阈值 1（尾巴只能是 0）
  assert.equal(maxThresholdTokens('modern', MODERN_SUMMARY_ROOM, 0), 0)
  assert.equal(planCompactionPolicy({ ...base, window: MODERN_SUMMARY_ROOM, budget: 500_000, scheme: 'modern' }).ok, false)
  const modernEdge = planCompactionPolicy({ ...base, window: MODERN_SUMMARY_ROOM + 1, budget: 500_000, scheme: 'modern' })
  assert.equal(modernEdge.ok, true)
  assert.equal(modernEdge.thresholdTokens, 1)
  assert.equal(modernEdge.retainTokens, 0)
  const legacyEdge = planCompactionPolicy({ ...base, window: 1, reserved: 0, budget: 500_000, scheme: 'legacy' })
  assert.equal(legacyEdge.ok, true)
  assert.equal(legacyEdge.thresholdTokens, 1)
  assert.equal(legacyEdge.retainTokens, 0)
})

test('公式判定：config 形状优先，认不出才看包版本，都认不出按 modern', async () => {
  assert.equal(detectCompactionScheme(nativeConfigLegacy()), 'legacy')
  assert.equal(detectCompactionScheme(nativeConfigModern()), 'modern')
  assert.equal(detectCompactionScheme({ modelPolicies: [] }), undefined)
  assert.equal(detectCompactionScheme(null), undefined)
  assert.equal(schemeForVersion('0.3.0-rc.1'), 'legacy')
  assert.equal(schemeForVersion('0.3.0-rc.4'), 'legacy')
  assert.equal(schemeForVersion('0.4.0-alpha.1'), 'modern')
  assert.equal(schemeForVersion('0.4.0-rc.1'), 'modern')
  assert.equal(schemeForVersion('nope'), undefined)
  assert.equal(schemeForVersion(undefined), undefined)

  for (const [version, scheme] of [['0.4.0-rc.1', 'modern'], ['0.3.0-rc.4', 'legacy']]) {
    const dir = mkdtempSync(path.join(tmpdir(), 'cdx-compaction-version-'))
    try {
      const pkgDir = path.join(dir, 'node_modules', '@deepseek-ai', 'dsh-compaction-basic')
      mkdirSync(pkgDir, { recursive: true })
      writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify({
        name: '@deepseek-ai/dsh-compaction-basic', version,
      }))
      const anchor = path.join(dir, 'anchor.js')
      writeFileSync(anchor, '')
      const engine = new ProbeEngine({ modelPolicies: [], auto: true })
      const ctx = fakeCtx(engine, { llm, profileContext: { installAnchor: anchor } })
      const budget = createCompactionBudget({ ctx, store: fakeStore(300_000), logger: null })
      const stop = budget.start()
      try {
        await engine.compactPressure({}, header, undefined, false)
        assert.equal(budget.status().scheme, scheme, version)
        const policy = engine.config.modelPolicies[0]
        assert.equal(policy.headroomTokens, scheme === 'legacy' ? 936_000 - 300_000 : 1_000_000 - 300_000, version)
        assert.equal('retainTail' in policy, scheme === 'modern', version)
      } finally {
        stop()
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})
