#!/usr/bin/env node
// 检查子代理自己的数据兼容探测（不复用开发那四段）：
//   1. 三份自造的旧数据（无 collection 键 / collection 缺 selectedId / hidden 含空串、重复、超长、空白、非字符串）
//      让旧包（packages/dsh-leftpanel/index.js，只读）与新实现（modules/shell/src/host/leftpanel-state.ts）
//      各读一次，逐字段对比；
//   2. 新实现写回后，旧包读一次，确认旧读法不吃亏；
//   3. 两个浏览器存储键：把同样的旧值同时塞给旧包 client.js（node:vm 跑真 bundle）与新实现
//      （mountLeftpanel 的挂载 + 快照），比对两边归一化后的 hidden/collection。
//
// 只在 mkdtemp(tmpdir()) 下写文件；不碰 ~/.dsh。用法：
//   node docs/plan/checks/sh3/check/probes/data-compat-probe.mjs
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const WORKTREE = process.env.SH3_WORKTREE ?? resolve(HERE, '../../../../../..')

const oldHost = await import(pathToFileURL(join(WORKTREE, 'packages/dsh-leftpanel/index.js')).href)
const newHost = await import(pathToFileURL(join(WORKTREE, 'modules/shell/src/host/leftpanel-state.ts')).href)
const oldBrowser = await import(pathToFileURL(join(WORKTREE, 'packages/dsh-leftpanel/test/helpers/browser.mjs')).href)
const newBrowser = await import(pathToFileURL(join(WORKTREE, 'modules/shell/test/helpers/leftpanel-dom.mjs')).href)
const newClient = await import(pathToFileURL(join(WORKTREE, 'modules/shell/src/client/leftpanel/index.ts')).href)

let pass = 0
let fail = 0
const check = (name, fn) => {
  try {
    fn()
    pass += 1
    console.log(`PASS ${name}`)
  } catch (error) {
    fail += 1
    console.log(`FAIL ${name}\n     ${error instanceof Error ? error.message : String(error)}`)
  }
}
async function checkAsync(name, fn) {
  try {
    await fn()
    pass += 1
    console.log(`PASS ${name}`)
  } catch (error) {
    fail += 1
    console.log(`FAIL ${name}\n     ${error instanceof Error ? error.message : String(error)}`)
  }
}

const logger = { warn: () => {} }
const read = async (homeDir) => {
  const legacy = await oldHost.createStateStore({ homeDir, logger }).read()
  const fresh = await newHost.createLeftpanelStore({ homeDir, logger }).read()
  return { legacy, fresh }
}

// ── 自己造的三份「旧数据」 ────────────────────────────────────────────────
const long = 'x'.repeat(121)
const LEGACY = [
  {
    name: 'A 无 collection 键（更老的文件）',
    raw: JSON.stringify({ version: 1, hidden: ['b', 'a'] }),
    expect: { version: 1, hidden: ['a', 'b'], collection: { enabled: true, selectedId: null } },
  },
  {
    name: 'B collection 缺 selectedId',
    raw: JSON.stringify({ version: 1, hidden: ['a'], collection: { enabled: false } }),
    expect: { version: 1, hidden: ['a'], collection: { enabled: false, selectedId: null } },
  },
  {
    name: 'C hidden 含空串/重复/超长/空白/非字符串',
    raw: JSON.stringify({
      version: 3,
      hidden: ['', ' a ', 'a', long, 'has space', 'b', 42, null, {}],
      collection: { enabled: 'yes', selectedId: '  cockpit  ', extra: 1 },
      extra: 'drop',
    }),
    expect: { version: 1, hidden: ['a', 'b'], collection: { enabled: false, selectedId: 'cockpit' } },
  },
]

const dir = await mkdtemp(join(tmpdir(), 'chk-sh3-compat-'))
try {
  for (const item of LEGACY) {
    await writeFile(join(dir, 'left-panel.json'), item.raw, 'utf8')
    await checkAsync(`[doc] ${item.name}：新旧读法一致，且等于预期`, async () => {
      const { legacy, fresh } = await read(dir)
      assert.deepEqual(fresh, legacy, `新=${JSON.stringify(fresh)} 旧=${JSON.stringify(legacy)}`)
      assert.deepEqual(fresh, item.expect, `新=${JSON.stringify(fresh)} 预期=${JSON.stringify(item.expect)}`)
      console.log(`     旧=${JSON.stringify(legacy)}\n     新=${JSON.stringify(fresh)}`)
    })

    await checkAsync(`[doc] ${item.name}：新实现写回后旧包仍能读`, async () => {
      const fresh = await newHost.createLeftpanelStore({ homeDir: dir, logger }).read()
      const patched = await newHost.createLeftpanelStore({ homeDir: dir, logger }).patch({ hidden: ['plugins'] })
      const legacy = await oldHost.createStateStore({ homeDir: dir, logger }).read()
      assert.deepEqual(legacy, patched, `旧读=${JSON.stringify(legacy)} 新写=${JSON.stringify(patched)}`)
      const raw = await readFile(join(dir, 'left-panel.json'), 'utf8')
      assert.equal(raw, `${JSON.stringify(legacy, null, 2)}\n`, '旧包期望的字节形状：2 空格 + 末尾换行')
      assert.deepEqual(fresh.collection, patched.collection, '只写 hidden 时 collection 不能丢')
      console.log(`     新写=${JSON.stringify(patched)} → 旧读一致；字节=${JSON.stringify(raw)}`)
    })
  }

  // 浏览器存储键：同样的旧 raw 值同时给旧 bundle 与新实现，比归一化结果。
  const RAW_CASES = [
    { name: 'D 正常旧值', hidden: JSON.stringify(['plugins', 'cockpit']), collection: JSON.stringify({ enabled: false, selectedId: 'cockpit' }) },
    { name: 'E 脏值（空串/重复/超长/空白/非字符串/非对象）', hidden: JSON.stringify(['', ' a ', 'a', long, 'x y', 7, null, 'b']), collection: JSON.stringify({ enabled: 'true', selectedId: '  cockpit ' }) },
    { name: 'F 缺键 / 坏 JSON', hidden: '{not json', collection: 'null' },
  ]
  for (const item of RAW_CASES) {
    await checkAsync(`[localStorage] ${item.name}：旧 bundle 的快照与新挂载一致`, async () => {
      const entries = [{ id: 'plugins', label: 'Plugins', order: 0 }, { id: 'schedules', label: 'Schedules', order: 1 }]
      // 旧包：在 node:vm 里跑 client.js，只让它读镜像（宿主不响应 → 镜像就是初始值）。
      const oldRun = oldBrowser.runLeftpanel({
        entries,
        rows: ['Plugins', 'Schedules'],
        rawHidden: item.hidden,
        rawCollection: item.collection,
        fetchImpl: () => Promise.reject(new Error('no host')),
      })
      await oldRun.flush()
      const oldSnap = oldRun.snapshot()

      // 新实现：挂在同一份 raw 值上（宿主不响应 → 初始读镜像）。
      const newRun = newBrowser.createEnv({
        entries,
        rows: ['Plugins', 'Schedules'],
        rawHidden: item.hidden,
        rawCollection: item.collection,
        fetchImpl: () => Promise.reject(new Error('no host')),
      })
      try {
        await newRun.flush()
        const freshSnap = newRun.handle.view.getSnapshot()
        // 旧 bundle 跑在 node:vm 里，数组/对象的原型跨 realm，用 JSON 对比值。
        assert.equal(JSON.stringify(freshSnap.hidden), JSON.stringify(oldSnap.hidden), `hidden 新=${JSON.stringify(freshSnap.hidden)} 旧=${JSON.stringify(oldSnap.hidden)}`)
        assert.equal(JSON.stringify(freshSnap.collection), JSON.stringify(oldSnap.collection), `collection 新=${JSON.stringify(freshSnap.collection)} 旧=${JSON.stringify(oldSnap.collection)}`)
        console.log(`     旧=${JSON.stringify({ hidden: oldSnap.hidden, collection: oldSnap.collection })}`)
        console.log(`     新=${JSON.stringify({ hidden: freshSnap.hidden, collection: freshSnap.collection })}`)
      } finally {
        newRun.restore()
      }
    })
  }

  // 新实现的纯函数对拍旧包导出（逐值）。
  await checkAsync('[pure] normalizeHidden / normalizeCollection 逐值新旧一致', async () => {
    const values = [
      ['', null, {}, 42, 'nope'],
      [' a ', 'a', 'b', long, 'x y', 7, null, 'a'],
      ['cockpit', 'plugins'],
    ]
    for (const value of values) {
      assert.deepEqual(newHost.normalizeHidden(value), oldHost.normalizeHidden(value), `normalizeHidden(${JSON.stringify(value)})`)
    }
    const colls = [
      null,
      undefined,
      'nope',
      { enabled: true },
      { enabled: false },
      { enabled: 'true' },
      { enabled: 1 },
      { enabled: true, selectedId: '  cockpit  ' },
      { enabled: true, selectedId: long },
      { enabled: true, selectedId: 'a b' },
      { enabled: false, selectedId: 'plugins' },
    ]
    for (const value of colls) {
      assert.deepEqual(newHost.normalizeCollection(value), oldHost.normalizeCollection(value), `normalizeCollection(${JSON.stringify(value)})`)
    }
    console.log(`     normalizeHidden ${values.length} 组、normalizeCollection ${colls.length} 组逐值一致`)
  })
} finally {
  await rm(dir, { recursive: true, force: true })
}

// 顺带确认新模块导出的东西还在（入口提供 mountLeftpanel）。
check('[entry] 新模块仍导出 mountLeftpanel（SH4 收口点）', () => {
  assert.equal(typeof newClient.mountLeftpanel, 'function')
})

console.log(`\nSUMMARY pass=${pass} fail=${fail}`)
process.exitCode = fail === 0 ? 0 : 1
