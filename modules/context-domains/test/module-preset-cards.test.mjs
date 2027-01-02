import assert from 'node:assert/strict'
import test from 'node:test'

import { contributeChildPreset, recordPresetOwner } from '@dsh-harness/kernel/host'
import { buildModulePresetCards } from '../src/host/agents/module-cards.ts'

function fakeContext() {
  return {} // 没有 Symbol.for('cordis.root') 时 hostKey 返回自身，天然隔离测试
}

test('模块卡片：内部组合只读无 customId，模块子 Preset 实时映射自定义存储并带 customId；撤销后消失', () => {
  const ctx = fakeContext()
  const offOwner = recordPresetOwner(ctx, 'archify-projects', 'dsh-harness/archify', {
    internal: true,
    name: 'Archify 图谱',
    summary: {
      sourceModule: '架构建模（archify）',
      invocation: '在架构建模页点击出图时自动挂载',
      visibility: '不进新建会话下拉',
      rows: [{ title: '工具白名单', lines: ['read / write'] }],
    },
  })
  const offContrib = contributeChildPreset(ctx, {
    id: 'design-system',
    owner: 'dsh-harness/shell',
    definition: { id: 'design-system' },
  })

  const data = {
    entries: [{
      id: 'design-system',
      current: {
        presetId: 'hc-design-system',
        status: 'ready',
        definition: {
          id: 'design-system',
          name: '设计系统原型（用户已改名）',
          description: '出页面原型',
          usage: ['child'],
          childScope: { mode: 'global' },
          persona: { prefix: '第一行 persona\n第二行规则', suffix: '' },
          tools: ['read', 'design_library'],
          skills: { mode: 'pick', keep: ['dsh-design'] },
          model: { mode: 'inherit' },
        },
      },
    }],
  }

  const cards = buildModulePresetCards(ctx, data, () => 'ready')
  assert.equal(cards.length, 2)

  const internal = cards.find((c) => c.kind === 'internal')
  assert.ok(internal)
  assert.equal(internal.name, 'Archify 图谱')
  assert.equal(internal.status, 'ready')
  assert.equal(internal.customId, undefined)
  assert.deepEqual(internal.sections[0], { title: '工具白名单', lines: ['read / write'] })

  const child = cards.find((c) => c.kind === 'child')
  assert.ok(child)
  assert.equal(child.customId, 'design-system')
  assert.equal(child.presetId, 'hc-design-system')
  assert.equal(child.name, '设计系统原型（用户已改名）', '标题实时取自定义存储里的当前定义')
  assert.match(child.sections[0].lines[0], /read \/ design_library/)
  assert.match(child.sections[2].lines[1], /第二行规则/)

  offContrib()
  assert.equal(buildModulePresetCards(ctx, data, () => 'ready').length, 1)
  offOwner()
  assert.equal(buildModulePresetCards(ctx, data, () => 'ready').length, 0)
})

test('模块子 Preset 未在自定义存储启用当前版本时不产出卡片', () => {
  const ctx = fakeContext()
  const off = contributeChildPreset(ctx, { id: 'draft-only', owner: 'dsh-harness/shell', definition: {} })
  try {
    assert.equal(buildModulePresetCards(ctx, { entries: [{ id: 'draft-only', current: undefined }] }, () => 'ready').length, 0)
  } finally {
    off()
  }
})
