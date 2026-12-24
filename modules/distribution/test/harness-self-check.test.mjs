// modules/distribution/test/harness-self-check.test.mjs —— 宿主自检（node --test，不启动 DSH）。
//
// 覆盖：受管清单只有本包、apiBase 只报主机名（不写完整 URL / 查询串 / token）、
// 坏清单与非法 URL 的 ok:false、假 harness 登记形状，以及没有 harness 的 ctx 不抛错。
import assert from 'node:assert/strict'
import test from 'node:test'

import { registerHarnessSelfCheck } from '@dsh-harness/kernel'
import { DEFAULT_API_BASE, SELF_ENTRY, normalizeConfig } from '../src/host/config.ts'
import {
  API_BASE_ITEM,
  MANAGED_ITEM,
  SELF_CHECK_ID,
  SELF_CHECK_NAME,
  apiBaseSelfCheckItem,
  distributionSelfCheck,
  managedSelfCheckItem,
} from '../src/host/harness-self-check.ts'
import { apply } from '../src/host/index.ts'

function itemOf(result, name) {
  return result.items.find((entry) => entry.name === name)
}

/** 断言一段 detail 里不出现 token / 完整 URL / 查询串。 */
function assertNoSecrets(detail, secrets) {
  for (const secret of secrets) {
    assert.ok(!detail.includes(secret), `detail 不该包含 ${secret}：${detail}`)
  }
  assert.ok(!detail.includes('https://'), `detail 不该包含完整 URL：${detail}`)
  assert.ok(!detail.includes('http://'), `detail 不该包含完整 URL：${detail}`)
  assert.ok(!detail.includes('?'), `detail 不该包含查询串：${detail}`)
}

test('正常：默认配置下受管清单只有 dsh-harness，API 主机是默认基址 api.github.com', () => {
  const result = distributionSelfCheck().check()
  assert.equal(result.ok, true)
  assert.equal(result.items.length, 2)

  const managed = itemOf(result, MANAGED_ITEM)
  assert.equal(managed.ok, true)
  assert.equal(managed.skipped, undefined)
  assert.match(managed.detail, /dsh-harness/)

  const apiBase = itemOf(result, API_BASE_ITEM)
  assert.equal(apiBase.ok, true)
  assert.match(apiBase.detail, /主机：api\.github\.com/)
  assert.match(apiBase.detail, /默认基址/, '配置没给 apiBase 时如实写默认基址')
  assertNoSecrets(apiBase.detail, [])
  assert.equal(new URL(DEFAULT_API_BASE).host, 'api.github.com', '默认基址来自 config.ts，不编造')
})

test('正常：显式配置 apiBase 与 token 时只报主机名（不含 token / 完整 URL / 查询串）', () => {
  const secret = 'tok-secret-123'
  const result = distributionSelfCheck({
    apiBase: 'https://ghe.example.com/api?access_token=secret-abc',
    githubToken: secret,
  }).check()
  assert.equal(result.ok, true)

  const apiBase = itemOf(result, API_BASE_ITEM)
  assert.equal(apiBase.ok, true)
  assert.match(apiBase.detail, /主机：ghe\.example\.com/)
  assert.match(apiBase.detail, /配置的 apiBase/)
  assertNoSecrets(apiBase.detail, [secret, 'access_token', 'secret-abc', 'ghe.example.com/api'])
})

test('异常：受管清单被改坏（不是 dsh-harness / 条数不对 / 不是数组）→ ok:false', () => {
  const renamed = managedSelfCheckItem([
    { dir: 'dsh-harness', name: 'dsh-plugin-updater', pack: 'dsh-plugin-updater' },
  ])
  assert.equal(renamed.ok, false)
  assert.match(renamed.detail, /受管条目不符/)
  assert.match(renamed.detail, /dsh-plugin-updater/)

  const twoEntries = managedSelfCheckItem([SELF_ENTRY, { ...SELF_ENTRY, name: 'other', pack: 'other' }])
  assert.equal(twoEntries.ok, false)
  assert.match(twoEntries.detail, /应只有 dsh-harness 一条，实际 2 条/)

  const empty = managedSelfCheckItem([])
  assert.equal(empty.ok, false)
  assert.match(empty.detail, /实际 0 条/)

  const notArray = managedSelfCheckItem('dsh-harness')
  assert.equal(notArray.ok, false)
  assert.match(notArray.detail, /不是数组/)
})

test('正常：旧 profile 的兄弟插件条目被归一化忽略后，受管清单仍只有本包', () => {
  const config = normalizeConfig({
    managed: [
      { dir: 'dsh-leftpanel', name: 'dsh-leftpanel', pack: 'dsh-leftpanel' },
      { dir: 'dsh-harness', name: 'dsh-harness', pack: 'dsh-harness' },
    ],
  })
  assert.deepEqual(config.managed, [SELF_ENTRY])
  assert.equal(managedSelfCheckItem(config.managed).ok, true)
  assert.ok(
    config.warnings.some((warning) => warning.includes('ignored')),
    '被忽略的旧条目仍由 config 的 warnings 说明',
  )
})

test('异常：apiBase 非法 / 为空 → ok:false 且说明原因', () => {
  const invalid = apiBaseSelfCheckItem(':: not a url ::')
  assert.equal(invalid.ok, false)
  assert.match(invalid.detail, /不是合法 URL/)

  const empty = apiBaseSelfCheckItem('')
  assert.equal(empty.ok, false)
  assert.match(empty.detail, /为空/)

  const nonString = apiBaseSelfCheckItem(42)
  assert.equal(nonString.ok, false)
})

test('异常：配置解析失败 → ok:false 且给出原因（不抛错）', () => {
  const hostile = {
    get repo() {
      throw new Error('boom: config unreadable')
    },
  }
  const result = distributionSelfCheck(hostile).check()
  assert.equal(result.ok, false)
  assert.equal(result.items.length, 1)
  assert.equal(result.items[0].name, 'self-check')
  assert.equal(result.items[0].ok, false)
  assert.match(result.items[0].detail, /配置解析失败/)
  assert.match(result.items[0].detail, /boom: config unreadable/)
})

test('假 harness 登记：apply 后 captured.id === distribution，check() 形状合法', async () => {
  const captured = { current: undefined }
  const calls = { inject: [], effects: [], warnings: [] }
  const ctx = {
    logger: {
      warn(message) {
        calls.warnings.push(message)
      },
    },
    get(name) {
      if (name !== 'harness') return undefined
      return {
        registerSelfCheck(contributor) {
          captured.current = contributor
          return () => {}
        },
      }
    },
    inject(names, callback) {
      calls.inject.push([...names])
      callback({})
      return () => {}
    },
    effect(fn, label) {
      const dispose = fn()
      calls.effects.push({ label, dispose })
      return dispose
    },
  }

  apply(ctx, { apiBase: 'https://api.github.com', githubToken: 'tok-secret-123' })
  assert.equal(captured.current.id, SELF_CHECK_ID)
  assert.equal(captured.current.id, 'distribution')
  assert.equal(captured.current.name, SELF_CHECK_NAME)
  assert.equal(captured.current.name, 'Distribution')
  assert.equal(typeof captured.current.check, 'function')

  const result = await captured.current.check()
  assert.equal(typeof result.ok, 'boolean')
  assert.ok(Array.isArray(result.items))
  assert.equal(result.items.length, 2)
  for (const entry of result.items) {
    assert.equal(typeof entry.name, 'string')
    assert.ok(entry.name.length > 0)
    assert.equal(typeof entry.ok, 'boolean')
    assert.equal(typeof entry.detail, 'string')
  }

  assert.ok(
    calls.effects.some((entry) => entry.label === 'harness-distribution: self-check'),
    '自检登记走 effect，行停掉时能注销',
  )
  assert.ok(calls.inject.some((names) => names.includes('connection')), '原有路由注册不变')
  assert.ok(calls.inject.some((names) => names.includes('tools')), '原有工具注册不变')
  for (const entry of calls.effects) {
    if (typeof entry.dispose === 'function') entry.dispose()
  }
})

test('没有 harness 服务的 ctx：apply 不抛错，自检静默跳过', () => {
  const calls = { inject: [], effects: [] }
  const ctx = {
    get() {
      return undefined
    },
    inject(names, callback) {
      calls.inject.push([...names])
      callback({})
      return () => {}
    },
    effect(fn, label) {
      const dispose = fn()
      calls.effects.push({ label, dispose })
      return dispose
    },
  }

  assert.doesNotThrow(() => apply(ctx, { apiBase: 'https://api.github.com' }))
  assert.ok(calls.inject.some((names) => names.includes('harness')), '等 harness 就绪的注入声明仍在')

  const contributor = distributionSelfCheck()
  for (const noHarness of [undefined, {}, { get: () => undefined }, { get() { throw new Error('nope') } }]) {
    const dispose = registerHarnessSelfCheck(noHarness, contributor)
    assert.equal(typeof dispose, 'function')
    dispose()
  }
})
