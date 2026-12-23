// 打包/产物断言（旧包 pack.test.mjs「npm pack includes every runtime entry」的合包版）。
// 模块不再单发 npm 包，由 dsh-harness 统一打包：断言宿主行入口、页面按需块、exports 与
// 冻结标识都真的进了构建产物（test 目标 dependsOn dsh-harness:build）。
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = path.resolve(ROOT, '../..')
const harness = path.join(repoRoot, 'packages/dsh-harness')

test('模块运行期入口齐全，清单指向真实文件', () => {
  const manifest = JSON.parse(readFileSync(path.join(ROOT, 'module.json'), 'utf8'))
  assert.equal(manifest.id, 'distribution')
  for (const required of [
    'src/host/index.ts',
    'src/host/config.ts',
    'src/host/updater.ts',
    'src/host/http.ts',
    'src/host/tool.ts',
    'src/client/PluginUpdaterPage.tsx',
    'src/client/UpdaterItem.tsx',
    'src/client/view.ts',
    'src/client/api.ts',
    'src/client/styles.ts',
    'src/shared/releases.ts',
    'src/shared/versions.ts',
    'src/shared/sources.ts',
    'src/shared/messages.ts',
  ]) {
    assert.ok(existsSync(path.join(ROOT, required)), `module is missing ${required}`)
  }
  for (const row of manifest.hostRows) {
    assert.ok(existsSync(path.join(ROOT, row.entry ?? 'src/host/index.ts')))
  }
  for (const page of manifest.pages) {
    assert.ok(existsSync(path.join(ROOT, page.component)))
  }
})

test('装配产物：宿主行入口、页面按需块、exports 与冻结标识齐全', () => {
  const harnessPkg = JSON.parse(readFileSync(path.join(harness, 'package.json'), 'utf8'))
  assert.equal(harnessPkg.exports['./distribution'], './lib/modules/distribution/distribution.js')
  assert.ok(harnessPkg.files.includes('lib'), 'package.json files 要带 lib')
  assert.ok(harnessPkg.files.includes('dist'), 'package.json files 要带 dist')

  const hostEntry = path.join(harness, 'lib/modules/distribution/distribution.js')
  assert.ok(existsSync(hostEntry), '宿主行入口没构建出来：先跑 dsh-harness:build')
  const hostText = readFileSync(hostEntry, 'utf8')
  // 冻结面真的进了产物：路由、工具名、受管包名
  assert.ok(hostText.includes('/api/plugin-updater/state'), '宿主产物缺冻结状态路由')
  assert.ok(hostText.includes('/api/plugin-updater/update'), '宿主产物缺更新路由')
  assert.ok(hostText.includes('plugin_updater'), '宿主产物缺冻结工具名')
  assert.ok(hostText.includes('dsh-harness'), '宿主产物缺受管包名')
  assert.equal(hostText.includes('dsh-leftpanel'), false, '宿主产物不该再带兄弟插件名')
  assert.equal(hostText.includes('dsh-mobile-plugin'), false, '宿主产物不该再带兄弟插件名')

  const pageChunk = path.join(harness, 'dist/client.PluginUpdaterPage.js')
  assert.ok(existsSync(pageChunk), '页面按需块没构建出来')
  const chunkText = readFileSync(pageChunk, 'utf8')
  assert.ok(chunkText.startsWith('window.__ModuleLoader__.load({id:"dsh-harness"'), '页面块缺 DSH 模块壳')
  assert.ok(chunkText.includes('chunk:"client.PluginUpdaterPage.js"'), '页面块缺 chunk 字段')
  assert.ok(chunkText.includes('dsh-pu-cockpit dsh-ds'), '页面块缺设计系统作用域根')
  assert.ok(chunkText.includes('distribution:plugin-updater'), '页面块缺 data-harness-page 标记')
  assert.ok(chunkText.includes('/api/plugin-updater/state'), '页面块缺状态路由')
  assert.ok(chunkText.includes('/api/plugin-updater/update'), '页面块缺更新路由')
  assert.equal(chunkText.includes('@deepseek-ai/'), false, '页面块不该依赖 DSH 客户端包')

  const entryText = readFileSync(path.join(harness, 'dist/client.js'), 'utf8')
  assert.ok(
    entryText.includes('require.async("./client.PluginUpdaterPage.js")'),
    '浏览器入口要按需加载本页块',
  )
})
