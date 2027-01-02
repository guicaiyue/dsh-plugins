import assert from 'node:assert/strict'
import test from 'node:test'

import { listPresetOwners, recordPresetOwner } from '../src/preset-owners.ts'

void test('preset-owners：listPresetOwners 列出内部组合与摘要，卸载 disposer 后清除', () => {
  const ctx = {}
  const off = recordPresetOwner(ctx, 'p1', 'owner/a', {
    internal: true,
    name: '组合 A',
    summary: { sourceModule: '模块 A', invocation: '入口 A', rows: [{ title: '工具', lines: ['read'] }] },
  })
  try {
    const list = listPresetOwners(ctx)
    assert.equal(list.length, 1)
    assert.equal(list[0]?.id, 'p1')
    assert.equal(list[0]?.internal, true)
    assert.equal(list[0]?.summary?.sourceModule, '模块 A')
  } finally {
    off()
  }
  assert.equal(listPresetOwners(ctx).length, 0)
})
