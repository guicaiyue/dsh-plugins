import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { restartPolicy } from '../../release/lib/restart-policy.mjs'
import { clientStamp, publishClient } from '../../release/lib/client-stamp.mjs'

const manifest = {
  name: 'dsh-harness', version: '0.1.12',
  exports: { '.': './lib/index.js', './client': './dist/client.js', './shell': './lib/modules/shell/shell.js' },
  dsh: { bundle: { patch: './cordis.patch.yml' } },
}
const asset = 'lib/modules/memory/assets/tag_plugins/记忆入库.py'
const baseline = {
  'package.json': JSON.stringify(manifest),
  'cordis.patch.yml': '- insert: []',
  'README.md': 'old',
  'lib/index.js': 'export default {}',
  'lib/modules/shell/shell.js': 'export default {}',
  'lib/chunks/shared.js': 'shared',
  [asset]: Buffer.from([0, 255, 11]),
  'dist/client.js': 'entry',
  'dist/client.Old.js': 'chunk',
  'dist/client.js.map': 'map',
}

function fixture(t, changes = {}, installed = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'restart-policy-'))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  const old = path.join(tmp, 'installed')
  const stage = path.join(tmp, 'package')
  const tgz = path.join(tmp, 'new.tgz')
  for (const [dir, overrides] of [[old, installed], [stage, changes]]) {
    for (const [name, data] of Object.entries({ ...baseline, ...overrides })) {
      if (data === null) continue
      const file = path.join(dir, name)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, data)
    }
  }
  const pack = (...extra) => execFileSync('tar', ['-czf', tgz, '-C', tmp, 'package', ...extra])
  pack()
  return { old, stage, tgz, pack }
}

test('相同内容、单改版本、纯浏览器入口/页面块/sourcemap 和 README 均跳过重启，支持 pnpm 包根软链', (t) => {
  for (const changes of [
    {},
    { 'package.json': JSON.stringify({ ...manifest, version: '0.1.13' }, null, 2) },
    {
      'package.json': JSON.stringify({ ...manifest, version: '0.1.13' }),
      'dist/client.js': 'updated', 'dist/client.js.map': 'new map', 'dist/client.Old.js': null,
      'dist/client.preset-label.js': 'new', 'dist/client.preset-label.js.map': 'chunk map', 'README.md': null,
    },
  ]) {
    const { old, tgz } = fixture(t, changes)
    fs.symlinkSync(old, `${old}-link`)
    const decision = restartPolicy(`${old}-link`, tgz)
    assert.equal(decision.restart, false, decision.reason)
    assert.ok(decision.reason)
  }
})

test('仅分块变化时更新入口 revision，不原地改动 pnpm 硬链接', (t) => {
  const { old, tgz } = fixture(t, { 'dist/client.Old.js': 'new body' })
  const policy = restartPolicy(old, tgz)
  assert.equal(policy.clientChanged, true)
  assert.equal(policy.restart, false)
  const store = `${old}-store`
  const entry = path.join(old, 'dist/client.js')
  fs.linkSync(entry, store)
  fs.utimesSync(entry, 1234, 1234)
  const before = clientStamp(old)
  publishClient(old, before)
  assert.notEqual(clientStamp(old).revision, before.revision)
  assert.notEqual(fs.statSync(store).ino, fs.statSync(entry).ino)
  assert.equal(fs.statSync(store).mtimeMs, 1234000)
  assert.equal(fs.readFileSync(entry, 'utf8'), 'entry')
})

test('入口、宿主块、模块资产、补丁和未知文件的新增、变化、移除都要求重启并指出文件', (t) => {
  for (const [name, data] of [
    ['lib/index.js', 'different'], ['lib/chunks/shared.js', null], ['lib/chunks/new.js', 'new'],
    ['lib/modules/shell/shell.js', null], [asset, Buffer.from([0, 254, 11])],
    ['lib/modules/shell/assets/README.md', 'docs'], ['cordis.patch.yml', 'new patch'],
    ['other.json', 'unknown'], ['dist/host.js', 'unknown'], ['dist/client.sh', 'unknown'],
  ]) {
    const { old, tgz } = fixture(t, { [name]: data, 'dist/client.js': 'updated' })
    const decision = restartPolicy(old, tgz)
    assert.equal(decision.restart, true, name)
    assert.ok(decision.reason.includes(name), decision.reason)
  }
})

test('清单仅忽略顶层版本；配置、依赖、嵌套版本及无效清单都要求重启', (t) => {
  for (const config of [
    { dsh: { ...manifest.dsh, client: { immediately: false } } },
    { dependencies: { pkg: '1' } }, { custom: { version: '1' } }, { name: 'unexpected' }, { version: null },
  ]) {
    const { old, tgz } = fixture(t, { 'package.json': JSON.stringify({ ...manifest, ...config }) })
    assert.equal(restartPolicy(old, tgz).restart, true)
  }
  const { old, tgz } = fixture(t, {}, { 'package.json': '{' })
  assert.equal(restartPolicy(old, tgz).restart, true)
})

test('缺旧安装、缺关键文件或清单声明的宿主入口、坏包，均保守重启', (t) => {
  for (const name of ['lib/index.js', 'lib/modules/shell/shell.js', 'cordis.patch.yml', 'package.json']) {
    const missing = { [name]: null }
    const { old, tgz } = fixture(t, missing, missing)
    assert.equal(restartPolicy(old, tgz).restart, true, name)
  }
  const { old, tgz } = fixture(t, {}, { [asset]: null })
  assert.equal(restartPolicy(old, tgz).restart, true)
  assert.equal(restartPolicy(`${old}-missing`, tgz).restart, true)
  fs.writeFileSync(tgz, 'not a gzip file')
  assert.equal(restartPolicy(old, tgz).restart, true)
})

test('拒绝重复条目、包内软链和指向包外的路径，即使文件名像前端产物', (t) => {
  const { old, stage, tgz, pack } = fixture(t)
  pack('package/dist/client.js')
  assert.equal(restartPolicy(old, tgz).restart, true)
  pack('--transform=s|^package/dist/client.js$|package/../dist/client.js|')
  assert.equal(restartPolicy(old, tgz).restart, true)
  fs.symlinkSync('client.js', path.join(stage, 'dist/client.Link.js'))
  pack()
  assert.equal(restartPolicy(old, tgz).restart, true)
  const clean = fixture(t)
  fs.symlinkSync('client.js', path.join(clean.old, 'dist/client.Link.js'))
  assert.equal(restartPolicy(clean.old, clean.tgz).restart, true)
})
