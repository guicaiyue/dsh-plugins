// 生成器自测：命名规则（id 校验、Pascal、行 id/行名/路由）。
import assert from 'node:assert/strict'
import test from 'node:test'
import { assertId, infoPath, pascal, rowId, rowName, titleCase } from '../lib/naming.mjs'

test('assertId 只认 kebab-case（小写字母开头）', () => {
  assert.equal(assertId('probe', 'id'), 'probe')
  assert.equal(assertId('probe-page-2', 'page-id'), 'probe-page-2')
  // 尾随连字符是 module.schema.json 的 id 规则允许的（^[a-z][a-z0-9-]*$），这里不额外收紧
  for (const bad of ['Probe', 'probe_page', '2probe', '-probe', '', 'probe page', undefined]) {
    assert.throws(() => assertId(bad, 'id'), /kebab-case/, `应当拒绝 ${JSON.stringify(bad)}`)
  }
})

test('pascal / titleCase 把 kebab 转成组件名与标签', () => {
  assert.equal(pascal('probe'), 'Probe')
  assert.equal(pascal('probe-page'), 'ProbePage')
  assert.equal(pascal('plugin-updater-2'), 'PluginUpdater2')
  assert.equal(titleCase('probe-page'), 'Probe Page')
  assert.equal(titleCase('graph'), 'Graph')
})

test('行 id / 行名 / 信息路由的拼法与 module.schema.json 一致', () => {
  assert.equal(rowId('probe'), 'harness-probe')
  assert.equal(rowName('probe'), 'dsh-harness/probe')
  assert.equal(infoPath('probe'), '/api/harness/probe/info')
})
