import assert from 'node:assert/strict'
import test from 'node:test'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  DEFAULT_PACKAGE_DATA_DIR,
  resolveDshHome,
  resolveModuleDataDir,
  resolvePackageDataDir,
} from '../src/data-dir.ts'

void test('DSH_HOME 设了就用它（不碰真实目录）', () => {
  const home = '/home/tester'
  assert.equal(resolveDshHome({ env: { DSH_HOME: '/tmp/k4-dsh-home' }, home }), '/tmp/k4-dsh-home')
  assert.equal(
    resolvePackageDataDir({ env: { DSH_HOME: '/tmp/k4-dsh-home' }, home }),
    join('/tmp/k4-dsh-home', DEFAULT_PACKAGE_DATA_DIR),
  )
  assert.equal(
    resolveModuleDataDir('cockpit', { env: { DSH_HOME: '/tmp/k4-dsh-home' }, home }),
    join('/tmp/k4-dsh-home', DEFAULT_PACKAGE_DATA_DIR, 'modules', 'cockpit'),
  )
})

void test('DSH_HOME 为空字符串 / 空白 / 未设置 → 回落 ~/.dsh', () => {
  const home = '/home/tester'
  for (const env of [{ DSH_HOME: '' }, { DSH_HOME: '   ' }, {}, { DSH_HOME: undefined }]) {
    assert.equal(resolveDshHome({ env, home }), join(home, '.dsh'))
    assert.equal(resolvePackageDataDir({ env, home }), join(home, '.dsh', DEFAULT_PACKAGE_DATA_DIR))
  }
})

void test('不硬编码 ~/.dsh：home 取 os.homedir()', () => {
  assert.equal(resolveDshHome({ env: {} }), join(homedir(), '.dsh'))
})

void test('DSH_HOME 的 ~ 展开到 home', () => {
  const home = '/home/tester'
  assert.equal(resolveDshHome({ env: { DSH_HOME: '~/custom-home' }, home }), join(home, 'custom-home'))
  assert.equal(resolveDshHome({ env: { DSH_HOME: '~' }, home }), home)
})

void test('packageDir 可覆盖；非法 packageDir / moduleId 拒绝（防越界）', () => {
  const options = { env: { DSH_HOME: '/tmp/k4-dsh-home' }, home: '/home/tester' }
  assert.equal(resolvePackageDataDir({ ...options, packageDir: 'custom-data' }), '/tmp/k4-dsh-home/custom-data')
  assert.equal(
    resolveModuleDataDir('dsh-horon', options),
    '/tmp/k4-dsh-home/dsh-harness/modules/dsh-horon',
  )
  for (const bad of ['../evil', 'a/b', '..', '.', '', '   ', '/abs', 'a\\b']) {
    assert.throws(() => resolveModuleDataDir(bad, options), /moduleId|non-empty/, `moduleId ${JSON.stringify(bad)}`)
  }
  for (const bad of ['../pkg', 'a/b', '..', '']) {
    assert.throws(() => resolvePackageDataDir({ ...options, packageDir: bad }), /packageDir/, `packageDir ${JSON.stringify(bad)}`)
  }
})
