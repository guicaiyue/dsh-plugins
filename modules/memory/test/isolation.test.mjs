// Data-directory isolation: every test path must stay inside os.tmpdir(), never the real
// ~/.dsh or ~/.horon. `isolateHome` overrides HOME/DSH_HOME before the plugin modules load, so a
// config that omits `dataDir` still lands in the temp tree and this suite can prove it.
import assert from 'node:assert'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import {
  cleanupTempDirs,
  findPython,
  isolateHome,
  makePlugin,
  makeRuntimeSource,
  tempDir,
} from './support.mjs'

const REAL_HOME = os.homedir()
const REAL_DSH_HOME = process.env.DSH_HOME ?? path.join(REAL_HOME, '.dsh')
const env = await isolateHome()
const python = findPython()
assert.ok(python, 'python is required for the local runtime fixture')
const source = await makeRuntimeSource()

after(async () => {
  await cleanupTempDirs()
})

test('HOME and DSH_HOME point at a temp directory', () => {
  assert.equal(os.homedir(), env.home, 'os.homedir() follows the isolated HOME')
  assert.equal(process.env.DSH_HOME, env.dshHome, 'DSH_HOME is an explicit temp path')
  assert.ok(env.home.startsWith(os.tmpdir()), 'temp HOME lives under os.tmpdir()')
  assert.ok(env.dshHome.startsWith(os.tmpdir()), 'temp DSH_HOME lives under os.tmpdir()')
  assert.notEqual(env.home, REAL_HOME, 'temp HOME is not the operator home')
  assert.notEqual(env.dshHome, REAL_DSH_HOME, 'temp DSH_HOME is not the real ~/.dsh')
  assert.ok(!env.dshHome.startsWith(REAL_DSH_HOME), 'temp DSH_HOME is not nested in the real ~/.dsh')
})

test('default data dir and default root derive from the isolated home', async () => {
  const paths = await import('../src/host/paths.ts')
  const harness = await import('../src/host/harness.ts')
  assert.equal(paths.defaultDataDir(), path.join(env.home, '.horon'))
  assert.equal(paths.resolveDataDir({}), path.join(env.home, '.horon'))
  assert.equal(paths.resolveDataDir({ dataDir: '~/custom' }), path.join(env.home, 'custom'))
  assert.equal(harness.defaultRoot(), path.join(env.home, 'horon'))
  assert.notEqual(paths.defaultDataDir(), path.join(REAL_HOME, '.horon'))
  assert.notEqual(harness.defaultRoot(), path.join(REAL_HOME, 'horon'))
})

test('a plugin without dataDir writes only under the temp home', async () => {
  const expected = path.join(env.home, '.horon')
  const plugin = await makePlugin({
    source,
    python,
    hooks: false,
    project: false,
    skills: false,
  })
  assert.equal(plugin.local.dataDir, expected, 'default dataDir falls back to the temp home')
  assert.equal(plugin.local.dbFile, path.join(expected, 'horon.db'))
  assert.equal(plugin.local.envFile, path.join(expected, '.env'))
  assert.ok(fs.existsSync(path.join(expected, '.env')), 'runtime env file is created inside the temp home')
  assert.ok(fs.existsSync(path.join(expected, 'tag_plugins', '记忆入库.py')), 'tag plugin is seeded inside the temp home')
  // Assert on the resolved paths only: whether the operator's real ~/.horon already contains a
  // database (or anything else) is host state and must not decide this test.
  assert.ok(plugin.local.dbFile.startsWith(`${expected}${path.sep}`), 'the database path is inside the temp home')
  assert.ok(plugin.local.envFile.startsWith(`${expected}${path.sep}`), 'the env path is inside the temp home')
  assert.notEqual(plugin.local.dbFile, path.join(REAL_HOME, '.horon', 'horon.db'))
  assert.ok(!plugin.local.dbFile.startsWith(`${REAL_HOME}${path.sep}`), 'the database path is not under the real HOME')
  assert.ok(!plugin.local.envFile.startsWith(`${REAL_HOME}${path.sep}`), 'the env path is not under the real HOME')
})

test('temp directories are created under os.tmpdir()', async () => {
  const dir = await tempDir('dsh-horon-probe-')
  assert.ok(path.resolve(dir).startsWith(os.tmpdir()), 'tempDir stays under os.tmpdir()')
})
