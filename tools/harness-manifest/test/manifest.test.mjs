import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  ManifestError,
  buildExports,
  buildOutputs,
  loadManifests,
  loadManifestsStrict,
  missingDisableRows,
  renderPatch,
  syncOutputs,
  yamlScalar,
} from '../lib.mjs'

/** 造一个最小的临时仓库：modules/<id>/... 与 packages/dsh-harness/package.json。 */
function makeFixture(modules) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-manifest-'))
  fs.mkdirSync(path.join(root, 'packages', 'dsh-harness'), { recursive: true })
  fs.writeFileSync(
    path.join(root, 'packages', 'dsh-harness', 'package.json'),
    `${JSON.stringify(
      {
        name: 'dsh-harness',
        version: '0.0.0',
        type: 'module',
        engines: { node: '^24.22.3 || >=26.13.1', dsh: '^0.3.0-rc.1' },
        dsh: { bundle: { patch: './cordis.patch.yml' }, client: { platform: 'web' } },
      },
      null,
      2,
    )}\n`,
  )
  for (const [id, module] of Object.entries(modules)) {
    const dir = path.join(root, 'modules', id)
    fs.mkdirSync(path.join(dir, 'src', 'host'), { recursive: true })
    fs.mkdirSync(path.join(dir, 'src', 'client'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'src', 'host', 'index.ts'), 'export const name = "x"\nexport function apply() {}\n')
    const manifest = {
      id,
      name: id,
      hostRows: [{ subpath: id, id: `harness-${id}`, entry: 'src/host/index.ts', config: {} }],
      pages: [{ key: `harness-${id}`, label: id, order: 10, component: `src/client/${id}Page.tsx`, export: `${id}Page` }],
      ...module,
    }
    if (manifest.pages) {
      for (const page of manifest.pages) {
        if (typeof page !== 'object') continue
        fs.writeFileSync(path.join(dir, page.component), 'export const x = 1\n')
      }
    }
    fs.writeFileSync(path.join(dir, 'module.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  }
  return root
}

function cleanup(root) {
  fs.rmSync(root, { recursive: true, force: true })
}

test('合法清单：按目录名排序、字段归一化', () => {
  const root = makeFixture({
    shell: {},
    memory: { client: { slot: 'cockpit.page', inject: ['slots', 'locale'] } },
  })
  try {
    const modules = loadManifestsStrict(root)
    assert.deepEqual(modules.map((m) => m.id), ['memory', 'shell'])
    assert.deepEqual(modules[0].client.inject, ['slots', 'locale'])
    assert.deepEqual(modules[1].client, { slot: 'cockpit.page', inject: ['slots'] })
    assert.equal(modules[0].hostRows[0].entry, 'src/host/index.ts')
    assert.equal(modules[1].pages[0].export, 'shellPage')
  } finally {
    cleanup(root)
  }
})

test('校验：id 与目录不一致、重复 key、缺文件、重名组件都报出来', () => {
  const root = makeFixture({ shell: {} })
  try {
    const file = path.join(root, 'modules', 'shell', 'module.json')
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'))
    manifest.id = 'wrong'
    manifest.pages = [
      { key: 'harness-shell', label: 'A', component: 'src/client/Missing.tsx', export: 'A' },
      { key: 'harness-shell', label: 'B', component: 'src/client/Dup.tsx', export: 'B' },
      { key: 'other-page', label: 'C', component: 'src/client/nested/Dup.tsx', export: 'C' },
    ]
    fs.mkdirSync(path.join(root, 'modules', 'shell', 'src', 'client', 'nested'), { recursive: true })
    fs.writeFileSync(path.join(root, 'modules', 'shell', 'src', 'client', 'Dup.tsx'), 'export const B = 1\n')
    fs.writeFileSync(path.join(root, 'modules', 'shell', 'src', 'client', 'nested', 'Dup.tsx'), 'export const C = 1\n')
    fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`)
    const { issues } = loadManifests(root)
    const text = issues.join('\n')
    assert.match(text, /必须与目录名 "shell" 一致/)
    assert.match(text, /页面 key "harness-shell" 已在/)
    assert.match(text, /文件不存在（src\/client\/Missing\.tsx）/)
    // 不同目录下的同名组件文件会让浏览器块撞名（client.Dup.js），必须报。
    assert.match(text, /文件名 "Dup" 与 .* 重名/)
    assert.throws(() => loadManifestsStrict(root), ManifestError)
  } finally {
    cleanup(root)
  }
})

test('校验：空 hostRows、重复 subpath / 行 id、越界路径、未知字段', () => {
  const root = makeFixture({ shell: {} })
  try {
    const file = path.join(root, 'modules', 'shell', 'module.json')
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'))
    manifest.hostRows = [
      { subpath: 'shell', id: 'harness-shell', entry: '../escape.ts', config: {} },
      { subpath: 'shell', id: 'harness-shell', entry: 'src/host/index.ts', config: {} },
    ]
    manifest.surprise = true
    fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`)
    const { issues } = loadManifests(root)
    const text = issues.join('\n')
    assert.match(text, /不能包含 \. 或 \.\. 片段/)
    assert.match(text, /subpath "shell" 已在/)
    assert.match(text, /行 id "harness-shell" 已在/)
    // 未知顶层字段不会漏掉：module loader 会把它原样交给使用方 → 必须报。
    assert.match(text, /surprise/)
  } finally {
    cleanup(root)
  }
})

test('生成：patch 有根行 + 模块行（行名统一 dsh-harness/<subpath>），exports/files 正确', () => {
  const root = makeFixture({ shell: {}, memory: {} })
  try {
    const { modules } = loadManifests(root)
    const patch = renderPatch(modules)
    assert.match(patch, /- id: dsh-harness\n      name: dsh-harness/)
    assert.match(patch, /- id: harness-memory\n      name: dsh-harness\/memory\n      config: \{\}/)
    assert.match(patch, /- id: harness-shell\n      name: dsh-harness\/shell\n      config: \{\}/)
    assert.ok(!patch.includes('dsh-harness/memory/memory'), '行名不能出现第二种写法')
    const exports = buildExports(modules)
    assert.equal(exports['.'], './lib/index.js')
    assert.equal(exports['./client'], './dist/client.js')
    assert.equal(exports['./shell'], './lib/modules/shell/shell.js')
    assert.equal(exports['./memory'], './lib/modules/memory/memory.js')
    assert.equal(exports['./package.json'], './package.json')
    const { files } = buildOutputs(root)
    const pkg = files.find((f) => f.kind.startsWith('package.json'))
    const parsed = JSON.parse(pkg.content)
    assert.ok(parsed.files.includes('dist'), 'files 必须含产物目录 dist')
    assert.ok(parsed.files.includes('lib'))
    assert.ok(parsed.files.includes('cordis.patch.yml'))
    assert.equal(parsed.dsh.bundle.patch, './cordis.patch.yml')
    assert.equal(parsed.engines.dsh, '^0.3.0-rc.1')
  } finally {
    cleanup(root)
  }
})

test('disableRows：停用行写进 patch 顶层（insert 之前），包名加引号；不能停用模块行/根行，重复停用要报', () => {
  const root = makeFixture({
    cave: { disableRows: [{ id: 'credentials', name: '@deepseek-ai/dsh-credentials-local' }] },
  })
  try {
    const modules = loadManifestsStrict(root)
    const patch = renderPatch(modules)
    assert.match(
      patch,
      /^# 停用内置\/其它行[^\n]*\n- id: credentials\n  name: '@deepseek-ai\/dsh-credentials-local'\n  disabled: true\n\n- insert:/m,
      '停用行必须在 insert 之前，且 name 是带引号的 YAML 标量',
    )
    assert.ok(patch.indexOf('- id: credentials') < patch.indexOf('- insert:'))
    assert.equal(yamlScalar('dsh-harness/shell'), 'dsh-harness/shell')
    assert.equal(yamlScalar('@deepseek-ai/dsh-credentials-local'), "'@deepseek-ai/dsh-credentials-local'")

    const file = path.join(root, 'modules', 'cave', 'module.json')
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'))
    manifest.disableRows = [{ id: 'harness-cave' }, { id: 'dsh-harness' }, { id: 'credentials' }, { id: 'credentials' }]
    fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`)
    const { issues } = loadManifests(root)
    const text = issues.join('\n')
    assert.match(text, /disableRows 里的 "harness-cave" 是 .* 声明的宿主行/)
    assert.match(text, /不能停用根行/)
    assert.match(text, /行 id "credentials" 已被 .* 停用/)
  } finally {
    cleanup(root)
  }
})

test('disableRows 快门禁：清单声明了停用行，patch 必须带 - id + disabled: true（生成器自检 + --check 点名 + missingDisableRows）', () => {
  const root = makeFixture({
    cave: { disableRows: [{ id: 'credentials', name: '@deepseek-ai/dsh-credentials-local' }] },
  })
  try {
    const patchPath = path.join(root, 'packages', 'dsh-harness', 'cordis.patch.yml')
    // 正：生成后停用行齐全，--check 绿，missingDisableRows 空。
    syncOutputs(root, { check: false })
    const patch = fs.readFileSync(patchPath, 'utf8')
    assert.deepEqual(missingDisableRows(patch, loadManifestsStrict(root)), [])
    assert.equal(syncOutputs(root, { check: true }).differing.length, 0)

    // 反 1：手工删掉那条停用块（清单仍声明）→ --check 红，原因点名 disableRows/停用行。
    const withoutBlock = patch.replace(
      /- id: credentials\n  name: '@deepseek-ai\/dsh-credentials-local'\n  disabled: true\n\n/m,
      '',
    )
    assert.notEqual(withoutBlock, patch, 'the generated patch really contains the disable block')
    fs.writeFileSync(patchPath, withoutBlock)
    const missingEntry = syncOutputs(root, { check: true })
    assert.deepEqual(missingEntry.differing.map((d) => d.path), ['packages/dsh-harness/cordis.patch.yml'])
    assert.match(missingEntry.differing[0].reason, /disableRows|停用行/)

    // 反 2：missingDisableRows 自己认三种坏形状：没有 disabled: true、disabled 放到 insert 之后、整块没有。
    const modules = loadManifestsStrict(root)
    assert.deepEqual(missingDisableRows('- id: credentials\n  name: x\n\n- insert:\n  - id: r\n', modules), ['credentials'])
    assert.deepEqual(
      missingDisableRows('- id: credentials\n\n- insert:\n  - id: credentials\n    disabled: true\n', modules),
      ['credentials'],
    )
    assert.deepEqual(missingDisableRows('- insert:\n  - id: r\n', modules), ['credentials'])

    // 还原后绿。
    syncOutputs(root, { check: false })
    assert.equal(syncOutputs(root, { check: true }).differing.length, 0)
  } finally {
    cleanup(root)
  }
})

test('--check：没生成时报缺失；生成后通过；改了清单不重生成必须失败并指出文件', () => {
  const root = makeFixture({ shell: {}, memory: {} })
  try {
    const before = syncOutputs(root, { check: true })
    assert.equal(before.differing.length, 3)
    assert.deepEqual(before.differing.map((d) => d.path).sort(), [
      'packages/dsh-harness/cordis.patch.yml',
      'packages/dsh-harness/package.json',
      'packages/dsh-harness/src/generated/modules.ts',
    ])
    const written = syncOutputs(root, { check: false })
    assert.equal(written.written.length, 3)
    assert.equal(syncOutputs(root, { check: true }).differing.length, 0)

    // 改一个页面 label：只影响 generated modules.ts
    const manifestFile = path.join(root, 'modules', 'shell', 'module.json')
    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'))
    manifest.pages[0].label = 'Shell 改名'
    fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`)
    const afterLabel = syncOutputs(root, { check: true })
    assert.deepEqual(afterLabel.differing.map((d) => d.path), ['packages/dsh-harness/src/generated/modules.ts'])

    // 加一个模块：patch 与 package.json 也要变
    fs.mkdirSync(path.join(root, 'modules', 'extra', 'src', 'host'), { recursive: true })
    fs.mkdirSync(path.join(root, 'modules', 'extra', 'src', 'client'), { recursive: true })
    fs.writeFileSync(path.join(root, 'modules', 'extra', 'src', 'host', 'index.ts'), 'export const name = "e"\n')
    fs.writeFileSync(path.join(root, 'modules', 'extra', 'src', 'client', 'ExtraPage.tsx'), 'export const Extra = 1\n')
    fs.writeFileSync(
      path.join(root, 'modules', 'extra', 'module.json'),
      `${JSON.stringify(
        {
          id: 'extra',
          name: 'Extra',
          hostRows: [{ subpath: 'extra', id: 'harness-extra', config: {} }],
          pages: [{ key: 'harness-extra', label: 'Extra', component: 'src/client/ExtraPage.tsx', export: 'Extra' }],
        },
        null,
        2,
      )}\n`,
    )
    const afterAdd = syncOutputs(root, { check: true })
    const paths = afterAdd.differing.map((d) => d.path).sort()
    assert.deepEqual(paths, [
      'packages/dsh-harness/cordis.patch.yml',
      'packages/dsh-harness/package.json',
      'packages/dsh-harness/src/generated/modules.ts',
    ])
    // 重新生成后恢复绿
    syncOutputs(root, { check: false })
    assert.equal(syncOutputs(root, { check: true }).differing.length, 0)
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'packages', 'dsh-harness', 'package.json'), 'utf8'))
    assert.equal(pkg.exports['./extra'], './lib/modules/extra/extra.js')
  } finally {
    cleanup(root)
  }
})

test('--check 能抓到 package.json 被手改 exports', () => {
  const root = makeFixture({ shell: {} })
  try {
    syncOutputs(root, { check: false })
    const pkgFile = path.join(root, 'packages', 'dsh-harness', 'package.json')
    const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'))
    pkg.exports['./shell'] = './lib/modules/shell/index.js'
    fs.writeFileSync(pkgFile, `${JSON.stringify(pkg, null, 2)}\n`)
    const result = syncOutputs(root, { check: true })
    assert.deepEqual(result.differing.map((d) => d.path), ['packages/dsh-harness/package.json'])
  } finally {
    cleanup(root)
  }
})
