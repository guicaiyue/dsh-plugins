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
/** 去掉块注释与行注释（保留字符串里的 `//`），用来区分「代码里不许有」与「注释里解释为什么」 */
const stripComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
const pageCode = stripComments(pageSource)

test('module.json 与目录名一致；宿主行仍是 harness-shell，页面是 design-system', () => {
  assert.equal(manifest.id, MODULE_ID)
  // SH3 起外壳有两行宿主：`harness-shell`（设计系统页 + skill）与 `harness-leftpanel`
  // （左侧面板的状态路由）。旧插件本来就能单独开关，所以左侧面板留自己的行。
  assert.equal(manifest.hostRows.length, 2, '外壳模块两行宿主（shell + leftpanel）')
  const row = manifest.hostRows.find((candidate) => candidate.id === 'harness-shell')
  assert.ok(row, 'harness-shell 行还在')
  assert.equal(row.id, 'harness-shell', '行 id 是用户单行开关用的对外契约，M2 不改')
  assert.equal(row.subpath, 'shell', '行名 dsh-harness/shell 与 exports ./shell 不变')
  assert.ok(fs.existsSync(path.join(moduleDir, row.entry ?? 'src/host/index.ts')), '宿主入口文件存在')
  const leftpanel = manifest.hostRows.find((candidate) => candidate.id === 'harness-leftpanel')
  assert.ok(leftpanel, '左侧面板行 harness-leftpanel 存在')
  assert.equal(leftpanel.subpath, 'leftpanel', '行名 dsh-harness/leftpanel')
  assert.equal(leftpanel.entry, 'src/host/leftpanel.ts')
  assert.ok(fs.existsSync(path.join(moduleDir, leftpanel.entry)), '左侧面板宿主入口文件存在')

  assert.deepEqual(manifest.pages.map(({ key }) => key), ['design-system', 'gitnexus-watch', 'notification-center'])
  assert.equal(page.key, 'design-system', '页面 key 保持旧包的值（cockpit.page 契约）')
  assert.equal(page.label, '设计系统')
  assert.equal(page.order, 5)
  assert.equal(page.export, 'DesignSystemPage')
  assert.equal(manifest.client.slot, 'cockpit.page')
})

test('页面组件：导出、根标记、只 import react / ui-react 与本地 design 模块，不 import 旧插件包', () => {
  assert.ok(pageSource.includes('export function DesignSystemPage('), '组件导出名与清单一致')
  assert.ok(
    pageSource.includes('data-harness-page="shell:design-system"'),
    '页面根元素标记是「模块 id:页面 key」',
  )
  assert.ok(pageSource.includes("className=\"dsh-ds dsg-root\""), '页面根带 .dsh-ds 作用域与 .dsg-root')
  assert.ok(pageSource.includes('data-dsh-design-system=""'), '页面根属性（K13 页面基线按它找元素）')

  // 页面是按需块：三个顶层标签（主题 / 组件与规范 / 设计库）+ 共享组件库 `@dsh-harness/ui-react`；
  // 「组件与规范」内的基础规范/页面检查由 ComponentsView 自己渲染（顶层不再挂 SpecView）。
  // 主题/选择器/状态在入口里，经运行时桥取（不能共享模块：构建会产出共享块并让入口多一条同步
  // require，冻结的 packages/dsh-harness/test/entry.test.mjs 会红）。旧的陈列 HTML / gallery 入口不再用。
  for (const gone of ['GALLERY_HTML', '@dsh-harness/ui/gallery', 'dangerouslySetInnerHTML']) {
    assert.ok(!pageSource.includes(gone), `页面不再使用旧的 ${gone}`)
  }
  // 旧的全局 PAGE_CSS 不再用；页面自有布局 CSS 叫 DESIGN_PAGE_CSS（ 避免子串误判）。
  assert.doesNotMatch(pageSource, /\bPAGE_CSS\b/, '页面不再使用旧的 PAGE_CSS')
  assert.match(pageSource, /from '@dsh-harness\/ui-react'/, '页面用共享组件库（Tabs 等）')
  assert.ok(pageSource.includes('data-dsh-design-system-page'), '页面样式节点仍用独立属性（与入口基础样式区分）')
  assert.ok(pageSource.includes('DESIGN_PAGE_CSS'), '页面样式来自 design/styles.ts（页面自有布局 CSS）')
  for (const symbol of ['DESIGN_CSS', 'DESIGN_META', 'HOST_TOKENS', 'setDesignId', 'subscribeDesign']) {
    assert.ok(!pageSource.includes(symbol), `页面不再直接使用 ${symbol}（在入口里）`)
  }
  assert.ok(!pageSource.includes("from '@dsh-harness/ui'"), '页面不 import @dsh-harness/ui 根入口')
  assert.ok(!pageSource.includes('@dsh-harness/ui/theme'), '页面不 import @dsh-harness/ui/theme（避免与入口共享模块）')
  assert.doesNotMatch(pageCode, /localStorage/, '页面不自己读写 localStorage')
  assert.ok(
    pageSource.includes("Symbol.for('dsh-harness.theme.bridge')"),
    '页面按运行时桥的 key 取入口的选择器组件与文案',
  )
  const themeConstants = readText('modules/shell/src/client/theme/constants.ts')
  assert.ok(
    themeConstants.includes("Symbol.for('dsh-harness.theme.bridge')"),
    '入口与页面用同一个桥 key（不能共享模块，只能同值）',
  )
  assert.match(themeConstants, /THEME_BASE_STYLE_ATTR = 'data-dsh-design-base'/, '入口基础样式属性避开页面标记')
  assert.ok(!themeConstants.includes('data-dsh-design-system'), '入口主题模块不含页面标记（bundle.test 入口禁串）')

  // 依赖方向：模块只依赖 react 与 type:shared 的共享件
  const imports = [...pageSource.matchAll(/from '([^']+)'/g)].map((match) => match[1])
  assert.deepEqual(
    [...new Set(imports)].sort(),
    [
      './design/bridge.ts',
      './design/constants.ts',
      './design/styles.ts',
      './design/tokens.ts',
      './design/views/ComponentsView.tsx',
      './design/views/LibraryView.tsx',
      './design/views/ThemeView.tsx',
      '@dsh-harness/ui-react',
      'react',
    ],
    '页面只 import react、@dsh-harness/ui-react 与本地 design 模块',
  )
  for (const rel of ['src/host/index.ts', 'src/host/skill.ts', 'src/client/DesignSystemPage.tsx']) {
    const source = fs.readFileSync(path.join(moduleDir, rel), 'utf8')
    assert.doesNotMatch(source, /from ['"][^'"]*packages\/dsh-/, `${rel} 不 import 旧插件包`)
    assert.doesNotMatch(source, /from ['"]dsh-design-system/, `${rel} 不 import 旧插件包`)
  }

  // design 模块的约束：三个顶层视图与组件与规范内的子段都在模块内；不 import 入口主题/旧图库；不读写 localStorage；
  // 不手写原生控件（由 lint 兜底，这里也做一层源码断言）；桥 key 只在根页面出现一次。
  const designFiles = ['src/client/design']
    .flatMap((dir) => fs.readdirSync(path.join(moduleDir, dir), { withFileTypes: true })
      .flatMap((entry) => {
        const rel = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          return fs.readdirSync(path.join(moduleDir, rel)).map((child) => path.join(rel, child))
        }
        return [rel]
      }))
    .filter((rel) => /\.(ts|tsx)$/.test(rel))
  assert.ok(designFiles.length >= 12, 'design 目录应有根模块与视图/子段（至少 12 个源文件）')
  for (const rel of designFiles) {
    const source = fs.readFileSync(path.join(moduleDir, rel), 'utf8')
    const code = stripComments(source)
    assert.doesNotMatch(code, /from ['"]@dsh-harness\/ui(?:\/theme|\/gallery)?['"]/, `${rel} 不 import @dsh-harness/ui`)
    assert.doesNotMatch(code, /\.\.\/theme\//, `${rel} 不 import 入口 theme 模块`)
    assert.doesNotMatch(code, /localStorage/, `${rel} 不读写 localStorage`)
    assert.ok(!code.includes("Symbol.for('dsh-harness.theme.bridge')"), `${rel} 不自己定义桥 key（根页面统一）`)
    assert.doesNotMatch(code, /<(?:button|input|select|textarea)[\s>]/, `${rel} 不手写原生控件（用 @dsh-harness/ui-react）`)
    assert.doesNotMatch(code, /role=["']dialog["']/, `${rel} 不自造对话框（用 Dialog / ConfirmDialog）`)
  }
})

test('页面 key / 标签 / 顺序与 K13 页面基线和 K10 契约守卫一致', () => {
  const baseline = readJson('packages/dsh-harness/tests/pages/baseline.json')
  const designSystem = baseline.cockpit.pages.find((entry) => entry.key === 'design-system')
  assert.ok(designSystem, '页面基线里有 design-system 页')
  assert.equal(designSystem.position, 0, '设计系统是第一个标签页')
  assert.equal(designSystem.label, page.label)
  assert.equal(designSystem.declaredOrder, page.order)
  assert.equal(designSystem.selector, '[data-harness-page="shell:design-system"]', '页面基线按这个选择器找根元素（K13 基线，页面根带该属性）')
  assert.ok(pageSource.includes('data-harness-page="shell:design-system"'), '页面根带基线选择器用的属性')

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

  const generated = readText('packages/dsh-harness/src/generated/modules.ts')
  assert.ok(generated.includes('"id":"shell"'), 'src/generated/modules.ts 缺模块 shell')
  assert.ok(generated.includes('"key":"design-system"'), 'src/generated/modules.ts 缺页面 design-system')
  assert.ok(generated.includes('"label":"设计系统"'), 'src/generated/modules.ts 缺页面标签')
  assert.ok(generated.includes('"component":"src/client/DesignSystemPage.tsx"'), '页面组件路径')
  assert.ok(!generated.includes('"key":"harness-shell"'), '旧的占位页面 key harness-shell 已不在清单里')

  const harnessPkg = readJson('packages/dsh-harness/package.json')
  assert.equal(harnessPkg.exports['./shell'], './lib/modules/shell/shell.js')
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
