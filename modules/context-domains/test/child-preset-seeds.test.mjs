import assert from 'node:assert/strict'
import test from 'node:test'

import { createChildPresetSeeder } from '../src/host/agents/child-seeds.ts'

test('子 Preset 播种：只补缺、不覆盖已有配置、同进程内删除不立即回塞', async () => {
  let entries = []
  const saved = []
  const seeder = createChildPresetSeeder({
    view: async () => ({ entries }),
    save: async (definition, expectedRevision, source) => {
      saved.push({ id: definition.id, expectedRevision, source })
      entries.push({ id: definition.id })
      return { ok: true }
    },
    listContributions: () => [{ id: 'design-system', owner: 'shell', definition: { id: 'design-system' } }],
  })

  await Promise.all([seeder.run(), seeder.run(), seeder.run()])
  assert.deepEqual(saved, [{ id: 'design-system', expectedRevision: 0, source: 'human' }], '并发 run 合并为一次播种')

  // 模拟用户在 UI 删除条目后再触发一次贡献通知：同进程内不重塞。
  entries = []
  await seeder.run()
  assert.equal(saved.length, 1)

  // 已有用户同名配置：直接尊重现状，不调用 save。
  entries = [{ id: 'other-child' }]
  const seeder2 = createChildPresetSeeder({
    view: async () => ({ entries }),
    save: async (definition) => { saved.push({ id: definition.id }) },
    listContributions: () => [{ id: 'design-system', owner: 'shell', definition: { id: 'design-system' } }],
  })
  entries.push({ id: 'design-system' })
  await seeder2.run()
  assert.equal(saved.length, 1)
})

test('子 Preset 播种：首次失败不记 seeded，后续触发可重试；读盘异常不抛出', async () => {
  const warnings = []
  let attempts = 0
  let failView = false
  const seeder = createChildPresetSeeder({
    view: async () => {
      if (failView) throw new Error('agents.json 暂时不可读')
      return { entries: [] }
    },
    save: async () => {
      attempts += 1
      if (attempts === 1) throw new Error('design_library 尚未可用')
      return { ok: true }
    },
    listContributions: () => [{ id: 'design-system', owner: 'shell', definition: { id: 'design-system' } }],
    warn: (message) => warnings.push(message),
  })

  await seeder.run()
  assert.equal(attempts, 1, '首次失败记为待重试')
  await seeder.run()
  assert.equal(attempts, 2, '第二次触发重试成功')
  assert.equal(warnings.filter((row) => row.includes('尚未可用')).length, 1)

  await seeder.run()
  assert.equal(attempts, 2, '成功后不再重复保存')

  failView = true
  const seeder3 = createChildPresetSeeder({
    view: async () => { throw new Error('io') },
    save: async () => {},
    listContributions: () => [{ id: 'design-system', owner: 'shell', definition: {} }],
    warn: (message) => warnings.push(message),
  })
  await assert.doesNotReject(seeder3.run())
  assert.ok(warnings.some((row) => row.includes('读取子 Preset 播种清单失败')))
})
