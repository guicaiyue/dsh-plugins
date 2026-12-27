/**
 * 契约与静态约束检查（node --test，无需 DOM）：
 * - contracts.json 与 libs/ui/design/ui-spec.json 的 51 项契约一一对应（class/tier 同源）；
 * - ready 项的导出名确实在组件导出表里；
 * - kit 缺的类由 styles.ts 补齐（或标记 planned）；
 * - 生产源码只从宿主包根导入（不碰 /client 与 /src/* 子路径），模态组件确实接了宿主行为 hook；
 * - UI_REACT_CSS 不含颜色字面量，且带 reduced-motion 兜底。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { UI_REACT_CSS } from '../src/styles.ts'

/** 按顶层逗号拆选择器列表（忽略 :is(...) / 属性里的逗号）；照 libs/ui 的 scoped-kit 语义。 */
function splitSelectorList(selector: string): string[] {
  const out: string[] = []
  let start = 0
  let paren = 0
  let bracket = 0
  let quote = ''
  for (let i = 0; i < selector.length; i += 1) {
    const ch = selector[i]
    if (quote !== '') {
      if (ch === quote && selector[i - 1] !== '\\') quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '(') paren += 1
    else if (ch === ')') paren -= 1
    else if (ch === '[') bracket += 1
    else if (ch === ']') bracket -= 1
    if (ch === ',' && paren === 0 && bracket === 0) {
      out.push(selector.slice(start, i))
      start = i + 1
    }
  }
  out.push(selector.slice(start))
  return out
}

const root = resolve(import.meta.dirname, '..')
const repo = resolve(root, '..', '..')

const spec = JSON.parse(readFileSync(join(repo, 'libs/ui/design/ui-spec.json'), 'utf8')) as {
  components: Record<string, { class: string; tier: string }>
}
const contractsFile = JSON.parse(readFileSync(join(root, 'src/contracts.json'), 'utf8')) as {
  contracts: Array<{ name: string; class: string; tier: string; status: string; export?: string; notes?: string }>
  kitGaps: Array<{ contract: string; class: string }>
}
const indexSource = readFileSync(join(root, 'src/index.ts'), 'utf8')
const componentsIndexSource = readFileSync(join(root, 'src/components/index.ts'), 'utf8')

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...sourceFiles(full))
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full)
  }
  return out
}

void test('contracts.json 与 ui-spec.json 的 51 项契约一一对应，class 与 tier 同源', () => {
  const specNames = Object.keys(spec.components).sort()
  const contractNames = contractsFile.contracts.map((entry) => entry.name).sort()
  assert.equal(specNames.length, 51)
  assert.deepEqual(contractNames, specNames)
  assert.equal(new Set(contractNames).size, 51)
  for (const entry of contractsFile.contracts) {
    const source = spec.components[entry.name]
    assert.ok(source, `ui-spec 缺少 ${entry.name}`)
    assert.equal(entry.class, source.class, `${entry.name} 的 class 与 ui-spec 不一致`)
    assert.equal(entry.tier, source.tier, `${entry.name} 的 tier 与 ui-spec 不一致`)
  }
})

void test('status 只取 ready/planned/deprecated；ready 有导出名且出现在导出表，planned 没有导出名', () => {
  const statuses = new Set(['ready', 'planned', 'deprecated'])
  const planned: string[] = []
  for (const entry of contractsFile.contracts) {
    assert.ok(statuses.has(entry.status), `${entry.name} 的 status 非法：${entry.status}`)
    if (entry.status === 'ready') {
      assert.ok(entry.export, `${entry.name} 标 ready 但没有 export`)
      for (const name of entry.export.split(',').map((part) => part.trim())) {
        assert.match(name, /^[A-Z][A-Za-z0-9]*$/, `${entry.name} 的导出名不合法：${name}`)
        assert.match(
          componentsIndexSource,
          new RegExp(`export \\{[^}]*\\b${name}\\b[^}]*\\}`),
          `${entry.name} 的导出 ${name} 不在 components/index.ts`,
        )
      }
    } else {
      assert.equal(entry.export, undefined, `${entry.name} 非 ready 却声明了 export`)
    }
    if (entry.status === 'planned') planned.push(entry.name)
  }
  assert.deepEqual(planned.sort(), [
    'combobox',
    'command-palette',
    'context-menu',
    'date-picker',
    'file-upload',
    'hover-card',
    'slider',
    'sortable-list',
  ])
  const ready = contractsFile.contracts.filter((entry) => entry.status === 'ready')
  assert.equal(ready.length, 43)
  assert.equal(planned.length, 8)
})

void test('kit 缺失的 15 个类：ready 的由 UI_REACT_CSS 补上，planned 的留给 theme 补 kit', () => {
  assert.equal(contractsFile.kitGaps.length, 15)
  for (const gap of contractsFile.kitGaps) {
    const entry = contractsFile.contracts.find((candidate) => candidate.name === gap.contract)
    assert.ok(entry, `kitGaps 里的 ${gap.contract} 不在 contracts 中`)
    assert.equal(entry.class, gap.class)
    if (entry.status === 'ready') {
      assert.ok(
        UI_REACT_CSS.includes(`.${gap.class}`),
        `ready 契约 ${gap.contract} 的类 .${gap.class} 未在 styles.ts 补齐`,
      )
    }
  }
})

void test('UI_REACT_CSS：无颜色字面量、无模板插值、含 reduced-motion 兜底、所有类名 ds- 前缀', () => {
  assert.equal(UI_REACT_CSS.includes('${'), false, 'UI_REACT_CSS 不应有模板插值')
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(UI_REACT_CSS), false, 'UI_REACT_CSS 出现十六进制颜色')
  assert.equal(/\brgba?\(/.test(UI_REACT_CSS), false, 'UI_REACT_CSS 出现 rgb/rgba')
  assert.equal(/\bhsla?\(/.test(UI_REACT_CSS), false, 'UI_REACT_CSS 出现 hsl/hsla')
  assert.ok(UI_REACT_CSS.includes('@media (prefers-reduced-motion: reduce)'))
  assert.ok(UI_REACT_CSS.includes('color-mix(in srgb, var(--'))
  const classes = [...UI_REACT_CSS.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)]
    .map((match) => match[1])
    .filter((name): name is string => name !== undefined)
  assert.ok(classes.length > 30)
  for (const name of classes) {
    assert.ok(
      name.startsWith('ds-') || name === 'dsh-ds' || name.startsWith('is-'),
      `UI_REACT_CSS 出现非 ds-/is- 类名：.${name}`,
    )
  }
})

void test('UI_REACT_CSS 与限定版 kit 同形：每个选择器以 `.dsh-ds ` 限定，动画名带 dsh-ds- 前缀', () => {
  // 去掉 @keyframes 块（帧选择器 from/to 不是文档选择器），再把 @media 头当分隔符跳过。
  const css = UI_REACT_CSS
    .replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '')
    .replace(/@media[^{]*\{/g, ' ')
  const headers = [...css.matchAll(/([^{}]+)\{/g)]
    .map((match) => (match[1] ?? '').trim())
    .filter((header) => header.length > 0 && !header.startsWith('@'))
  assert.ok(headers.length > 40, `选择器数量异常：${headers.length}`)
  for (const header of headers) {
    for (const selector of splitSelectorList(header)) {
      const trimmed = selector.trim()
      assert.ok(
        trimmed.startsWith('.dsh-ds '),
        `选择器未限定 .dsh-ds：${trimmed}`,
      )
    }
  }
  assert.ok(UI_REACT_CSS.includes('.dsh-ds .ds-drawer__scrim'))
  assert.ok(UI_REACT_CSS.includes('animation: dsh-ds-spin'))
  assert.ok(UI_REACT_CSS.includes('@keyframes dsh-ds-drawer-in'))
  assert.equal(/(^|[^-\w])ds-spin\b/.test(UI_REACT_CSS), false, '不应再引用未加前缀的 ds-spin')
  assert.equal(UI_REACT_CSS.includes('@keyframes ds-'), false, 'keyframes 名字必须带 dsh-ds- 前缀')
})

void test('入口与 /styles 不共享模块：index 不导出样式，styles.ts 无 import（纯字符串）', () => {
  const stylesSource = readFileSync(join(root, 'src/styles.ts'), 'utf8')
  assert.equal(/^import\s/m.test(stylesSource), false, 'styles.ts 不能有 import 语句')
  assert.equal(indexSource.includes("from './styles.ts'"), false, '根入口不应引用 styles.ts')
  assert.equal(/export\s+\{[^}]*UI_REACT_CSS/.test(indexSource), false, '根入口不应导出 UI_REACT_CSS')
  assert.equal(
    /export\s+\{[^}]*injectUIReactStyles/.test(indexSource),
    false,
    'inject 只从 /styles 导出',
  )
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
    exports: Record<string, string | { default?: string; types?: string }>
  }
  const stylesExport = pkg.exports['./styles']
  assert.equal(typeof stylesExport === 'string' ? stylesExport : stylesExport?.default, './src/styles.ts')
  assert.match(stylesSource, /export const UI_REACT_CSS = `/)
  assert.match(stylesSource, /export function injectUIReactStyles\(/)
})

void test('生产源码只从宿主包根导入（禁止 /client 与 /src/* 子路径）', () => {
  const files = sourceFiles(join(root, 'src'))
  const offenders: string[] = []
  for (const file of files) {
    const text = readFileSync(file, 'utf8')
    if (/dsh-client-ui-primitives\/(client|src\/)/.test(text)) {
      offenders.push(file)
    }
  }
  assert.deepEqual(offenders, [], '生产源码不应从宿主 /client 或 /src/* 导入')
  const importers = files.filter((file) => /from '@deepseek-ai\/dsh-client-ui-primitives'/.test(readFileSync(file, 'utf8')))
  assert.ok(importers.length >= 4, 'Dialog/Drawer/Menu/Popover 应从宿主包根导入行为 hook')
})

void test('模态与浮层确实接线宿主的 useModalLayer / useDismissOnOutsidePointer', () => {
  const dialog = readFileSync(join(root, 'src/components/Dialog.tsx'), 'utf8')
  const drawer = readFileSync(join(root, 'src/components/Drawer.tsx'), 'utf8')
  const menu = readFileSync(join(root, 'src/components/Menu.tsx'), 'utf8')
  const popover = readFileSync(join(root, 'src/components/Popover.tsx'), 'utf8')
  assert.match(dialog, /useModalLayer\(/)
  assert.match(drawer, /useModalLayer\(/)
  assert.match(menu, /useDismissOnOutsidePointer\(/)
  assert.match(popover, /useDismissOnOutsidePointer\(/)
  assert.match(dialog, /data-modal-autofocus/)
  assert.equal(/\bReact\b/.test(dialog), false, 'Dialog 不应依赖 React 默认导入')
})

void test('根入口再导出契约组件、行为层与 reduced-motion hook', () => {
  assert.match(indexSource, /export \* from '\.\/components\/index\.ts'/)
  assert.match(indexSource, /export \* from '\.\/behavior\/index\.ts'/)
  assert.match(indexSource, /export \{ useReducedMotion \}/)
  const shortcut = readFileSync(join(root, 'src/components/IconButton.tsx'), 'utf8')
  assert.match(shortcut, /aria-label=\{label\}/)
  assert.match(shortcut, /Tooltip/)
})
