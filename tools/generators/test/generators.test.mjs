// 生成器自测：add-module / add-page / remove-module 在内存 tree 上跑一遍。
//
// 为什么用假 tree：生成器只通过 tree.exists/read/write/delete 落盘，换成内存实现就能断言
// 「会建哪些文件、内容对不对、撞车会不会被拦住」，同时一个字节都不碰真实工作树
// （真实链路由 tools/generators/drill.mjs 演练）。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import addModule from '../add-module/index.mjs'
import { baselineNote, baselineSummary, renderNextSteps } from '../lib/next-steps.mjs'
import { collectUsage, nextPageOrder } from '../lib/repo.mjs'
import addPage from '../add-page/index.mjs'
import removeModule from '../remove-module/index.mjs'
import { FakeTree } from './fake-tree.mjs'

const GENERATORS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const REPO_ROOT = path.resolve(GENERATORS_DIR, '../..')
const WORKSPACE = 'packages:\n  - packages/*\n  - modules/*\n'

const newTree = () => new FakeTree({ 'pnpm-workspace.yaml': WORKSPACE })

test('生成器集合与 schema 都能被读出来，factory 指向真实文件', () => {
  const collection = JSON.parse(fs.readFileSync(path.join(GENERATORS_DIR, 'generators.json'), 'utf8'))
  assert.deepEqual(Object.keys(collection.generators).sort(), ['add-module', 'add-page', 'remove-module'])
  for (const [name, entry] of Object.entries(collection.generators)) {
    assert.ok(fs.existsSync(path.join(GENERATORS_DIR, entry.factory)), `${name} 的 factory 不存在`)
    assert.ok(fs.existsSync(path.join(GENERATORS_DIR, entry.schema)), `${name} 的 schema 不存在`)
    const schema = JSON.parse(fs.readFileSync(path.join(GENERATORS_DIR, entry.schema), 'utf8'))
    assert.equal(schema.type, 'object', `${name} 的 schema 必须是对象`)
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(GENERATORS_DIR, 'package.json'), 'utf8'))
  assert.equal(pkg.name, 'tools', '集合名 tools 来自 package.json 的 name（`pnpm nx g tools:...`）')
  assert.equal(pkg.generators, './generators.json')
})

test('add-module 建出清单/入口/页面/测试/README/AGENTS，并留 callback 重生成装配产物', async () => {
  const tree = newTree()
  const result = await addModule(tree, { id: 'zzprobe' })

  assert.deepEqual(tree.list(), [
    'modules/zzprobe/AGENTS.md',
    'modules/zzprobe/README.md',
    'modules/zzprobe/module.json',
    'modules/zzprobe/project.json',
    'modules/zzprobe/src/client/ZzprobePage.tsx',
    'modules/zzprobe/src/host/index.ts',
    'modules/zzprobe/test/zzprobe.host.test.mjs',
    'modules/zzprobe/test/zzprobe.module.test.mjs',
    'modules/zzprobe/tsconfig.json',
    'pnpm-workspace.yaml',
  ])

  const manifest = JSON.parse(tree.readText('modules/zzprobe/module.json'))
  assert.equal(manifest.id, 'zzprobe')
  assert.equal(manifest.hostRows[0].id, 'harness-zzprobe')
  assert.equal(manifest.pages[0].key, 'harness-zzprobe')
  assert.equal(manifest.pages[0].order, nextPageOrder(REPO_ROOT), 'order 默认取现有最大 order + 1')
  assert.match(tree.readText('modules/zzprobe/src/host/index.ts'), /export const name = 'harness-zzprobe'/)
  assert.match(
    tree.readText('modules/zzprobe/src/client/ZzprobePage.tsx'),
    /data-harness-page="zzprobe:harness-zzprobe"/,
  )
  const project = JSON.parse(tree.readText('modules/zzprobe/project.json'))
  assert.equal(project.name, 'mod-zzprobe')
  assert.equal(typeof result.callback, 'function', 'callback 负责重生成三份装配产物')
})

test('add-module 拒绝非法 id、已存在的目录、与既有模块撞名', async () => {
  await assert.rejects(() => addModule(newTree(), { id: 'Zzprobe' }), /kebab-case/)
  await assert.rejects(() => addModule(newTree(), { id: 'zzprobe', name: ' ' }), /name 不能为空/)

  const existing = new FakeTree({ 'pnpm-workspace.yaml': WORKSPACE, 'modules/zzprobe/module.json': '{}' })
  await assert.rejects(() => addModule(existing, { id: 'zzprobe' }), /已存在/)

  // shell 是真实模块：行 id / 页面 key / 组件基名都会撞
  await assert.rejects(() => addModule(newTree(), { id: 'shell' }), /撞车/)
})

test('add-module 在 pnpm-workspace.yaml 缺 `- modules/*` 时补上', async () => {
  const tree = new FakeTree({ 'pnpm-workspace.yaml': 'packages:\n  - packages/*\n' })
  await addModule(tree, { id: 'zzprobe' })
  assert.match(tree.readText('pnpm-workspace.yaml'), /^packages:\n {2}- modules\/\*$/m)
})

test('add-page 追加页面并建组件 + 页面测试（组件基名用 Panel 后缀避开模块首页）', async () => {
  const tree = newTree()
  await addModule(tree, { id: 'zzprobe' })
  const before = JSON.parse(tree.readText('modules/zzprobe/module.json')).pages.length
  const result = await addPage(tree, { module: 'zzprobe', pageId: 'zzprobe-page' })

  const manifest = JSON.parse(tree.readText('modules/zzprobe/module.json'))
  assert.equal(manifest.pages.length, before + 1)
  const page = manifest.pages[before]
  assert.equal(page.key, 'harness-zzprobe-page')
  assert.equal(page.label, 'Zzprobe Page')
  assert.equal(page.component, 'src/client/ZzprobePagePanel.tsx')
  assert.equal(page.export, 'ZzprobePagePanel')
  // 假 tree 里 collectUsage 看不到刚建的模块，所以只断言「是个数字」；
  // 真实流程里 add-page 会看到已落盘的模块，拿到更大 order（演练里是 92 → 93）
  assert.equal(typeof page.order, 'number')
  assert.ok(page.order >= manifest.pages[0].order)

  assert.ok(tree.exists('modules/zzprobe/src/client/ZzprobePagePanel.tsx'))
  assert.ok(tree.exists('modules/zzprobe/test/zzprobe-page.page.test.mjs'))
  assert.equal(typeof result.callback, 'function')
})

test('add-page 拒绝不存在的模块、非法 page-id、名字撞车', async () => {
  await assert.rejects(() => addPage(newTree(), { module: 'nope', pageId: 'x' }), /模块 nope 不存在/)

  // 撞车拦截（add-page 的 /撞车/ fail 分支）有两支：页面 key 已被占用、组件文件已存在。
  // 新页 key 恒为 `harness-<page-id>`，而现役 12 个页面 key 都是冻结的旧 key
  // （`dsh-horon` / `design-system` / `archify-projects` …，没有一个以 `harness-` 开头），所以
  // **页面 key 撞车在真实清单上构造不出来**——这里用 `options.usage` 注入一份真实 usage 加一条
  // `harness-zzprobe` 把它钉住（`add-page/index.mjs` 的 `usage` 测试口）；组件文件撞车用假 tree 造。
  const realUsage = collectUsage({ root: REPO_ROOT })
  assert.ok(
    [...realUsage.pageKeys].every((key) => !key.startsWith('harness-')),
    '现役页面 key 都不以 harness- 开头（所以要注入 usage 才能造页面 key 撞车）',
  )
  assert.ok(realUsage.pageKeys.has('dsh-horon'), '注入的 usage 基于真实清单（能看到冻结页面 key）')
  const memoryManifest = fs.readFileSync(path.join(REPO_ROOT, 'modules/memory/module.json'), 'utf8')
  // A. 组件文件已存在
  const componentTree = new FakeTree({
    'pnpm-workspace.yaml': WORKSPACE,
    'modules/memory/module.json': memoryManifest,
    'modules/memory/src/client/ZzprobePanel.tsx': '// 夹具：已存在的页面组件\n',
  })
  await assert.rejects(() => addPage(componentTree, { module: 'memory', pageId: 'Zzprobe' }), /kebab-case/)
  await assert.rejects(
    () => addPage(componentTree, { module: 'memory', pageId: 'zzprobe', usage: realUsage }),
    /撞车/,
  )
  assert.equal(componentTree.readText('modules/memory/module.json'), memoryManifest, '撞车时不改清单')
  assert.deepEqual(componentTree.log, [], '撞车时不写任何文件')

  // B. 页面 key 已被占用（注入一条真实 usage + `harness-zzprobe`）
  const keyTree = new FakeTree({
    'pnpm-workspace.yaml': WORKSPACE,
    'modules/memory/module.json': memoryManifest,
  })
  await assert.rejects(
    () =>
      addPage(keyTree, {
        module: 'memory',
        pageId: 'zzprobe',
        usage: { ...realUsage, pageKeys: new Set([...realUsage.pageKeys, 'harness-zzprobe']) },
      }),
    /页面 key harness-zzprobe 已被占用/,
  )
  assert.equal(keyTree.readText('modules/memory/module.json'), memoryManifest, '页面 key 撞车时不改清单')
  assert.deepEqual(keyTree.log, [], '页面 key 撞车时不写任何文件')
})

test('remove-module 删掉整个模块目录，并保护 shell / memory', async () => {
  const tree = newTree()
  await addModule(tree, { id: 'zzprobe' })
  const result = await removeModule(tree, { id: 'zzprobe' })
  assert.deepEqual(tree.list(), ['pnpm-workspace.yaml'])
  assert.equal(typeof result.callback, 'function')

  const protectedTree = new FakeTree({
    'pnpm-workspace.yaml': WORKSPACE,
    'modules/shell/module.json': '{"id":"shell"}',
  })
  await assert.rejects(() => removeModule(protectedTree, { id: 'shell' }), /--force/)
  await assert.rejects(() => removeModule(newTree(), { id: 'zzprobe' }), /不存在/)
})

test('生成器收尾文案：测试数从 verify-baseline.json 现算，待改文件由 pages:check 点名（不再写死 10 包/902/等 M2）', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'generators-next-steps-'))
  fs.mkdirSync(path.join(root, 'tools', 'baseline'), { recursive: true })
  fs.writeFileSync(
    path.join(root, 'tools', 'baseline', 'verify-baseline.json'),
    `${JSON.stringify(
      {
        recordedAt: '2026-12-25T00:00:00.000Z',
        expectedPerPackage: { kernel: 3, 'mod-x': 2 },
        expectedBaseline: { tests: 5, passed: 5, failed: 0, skipped: 0 },
      },
      null,
      2,
    )}\n`,
  )
  const summary = baselineSummary(root)
  assert.deepEqual(summary.names, ['kernel', 'mod-x'])
  assert.equal(summary.packages, 2)
  assert.equal(summary.tests, 5)
  const note = baselineNote(root)
  assert.match(note, /2 个包 \/ 5 个测试（kernel、mod-x）/)
  assert.doesNotMatch(note, /902|10 个包|八旧包|等 M2/)

  const red = renderNextSteps({
    moduleId: 'x',
    pageKey: 'harness-x',
    baseline: note,
    check: {
      ok: false,
      count: 13,
      issues: ['page-catalog.mjs 缺页: harness-x（X，order 41；来源 modules/x/module.json）'],
      files: ['modules/x/module.json（页面清单真源）', 'packages/dsh-harness/tests/pages/baseline.json（K13 实测录制）'],
      commands: ['node tools/harness-manifest/assemble-horon.mjs --repo <Horon clone>'],
    },
  })
  assert.match(red, /页面 harness-x 就绪。接着跑/)
  assert.match(red, /pnpm -s nx run workspace-tools:pages/)
  assert.match(red, /pages:check 未通过/)
  assert.match(red, /page-catalog\.mjs 缺页: harness-x/)
  assert.match(red, /modules\/x\/module\.json/)
  assert.match(red, /assemble-horon\.mjs --repo <Horon clone>/)
  assert.match(red, /生成器不代写 tools\/baseline\/verify-baseline\.json 与 K13 baseline\.json/)
  assert.doesNotMatch(red, /等 M2|八旧包|10 个包/)

  const green = (count) => renderNextSteps({
    moduleId: 'x',
    pageKey: 'harness-x',
    baseline: note,
    check: { ok: true, count, issues: [], files: [], commands: [] },
  })
  assert.match(green(13), /pages:check ok：13 页与 page-catalog\.mjs \/ baseline\.json 一致/)
  assert.match(green(12), /pages:check ok：12 页与 page-catalog\.mjs \/ baseline\.json 一致/)

  // 真实仓库：数字确实来自 verify-baseline.json，而不是代码里写死的常量。
  const realBaseline = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'tools/baseline/verify-baseline.json'), 'utf8'))
  const realSummary = baselineSummary(REPO_ROOT)
  assert.equal(realSummary.tests, realBaseline.expectedBaseline.tests)
  assert.equal(realSummary.packages, Object.keys(realBaseline.expectedPerPackage).length)
})
