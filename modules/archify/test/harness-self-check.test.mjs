// modules/archify/test/harness-self-check.test.mjs —— 宿主自检（node --test，不启动 DSH）。
//
// 覆盖：数据目录可写 / 项目台账可读的正常与异常分支、配置缺数据目录时的 skipped、
// 假 harness 服务上的登记形状，以及「没有 harness 的 ctx 不抛错」。
//
// 所有文件操作都在 os.tmpdir() 的临时目录里（测试顶部把 DSH_HOME 钉过去），
// after() 清理；**绝不**读写真实 ~/.dsh。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after, before } from 'node:test'
import { fileURLToPath } from 'node:url'

import { registerHarnessSelfCheck } from '@dsh-harness/kernel'
import { ledgerPath, resolveConfig } from '../src/host/config.ts'
import {
  DATA_DIR_ITEM,
  LEDGER_ITEM,
  PROBE_PREFIX,
  SELF_CHECK_ID,
  SELF_CHECK_NAME,
  archifySelfCheck,
} from '../src/host/harness-self-check.ts'

const moduleDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ORIGINAL_DSH_HOME = process.env.DSH_HOME
let tempHome = ''

before(() => {
  tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-archify-selfcheck-'))
  process.env.DSH_HOME = tempHome
})

after(() => {
  if (ORIGINAL_DSH_HOME === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = ORIGINAL_DSH_HOME
  if (tempHome !== '') fs.rmSync(tempHome, { recursive: true, force: true })
})

/** 按 items[].name 取一条（缺了就返回 undefined，断言里会报清楚）。 */
function itemOf(result, name) {
  return result.items.find((entry) => entry.name === name)
}

test('正常：数据目录可写，项目清单尚未创建也算过，探针文件被清干净', async () => {
  const config = resolveConfig(undefined, [])
  assert.equal(config.dataDir, path.join(tempHome, 'dsh-archify-projects'))

  const result = await archifySelfCheck(config).check()
  assert.equal(result.ok, true)

  const dataDir = itemOf(result, DATA_DIR_ITEM)
  assert.equal(dataDir.ok, true)
  assert.equal(dataDir.skipped, undefined)
  assert.match(dataDir.detail, /可写/)
  assert.ok(!dataDir.detail.includes(tempHome), 'detail 只写短标签，不写绝对路径')

  const ledger = itemOf(result, LEDGER_ITEM)
  assert.equal(ledger.ok, true)
  assert.match(ledger.detail, /尚未创建/)

  const leftovers = fs
    .readdirSync(config.dataDir)
    .filter((name) => name.startsWith(PROBE_PREFIX))
  assert.deepEqual(leftovers, [], '探针文件必须在同一次 try/finally 里删掉')
})

test('正常：已有合法项目台账时判可读', async () => {
  const config = resolveConfig({ dataDir: path.join(tempHome, 'case-valid') }, [])
  fs.mkdirSync(config.dataDir, { recursive: true })
  fs.writeFileSync(
    ledgerPath(config),
    JSON.stringify({ version: 1, updatedAt: new Date().toISOString(), projects: [] }),
  )

  const result = await archifySelfCheck(config).check()
  assert.equal(result.ok, true)
  const ledger = itemOf(result, LEDGER_ITEM)
  assert.equal(ledger.ok, true)
  assert.match(ledger.detail, /可读/)
  assert.ok(ledger.detail.endsWith('（projects.json）'), 'detail 用文件名短标签')
})

test('异常：台账是坏 JSON → ok:false 且 detail 说明原因（数据目录仍可写）', async () => {
  const config = resolveConfig({ dataDir: path.join(tempHome, 'case-corrupt') }, [])
  fs.mkdirSync(config.dataDir, { recursive: true })
  fs.writeFileSync(ledgerPath(config), '{ this is not json')

  const result = await archifySelfCheck(config).check()
  assert.equal(result.ok, false, '有失败条目时整体不通过')

  assert.equal(itemOf(result, DATA_DIR_ITEM).ok, true, '目录本身没问题，不该跟着失败')
  const ledger = itemOf(result, LEDGER_ITEM)
  assert.equal(ledger.ok, false)
  assert.match(ledger.detail, /不可读/)
  assert.match(ledger.detail, /JSON/)
  assert.ok(!ledger.detail.includes(tempHome), '失败原因里的绝对路径换成短标签')
})

test('异常：数据目录位置被文件占了 → ok:false 且 detail 说明原因', async () => {
  const blocked = path.join(tempHome, 'blocked-data-dir')
  fs.writeFileSync(blocked, 'not a directory')
  const config = resolveConfig({ dataDir: blocked }, [])

  const result = await archifySelfCheck(config).check()
  assert.equal(result.ok, false)

  const dataDir = itemOf(result, DATA_DIR_ITEM)
  assert.equal(dataDir.ok, false)
  assert.match(dataDir.detail, /不可写/)
  assert.match(dataDir.detail, /blocked-data-dir/, '短标签给人看，不是整条绝对路径')

  const ledger = itemOf(result, LEDGER_ITEM)
  assert.equal(ledger.ok, false, '目录读不了时台账也读不到')
  assert.match(ledger.detail, /不可读/)
})

test('skipped：配置里没有可用数据目录时两条都跳过（不算失败、也不抛）', async () => {
  for (const dataDir of ['', '   ', 42, null]) {
    const config = { ...resolveConfig(undefined, []), dataDir }
    const result = await archifySelfCheck(config).check()
    assert.equal(result.ok, true, '全 skipped 算通过')
    assert.equal(result.items.length, 2)
    for (const entry of result.items) {
      assert.equal(entry.skipped, true, `${String(dataDir)} → 应跳过`)
      assert.match(entry.detail, /^skipped：/)
    }
  }
})

test('假 harness 登记：captured.id === archify，check() 形状合法', async () => {
  const captured = { current: undefined, disposed: false }
  const ctx = {
    get(name) {
      if (name !== 'harness') return undefined
      return {
        registerSelfCheck(contributor) {
          captured.current = contributor
          return () => {
            captured.disposed = true
          }
        },
      }
    },
    inject() {
      return () => {}
    },
  }

  const dispose = registerHarnessSelfCheck(ctx, archifySelfCheck(resolveConfig(undefined, [])))
  assert.equal(typeof dispose, 'function', '登记返回注销函数')
  assert.equal(captured.current.id, SELF_CHECK_ID)
  assert.equal(captured.current.id, 'archify')
  assert.equal(captured.current.name, SELF_CHECK_NAME)
  assert.equal(captured.current.name, 'Archify')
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

  dispose()
  assert.equal(captured.disposed, true, '注销函数透传到 harness.registerSelfCheck')
})

test('没有 harness 服务的 ctx：静默跳过，不抛错', () => {
  const contributor = archifySelfCheck(resolveConfig(undefined, []))
  const throwingGet = {
    get() {
      throw new Error('harness service missing')
    },
  }
  const throwingInject = {
    inject() {
      throw new Error('harness service missing')
    },
  }

  for (const ctx of [undefined, {}, throwingGet, throwingInject]) {
    const dispose = registerHarnessSelfCheck(ctx, contributor)
    assert.equal(typeof dispose, 'function')
    dispose()
  }
})

test('宿主行接线：apply 里把 archify 自检登记进根行 kernel（effect 标签固定）', () => {
  const source = fs.readFileSync(path.join(moduleDir, 'src', 'host', 'index.ts'), 'utf8')
  assert.match(source, /archifySelfCheck\(config\)/)
  assert.match(source, /registerHarnessSelfCheck\(ctx, selfCheck\)/)
  assert.match(source, /ctx\.effect\(registerSelfCheck, 'harness-archify: self-check'\)/)
  assert.match(source, /registerSelfCheck\(\)/, '没有 effect 的宿主直接登记')
})
