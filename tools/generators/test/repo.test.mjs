// 生成器自测：读仓库现状（模块清单、名字查重、workspace 模式）——在临时目录里造夹具，不碰真实 modules/。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { collectUsage, hasModulesWorkspacePattern, listModuleIds, nextPageOrder, readModuleManifest } from '../lib/repo.mjs'

function fixtureRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'k8-generators-repo-'))
  const write = (id, manifest) => {
    const dir = path.join(root, 'modules', id)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'module.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  }
  write('alpha', {
    id: 'alpha',
    name: 'Alpha',
    hostRows: [{ subpath: 'alpha', id: 'harness-alpha' }],
    pages: [{ key: 'harness-alpha', label: 'Alpha', order: 10, component: 'src/client/AlphaPage.tsx', export: 'AlphaPage' }],
  })
  write('beta', {
    id: 'beta',
    name: 'Beta',
    hostRows: [{ subpath: 'beta', id: 'harness-beta' }],
    pages: [
      { key: 'harness-beta', label: 'Beta', order: 7, component: 'src/client/BetaPage.tsx', export: 'BetaPage' },
      { key: 'harness-beta-graph', label: 'Beta Graph', order: 30, component: 'src/client/BetaGraphPanel.tsx', export: 'BetaGraphPanel' },
    ],
  })
  return root
}

test('listModuleIds 只认有 module.json 的目录（按名字排序）', () => {
  const root = fixtureRoot()
  fs.mkdirSync(path.join(root, 'modules', 'no-manifest'), { recursive: true })
  assert.deepEqual(listModuleIds(root), ['alpha', 'beta'])
  assert.equal(readModuleManifest('alpha', root).name, 'Alpha')
  assert.equal(readModuleManifest('missing', root), null)
  fs.rmSync(root, { recursive: true, force: true })
})

test('collectUsage 收集行 id / subpath / 页面 key / 组件基名 / 最大 order', () => {
  const root = fixtureRoot()
  const usage = collectUsage({ root })
  assert.deepEqual([...usage.rowIds].sort(), ['harness-alpha', 'harness-beta'])
  assert.deepEqual([...usage.subpaths].sort(), ['alpha', 'beta'])
  assert.deepEqual([...usage.pageKeys].sort(), ['harness-alpha', 'harness-beta', 'harness-beta-graph'])
  assert.deepEqual([...usage.componentBases].sort(), ['AlphaPage', 'BetaGraphPanel', 'BetaPage'])
  assert.equal(usage.maxOrder, 30)
  assert.equal(nextPageOrder(root), 31)
  fs.rmSync(root, { recursive: true, force: true })
})

test('collectUsage 可以排除某个模块（给 add-page 用）', () => {
  const root = fixtureRoot()
  const usage = collectUsage({ root, exceptModuleId: 'beta' })
  assert.deepEqual([...usage.pageKeys], ['harness-alpha'])
  assert.equal(usage.maxOrder, 10)
  fs.rmSync(root, { recursive: true, force: true })
})

test('hasModulesWorkspacePattern 只认 `- modules/*` 这一行', () => {
  assert.equal(hasModulesWorkspacePattern('packages:\n  - packages/*\n  - modules/*\n'), true)
  assert.equal(hasModulesWorkspacePattern('packages:\n  - packages/*\n'), false)
  assert.equal(hasModulesWorkspacePattern('packages:\n  - modules/**/*\n'), false)
})
