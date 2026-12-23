// 生成器自测：模板产物本身要对得上仓库的约定（清单 schema、装配衔接、测试形状）。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as templates from '../lib/templates.mjs'

const ID = 'probe'
const component = 'src/client/ProbePage.tsx'
const base = { id: ID, name: 'Probe', description: '说明', label: 'Probe', order: 92, component, exportName: 'ProbePage' }

test('module.json 模板与 module.schema.json 的字段对得上', () => {
  const manifest = JSON.parse(templates.renderModuleManifest(base))
  assert.deepEqual(Object.keys(manifest), ['$schema', 'id', 'name', 'description', 'hostRows', 'pages', 'client'])
  assert.equal(manifest.id, ID)
  assert.equal(manifest.hostRows.length, 1)
  assert.equal(manifest.hostRows[0].id, 'harness-probe')
  assert.equal(manifest.hostRows[0].subpath, ID)
  assert.equal(manifest.hostRows[0].entry, 'src/host/index.ts')
  assert.equal(manifest.pages[0].key, 'harness-probe')
  assert.equal(manifest.pages[0].component, component)
  assert.equal(manifest.pages[0].export, 'ProbePage')
  assert.equal(manifest.client.slot, 'cockpit.page')
  assert.deepEqual(manifest.client.inject, ['slots'])
})

test('宿主入口模板：行名、inject、匿名信息路由、apply 里注册', () => {
  const source = templates.renderHostEntry({ id: ID })
  assert.match(source, /export const name = 'harness-probe'/)
  assert.match(source, /export const inject = \['webServer'\]/)
  assert.match(source, /export const INFO_PATH = '\/api\/harness\/probe\/info'/)
  assert.match(source, /export function apply\(ctx: CtxLike\): void/)
  assert.match(source, /auth: 'anonymous'/)
  assert.match(source, /ctx\.effect\(/)
  // 注释里不能出现 DSH 0.3 已移除的 API 名（dsh-compat 门禁会扫）
  assert.doesNotMatch(source, /findDOMNode|requestRejection|tools\.definitions|ReactDOM\.render/)
})

test('页面组件模板：导出名 + 根元素标记（模块 id:页面 key）', () => {
  const source = templates.renderPageComponent({
    moduleId: ID,
    pageKey: 'harness-probe',
    componentName: 'ProbePage',
    title: 'Probe（骨架）',
  })
  assert.match(source, /export function ProbePage\(\)/)
  assert.match(source, /data-harness-page="probe:harness-probe"/)
  assert.match(source, /data-harness-counter="probe:harness-probe"/)
  assert.match(source, /import \{ useState \} from 'react'/)
})

test('project.json 模板：项目名 / tag / 四个 target（含设计门禁）/ 缓存输入', () => {
  const project = JSON.parse(templates.renderProjectJson({ id: ID }))
  assert.equal(project.name, 'mod-probe')
  assert.equal(project.sourceRoot, 'modules/probe')
  assert.deepEqual(project.tags, ['type:module', 'stack:typescript'])
  assert.deepEqual(Object.keys(project.targets).sort(), [
    'lint:design',
    'test',
    'typecheck',
    'verify',
  ])
  // 设计门禁：只扫本模块的浏览器代码（modules/<id>/src/client/**）
  assert.equal(
    project.targets['lint:design'].options.command,
    'node ../../tools/design/cli.mjs lint --project . --fail',
  )
  assert.equal(project.targets['lint:design'].options.cwd, '{projectRoot}')
  assert.equal(project.targets.typecheck.options.command, 'tsc -p modules/probe/tsconfig.json')
  assert.equal(project.targets.test.options.command, 'node --test modules/probe/test')
  assert.deepEqual(project.targets.verify.dependsOn, ['typecheck', 'test'])
  assert.ok(project.targets.test.inputs.includes('{workspaceRoot}/packages/dsh-harness/cordis.patch.yml'))
})

test('tsconfig 模板：继承 tsconfig.harness.json，开 JSX 与 DOM 类型', () => {
  const tsconfig = JSON.parse(templates.renderTsconfig())
  assert.equal(tsconfig.extends, '../../tsconfig.harness.json')
  assert.equal(tsconfig.compilerOptions.jsx, 'react-jsx')
  assert.deepEqual(tsconfig.compilerOptions.types, [])
  assert.deepEqual(tsconfig.includes ?? tsconfig.include, ['src/**/*.ts', 'src/**/*.tsx'])
})

test('测试模板：都能被 node --test 认出语法（不含未转义模板串）', async () => {
  const moduleTest = templates.renderModuleTest({ id: ID })
  const hostTest = templates.renderHostTest({ id: ID })
  const pageTest = templates.renderPageTest({
    moduleId: ID,
    pageKey: 'harness-probe-page',
    component: 'src/client/ProbePagePanel.tsx',
    exportName: 'ProbePagePanel',
    title: 'Probe Page',
  })
  for (const [name, source] of [
    ['module', moduleTest],
    ['host', hostTest],
    ['page', pageTest],
  ]) {
    assert.match(source, /import test from 'node:test'/, `${name} 测试要 import node:test`)
    assert.match(source, /^test\(/m, `${name} 测试要有 test( 用例`)
    assert.doesNotMatch(source, /\$\{/, `${name} 测试模板里不应残留未展开的模板串`)
    assert.doesNotMatch(source, /test\.skip|test\.todo/, `${name} 测试不许 skip/todo`)
  }
  assert.match(hostTest, /await import\(pathToFileURL\(path\.join\(moduleDir, 'src\/host\/index\.ts'\)\)\.href\)/)
})

test('AGENTS.md 模板：边界、数据目录、对外标识、测试命令四段都在', () => {
  const agents = templates.renderModuleAgents({ id: ID, name: 'Probe', pageKeys: ['harness-probe'] })
  for (const heading of ['## 边界', '## 数据目录', '## 对外标识', '## 测试命令']) {
    assert.ok(agents.includes(heading), `AGENTS.md 缺 ${heading}`)
  }
  assert.ok(agents.includes("resolveModuleDataDir('probe')"))
  assert.ok(agents.includes('harness-probe'))
  assert.ok(agents.includes('pnpm -s nx run mod-probe:verify'))
})

test('README 模板写明组件路径与页面 key', () => {
  const readme = templates.renderModuleReadme({
    id: ID,
    name: 'Probe',
    description: '说明',
    label: 'Probe',
    component,
    exportName: 'ProbePage',
  })
  assert.ok(readme.includes(component))
  assert.ok(readme.includes('harness-probe'))
  assert.ok(readme.includes('pnpm nx g tools:add-page probe <page-id>'))
})
