/**
 * 把 `.ds-*` kit 的类选择器限定到 `.dsh-ds` 子树，并给动画名加前缀。
 *
 * `spec/kit.css` 保持「不限定作用域」的源文件（作者侧规范 / gellery / 模型检查都按原选择器读），
 * 构建期再用这里生成注入页面的限定版 CSS：
 *   - `.ds-btn` → `.dsh-ds .ds-btn`；`body:not([data-ds-dark-theme]) .ds-switch…` →
 *     `body:not([data-ds-dark-theme]) .dsh-ds .ds-switch…`；`[class^="ds-"]` 同理；
 *   - `@keyframes ds-spin` 与 `animation: ds-spin …` 一起改成 `dsh-ds-spin`（不污染宿主/第三方）；
 *   - `@media` / `@container` / `@starting-style` 等包裹规则递归处理；`@keyframes` 内部帧不动。
 *
 * 这样页面外（没有 `.dsh-ds` 祖先）的同名 `.ds-btn` 不会被插件样式命中（隔离反测在 evidence 里）。
 */

/** 去掉注释（`kit.css` 的注释都是整行，不参与选择器解析）。 */
function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

/** 动画名加前缀：同时覆盖 `@keyframes` 名字与 `animation:` 引用。 */
function prefixAnimations(css) {
  return css.replace(/\bds-(spin|shimmer|indeterminate)\b/g, 'dsh-ds-$1')
}

/** 按顶层逗号拆选择器列表（忽略 `:is(...)` / `[attr="a,b"]` 里的逗号）。 */
export function splitSelectorList(selector) {
  const out = []
  let start = 0
  let paren = 0
  let bracket = 0
  let quote = ''
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i]
    if (quote !== '') {
      if (ch === quote && selector[i - 1] !== '\\') quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '(') paren++
    else if (ch === ')') paren--
    else if (ch === '[') bracket++
    else if (ch === ']') bracket--
    if (ch === ',' && paren === 0 && bracket === 0) {
      out.push(selector.slice(start, i))
      start = i + 1
    }
  }
  out.push(selector.slice(start))
  return out
}

const DS_TARGET = /\.ds-|\[class\^="ds-"\]|\[class\*=" ds-"\]|\[class\*="ds-"\]/g

/**
 * 给单个选择器加 `.dsh-ds` 作用域：找到第一个 `.ds-*` 类（或 `[class^="ds-"]` 属性）
 * 所在的复合选择器，在它前面插 `.dsh-ds `。找不到目标的（`from` / `to` / 纯 `:root`）原样返回。
 */
export function scopeKitSelector(selector) {
  const trimmed = selector.trim()
  DS_TARGET.lastIndex = 0
  const target = DS_TARGET.exec(trimmed)
  if (target === null) return trimmed
  const targetIndex = target.index
  DS_TARGET.lastIndex = 0

  // 向前找复合选择器的起点：跳过括号/方括号里的一切，遇到顶层空白或组合符就停。
  let paren = 0
  let bracket = 0
  let start = 0
  for (let i = targetIndex - 1; i >= 0; i--) {
    const ch = trimmed[i]
    if (ch === ')') paren++
    else if (ch === '(' && paren > 0) paren--
    else if (ch === ']') bracket++
    else if (ch === '[' && bracket > 0) bracket--
    if (paren > 0 || bracket > 0) continue
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '>' || ch === '+' || ch === '~') {
      start = i + 1
      break
    }
    start = i
  }
  while (start < targetIndex && /\s/.test(trimmed[start])) start++
  // 已经限定过就不重复加（幂等）。
  if (start >= 8 && trimmed.slice(start - 8, start) === '.dsh-ds ') return trimmed
  return `${trimmed.slice(0, start)}.dsh-ds ${trimmed.slice(start)}`
}

/** 找到一个 `{` 对应的 `}`（跳过字符串与注释，支持嵌套）。 */
function findBlockEnd(css, openIndex) {
  let depth = 0
  let quote = ''
  for (let i = openIndex; i < css.length; i++) {
    const ch = css[i]
    if (quote !== '') {
      if (ch === quote && css[i - 1] !== '\\') quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2)
      i = end === -1 ? css.length : end + 1
      continue
    }
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) return i
    }
  }
  return css.length
}

const RECURSE_AT_RULES = /^@(?:media|container|supports|starting-style|layer|scope)\b/

function transform(css) {
  let out = ''
  let i = 0
  const n = css.length
  while (i < n) {
    while (i < n && /\s/.test(css[i])) i++
    if (i >= n) break
    // 找本段的第一个 `{`（`@import` 这类以 `;` 结尾的整段照抄）。
    let j = i
    while (j < n && css[j] !== '{' && css[j] !== ';') j++
    if (j >= n) break
    if (css[j] === ';') {
      out += css.slice(i, j + 1)
      i = j + 1
      continue
    }
    const header = css.slice(i, j).trim()
    const end = findBlockEnd(css, j)
    const body = css.slice(j + 1, end)
    if (header.startsWith('@')) {
      if (RECURSE_AT_RULES.test(header)) out += `${header} {${transform(body)}}`
      else out += `${header} {${body}}`
    } else {
      const selectors = splitSelectorList(header)
        .map(scopeKitSelector)
        .join(', ')
      out += `${selectors} {${body}}`
    }
    i = end + 1
  }
  return out
}

/** 生成限定到 `.dsh-ds` 子树的 kit CSS（动画名带 `dsh-ds-` 前缀）。 */
export function scopeKitCss(css) {
  return transform(prefixAnimations(stripComments(css)))
}
