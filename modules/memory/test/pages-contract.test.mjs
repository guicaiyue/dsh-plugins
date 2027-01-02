// modules/memory/test/pages-contract.test.mjs
// 页面清单 / 生成物 / 冻结选择器的契约（node --test，不启动 DSH）。
//
// 六个页面 key / 标签 / order / 导出名是 K13 与旧包 `cockpit.page` 的冻结面（ME2 + ME3 任务书）：
//   dsh-horon（Horon 记忆，20）、horon-graph（Horon 图谱，22）、
//   horon-settings（Horon 配置，25）、horon-maintenance（Horon 维护，30）。
// 改坏 key / order / `data-harness-page` 时这一份必须红（反向验证用）。

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const MODULE_ID = 'memory'
const moduleDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rootDir = path.resolve(moduleDir, '../..')

const readText = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8')
const readJson = (rel) => JSON.parse(readText(rel))

/** 模块自己的客户端源码（src/client 下全部 .ts/.tsx）：查冻结类和页面标记。 */
function clientSourceFiles(dir = path.join(moduleDir, 'src', 'client')) {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...clientSourceFiles(full))
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full)
  }
  return out
}

const manifest = readJson(`modules/${MODULE_ID}/module.json`)

const FROZEN_PAGES = [
  ['dsh-horon', 'Horon 记忆', 20, 'src/client/ConsolePage.tsx', 'ConsolePage'],
  ['horon-graph', 'Horon 图谱', 22, 'src/client/GraphPage.tsx', 'GraphPage'],
  ['horon-settings', 'Horon 配置', 25, 'src/client/SettingsPage.tsx', 'SettingsPage'],
  ['horon-maintenance', 'Horon 维护', 30, 'src/client/MaintenancePage.tsx', 'MaintenancePage'],
  // ME3：旧控制台「审核」「解剖」两视图进驾驶舱（order 31/32，在维护 30 之后、技能 35 之前）。
  ['horon-review', '审核', 31, 'src/client/ReviewPage.tsx', 'ReviewPage'],
  ['horon-dissection', '解剖', 32, 'src/client/DissectionPage.tsx', 'DissectionPage'],
]

test('module.json：六页 key / 标签 / order / 组件 / 导出名与旧包冻结面一致', () => {
  assert.equal(manifest.id, MODULE_ID)
  assert.equal(manifest.client?.slot, 'cockpit.page')
  assert.deepEqual(
    manifest.pages.map((page) => [page.key, page.label, page.order, page.component, page.export]),
    FROZEN_PAGES,
    '页面 key / 标签 / order 必须与旧包一致（MEM2 冻结面）',
  )
  assert.ok(
    !manifest.pages.some((page) => page.key === 'harness-memory'),
    'K6 占位页 harness-memory 已从页面清单里换掉',
  )
  assert.equal(manifest.pages.length, 6, '六个真页面：ME2 的四页 + ME3 的审核/解剖两页')
  for (const page of manifest.pages) {
    const file = path.join(moduleDir, page.component)
    assert.ok(fs.existsSync(file), `页面组件不存在：${page.component}`)
    const source = fs.readFileSync(file, 'utf8')
    assert.match(
      source,
      new RegExp(`export function ${page.export}\\(`),
      `${page.component} 必须导出 ${page.export}（块加载器按清单的 export 取）`,
    )
    // `data-harness-page` 的形状是「模块 id:页面 key」（页面测试与反向验证都靠它）。
    const marker = new RegExp(`(?:['"]data-harness-page['"]\\s*:|data-harness-page\\s*=)\\s*['"]memory:${page.key}['"]`)
    assert.match(source, marker, `${page.component} 根元素缺 data-harness-page="memory:${page.key}"`)
  }
  assert.ok(!fs.existsSync(path.join(moduleDir, 'src/client/MemoryPage.tsx')), '占位页 MemoryPage.tsx 已删')
})

test('装配产物：生成器已把四页写进 modules.ts（清单改了要重生成）', () => {
  const generated = readText('packages/dsh-harness/src/generated/modules.ts')
  for (const [key, label, order, component, exp] of FROZEN_PAGES) {
    const expected = JSON.stringify({
      slot: 'cockpit.page',
      key,
      label,
      order,
      component,
      export: exp,
    })
    assert.ok(generated.includes(expected), `modules.ts 缺页面 ${key} 的生成行：${expected}`)
  }
  assert.ok(!generated.includes('"key":"harness-memory"'), 'modules.ts 不该再有占位页 harness-memory')
  assert.ok(generated.includes('"rowId":"harness-memory"'), '宿主行 harness-memory 仍在')
  assert.deepEqual(manifest.hostRows.map((row) => row.id), ['harness-memory'], '宿主行清单未变')
  assert.deepEqual(manifest.client?.inject, ['slots'], 'client.inject 清单不变')
})

test('页面顺序：20 / 22 / 25 / 30 与其它模块页的相对顺序（K13 基线）', () => {
  const modules = fs
    .readdirSync(path.join(rootDir, 'modules'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(rootDir, 'modules', entry.name, 'module.json')))
    .map((entry) => readJson(`modules/${entry.name}/module.json`))
  const pages = modules
    .flatMap((item) => (item.pages ?? []).map((page) => ({ key: page.key, order: page.order })))
    .sort((a, b) => a.order - b.order || a.key.localeCompare(b.key))
  assert.deepEqual(
    pages.map((page) => page.key),
    [
      'design-system',
      'archify-projects',
      'dsh-horon',
      'horon-graph',
      'horon-settings',
      // CR2：凭证库页（credentials 模块，order 30）搬进模块清单，落在 horon-maintenance（order 30，
      // 同 order 按 key 排序：credentials-vaultwarden < horon-maintenance）之前 —— 与 K13 基线一致。
      'credentials-vaultwarden',
      'horon-maintenance',
      'horon-review',
      'horon-dissection',
      'context-domains',
      'context-domains-presets',
      'context-domains-agents',
      'session-observe',
      'gitnexus-watch',
      'plugin-updater',
      'notification-center',
    ],
    '驾驶舱页的顺序（Horon 六页 20/22/25/30/31/32 夹在架构建模 16 与技能 35 之间；凭证库 30 排在 horon-maintenance 前）',
  )
})

test('K13 选择器与冻结类名：.dshhw-* + h3 标题文案仍在源码里', () => {
  const texts = clientSourceFiles().map((file) => ({ file, text: fs.readFileSync(file, 'utf8') }))
  const has = (pattern) => texts.some(({ text }) => pattern.test(text))

  // 页面根类名（K13 baseline 的 .dshhw-page:has(h3:text-is("Horon 记忆")) 等选择器认这些）。
  assert.ok(has(/dshhw-page dshhw-graph-page dsh-ds/), '图谱页根仍带 .dshhw-graph-page')
  assert.ok(has(/dshhw-page dsh-ds/), '其它三页根仍是 .dshhw-page.dsh-ds')
  // 样式表（拆到 styles.ts）仍有全部四个类族。
  const styles = readText('modules/memory/src/client/styles.ts')
  for (const klass of ['.dshhw-page', '.dshhw-graph-page', '.dshhw-graph-canvas', '.dshhw-actions', '.dshhw-history']) {
    assert.ok(styles.includes(klass), `styles.ts 缺类 ${klass}`)
  }
  // h3 文案来自中文词典（K13 text-is 的四个标题），页面用 t() 取。
  const zh = readText('modules/memory/src/client/kit/messages-zh.ts')
  for (const literal of [
    "title: 'Horon 记忆'",
    "graphTitle: 'Horon 图谱'",
    "sectionTitle: 'Horon 配置'",
    "maintTitle: 'Horon 维护'",
  ]) {
    assert.ok(zh.includes(literal), `中文词典缺页面标题 ${literal}`)
  }
  const keysByComponent = {
    'ConsolePage.tsx': "t('title')",
    'GraphPage.tsx': "t('graphTitle')",
    'SettingsPage.tsx': "t('sectionTitle')",
    'MaintenancePage.tsx': "t('maintTitle')",
  }
  for (const [file, needle] of Object.entries(keysByComponent)) {
    const text = readText(`modules/memory/src/client/${file}`)
    assert.ok(text.includes(needle), `${file} 的 h3 标题没走 ${needle}`)
  }
  // 样式由入口注入（旧包的 Styles 组件已删），可清理的注入在 install 的 effect 里。
  assert.ok(has(/installStyles\(\)/), '入口调用 installStyles')
  const install = readText('modules/memory/src/client/install.ts')
  assert.ok(install.includes("'memory: styles'"), '样式注入挂 ctx.effect')
  assert.ok(install.includes('publishKit'), '入口发布共享套件')
})

test('模块边界：客户端不 import 旧插件包，也不碰 packages/ 源码', () => {
  const forbidden = [/from\s+['"]dsh-horon['"]/, /from\s+['"]@xirizhi\//, /['"]\.\.\/\.\.\/packages\//]
  for (const file of clientSourceFiles()) {
    const text = fs.readFileSync(file, 'utf8')
    for (const pattern of forbidden) {
      assert.ok(!pattern.test(text), `${path.relative(moduleDir, file)} 命中禁用依赖：${pattern}`)
    }
  }
})
