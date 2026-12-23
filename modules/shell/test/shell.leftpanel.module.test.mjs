// modules/shell/test/shell.leftpanel.module.test.mjs —— 左侧面板这一行的清单 / 装配 / 边界契约。
// 管三件事：
//   1. 行、exports、cordis.patch.yml 与生成的模块表对得上（清单改了要重生成）；
//   2. 数据兼容与对外标识：路由、数据文件、两个浏览器存储键与旧包 / 契约守卫一致；
//   3. 文件边界：client 只按职责拆（单文件 ≤ 400 行）、不引 node 内置、不引旧插件包；
//      宿主不引浏览器层；旧包 SH5 已删（K10 的声明行改到 modules/shell，见下）。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const moduleDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rootDir = path.resolve(moduleDir, '../..')

const readText = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8')
const readJson = (rel) => JSON.parse(readText(rel))

const manifest = readJson('modules/shell/module.json')
const leftpanelRow = manifest.hostRows.find((row) => row.id === 'harness-leftpanel')

const CLIENT_DIR = path.join(moduleDir, 'src/client/leftpanel')
const clientFiles = fs
  .readdirSync(CLIENT_DIR)
  .filter((name) => name.endsWith('.ts') || name.endsWith('.tsx'))
  .sort()

test('module.json：harness-leftpanel 行存在，subpath/entry 与行名 dsh-harness/leftpanel 对得上', () => {
  assert.ok(leftpanelRow, '清单里有 harness-leftpanel 行')
  assert.equal(leftpanelRow.subpath, 'leftpanel')
  assert.equal(leftpanelRow.entry, 'src/host/leftpanel.ts')
  assert.deepEqual(leftpanelRow.config, {})
})

test('装配产物里有这一行：patch、生成的模块表、package.json 的 exports', () => {
  const patch = readText('packages/dsh-harness/cordis.patch.yml')
  assert.ok(patch.includes('- id: harness-leftpanel'), 'cordis.patch.yml 缺行 harness-leftpanel')
  assert.ok(patch.includes('name: dsh-harness/leftpanel'), 'cordis.patch.yml 缺行名 dsh-harness/leftpanel')

  const generated = readText('packages/dsh-harness/src/generated/modules.ts')
  assert.ok(generated.includes('"rowId":"harness-leftpanel"'), '生成的模块表缺 harness-leftpanel 行')
  assert.ok(generated.includes('"subpath":"leftpanel"'), '生成的模块表缺 subpath leftpanel')
  assert.ok(generated.includes('"entry":"src/host/leftpanel.ts"'))

  const harnessPkg = readJson('packages/dsh-harness/package.json')
  assert.equal(harnessPkg.exports['./leftpanel'], './lib/modules/shell/leftpanel.js')
})

test('对外标识不变：路由、数据文件、两个存储键与契约守卫逐字一致', () => {
  const identifiers = readJson('tools/contract-guard/identifiers.json')
  const byId = new Map(identifiers.immutable.map((entry) => [entry.id, entry]))

  const route = byId.get('route.left-panel.state')
  assert.ok(route, '契约守卫登记了 route.left-panel.state')
  assert.equal(route.value, '/api/left-panel/state')
  assert.ok(readText('modules/shell/src/host/leftpanel-state.ts').includes(`'${route.value}'`), '新宿主行用同一个路由')

  const dataFile = byId.get('data.left-panel.file')
  assert.ok(dataFile)
  assert.equal(dataFile.value, '$DSH_HOME/left-panel.json')
  assert.ok(readText('modules/shell/src/host/leftpanel-state.ts').includes("'left-panel.json'"), '新宿主行用同一个文件名')

  const hiddenKey = byId.get('storage.left-panel.hidden')
  const collectionKey = byId.get('storage.left-panel.collection')
  assert.ok(hiddenKey)
  assert.ok(collectionKey)
  const constants = readText('modules/shell/src/client/leftpanel/constants.ts')
  assert.ok(constants.includes(`'${hiddenKey.value}'`), '隐藏集镜像键不变')
  assert.ok(constants.includes(`'${collectionKey.value}'`), '集合设置镜像键不变')

  // SH5 起旧包已删：K10 的声明行改到新家（modules/shell），值一个字没变。
  assert.equal(fs.existsSync(path.join(rootDir, 'packages/dsh-leftpanel')), false, 'SH5 已删旧包 packages/dsh-leftpanel')
  assert.equal(route.source.file, 'modules/shell/src/host/leftpanel-state.ts', 'route 契约的声明行指到 modules/shell')
  assert.equal(dataFile.source.file, 'modules/shell/src/host/leftpanel-state.ts', 'data 契约的声明行指到 modules/shell')
  assert.equal(hiddenKey.source.file, 'modules/shell/src/client/leftpanel/constants.ts', 'hidden 存储键的声明行指到 modules/shell')
  assert.equal(collectionKey.source.file, 'modules/shell/src/client/leftpanel/constants.ts', 'collection 存储键的声明行指到 modules/shell')
})

test('浏览器半边按职责拆文件：单个文件 ≤ 400 行，入口是 mountLeftpanel', () => {
  assert.ok(clientFiles.length >= 8, `拆成多个职责文件（现有 ${clientFiles.length} 个）`)
  for (const name of clientFiles) {
    const lines = readText(`modules/shell/src/client/leftpanel/${name}`).split('\n').length
    assert.ok(lines <= 400, `leftpanel/${name} 有 ${lines} 行，超过 400 行上限`)
  }
  const index = readText('modules/shell/src/client/leftpanel/index.ts')
  assert.match(index, /export \{[\s\S]*mountLeftpanel[\s\S]*\} from '\.\/mount\.ts'/, '入口是薄门面，装配在 mount.ts')
  const mount = readText('modules/shell/src/client/leftpanel/mount.ts')
  assert.match(mount, /export function mountLeftpanel\(/)
  assert.match(mount, /export interface LeftpanelMount /)
  assert.match(mount, /export const LEFTPANEL_CLIENT_ID = 'dsh-harness\/leftpanel'/)
})

test('边界：client 不引 node 内置、不引旧插件包；宿主不引浏览器层；模块不引别的模块', () => {
  const nodeBuiltins = /from\s+['"](?:node:)?(?:fs|path|os|child_process|crypto|url|http|https|module|worker_threads)(?:\/|['"])/
  for (const name of clientFiles) {
    const source = readText(`modules/shell/src/client/leftpanel/${name}`)
    assert.doesNotMatch(source, nodeBuiltins, `leftpanel/${name} 不能引 node 内置`)
    assert.doesNotMatch(source, /from\s+['"]@xirizhi\/dsh-leftpanel/, `leftpanel/${name} 不 import 旧插件包`)
    assert.doesNotMatch(source, /from\s+['"][^'"]*packages\/dsh-/, `leftpanel/${name} 不 import 旧插件包`)
    assert.doesNotMatch(source, /from\s+['"][^'"]*src\/host\//, `leftpanel/${name} 不引宿主层`)
    for (const other of ['cockpit', 'memory']) {
      assert.doesNotMatch(source, new RegExp(`from\\s+['"][^'"]*modules/${other}/`), `leftpanel/${name} 不跨模块`)
    }
  }
  for (const rel of ['src/host/index.ts', 'src/host/leftpanel.ts', 'src/host/leftpanel-state.ts', 'src/host/skill.ts']) {
    const source = readText(`modules/shell/${rel}`)
    assert.doesNotMatch(source, /from\s+['"][^'"]*src\/client\//, `${rel} 不引浏览器层`)
    assert.doesNotMatch(source, /from\s+['"]@xirizhi\/dsh-leftpanel/, `${rel} 不 import 旧插件包`)
  }
  // 宿主半边用共享件 kernel（数据目录、原子写、鉴权闸、响应工具），不是自己重写一套。
  const hostState = readText('modules/shell/src/host/leftpanel-state.ts')
  for (const symbol of ['resolveDshHome', 'readJsonFile', 'writeJsonFile', 'createGuardedRoutes', 'writeNodeJson']) {
    assert.ok(hostState.includes(symbol), `宿主半边用 kernel 的 ${symbol}`)
  }
  assert.ok(hostState.includes("from '@dsh-harness/kernel'"), '宿主半边从 @dsh-harness/kernel 取共享件')
})

test('浏览器半边用 kernel 的文案层，并且只从宿主模块表取 react', () => {
  const messages = readText('modules/shell/src/client/leftpanel/messages.ts')
  assert.ok(messages.includes("from '@dsh-harness/kernel/browser'"), '文案走 kernel 的浏览器入口')
  assert.ok(messages.includes('createTranslator'))
  assert.ok(messages.includes('MessageCatalog'))
  for (const name of clientFiles) {
    const source = readText(`modules/shell/src/client/leftpanel/${name}`)
    const imports = [...source.matchAll(/from\s+'([^']+)'/g)].map((match) => match[1])
    for (const specifier of imports) {
      const allowed = specifier === 'react'
        || specifier.startsWith('./')
        || specifier === '@dsh-harness/kernel/browser'
        || specifier === '@dsh-harness/ui'
      assert.ok(allowed, `leftpanel/${name} import 了 ${specifier}，不在允许清单里`)
    }
  }
})

test('旧包已删：外壳的三个旧包目录都不在了（外壳只在 modules/shell + libs/ui + dsh-harness）', () => {
  for (const pkg of ['dsh-leftpanel', 'dsh-cockpit', 'dsh-design-system']) {
    assert.equal(fs.existsSync(path.join(rootDir, 'packages', pkg)), false, `SH5 已删 packages/${pkg}`)
  }
  // 左侧面板宿主半边的现役入口是模块行 dsh-harness/leftpanel 的 lib 产物路径。
  const harnessPkg = readJson('packages/dsh-harness/package.json')
  assert.equal(harnessPkg.exports['./leftpanel'], './lib/modules/shell/leftpanel.js')
})
