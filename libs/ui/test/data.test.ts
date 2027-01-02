/**
 * 设计系统数据的三套设计、宿主 token 映射与生成物。
 *
 * 从 `packages/dsh-design-system/test/client.mjs` 与 `test/design-switch.test.mjs` 搬过来，
 * 断言强度只升不降：旧包只 grep 生成出来的 JS 单文件，这里改为在类型化数据上比对
 * `design/` 源 JSON（逐值）、kit 全文、陈列页 HTML 与生成物新鲜度。
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { DESIGN_ACTIVE, DESIGN_CSS, DESIGN_META, GALLERY_HTML, HOST_TOKENS, PAGE_CSS, THEME_ROW_CSS } from '../src/index.ts'
import * as galleryEntry from '../src/gallery.ts'
import * as themeEntry from '../src/theme.ts'
import { scopeKitCss } from '../scripts/scoped-kit.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const readJson = (relative: string): any => JSON.parse(fs.readFileSync(path.join(ROOT, relative), 'utf8'))
const readText = (relative: string): string => fs.readFileSync(path.join(ROOT, relative), 'utf8')

const designFiles: any[] = fs
  .readdirSync(path.join(ROOT, 'design', 'designs'))
  .filter((name) => name.endsWith('.json'))
  .sort()
  .map((name) => readJson(`design/designs/${name}`))
const dshMap = readJson('design/dsh-map.json')
const uiSpec = readJson('design/ui-spec.json')

void test('三套设计：id / 名称 / 说明 / 色板都来自 design/designs/*.json', () => {
  assert.equal(DESIGN_ACTIVE, readJson('design/active.json').id, '默认设计来自 design/active.json')
  assert.deepEqual(DESIGN_META.active, DESIGN_ACTIVE)
  assert.deepEqual(
    DESIGN_META.designs.map((design) => design.id).sort(),
    ['mist', 'paper', 'stone'],
    '正好是 stone / mist / paper',
  )
  assert.deepEqual(
    DESIGN_META.designs.map((design) => design.id).sort(),
    designFiles.map((design) => design.id).sort(),
    '生成物里的设计与 design/designs/*.json 一致',
  )

  for (const design of designFiles) {
    const embedded = DESIGN_META.designs.find((candidate) => candidate.id === design.id)
    assert.ok(embedded, `${design.id} 在生成物里`)
    assert.equal(embedded.name, design.name || design.id)
    assert.equal(embedded.desc, design.desc || '')
    assert.deepEqual(embedded.swatch.light, [
      design.palette.light.bg,
      design.palette.light['bg-elev'],
      design.palette.light.accent,
    ])
    assert.deepEqual(embedded.swatch.dark, [
      design.palette.dark.bg,
      design.palette.dark['bg-elev'],
      design.palette.dark.accent,
    ])
  }
  assert.equal(new Set(DESIGN_META.designs.map((design) => design.id)).size, DESIGN_META.designs.length, 'id 唯一')
})

void test('陈列页元数据：颜色角色 / 阶梯 / 组件目录都来自 ui-spec.json', () => {
  assert.deepEqual(
    DESIGN_META.roles.map((role) => role.id),
    Object.keys(uiSpec.roles.color),
    '角色顺序与 ui-spec.json 一致',
  )
  for (const role of DESIGN_META.roles) assert.equal(role.desc, uiSpec.roles.color[role.id])

  assert.deepEqual(
    DESIGN_META.scales.map((scale) => scale.id),
    Object.keys(uiSpec.scales),
  )
  for (const scale of DESIGN_META.scales) {
    assert.equal(scale.var, uiSpec.scales[scale.id].var)
    assert.deepEqual([...scale.steps], uiSpec.scales[scale.id].steps)
  }

  assert.deepEqual(
    DESIGN_META.components.map((component) => component.id),
    Object.keys(uiSpec.components),
  )
  for (const component of DESIGN_META.components) {
    assert.equal(component.class, uiSpec.components[component.id].class)
  }
})

void test('宿主 token 映射：每套设计每个 token 都有 light/dark，取值来自色板与阶梯', () => {
  const expectedNames = [
    ...Object.keys(dshMap.aliases).map((name) => `--dsw-alias-${name}`),
    ...Object.keys(dshMap.radii).map((name) => `--dsw-radius-${name}`),
    ...Object.keys(dshMap.focus || {}),
  ].sort()

  for (const design of designFiles) {
    const tokens = HOST_TOKENS[design.id]
    assert.ok(tokens, `${design.id} 有宿主 token`)
    assert.deepEqual(Object.keys(tokens).sort(), expectedNames, `${design.id} 正好映射文档里的 token`)
    for (const [name, pair] of Object.entries(tokens)) {
      assert.equal(typeof pair.light, 'string', `${design.id} ${name}.light`)
      assert.equal(typeof pair.dark, 'string', `${design.id} ${name}.dark`)
      assert.notEqual(pair.light, '', `${design.id} ${name}.light 非空`)
      assert.notEqual(pair.dark, '', `${design.id} ${name}.dark 非空`)
    }
    const bg = tokens['--dsw-alias-bg-base']
    const brand = tokens['--dsw-alias-brand-primary']
    const radius = tokens['--dsw-radius-sm']
    const focus = tokens['--dsw-focus-ring-color']
    assert.ok(bg && brand && radius && focus, `${design.id} 有 bg-base / brand-primary / radius-sm / focus-ring`)
    assert.equal(bg.light, design.palette.light.bg)
    assert.equal(bg.dark, design.palette.dark.bg)
    assert.equal(brand.light, design.palette.light.accent)
    assert.equal(brand.dark, design.palette.dark.accent)
    assert.equal(radius.light, design.scales.radius.sm)
    assert.equal(radius.dark, design.scales.radius.sm)
    assert.equal(focus.light, design.palette.light.accent)
    assert.equal(focus.dark, design.palette.dark.accent)
  }
})

void test('对话链接和输入框引用使用交互文字色，主要按钮保留强调色', () => {
  for (const { id, palette } of designFiles) {
    const tokens = HOST_TOKENS[id]
    assert.ok(tokens)
    for (const mode of ['dark', 'light'] as const) {
      const colors = palette[mode]
      for (const alias of ['link', 'state-business-primary']) {
        const color: string | undefined = tokens[`--dsw-alias-${alias}`]?.[mode]
        assert.ok(color, `${id} ${mode} ${alias} 有颜色`)
        assert.equal(color, colors['interactive-text'], `${id} ${mode} ${alias}`)
        assert.notEqual(color, colors.text)
      }
      assert.equal(tokens['--dsw-alias-button-primary-fill']?.[mode], colors.accent)
    }
  }
})

void test('作用域 CSS：宿主别名映射到角色变量、三套设计可切换、kit 全文都在', () => {
  // 1) 宿主 --dsw-* 别名在 .dsh-ds 子树里映射到本设计系统的角色变量
  assert.match(DESIGN_CSS, /\.dsh-ds \{[^}]*--dsw-alias-bg-base: var\(--bg\)/)
  assert.match(DESIGN_CSS, /\.dsh-ds \{[^}]*--dsw-radius-sm: var\(--r-sm\)/)
  assert.match(DESIGN_CSS, /body\[data-ds-dark-theme\]/)
  assert.match(DESIGN_CSS, /--dsw-focus-ring-color:/)

  // 2) 三套设计各有一段 html[data-ds-design] 与元素级 data-ds-design 的取值
  for (const design of designFiles) {
    assert.match(DESIGN_CSS, new RegExp(`html\\[data-ds-design="${design.id}"\\]`), `${design.id} 全局段`)
    assert.match(DESIGN_CSS, new RegExp(`\\.dsh-ds\\[data-ds-design="${design.id}"\\]`), `${design.id} 元素级段`)
    const bg = design.palette.light.bg
    assert.ok(DESIGN_CSS.includes(`--bg: ${bg};`), `${design.id} 的 --bg 取值 ${bg} 在 CSS 里`)
  }

  // 3) kit.css 全文都在（不是摘要），但构建期已把类选择器限定到 `.dsh-ds` 子树、动画名加前缀
  const kit = readText('spec/kit.css')
  assert.ok(DESIGN_CSS.endsWith(scopeKitCss(kit)), '限定作用域的 kit 拼在作用域 token 之后')
  assert.ok(!DESIGN_CSS.endsWith(kit), '不再原样拼未限定作用域的 kit')
  assert.match(DESIGN_CSS, /\.dsh-ds \.ds-btn/)
  assert.match(DESIGN_CSS, /\.dsh-ds \.ds-card/)
  assert.match(DESIGN_CSS, /\.dsh-ds \.ds-dialog/)

  // 4) 阶梯变量按 ui-spec.json 生成了每一步
  for (const [key, scale] of Object.entries(uiSpec.scales as Record<string, any>)) {
    for (const step of scale.steps) {
      assert.match(DESIGN_CSS, new RegExp(`--${scale.var}-${String(step)}:`), `${key} 的 --${scale.var}-${step}`)
    }
  }
})

void test('陈列页 HTML：颜色角色 / 阶梯 / 组件 / 三套设计四段齐全且没有残留占位符', () => {
  assert.match(GALLERY_HTML, /<h2>颜色角色<\/h2>/)
  assert.match(GALLERY_HTML, /<h2>组件<\/h2>/)
  assert.match(GALLERY_HTML, /<h2>设计<\/h2>/)
  for (const role of Object.keys(uiSpec.roles.color as Record<string, string>)) {
    assert.ok(GALLERY_HTML.includes(`--${role}`), `陈列页列出角色 --${role}`)
  }
  for (const scale of Object.values(uiSpec.scales as Record<string, any>)) {
    assert.ok(GALLERY_HTML.includes(`--${scale.var}-`), `陈列页列出阶梯 ${scale.var}`)
  }
  for (const design of designFiles) {
    assert.match(GALLERY_HTML, new RegExp(`data-ds-design="${design.id}"`), `${design.id} 预览卡`)
  }
  assert.match(GALLERY_HTML, /dsg-themes/)
  assert.match(GALLERY_HTML, /class="dsg-comp"/)
  // 样本占位符必须被替换掉（每个组件都渲染出真实变体/状态，而不是把 $mod 漏出去）
  assert.doesNotMatch(GALLERY_HTML, /\$mod|\$attrs/)
  assert.ok(!GALLERY_HTML.includes('undefined'))
  const cells = GALLERY_HTML.match(/class="dsg-cell"/g) ?? []
  assert.ok(cells.length >= 100, `陈列页组件格子应覆盖 变体×状态×尺寸（实际 ${cells.length} 个）`)
})

void test('kit 隔离：页面外没有 .dsh-ds 祖先的同名 .ds-btn 不会命中任何规则', () => {
  assert.match(DESIGN_CSS, /@keyframes dsh-ds-spin/)
  assert.match(DESIGN_CSS, /animation: dsh-ds-spin \.7s/)
  assert.match(DESIGN_CSS, /@keyframes dsh-ds-shimmer/)
  assert.match(DESIGN_CSS, /@keyframes dsh-ds-indeterminate/)
  assert.doesNotMatch(DESIGN_CSS, /@keyframes (?!dsh-ds-)/)
  assert.doesNotMatch(DESIGN_CSS, /(?<![A-Za-z0-9_-])ds-(spin|shimmer|indeterminate)\b/)
  // 裸类规则（无 `.dsh-ds` 祖先要求）不存在
  assert.doesNotMatch(DESIGN_CSS, /(^|\})\s*\.ds-btn\s*\{/)
  assert.doesNotMatch(DESIGN_CSS, /(^|\})\s*\[class\^="ds-"\]\s*\{/)
  assert.match(DESIGN_CSS, /\.dsh-ds \[class\^="ds-"\], \.dsh-ds \[class\*=" ds-"\]/)
  assert.match(DESIGN_CSS, /body:not\(\[data-ds-dark-theme\]\) \.dsh-ds \.ds-switch/)
  assert.match(DESIGN_CSS, /:root\[data-motion="reduce"\] \.dsh-ds \.ds-dialog__ask/)
  assert.match(DESIGN_CSS, /\.dsh-ds button\.ds-sortable__summary/)
})

void test('外观主题选择行样式：设置项常驻（THEME_ROW_CSS），不跟陈列页一起卸载', () => {
  for (const cls of ['.dsg-set-row', '.dsg-set-head', '.dsg-set-title', '.dsg-set-desc', '.dsg-set-cards', '.dsg-set-card', '.dsg-set-status']) {
    assert.ok(THEME_ROW_CSS.includes(`.dsh-ds ${cls}`), `THEME_ROW_CSS 有限定版 ${cls}`)
  }
  assert.match(THEME_ROW_CSS, /@container dsg-set \(max-width:359px\)\{\.dsh-ds \.dsg-set-cards/)
  assert.match(THEME_ROW_CSS, /@media \(hover:hover\)\{\.dsh-ds \.dsg-set-card:hover/)
  assert.ok(!THEME_ROW_CSS.includes('.dsg-root'), 'THEME_ROW_CSS 不含设计页外壳')
  assert.ok(!DESIGN_CSS.includes('.dsg-set-card'), 'THEME_ROW_CSS 不混进 DESIGN_CSS')
  assert.ok(!PAGE_CSS.includes('.dsg-set-card'), '外观主题选择行从 PAGE_CSS 拆出')
})

void test('陈列页外壳样式：.dsg-* 齐备，且与 kit.css 分开（页面样式不混进 .ds-* kit）', () => {
  for (const cls of ['.dsg-root', '.dsg-head', '.dsg-switch', '.dsg-mode', '.dsg-body', '.dsg-sec']) {
    assert.ok(PAGE_CSS.includes(cls), `PAGE_CSS 有 ${cls}`)
  }
  assert.ok(!PAGE_CSS.includes('.ds-btn'), 'PAGE_CSS 不重复定义 kit 组件')
  assert.ok(!DESIGN_CSS.includes('.dsg-root'), 'DESIGN_CSS 不含陈列页外壳类')
  assert.ok(PAGE_CSS.trim().length > 0)
})

void test('轻量主题入口不含陈列数据；按需陈列入口不含主题/状态数据', () => {
  const themeSource = readText('src/generated/design-theme.ts')
  const dataSource = readText('src/generated/design-data.ts')
  assert.ok(!themeSource.includes('GALLERY_HTML'), 'design-theme.ts 不含陈列 HTML')
  assert.ok(!themeSource.includes('export const PAGE_CSS'), 'design-theme.ts 不含 PAGE_CSS')
  assert.ok(themeSource.includes('export const DESIGN_CSS'), 'design-theme.ts 含常驻基础样式')
  assert.ok(themeSource.includes('export const THEME_ROW_CSS'), 'design-theme.ts 含选择行样式')
  assert.ok(!dataSource.includes('export const HOST_TOKENS'), 'design-data.ts 不含宿主 token 映射')
  assert.ok(!dataSource.includes('export const DESIGN_CSS'), 'design-data.ts 不含常驻基础样式')
  assert.ok(!('GALLERY_HTML' in themeEntry))
  assert.ok(!('PAGE_CSS' in themeEntry))
  assert.ok(!('DESIGN_CSS' in galleryEntry))
  assert.ok(!('HOST_TOKENS' in galleryEntry))
  // 根入口（`.`）保持旧导出：两半都在
  assert.equal(typeof GALLERY_HTML, 'string')
  assert.equal(typeof PAGE_CSS, 'string')
  assert.equal(typeof DESIGN_CSS, 'string')
  assert.equal(typeof HOST_TOKENS, 'object')
})

void test('生成物是最新的：design/ 或 spec/ 改了没重跑 build 就红', () => {
  const result = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'build.mjs'), '--check'], {
    encoding: 'utf8',
  })
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`)
  assert.match(result.stdout, /是最新的/)
})
