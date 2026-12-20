/**
 * @dsh-mobile/devtools 抽包后的入口守卫：
 * 包内路径与根 scripts/lib 兼容层都指向同一实现，且 repo-root 仍能从包目录定位仓库根。
 */
import path from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'
import { repoPaths as pkgRepoPaths, findRepoRoot as pkgFindRepoRoot } from '../src/repo-root.mjs'
import { nextVersion as pkgNextVersion, ROOT as PKG_ROOT } from '../src/version-bump.mjs'
// 这两行刻意按相对路径导入宿主包里的兼容层（`packages/dsh-mobile-plugin/scripts/lib/`）：
// 本测试就是「兼容层仍指向包内实现」的守卫，走包名解析反而证明不了 shim 还在。
/* eslint-disable @nx/enforce-module-boundaries -- 兼容层守卫测试 */
import { repoPaths as shimRepoPaths, findRepoRoot as shimFindRepoRoot } from '../../dsh-mobile-plugin/scripts/lib/repo-root.mjs'
import { nextVersion as shimNextVersion, ROOT as SHIM_ROOT } from '../../dsh-mobile-plugin/scripts/lib/version-bump.mjs'

test('包入口与 scripts/lib 兼容层导出同一实现', () => {
  assert.equal(pkgFindRepoRoot, shimFindRepoRoot)
  assert.equal(pkgRepoPaths, shimRepoPaths)
  assert.equal(pkgNextVersion, shimNextVersion)
  assert.equal(PKG_ROOT, SHIM_ROOT)
})

test('从 packages/devtools/src 仍能向上找到仓库根与关键目录（双根）', () => {
  const paths = pkgRepoPaths()
  // 合进 monorepo 之后两个根不再重合：仓库根是 dsh-plugins，插件包在 packages/ 下。
  // 这条比原来的「root 以 dsh-mobile-plugin 结尾且等于 pluginRoot」更强：它把两者的
  // **区别**也钉住了（同名时旧断言会在错误布局上也绿）。
  assert.ok(paths.root.endsWith('dsh-plugins'), `root=${paths.root}`)
  assert.ok(paths.pluginRoot.endsWith('/packages/dsh-mobile-plugin'), `pluginRoot=${paths.pluginRoot}`)
  assert.notEqual(paths.root, paths.pluginRoot, '两个根必须不同才是 monorepo 布局')
  assert.equal(path.dirname(paths.pluginRoot), path.join(paths.root, 'packages'))
  assert.ok(paths.appRoot.endsWith('/apps/mobile'), `appRoot=${paths.appRoot}`)
  assert.ok(paths.panelRoot.endsWith('/apps/panel'), `panelRoot=${paths.panelRoot}`)
})

test('版本抬升沿用同一实现', () => {
  assert.equal(pkgNextVersion('0.5.197', 'patch'), '0.5.198')
})
