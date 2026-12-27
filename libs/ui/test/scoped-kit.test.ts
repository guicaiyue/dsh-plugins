/**
 * kit 限定作用域与动画名前缀（`scripts/scoped-kit.mjs`）。
 *
 * 隔离反测的静态半边：页面外（没有 `.dsh-ds` 祖先）的同名 `.ds-btn` 不会命中任何规则；
 * `@media` / `@container` / `@starting-style` 里的规则同样限定；`@keyframes` 帧不动。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { scopeKitCss, scopeKitSelector, splitSelectorList } from '../scripts/scoped-kit.mjs'

void test('单个选择器：在第一个 .ds-* 所在复合选择器前插 `.dsh-ds `', () => {
  assert.equal(scopeKitSelector('.ds-btn'), '.dsh-ds .ds-btn')
  assert.equal(
    scopeKitSelector('body:not([data-ds-dark-theme]) .ds-switch:not([aria-checked="true"], .is-checked)'),
    'body:not([data-ds-dark-theme]) .dsh-ds .ds-switch:not([aria-checked="true"], .is-checked)',
  )
  assert.equal(scopeKitSelector(':root[data-motion="reduce"] .ds-dialog__ask'), ':root[data-motion="reduce"] .dsh-ds .ds-dialog__ask')
  assert.equal(scopeKitSelector('button.ds-sortable__summary'), '.dsh-ds button.ds-sortable__summary')
  assert.equal(scopeKitSelector('[class^="ds-"] *'), '.dsh-ds [class^="ds-"] *')
  assert.equal(scopeKitSelector('.ds-seg.is-selected .ds-seg__item:first-child'), '.dsh-ds .ds-seg.is-selected .ds-seg__item:first-child')
  assert.equal(scopeKitSelector('.ds-btn > .ds-icon'), '.dsh-ds .ds-btn > .ds-icon')
  assert.equal(scopeKitSelector('.dsh-ds .ds-btn'), '.dsh-ds .ds-btn', '幂等：已限定不重复加')
  assert.equal(scopeKitSelector('from'), 'from', 'keyframes 帧原样')
})

void test('只按顶层逗号拆选择器（:is() / [attr] 里的逗号不拆）', () => {
  assert.deepEqual(splitSelectorList('.ds-btn:is(:hover, .is-hover), .ds-input::placeholder'), [
    '.ds-btn:is(:hover, .is-hover)',
    ' .ds-input::placeholder',
  ])
  assert.deepEqual(splitSelectorList('[aria-checked="true,false"], .ds-x'), ['[aria-checked="true,false"]', ' .ds-x'])
})

void test('完整 kit：所有规则限定到 .dsh-ds，动画名与引用一起加前缀', () => {
  const source = `
/* comment */
.ds-btn, .ds-card > .ds-btn { color: var(--text); }
body:not([data-ds-dark-theme]) .ds-chip:is(.a, .b) { color: red; }
@media (pointer: coarse) { .ds-select-menu__item { min-height: 44px; } }
@container (max-width: 599px) { .ds-stack { gap: 4px; } }
@starting-style { .ds-dialog__ask { opacity: 0; } }
@keyframes ds-spin { to { transform: rotate(360deg); } }
@keyframes ds-indeterminate { 0% { transform: translateX(-100%); } 100% { transform: translateX(260%); } }
.ds-btn.is-loading::after { animation: ds-spin .7s linear infinite; }
.ds-progress { animation: ds-indeterminate 1.4s var(--ease) infinite; }
`
  const out = scopeKitCss(source)
  assert.match(out, /\.dsh-ds \.ds-btn, \.dsh-ds \.ds-card > \.ds-btn/)
  assert.match(out, /body:not\(\[data-ds-dark-theme\]\) \.dsh-ds \.ds-chip:is\(\.a, \.b\)/)
  assert.match(out, /@media \(pointer: coarse\) \{\.dsh-ds \.ds-select-menu__item/)
  assert.match(out, /@container \(max-width: 599px\) \{\.dsh-ds \.ds-stack/)
  assert.match(out, /@starting-style \{\.dsh-ds \.ds-dialog__ask/)
  assert.match(out, /@keyframes dsh-ds-spin \{ to \{ transform: rotate\(360deg\); \} \}/, 'keyframes 帧内容不动')
  assert.match(out, /@keyframes dsh-ds-indeterminate \{ 0% \{/)
  assert.match(out, /animation: dsh-ds-spin \.7s linear infinite/)
  assert.match(out, /animation: dsh-ds-indeterminate 1\.4s/)
  assert.doesNotMatch(out, /(?<![A-Za-z0-9_-])ds-(spin|indeterminate)\b/, '没有未加前缀的动画名')
  // 页面外裸 `.ds-btn` 规则不存在（每个含 .ds- 的选择器都有 .dsh-ds 祖先要求）
  assert.doesNotMatch(out, /(^|\})\s*\.ds-btn\s*\{/, '不存在裸 .ds-btn 规则')
})

void test('源 kit.css 的规则全部被限定；没有任何规则只写裸 .ds-*', () => {
  const css = fs.readFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'spec', 'kit.css'),
    'utf8',
  )
  const out = scopeKitCss(css)
  assert.doesNotMatch(out, /@keyframes (?!dsh-ds-)/, '所有 @keyframes 都带 dsh-ds- 前缀')
  assert.doesNotMatch(out, /(?<![A-Za-z0-9_-])ds-(spin|shimmer|indeterminate)\b/)
  assert.doesNotMatch(out, /\/\*/, '注释已去掉')
  // 除 keyframes 帧以外的规则头都必须带 .dsh-ds
  const headers = [...out.matchAll(/([^{}]+)\{/g)].map((match) => (match[1] ?? '').trim())
  const rules = headers.filter(
    (header) => !header.startsWith('@') && header !== 'from' && header !== 'to' && !/^[\d.]+%$/.test(header),
  )
  assert.ok(rules.length > 300, `规则数 ${rules.length}`)
  for (const header of rules) {
    for (const selector of splitSelectorList(header)) {
      assert.ok(selector.includes('.dsh-ds'), `未限定作用域：${selector}`)
    }
  }
})
