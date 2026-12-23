#!/usr/bin/env node
// SH3 数据兼容实测：旧格式 left-panel.json 与两个浏览器存储键的旧值，新实现读出来一致；
// 再改一次写回，旧读法仍能读。
//
// 旧实现直接 import 旧包（packages/dsh-leftpanel/index.js，只读），新实现 import 模块源码
// （modules/shell/src/host/leftpanel-state.ts 与 src/client/leftpanel/{mirror,state}.ts）。
// 全程只在 /tmp 下的临时目录里写，不碰 ~/.dsh 与隔离 DSH 目录。
//
//   node docs/plan/worklog/sh3/data-compat.mjs
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import * as oldHost from '../../../../packages/dsh-leftpanel/index.js'
import { createLeftpanelStore, normalizeDocument } from '../../../../modules/shell/src/host/leftpanel-state.ts'
import { readCollectionMirror, readHiddenMirror, writeCollectionMirror, writeHiddenMirror } from '../../../../modules/shell/src/client/leftpanel/mirror.ts'
import { normalizeCollection, normalizeIds } from '../../../../modules/shell/src/client/leftpanel/state.ts'

const results = []
function pass(name, detail) {
  results.push({ name, detail })
  console.log(`PASS ${name}${detail === undefined ? '' : ` — ${detail}`}`)
}

const dir = await mkdtemp(join(tmpdir(), 'sh3-compat-'))
try {
  // ── 1. 旧包写出来的文档 ────────────────────────────────────────────────
  const oldStore = oldHost.createStateStore({ homeDir: dir, logger: { warn: () => {} } })
  const legacyDoc = await oldStore.write(['plugins', 'cockpit'], { enabled: false, selectedId: 'cockpit' })
  const legacyRaw = await readFile(join(dir, 'left-panel.json'), 'utf8')
  assert.deepEqual(legacyDoc, { version: 1, hidden: ['cockpit', 'plugins'], collection: { enabled: false, selectedId: 'cockpit' } })
  pass('旧包写入旧格式文档', legacyRaw.replace(/\n/g, '\\n'))

  // ── 2. 新实现读旧文档 ──────────────────────────────────────────────────
  const newStore = createLeftpanelStore({ homeDir: dir, logger: { warn: () => {} } })
  const readByNew = await newStore.read()
  assert.deepEqual(readByNew, legacyDoc, '新实现读旧文档，逐字段一致')
  assert.deepEqual(normalizeDocument(JSON.parse(legacyRaw)), legacyDoc)
  pass('新实现读旧文档一致', JSON.stringify(readByNew))

  // ── 3. 新实现改一次写回，旧读法仍能读 ──────────────────────────────────
  const patched = await newStore.patch({ hidden: ['plugins'] })
  assert.deepEqual(patched, { version: 1, hidden: ['plugins'], collection: { enabled: false, selectedId: 'cockpit' } })
  const oldReadBack = await oldHost.createStateStore({ homeDir: dir, logger: { warn: () => {} } }).read()
  assert.deepEqual(oldReadBack, patched, '新实现写回的文档，旧包读出来一致')
  const rawAfter = await readFile(join(dir, 'left-panel.json'), 'utf8')
  assert.equal(rawAfter, `${JSON.stringify(patched, null, 2)}\n`, '写回格式与旧包逐字节同形')
  pass('新实现写回、旧包仍能读', rawAfter.replace(/\n/g, '\\n'))

  // ── 4. 更老的文件（没有 collection 键）──────────────────────────────────
  const dir2 = await mkdtemp(join(tmpdir(), 'sh3-compat-old-'))
  try {
    const { writeFile } = await import('node:fs/promises')
    await writeFile(join(dir2, 'left-panel.json'), JSON.stringify({ version: 1, hidden: ['plugins'] }), 'utf8')
    const oldReader = await oldHost.createStateStore({ homeDir: dir2, logger: { warn: () => {} } }).read()
    const newReader = await createLeftpanelStore({ homeDir: dir2, logger: { warn: () => {} } }).read()
    assert.deepEqual(newReader, oldReader, '没有 collection 键的老文件：新旧读法一致（都读成默认开）')
    assert.deepEqual(newReader.collection, { enabled: true, selectedId: null })
    pass('更老的文件（无 collection 键）新旧读法一致')
  } finally {
    await rm(dir2, { recursive: true, force: true })
  }

  // ── 5. 两个浏览器存储键：旧值 → 新读法；新写 → 旧读法 ──────────────────
  const legacyMirrorHidden = JSON.stringify(['plugins', 'cockpit'])
  const legacyMirrorCollection = JSON.stringify({ enabled: false, selectedId: 'cockpit' })
  const store = new Map([
    ['dsh-leftpanel:hidden', legacyMirrorHidden],
    ['dsh-leftpanel:collection', legacyMirrorCollection],
  ])
  const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) }

  assert.deepEqual(readHiddenMirror(storage), ['cockpit', 'plugins'])
  assert.deepEqual(readCollectionMirror(storage), { enabled: false, selectedId: 'cockpit' })
  pass('旧存储键的旧值，新读法一致', `${store.get('dsh-leftpanel:hidden')} / ${store.get('dsh-leftpanel:collection')}`)

  writeHiddenMirror(storage, ['plugins', 'plugins', 'cockpit'])
  writeCollectionMirror(storage, { enabled: true, selectedId: 'cockpit' })
  assert.equal(store.get('dsh-leftpanel:hidden'), JSON.stringify(['cockpit', 'plugins']))
  assert.equal(store.get('dsh-leftpanel:collection'), JSON.stringify({ enabled: true, selectedId: 'cockpit' }))
  // 旧读法：JSON.parse + 同样的归一化（旧 client.js 的 normalizeIds / normalizeCollection 规则）。
  assert.deepEqual(normalizeIds(JSON.parse(store.get('dsh-leftpanel:hidden'))), ['cockpit', 'plugins'])
  assert.deepEqual(normalizeCollection(JSON.parse(store.get('dsh-leftpanel:collection'))), { enabled: true, selectedId: 'cockpit' })
  pass('新写回的存储键，旧读法（JSON.parse + 同规则归一化）仍能读')
} finally {
  await rm(dir, { recursive: true, force: true })
}

console.log(`\n${results.length} checks passed`)
