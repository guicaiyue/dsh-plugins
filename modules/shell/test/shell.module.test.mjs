// modules/shell/test/shell.module.test.mjs —— 清单、装配产物、对外标识与 skill 的契约（node --test，不启动 DSH）。
// 形状参考 tools/generators/lib/templates.mjs 的模块测试，并加严：页面 key / 标签 / 顺序同时对齐
// K13 的页面基线（packages/dsh-harness/tests/pages/baseline.json）与 K10 的契约守卫（tools/contract-guard/identifiers.json）。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const MODULE_ID = 'shell'
const moduleDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rootDir = path.resolve(moduleDir, '../..')

const readText = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8')
const readJson = (rel) => JSON.parse(readText(rel))

const manifest = readJson('modules/shell/module.json')
const page = manifest.pages[0]
const pageSource = fs.readFileSync(path.join(moduleDir, page.component), 'utf8')

test('module.json 与目录名一致；两行宿主（harness-shell / harness-leftpanel），页面是 design-system', () => {
  assert.equal(manifest.id, MODULE_ID)
  assert.equal(manifest.hostRows.length, 2, '外壳模块两行宿主：外壳本体与左侧面板（SH3 加的一行）')
  const row = manifest.hostRows[0]
  assert.equal(row.id, 'harness-shell', '行 id 是用户单行开关用的对外契约，M2 不改')
  assert.equal(row.subpath, 'shell', '行名 dsh-harness/shell 与 exports ./shell 不变')
  assert.ok(fs.existsSync(path.join(moduleDir, row.entry ?? 'src/host/index.ts')), '宿主入口文件存在')

  const leftpanel = manifest.hostRows.find((entry) => entry.subpath === 'leftpanel')
  assert.ok(leftpanel, '左侧面板的宿主行 subpath 是 leftpanel')
  assert.equal(leftpanel.id, 'harness-leftpanel', '与旧包一致的对外行 id（单行开关用）')
  assert.equal(leftpanel.entry, 'src/host/leftpanel.ts')
  assert.deepEqual(leftpanel.config, {}, '数据文件位置是冻结契约（$DSH_HOME/left-panel.json），不需要 config')
  assert.ok(fs.existsSync(path.join(moduleDir, leftpanel.entry)), 'leftpanel 宿主入口文件存在')

  assert.equal(manifest.pages.length, 1, '外壳模块只有一个页面')
  assert.equal(page.key, 'design-system', '页面 key 保持旧包的值（cockpit.page 契约）')
  assert.equal(page.label, '设计系统')
  assert.equal(page.order, 5)
  assert.equal(page.export, 'DesignSystemPage')
  assert.equal(manifest.client.slot, 'cockpit.page')
})

test('页面组件：导出、根标记、只用共享件 @dsh-harness/ui，不 import 旧插件包', () => {
  assert.ok(pageSource.includes('export function DesignSystemPage('), '组件导出名与清单一致')
  assert.ok(
    pageSource.includes('data-harness-page="shell:design-system"'),
    '页面根元素标记是「模块 id:页面 key」',
  )
  assert.ok(pageSource.includes("className=\"dsh-ds dsg-root\""), '页面根带 .dsh-ds 作用域与 .dsg-root')
  assert.ok(pageSource.includes('data-dsh-design-system=""'), '陈列页根属性（K13 页面基线按它找元素）')

  // 设计数据来自共享件，而不是页面里写死样式
  assert.match(pageSource, /from '@dsh-harness\/ui'/)
  for (const symbol of ['DESIGN_CSS', 'GALLERY_HTML', 'PAGE_CSS', 'DESIGN_META']) {
    assert.ok(pageSource.includes(symbol), `页面用到 @dsh-harness/ui 的 ${symbol}`)
  }
  assert.ok(pageSource.includes('setDesignId('), '切换走共享件的 store')
  assert.ok(pageSource.includes('subscribeDesign('), '订阅走共享件的 store')
  assert.doesNotMatch(pageSource, /localStorage/, '页面不自己读写 localStorage')

  // 依赖方向：模块只依赖 react 与 type:shared 的共享件
  const imports = [...pageSource.matchAll(/from '([^']+)'/g)].map((match) => match[1])
  assert.deepEqual(imports.sort(), ['@dsh-harness/ui', 'react'], '页面只 import react 与 @dsh-harness/ui')
  for (const rel of ['src/host/index.ts', 'src/host/skill.ts', 'src/client/DesignSystemPage.tsx']) {
    const source = fs.readFileSync(path.join(moduleDir, rel), 'utf8')
    assert.doesNotMatch(source, /from ['"][^'"]*packages\/dsh-/, `${rel} 不 import 旧插件包`)
    assert.doesNotMatch(source, /from ['"]dsh-design-system/, `${rel} 不 import 旧插件包`)
  }
})

test('页面 key / 标签 / 顺序与 K13 页面基线和 K10 契约守卫一致', () => {
  const baseline = readJson('packages/dsh-harness/tests/pages/baseline.json')
  const designSystem = baseline.cockpit.pages.find((entry) => entry.key === 'design-system')
  assert.ok(designSystem, '页面基线里有 design-system 页')
  assert.equal(designSystem.position, 0, '设计系统是第一个标签页')
  assert.equal(designSystem.label, page.label)
  assert.equal(designSystem.declaredOrder, page.order)
  assert.equal(designSystem.selector, '.dsg-root[data-dsh-design-system]', '页面基线按这个选择器找根元素')

  const identifiers = readJson('tools/contract-guard/identifiers.json')
  const keyEntry = identifiers.immutable.find((entry) => entry.id === 'cockpit.page.design-system')
  assert.ok(keyEntry, '契约守卫登记了 cockpit.page.design-system')
  assert.equal(keyEntry.value, page.key)
  assert.equal(keyEntry.immutable, true)

  const storageEntry = identifiers.immutable.find((entry) => entry.id === 'storage.design-system.design')
  assert.ok(storageEntry, '契约守卫登记了设计系统的存储键')
  assert.ok(readText('libs/ui/src/store.ts').includes(storageEntry.value), '存储键由 libs/ui 的 store 持有')
})

test('装配产物里有这个模块的行与页面（清单改了要重生成）', () => {
  const patch = readText('packages/dsh-harness/cordis.patch.yml')
  assert.ok(patch.includes('- id: harness-shell'), 'cordis.patch.yml 缺行 harness-shell')
  assert.ok(patch.includes('name: dsh-harness/shell'), 'cordis.patch.yml 缺行名 dsh-harness/shell')
  assert.ok(patch.includes('- id: harness-leftpanel'), 'cordis.patch.yml 缺行 harness-leftpanel')
  assert.ok(patch.includes('name: dsh-harness/leftpanel'), 'cordis.patch.yml 缺行名 dsh-harness/leftpanel')

  const generated = readText('packages/dsh-harness/src/generated/modules.ts')
  assert.ok(generated.includes('"id":"shell"'), 'src/generated/modules.ts 缺模块 shell')
  assert.ok(generated.includes('"rowId":"harness-leftpanel"'), 'src/generated/modules.ts 缺左侧面板的宿主行')
  assert.ok(generated.includes('"key":"design-system"'), 'src/generated/modules.ts 缺页面 design-system')
  assert.ok(generated.includes('"label":"设计系统"'), 'src/generated/modules.ts 缺页面标签')
  assert.ok(generated.includes('"component":"src/client/DesignSystemPage.tsx"'), '页面组件路径')
  assert.ok(!generated.includes('"key":"harness-shell"'), '旧的占位页面 key harness-shell 已不在清单里')

  const harnessPkg = readJson('packages/dsh-harness/package.json')
  assert.equal(harnessPkg.exports['./shell'], './lib/modules/shell/shell.js')
  assert.equal(
    harnessPkg.exports['./leftpanel'],
    './lib/modules/shell/leftpanel.js',
    '左侧面板行有独立 exports（装配包按 subpath 建入口）',
  )
})

test('dsh-design skill 跟着模块走：文件在 modules/shell/skills/，frontmatter 名称不变', () => {
  const skillFile = path.join(moduleDir, 'skills/dsh-design/SKILL.md')
  assert.ok(fs.existsSync(skillFile), '缺少 modules/shell/skills/dsh-design/SKILL.md')
  const skill = fs.readFileSync(skillFile, 'utf8')
  assert.match(skill, /^---\r?\n[\s\S]*?name: dsh-design[\s\S]*?---/, 'skill 名仍是 dsh-design')
  assert.match(skill, /^description: .+/m, 'skill 有 description（按它被模型选中）')
  assert.match(skill, /\.dsh-ds/, 'skill 讲清楚 .dsh-ds 作用域')
  assert.match(skill, /libs\/ui/, 'skill 指向合包后的设计系统位置')
  assert.doesNotMatch(skill, /packages\/dsh-design-system\/design/, 'skill 不再指向旧包的 design 目录')
})
