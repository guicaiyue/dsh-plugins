// modules/distribution/test/distribution.module.test.mjs —— 清单与装配产物的契约
// （node --test，不需要启动 DSH）。清单改了先跑 `pnpm -s nx run dsh-harness:manifest:write`。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const MODULE_ID = 'distribution'
const moduleDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rootDir = path.resolve(moduleDir, '../..')

const readText = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8')
const readJson = (rel) => JSON.parse(readText(rel))

test('module.json：只有一行宿主行，页面 key/标签/order 对上冻结基线', () => {
  const manifest = readJson('modules/' + MODULE_ID + '/module.json')
  assert.equal(manifest.id, MODULE_ID)
  assert.equal(manifest.hostRows.length, 1)
  const row = manifest.hostRows[0]
  assert.equal(row.id, 'harness-distribution')
  assert.equal(row.subpath, 'distribution')
  assert.equal(row.entry, 'src/host/index.ts')
  assert.ok(fs.existsSync(path.join(moduleDir, row.entry)), '宿主入口文件不存在')
  assert.equal(manifest.client.slot, 'cockpit.page')

  assert.equal(manifest.pages.length, 1)
  const page = manifest.pages[0]
  // 冻结面：页面 key plugin-updater、标签「插件更新」、order 40（K13 页面基线里那一页）
  const baseline = readJson('packages/dsh-harness/tests/pages/baseline.json')
  const frozen = baseline.cockpit.pages.find((entry) => entry.key === 'plugin-updater')
  assert.ok(frozen, '页面基线里必须有 plugin-updater')
  assert.equal(page.key, 'plugin-updater')
  assert.equal(page.key, frozen.key)
  assert.equal(page.label, '插件更新')
  assert.equal(page.label, frozen.label)
  assert.equal(page.order, frozen.declaredOrder)
  assert.equal(page.order, 40)
  assert.equal(page.component, 'src/client/PluginUpdaterPage.tsx')
  assert.equal(page.export, 'PluginUpdaterPage')

  const source = fs.readFileSync(path.join(moduleDir, page.component), 'utf8')
  assert.ok(source.includes('export function ' + page.export + '('), '组件缺少导出 ' + page.export)
  assert.ok(
    source.includes('data-harness-page="' + MODULE_ID + ':' + page.key + '"'),
    '组件缺少根元素标记',
  )
  // 不应还留着生成器骨架的 distribution 页面 key
  assert.equal(manifest.pages.some((item) => item.key === 'harness-distribution'), false)
})

test('装配产物里有这个模块的行与页面（清单改了要重生成）', () => {
  const patch = readText('packages/dsh-harness/cordis.patch.yml')
  assert.ok(patch.includes('- id: harness-distribution'), 'cordis.patch.yml 缺行 harness-distribution')
  assert.ok(
    patch.includes('name: dsh-harness/distribution'),
    'cordis.patch.yml 缺行名 dsh-harness/distribution',
  )
  const generated = readText('packages/dsh-harness/src/generated/modules.ts')
  assert.ok(generated.includes('"id":"distribution"'), 'src/generated/modules.ts 缺模块 distribution')
  assert.ok(generated.includes('"key":"plugin-updater"'), 'src/generated/modules.ts 缺页面 plugin-updater')
  assert.ok(generated.includes('"label":"插件更新"'), 'src/generated/modules.ts 缺页面标签')
  assert.ok(generated.includes('"order":40'), 'src/generated/modules.ts 缺页面 order 40')
  const harnessPkg = readJson('packages/dsh-harness/package.json')
  assert.equal(harnessPkg.exports['./distribution'], './lib/modules/distribution/distribution.js')
  assert.ok((harnessPkg.files ?? []).includes('lib'), 'package.json files 缺 lib')
})

test('冻结标识：路由/工具名/页面 key 在模块源码里，旧插件包不被 import', () => {
  const identifiers = readJson('tools/contract-guard/identifiers.json')
  const immutable = identifiers.immutable
  const expectValue = (id) => {
    const entry = immutable.find((item) => item.id === id)
    assert.ok(entry, '契约清单缺 ' + id)
    return entry.value
  }
  const stateRoute = expectValue('route.plugin-updater.state')
  const toolName = expectValue('tool.plugin_updater')
  const pageKey = expectValue('cockpit.page.plugin-updater')
  assert.equal(stateRoute, '/api/plugin-updater/state')
  assert.equal(toolName, 'plugin_updater')
  assert.equal(pageKey, 'plugin-updater')

  const constants = readText('modules/distribution/src/shared/constants.ts')
  assert.ok(constants.includes("'" + stateRoute + "'"), 'constants 缺冻结状态路由')
  assert.ok(constants.includes("'" + toolName + "'"), 'constants 缺冻结工具名')
  assert.equal(readJson('modules/distribution/module.json').pages[0].key, pageKey)

  // 模块源码不许 import 旧插件包；也不许带旧包名当受管条目
  const files = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (/\.(ts|tsx)$/.test(entry.name)) files.push(full)
    }
  }
  walk(path.join(moduleDir, 'src'))
  assert.ok(files.length >= 15, '应该有宿主/浏览器/共享三层源码')
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8')
    assert.equal(/from ['"]@xirizhi\//.test(text), false, `${file} 不许 import 旧插件包`)
    assert.equal(/from ['"]dsh-(leftpanel|cockpit|horon|context-domains|design-system)/.test(text), false, `${file} 不许 import 旧插件包`)
  }
  // 宿主/浏览器/共享三层的依赖方向：host 不 import client，client 不 import host
  for (const file of files.filter((name) => name.includes('/src/host/'))) {
    assert.equal(/from ['"][^'"]*\/client\//.test(fs.readFileSync(file, 'utf8')), false, file + ' 宿主层不许依赖浏览器层')
  }
  for (const file of files.filter((name) => name.includes('/src/client/'))) {
    assert.equal(/from ['"][^'"]*\/host\//.test(fs.readFileSync(file, 'utf8')), false, file + ' 浏览器层不许依赖宿主层')
  }
})
