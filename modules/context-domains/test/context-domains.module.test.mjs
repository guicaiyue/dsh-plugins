// modules/context-domains/test/context-domains.module.test.mjs
// 清单、装配产物、对外标识与冻结面的契约（node --test，不启动 DSH）。
//
// 这一份是 CT1（宿主侧）的模块契约：模块清单、装配产物、以及三处跨进程冻结标识
// （路由前缀 /context-domains/api、数据目录 $DSH_HOME/context-domains/、
// 行 id harness-context + 行名 dsh-harness/context）。两个页面 key / 标签 / order 是 CT2 加的
// 冻结面（旧包 `cockpit.page` 槽的同值），也在这里断。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const MODULE_ID = 'context-domains'
const ROW_ID = 'harness-context'
const SUBPATH = 'context'
const ROW_NAME = `dsh-harness/${SUBPATH}`

const moduleDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rootDir = path.resolve(moduleDir, '../..')

const readText = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8')
const readJson = (rel) => JSON.parse(readText(rel))

/** 模块自己的源码（src/ 下全部 .ts/.tsx/.mjs）：用来断言冻结标识真的写在代码里。 */
function sourceFiles(dir = path.join(moduleDir, 'src')) {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...sourceFiles(full))
    else if (/\.(ts|tsx|mjs)$/.test(entry.name)) out.push(full)
  }
  return out
}

const manifest = readJson(`modules/${MODULE_ID}/module.json`)

test('module.json：一行宿主 harness-context（dsh-harness/context）和四个驾驶舱页面', () => {
  assert.equal(manifest.id, MODULE_ID, '模块 id 必须等于目录名')
  assert.equal(manifest.hostRows.length, 1, '宿主侧只有一行（旧包就是一个可单独开关的插件）')
  const row = manifest.hostRows[0]
  assert.equal(row.id, ROW_ID, '行 id 是用户单行开关用的对外契约')
  assert.equal(row.subpath, SUBPATH, '行名 dsh-harness/context 与 exports ./context 靠它')
  assert.deepEqual(row.config ?? {}, {}, '行内配置为空（旧包也没有部署方旋钮）')
  assert.ok(
    fs.existsSync(path.join(moduleDir, row.entry ?? 'src/host/index.ts')),
    `宿主入口不存在：${row.entry}`,
  )
  // 页面 key、标签和顺序用于 cockpit.page 槽和页面验证。
  assert.deepEqual(
    manifest.pages.map((page) => [page.key, page.label, page.order, page.export]),
    [
      ['context-domains', '环境管理', 35, 'SkillsPage'],
      ['context-domains-presets', '旧技能名单迁移', 36, 'SkillPresetManagerPage'],
      ['context-domains-agents', 'Preset', 37, 'default'],
      ['session-observe', '会话观测', 38, 'SessionObservePage'],
    ],
    '环境管理、旧技能名单迁移和 Preset 页的 key、标签及顺序',
  )
  for (const page of manifest.pages) {
    assert.ok(fs.existsSync(path.join(moduleDir, page.component)), `页面组件不存在：${page.component}`)
  }
  // 清单说页面在 `cockpit.page`（keyed 插槽）里；客户端入口的 inject 只需要 slots（两处会话插槽）。
  assert.equal(manifest.client?.slot, 'cockpit.page')
  assert.deepEqual(manifest.client?.inject, ['slots'])
})

test('装配产物：cordis.patch.yml / modules.ts / exports 都带这一行（清单改了要重生成）', () => {
  const patch = readText('packages/dsh-harness/cordis.patch.yml')
  assert.ok(patch.includes(`- id: ${ROW_ID}`), `cordis.patch.yml 缺行 ${ROW_ID}`)
  assert.ok(patch.includes(`name: ${ROW_NAME}`), `cordis.patch.yml 缺行名 ${ROW_NAME}`)
  assert.ok(!patch.includes('harness-context-domains'), '不该再有生成器骨架的行 id')

  const generated = readText('packages/dsh-harness/src/generated/modules.ts')
  assert.ok(generated.includes(`"id":"${MODULE_ID}"`), `modules.ts 缺模块 ${MODULE_ID}`)
  assert.ok(generated.includes(`"rowId":"${ROW_ID}"`), `modules.ts 缺行 ${ROW_ID}`)
  assert.ok(generated.includes(`"rowName":"${ROW_NAME}"`), `modules.ts 缺行名 ${ROW_NAME}`)

  const harnessPkg = readJson('packages/dsh-harness/package.json')
  assert.equal(
    harnessPkg.exports[`./${SUBPATH}`],
    `./lib/modules/${MODULE_ID}/${SUBPATH}.js`,
    'exports 子路径与行名后缀一致',
  )
  assert.ok((harnessPkg.files ?? []).includes('lib'), 'package.json files 缺 lib')
})

test('冻结面：路由前缀 /context-domains/api 与数据目录 $DSH_HOME/context-domains 仍在源码里', () => {
  const texts = sourceFiles().map((file) => ({ file, text: fs.readFileSync(file, 'utf8') }))
  const has = (pattern) => texts.some(({ text }) => pattern.test(text))

  assert.ok(has(/['"]\/context-domains\/api['"]/), '路由前缀常量不见了（contract-guard route.context-domains.prefix）')
  assert.ok(
    has(/path\.join\(dshHome\([^)]*\),\s*['"]context-domains['"]\)/),
    '数据目录拼接不见了（contract-guard data.context-domains.dir）',
  )
  // 数据目录不得改到内核给新模块的默认位置（$DSH_HOME/dsh-harness/modules/<id>/）：
  // 换地方会让已有 state.json / disabled skill 目录读不到。
  for (const { file, text } of texts) {
    assert.ok(
      !text.includes('resolveModuleDataDir'),
      `${path.relative(moduleDir, file)} 不该用 resolveModuleDataDir：数据目录冻结在 $DSH_HOME/context-domains/`,
    )
  }
})

test('模块边界：不 import 任何旧插件包，只依赖 node 内置、libs/* 与模块自己', () => {
  const forbidden = [/from\s+['"]dsh-[a-z-]+['"]/, /from\s+['"]@xirizhi\//, /['"]\.\.\/\.\.\/packages\//]
  for (const file of sourceFiles()) {
    const text = fs.readFileSync(file, 'utf8')
    for (const pattern of forbidden) {
      assert.ok(!pattern.test(text), `${path.relative(moduleDir, file)} 命中禁用的依赖形状：${pattern}`)
    }
  }
})
