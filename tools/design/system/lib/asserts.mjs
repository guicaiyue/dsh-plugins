/**
 * 断言辅助：把「一组变量应有的值」逐条写成 checks（id 带变量名，失败时一眼看出缺哪个）。
 * 颜色按 RGB 归一比较（期望来自设计数据的 hex，实际来自 getComputedStyle）；
 * 字号/圆角/间距/控件高度按 px 比较；其余按字符串。
 */

const COLOR_VARS = new Set([
  '--bg',
  '--bg-sidebar',
  '--bg-elev',
  '--bg-input',
  '--bg-menu',
  '--bg-hover',
  '--bg-active',
  '--border',
  '--border-strong',
  '--text',
  '--text-2',
  '--text-3',
  '--accent',
  '--on-accent',
  '--ok',
  '--danger',
  '--warn',
])

export function varKind(name) {
  if (COLOR_VARS.has(name)) return 'color'
  if (
    name.startsWith('--fs-')
    || name.startsWith('--sp-')
    || name.startsWith('--r-')
    || name.startsWith('--ctl-')
    || name.startsWith('--dsw-radius-')
  ) {
    return 'length'
  }
  return 'string'
}

/**
 * 逐条断言一组变量。
 * @param {object} ctx 用例 ctx
 * @param {string} label 前缀（如 `page-root`、`host-body`）
 * @param {Record<string, string>|null|undefined} actualVars 实际计算值
 * @param {Record<string, string>} expectedVars 期望值
 * @param {{ severity?: 'assert'|'evidence' }} options
 */
export function expectVars(ctx, label, actualVars, expectedVars, options = {}) {
  for (const [name, expected] of Object.entries(expectedVars)) {
    const actual = actualVars?.[name] ?? ''
    ctx.expect(`${label}:${name}`, `${label} 上的 ${name} 应为设计值`, {
      expected,
      actual,
      kind: varKind(name),
      severity: options.severity ?? 'assert',
    })
  }
}

/** 期望某元素的计算样式（`probe.elements[name].computed[prop]`）等于给定值。 */
export function expectComputed(ctx, prefix, element, prop, expected, kind = 'string') {
  const actual = element?.computed?.[prop] ?? null
  ctx.expect(`${prefix}:${prop}`, `${prefix} 的 ${prop} 应等于期望值`, {
    expected,
    actual,
    kind,
  })
}
