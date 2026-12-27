// tools/design/visual/lib/expect.mjs —— 期望值的唯一来源推导（不抄第二份颜色表）
//
// 页面根的 token 期望来自 `tools/design/system/lib/design-data.mjs` 的 `expectedDesign()`：
//   - roles  → `--<role>` 颜色（libs/ui/design/designs/*.json 的 palette）
//   - scales → `--<var>-<step>` 长度（字号 / 圆角 / 间距 / 控件高度）
//   - host   → `--dsw-*` 宿主覆盖 token
// 代表元素的期望再由 design.recipes（`libs/ui/design/designs/*.json` 的 recipes，构建脚本据此生成
// `--ds-*-<size>-*` 覆盖）解析成具体值：
//   - `.ds-btn` 高度/圆角/字号 ← recipes.button[md|sm]；主按钮颜色 ← roles.accent / roles.on-accent（kit.css）
//   - `.ds-input` ← recipes.text-field；`.ds-select` ← recipes.select；`.ds-card` ← recipes.card；
//     `.ds-badge` ← recipes.badge
// 这里只编码「kit.css 的类 → 用了哪个角色/阶梯」的映射，具体数值每次都从设计数据现算。
import { expectedDesign, loadDesignSource } from '../../system/lib/design-data.mjs'
import { HOST_VARS } from '../../system/lib/browser.mjs'

/** 代表元素：kind → 页面根内选择器。按顺序检查，找不到记缺口（不崩、不失败）。 */
export const REPRESENTATIVE_SELECTORS = {
  button: '.ds-btn',
  'button-primary': '.ds-btn--primary',
  input: '.ds-input',
  select: '.ds-select',
  card: '.ds-card',
  badge: '.ds-badge',
}

export const REPRESENTATIVE_KINDS = Object.keys(REPRESENTATIVE_SELECTORS)

/** recipes 里的属性 → ui-spec.scales 的阶梯名（build.mjs 生成 --ds-*-{prop} 时同口径）。 */
const PROP_TO_SCALE = {
  height: 'ctl',
  size: 'ctl',
  width: 'ctl',
  radius: 'radius',
  fs: 'fs',
  padx: 'space',
  pad: 'space',
}

/** 读设计对象（含 recipes/scales）与 expectedDesign 结果。 */
export function loadDesignExpectations(designId, mode) {
  const source = loadDesignSource()
  const design = source.designs[designId]
  if (design === undefined) {
    throw new Error(`libs/ui/design/designs 里没有设计 ${designId}（现有：${Object.keys(source.designs).join(', ')}）`)
  }
  const expected = expectedDesign(designId, mode)
  return { source, design, expected }
}

function pickHostVars(host) {
  const out = {}
  for (const name of HOST_VARS) {
    if (typeof host[name] === 'string') out[name] = host[name]
  }
  return out
}

function prefixRoles(roles) {
  const out = {}
  for (const [role, value] of Object.entries(roles)) out[`--${role}`] = value
  return out
}

function scaleValue(exp, source, scaleKey, step) {
  const scale = source.spec.scales[scaleKey]
  if (scale === undefined) return undefined
  return exp.scales[`--${scale.var}-${step}`]
}

/** 把一条 recipe 解析成 { prop: { value, step, scale } }。 */
function resolveRecipe(exp, source, recipe) {
  const out = {}
  if (recipe === null || typeof recipe !== 'object') return out
  for (const [prop, step] of Object.entries(recipe)) {
    const scaleKey = PROP_TO_SCALE[prop]
    if (scaleKey === undefined) continue
    const value = scaleValue(exp, source, scaleKey, step)
    if (value === undefined) continue
    out[prop] = { value, step, scale: scaleKey }
  }
  return out
}

/** 一份设计 + 明暗下的组件 recipe 期望表（供 expected-styles.json 与断言共用）。 */
export function buildComponentExpectations(designId, mode) {
  const { source, design, expected } = loadDesignExpectations(designId, mode)
  const recipes = design.recipes ?? {}
  const componentRecipe = (component, sizes) => {
    const entry = recipes[component]
    if (entry === undefined) return {}
    if (sizes !== undefined) {
      const out = {}
      for (const size of sizes) {
        if (entry[size] !== undefined) out[size] = resolveRecipe(expected, source, entry[size])
      }
      return out
    }
    // badge / card 等无尺寸分支的 recipe 直接是 { radius, fs, pad }。
    if (entry.radius !== undefined || entry.fs !== undefined || entry.pad !== undefined || entry.height !== undefined) {
      return { md: resolveRecipe(expected, source, entry) }
    }
    const out = {}
    for (const [size, recipe] of Object.entries(entry)) out[size] = resolveRecipe(expected, source, recipe)
    return out
  }
  return {
    design: designId,
    mode,
    roles: expected.roles,
    scales: expected.scales,
    host: pickHostVars(expected.host),
    components: {
      button: componentRecipe('button', ['sm', 'md']),
      input: componentRecipe('text-field', ['sm', 'md']),
      select: componentRecipe('select', ['sm', 'md']),
      card: componentRecipe('card'),
      badge: componentRecipe('badge'),
    },
  }
}

function colorEntry(value, token) {
  return { value, kind: 'color', token }
}

function lengthEntry(value, token) {
  return { value, kind: 'length', token }
}

/**
 * 某代表元素（kind + 运行时 class 列表）在该设计/明暗下的期望计算样式。
 * 返回 { selector, style: { <computedProp>: { value, kind, token? } }, notes? }。
 */
export function expectedElementStyle(designId, mode, kind, className = '') {
  const { source, design, expected } = loadDesignExpectations(designId, mode)
  const recipes = design.recipes ?? {}
  const cls = new Set(String(className).split(/\s+/).filter(Boolean))
  const has = (name) => cls.has(name)
  const roles = expected.roles
  const style = {}
  const notes = []

  const applyRecipe = (component, size) => {
    const recipe = size === undefined ? (recipes[component] ?? {}) : (recipes[component]?.[size] ?? {})
    const resolved = resolveRecipe(expected, source, recipe)
    const tokenOf = (prop) => {
      const scale = PROP_TO_SCALE[prop]
      const step = recipe[prop]
      if (scale === undefined || step === undefined) return undefined
      return `--${source.spec.scales[scale].var}-${step}`
    }
    if (resolved.height) {
      style.height = lengthEntry(resolved.height.value, tokenOf('height'))
    }
    if (resolved.radius) {
      style.borderRadius = lengthEntry(resolved.radius.value, tokenOf('radius'))
    }
    if (resolved.fs) {
      style.fontSize = lengthEntry(resolved.fs.value, tokenOf('fs'))
    }
  }

  switch (kind) {
    case 'button':
    case 'button-primary': {
      const size = has('ds-btn--sm') ? 'sm' : 'md'
      applyRecipe('button', size)
      const primary = kind === 'button-primary' || has('ds-btn--primary')
      if (primary) {
        style.backgroundColor = colorEntry(roles.accent, '--accent')
        style.color = colorEntry(roles['on-accent'], '--on-accent')
        style.fontWeight = { value: '600', kind: 'string', token: 'kit.css .ds-btn--primary' }
      } else if (has('ds-btn--ghost')) {
        style.color = colorEntry(roles['text-2'], '--text-2')
        style.fontWeight = { value: '500', kind: 'string', token: 'kit.css .ds-btn' }
      } else if (has('ds-btn--danger')) {
        // 危险按钮颜色是 color-mix(...)，不在这层解析；只校验尺寸/圆角/字号。
        notes.push('danger variant colors are color-mix() — only size/radius/font-size asserted')
        if (has('is-solid')) {
          // kit.css .ds-btn--danger.is-solid：实底红按钮（批量/不可恢复确认）。
          style.backgroundColor = colorEntry(roles.danger, '--danger')
          style.color = colorEntry(roles.bg, '--bg')
          style.fontWeight = { value: '600', kind: 'string', token: 'kit.css .ds-btn--danger.is-solid' }
        } else {
          style.fontWeight = { value: '500', kind: 'string', token: 'kit.css .ds-btn' }
        }
      } else {
        style.color = colorEntry(roles.text, '--text')
        style.fontWeight = { value: '500', kind: 'string', token: 'kit.css .ds-btn' }
        notes.push('default/neutral/ghost button background is color-mix() — not asserted')
      }
      break
    }
    case 'input': {
      const size = has('ds-input--sm') ? 'sm' : 'md'
      applyRecipe('text-field', size)
      style.backgroundColor = colorEntry(roles['bg-input'], '--bg-input')
      style.color = colorEntry(roles.text, '--text')
      style.borderTopColor = colorEntry(roles['border-strong'], '--border-strong')
      break
    }
    case 'select': {
      const size = has('ds-select--sm') ? 'sm' : 'md'
      applyRecipe('select', size)
      style.backgroundColor = colorEntry(roles['bg-input'], '--bg-input')
      style.color = colorEntry(roles.text, '--text')
      style.borderTopColor = colorEntry(roles['border-strong'], '--border-strong')
      break
    }
    case 'card': {
      applyRecipe('card', undefined)
      style.color = colorEntry(roles.text, '--text')
      if (has('ds-card--raised')) {
        style.backgroundColor = colorEntry(roles['bg-elev'], '--bg-elev')
      } else {
        notes.push('default/glass card background is color-mix()/material — not asserted')
      }
      break
    }
    case 'badge': {
      applyRecipe('badge', undefined)
      const tone = ['accent', 'ok', 'warn', 'danger'].find((name) => has(`ds-badge--${name}`))
      if (tone !== undefined) {
        style.color = colorEntry(roles[tone], `--${tone}`)
        notes.push(`badge tone ${tone} background is color-mix() — not asserted`)
      } else {
        style.color = colorEntry(roles['text-2'], '--text-2')
        style.backgroundColor = colorEntry(roles['bg-menu'], '--bg-menu')
      }
      break
    }
    default:
      throw new Error(`未知代表元素 kind=${kind}`)
  }

  return {
    kind,
    selector: REPRESENTATIVE_SELECTORS[kind],
    style,
    ...(notes.length > 0 ? { notes } : {}),
  }
}

/** 页面根期望的全部自定义属性（角色 + 阶梯），供运行时逐项比对。 */
export function expectedRootVars(designId, mode) {
  const { expected } = loadDesignExpectations(designId, mode)
  return {
    roles: prefixRoles(expected.roles),
    scales: { ...expected.scales },
    host: pickHostVars(expected.host),
  }
}
