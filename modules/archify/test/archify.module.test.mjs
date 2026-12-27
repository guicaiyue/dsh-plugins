// modules/archify/test/archify.module.test.mjs —— 模块清单与装配产物的契约（node --test，不需要启动 DSH）。
// 行为测试（217 条搬来的用例）在 tests/** 用 vitest 跑；这里守「清单 ↔ 生成物 ↔ 冻结标识」。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const MODULE_ID = 'archify'
const moduleDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rootDir = path.resolve(moduleDir, '../..')

const readText = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8')
const readJson = (rel) => JSON.parse(readText(rel))

test('module.json：模块 id / 宿主行 / 页面 key、标签、order 与冻结面一致', () => {
  const manifest = readJson('modules/' + MODULE_ID + '/module.json')
  assert.equal(manifest.id, MODULE_ID)
  assert.equal(manifest.hostRows.length, 1, '本模块只有一行宿主（旧包一行）')
  const row = manifest.hostRows[0]
  assert.equal(row.id, 'harness-archify')
  assert.equal(row.subpath, 'archify')
  assert.ok(fs.existsSync(path.join(moduleDir, row.entry)), '宿主入口文件不存在')
  assert.equal(manifest.pages.length, 1)
  const page = manifest.pages[0]
  // 冻结面：旧包页面 key / 标签 / order（K13 baseline）不变。
  assert.equal(page.key, 'archify-projects')
  assert.equal(page.label, '架构建模')
  assert.equal(page.order, 16)
  assert.equal(page.component, 'src/client/ArchifyPage.tsx')
  assert.equal(page.export, 'ArchifyPage')
  assert.deepEqual(manifest.client.inject, ['slots', 'locale'])
  const component = readText('modules/' + MODULE_ID + '/' + page.component)
  assert.ok(component.includes('export function ' + page.export + '('), '组件缺少导出 ' + page.export)
  // K13 的页面选择器自阶段 5 起用稳定锚 `[data-harness-page="archify:archify-projects"]`
  // （页面根元素），不再依赖 `.dap-page` 类名；根上仍须保留 data-harness-page 标记。
  const pageSource = readText('modules/' + MODULE_ID + '/src/client/page.tsx')
  assert.ok(pageSource.includes('className="dap-page dsh-ds"'), '页面根元素丢了 .dap-page')
  assert.ok(
    pageSource.includes('data-harness-page="' + MODULE_ID + ':' + page.key + '"'),
    '页面根元素缺少 data-harness-page 标记',
  )
})

test('装配产物里有这个模块的行与页面（清单改了要重生成）', () => {
  const patch = readText('packages/dsh-harness/cordis.patch.yml')
  assert.ok(patch.includes('- id: harness-archify'), 'cordis.patch.yml 缺行 harness-archify')
  assert.ok(patch.includes('name: dsh-harness/archify'), 'cordis.patch.yml 缺行名 dsh-harness/archify')
  const generated = readText('packages/dsh-harness/src/generated/modules.ts')
  assert.ok(generated.includes('"id":"archify"'), 'src/generated/modules.ts 缺模块 archify')
  assert.ok(generated.includes('"key":"archify-projects"'), 'src/generated/modules.ts 缺页面 archify-projects')
  const harnessPkg = readJson('packages/dsh-harness/package.json')
  assert.equal(harnessPkg.exports['./archify'], './lib/modules/archify/archify.js')
  assert.ok((harnessPkg.files ?? []).includes('lib'), 'package.json files 缺 lib')
})

test('K13 页面 baseline 里 archify 那一页保持 key / 标签 / order', () => {
  const baseline = readJson('packages/dsh-harness/tests/pages/baseline.json')
  const page = baseline.cockpit.pages.find((item) => item.key === 'archify-projects')
  assert.ok(page, 'baseline 缺 archify-projects 页')
  assert.equal(page.label, '架构建模')
  assert.equal(page.declaredOrder, 16)
  assert.equal(page.selector, '[data-harness-page="archify:archify-projects"]')
})

test('冻结标识（contract-guard）值不变：路由前缀 / 数据目录 / 页面 key / preset id', () => {
  const ids = readJson('tools/contract-guard/identifiers.json')
  const byId = new Map(ids.immutable.map((item) => [item.id, item.value]))
  assert.equal(byId.get('route.archify.prefix'), '/dsh-archify-projects')
  assert.equal(byId.get('data.archify.dir'), '$DSH_HOME/dsh-archify-projects/')
  assert.equal(byId.get('cockpit.page.archify-projects'), 'archify-projects')
  assert.equal(byId.get('skill.archify'), 'archify')
  assert.equal(byId.get('preset.archify-projects'), 'archify-projects')
  assert.equal(byId.get('preset.archify-projects-ask'), 'archify-projects-ask')
  const protocol = readText('modules/' + MODULE_ID + '/src/shared/protocol.ts')
  assert.ok(protocol.includes("export const ROUTE_PREFIX = '/dsh-archify-projects'"))
  const config = readText('modules/' + MODULE_ID + '/src/host/config.ts')
  assert.ok(
    /path\.join\(dshHome\(\),\s*'dsh-archify-projects'\)/.test(config),
    '数据目录必须仍是 $DSH_HOME/dsh-archify-projects（旧台账/产物要能原样读）',
  )
})

test('模块自带的 skills/archify 与 package.json 版本都在（preset 与 /health 依赖它们）', () => {
  assert.ok(fs.existsSync(path.join(moduleDir, 'skills', 'archify', 'SKILL.md')))
  assert.ok(fs.existsSync(path.join(moduleDir, 'skills', 'archify', 'bin', 'archify.mjs')))
  const pkg = readJson('modules/' + MODULE_ID + '/package.json')
  assert.equal(pkg.version, '0.2.3', 'VERSION 常量（/health 报的版本）与模块 package.json 一致')
  assert.equal(pkg.private, true)
})
