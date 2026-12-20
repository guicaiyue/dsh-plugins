/**
 * @dsh-mobile/devtools 抽包后的入口守卫：
 * 包内路径与根 scripts/lib 兼容层都指向同一实现，且 repo-root 仍能从包目录定位仓库根。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { repoPaths as pkgRepoPaths, findRepoRoot as pkgFindRepoRoot } from '../src/repo-root.mjs'
import { nextVersion as pkgNextVersion, ROOT as PKG_ROOT } from '../src/version-bump.mjs'
import { repoPaths as shimRepoPaths, findRepoRoot as shimFindRepoRoot } from '../../../scripts/lib/repo-root.mjs'
import { nextVersion as shimNextVersion, ROOT as SHIM_ROOT } from '../../../scripts/lib/version-bump.mjs'

test('包入口与 scripts/lib 兼容层导出同一实现', () => {
  assert.equal(pkgFindRepoRoot, shimFindRepoRoot)
  assert.equal(pkgRepoPaths, shimRepoPaths)
  assert.equal(pkgNextVersion, shimNextVersion)
  assert.equal(PKG_ROOT, SHIM_ROOT)
})

test('从 packages/devtools/src 仍能向上找到仓库根与关键目录', () => {
  const paths = pkgRepoPaths()
  assert.ok(paths.root.endsWith('dsh-mobile-plugin'), `root=${paths.root}`)
  assert.equal(paths.pluginRoot, paths.root)
  assert.ok(paths.appRoot.endsWith('/apps/mobile'), `appRoot=${paths.appRoot}`)
  assert.ok(paths.panelRoot.endsWith('/apps/panel'), `panelRoot=${paths.panelRoot}`)
})

test('版本抬升沿用同一实现', () => {
  assert.equal(pkgNextVersion('0.5.197', 'patch'), '0.5.198')
})
