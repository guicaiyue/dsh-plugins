// 驾驶舱要按「用户 / 插件 / 预设 / 项目」分 skill：这里锁住级别推导，避免以后
// 改 provider 或 source 语义时把插件自带的 skill 误标成用户自己的。
import assert from 'node:assert/strict'
import test from 'node:test'
import { readSkills, skillLevel, SKILL_LEVEL_ORDER } from '../src/host/lib/catalog.mjs'

test('filesystem 来源按 origin 落到用户 / 预设 / 项目级', () => {
  assert.equal(skillLevel({ provider: 'filesystem', source: 'user-dsh' }), 'user')
  assert.equal(skillLevel({ provider: 'filesystem', source: 'user-agents' }), 'user')
  assert.equal(skillLevel({ provider: 'filesystem', source: 'custom' }), 'preset')
  assert.equal(skillLevel({ provider: 'filesystem', source: 'bundled' }), 'preset')
  assert.equal(skillLevel({ provider: 'filesystem', source: 'project-dsh' }), 'project')
  assert.equal(skillLevel({ provider: 'filesystem', source: 'project-agents' }), 'project')
})

test('runtime 注册与插件自带 provider 一律算插件级', () => {
  assert.equal(skillLevel({ provider: 'runtime', source: 'runtime' }), 'plugin')
  // office 与 upstream 的 provider 都声明 source: 'bundled'，但它们是随插件挂载出现的
  assert.equal(skillLevel({ provider: 'dsh-office', source: 'bundled' }), 'plugin')
  assert.equal(skillLevel({ provider: 'vendor', source: 'bundled' }), 'plugin')
  assert.equal(skillLevel(undefined), 'plugin')
})

test('readSkills 给每一项带上 level，其余字段不变', async () => {
  const ctx = {
    get: (name) =>
      name === 'skills'
        ? {
            snapshot: async () => ({
              complete: true,
              skills: [
                { name: 'a', description: 'A', provider: 'filesystem', source: 'user-dsh', invocation: {} },
                { name: 'b', description: 'B', provider: 'runtime', source: 'runtime', invocation: {} },
              ],
            }),
          }
        : undefined,
  }
  const result = await readSkills(ctx, {})
  assert.equal(result.available, true)
  assert.deepEqual(
    result.items.map((item) => [item.name, item.level]),
    [
      ['a', 'user'],
      ['b', 'plugin'],
    ],
  )
})

test('级别顺序表覆盖四种级别', () => {
  assert.deepEqual([...SKILL_LEVEL_ORDER], ['user', 'plugin', 'preset', 'project'])
})
