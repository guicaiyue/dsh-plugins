// 搬自 packages/dsh-plugin-updater/test/pack.test.mjs「npm pack includes every runtime entry」。
// 模块不再是独立 npm 包（由 dsh-harness 统一打包），所以打包断言换成「模块清单与运行期入口齐全 +
// 清单里的宿主入口文件真实存在」。构建产物里的入口/页面块由 host-pack.test.mjs 覆盖（改完后新增）。
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('模块运行期入口齐全（打包断言在合包后的替代版）', () => {
  const manifest = JSON.parse(readFileSync(path.join(ROOT, 'module.json'), 'utf8'))
  assert.equal(manifest.id, 'distribution')
  for (const required of [
    'index.js',
    'version.js',
    'lib/updater.js',
    'lib/releases.js',
    'lib/http.js',
    'lib/tool.js',
    'client/client.js',
  ]) {
    assert.ok(existsSync(path.join(ROOT, required)), `module is missing ${required}`)
  }
  for (const row of manifest.hostRows) {
    assert.ok(existsSync(path.join(ROOT, row.entry ?? 'src/host/index.ts')), `host row entry missing: ${row.subpath}`)
  }
  for (const page of manifest.pages) {
    assert.ok(existsSync(path.join(ROOT, page.component)), `page component missing: ${page.component}`)
  }
})
