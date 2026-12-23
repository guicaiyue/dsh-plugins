// modules/credentials/test/credentials.module.test.mjs —— 清单与装配产物的契约（node --test，不需要启动 DSH）。
// 由生成器 tools/generators/add-module 产出；改 module.json 后先跑 `pnpm -s nx run dsh-harness:manifest:write`。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const MODULE_ID = 'credentials'
const moduleDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rootDir = path.resolve(moduleDir, '../..')

const readText = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8')
const readJson = (rel) => JSON.parse(readText(rel))

test('module.json 与目录名一致，宿主行与页面都指向真实文件', () => {
  const manifest = readJson('modules/' + MODULE_ID + '/module.json')
  assert.equal(manifest.id, MODULE_ID)
  assert.ok(manifest.hostRows.length >= 1, 'hostRows 不能为空')
  const row = manifest.hostRows[0]
  assert.equal(row.id, 'harness-credentials')
  assert.equal(row.subpath, 'credentials')
  assert.ok(fs.existsSync(path.join(moduleDir, row.entry ?? 'src/host/index.ts')), '宿主入口文件不存在')
  // 凭证页面（凭证库）留 CR2；本轮清单只有宿主行，页面列表为空是刻意的。
  assert.ok(Array.isArray(manifest.pages), 'pages 必须是数组')
  for (const page of manifest.pages) {
    const component = path.join(moduleDir, page.component)
    assert.ok(fs.existsSync(component), '页面组件不存在：' + page.component)
    const source = fs.readFileSync(component, 'utf8')
    assert.ok(source.includes('export function ' + page.export + '('), '组件缺少导出 ' + page.export)
    assert.ok(source.includes('data-harness-page="' + MODULE_ID + ':' + page.key + '"'), '组件缺少根元素标记')
  }
})

test('装配产物里有这个模块的行与页面（清单改了要重生成）', () => {
  const patch = readText('packages/dsh-harness/cordis.patch.yml')
  assert.ok(patch.includes('- id: harness-credentials'), 'cordis.patch.yml 缺行 harness-credentials')
  assert.ok(patch.includes('name: dsh-harness/credentials'), 'cordis.patch.yml 缺行名 dsh-harness/credentials')
  const generated = readText('packages/dsh-harness/src/generated/modules.ts')
  assert.ok(generated.includes('"id":"' + MODULE_ID + '"'), 'src/generated/modules.ts 缺模块 ' + MODULE_ID)
  const manifest = readJson('modules/' + MODULE_ID + '/module.json')
  for (const page of manifest.pages) {
    assert.ok(generated.includes('"key":"' + page.key + '"'), 'src/generated/modules.ts 缺页面 ' + page.key)
  }
  const harnessPkg = readJson('packages/dsh-harness/package.json')
  assert.equal(harnessPkg.exports['./' + MODULE_ID], './lib/modules/' + MODULE_ID + '/credentials.js')
  assert.ok((harnessPkg.files ?? []).includes('lib'), 'package.json files 缺 lib')
})
