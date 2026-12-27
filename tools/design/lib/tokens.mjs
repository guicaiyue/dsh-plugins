/**
 * Token audit + DTCG export for tools/design.
 *
 * The audit reads only the machine model (design/model.json shape): theme/mode
 * parity for every role, optional cross-design scale parity, and WCAG 2.2
 * contrast ratios for the semantic pairs the design system relies on.
 *
 * DTCG is still a draft, so the export is intentionally DTCG-like: colors use
 * `$type: "color"` with a hex `$value`, dimensions use the draft's
 * `{ value, unit }` `$value`, and the per-design / light+dark values that a
 * single DTCG `$value` cannot carry live under `$extensions`.
 */

import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { stableJson } from './contracts.mjs'
import { buildModel, kitClassesOf } from './model.mjs'
import { tryParseCss } from './parse.mjs'
import { colorLiterals } from './rules/shared.mjs'

export const CONTRAST_PAIRS = [
  { fg: 'text', bg: 'bg', min: 4.5, kind: 'text' },
  { fg: 'text-2', bg: 'bg', min: 4.5, kind: 'text' },
  { fg: 'text-3', bg: 'bg', min: 4.5, kind: 'text' },
  { fg: 'text', bg: 'bg-elev', min: 4.5, kind: 'text' },
  { fg: 'text', bg: 'bg-menu', min: 4.5, kind: 'text' },
  { fg: 'accent', bg: 'bg', min: 3, kind: 'non-text' },
  { fg: 'on-accent', bg: 'accent', min: 4.5, kind: 'text' },
  { fg: 'danger', bg: 'bg', min: 3, kind: 'non-text' },
  { fg: 'ok', bg: 'bg', min: 3, kind: 'non-text' },
  { fg: 'warn', bg: 'bg', min: 3, kind: 'non-text' },
  { fg: 'warn', bg: 'bg-elev', min: 4.5, kind: 'text' },
]

export const REQUIRED_SCALES = ['fs', 'radius', 'ctl', 'space']

export const DTCG_EXTENSION_KEY = 'org.dsh.design-system'

/** Mode whose value becomes the single DTCG `$value`; both modes stay in `$extensions`. */
export const DEFAULT_DTCG_MODE = 'dark'

const MODES = ['light', 'dark']

function hasValue(value) {
  return (
    value !== undefined &&
    value !== null &&
    typeof value !== 'object' &&
    String(value).trim() !== ''
  )
}

/**
 * Parse a hex colour (`#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`; the leading `#`
 * is optional). Alpha is returned but treated as opaque for contrast, matching
 * the palette's opaque role values.
 *
 * @param {string} hex
 * @returns {{ r: number, g: number, b: number, a: number } | null}
 */
export function parseHexColor(hex) {
  const text = String(hex ?? '').trim()
  const match = text.match(/^#?([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/)
  if (!match) return null
  let body = match[1]
  if (body.length === 3 || body.length === 4) {
    body = [...body].map((char) => char + char).join('')
  }
  const r = parseInt(body.slice(0, 2), 16)
  const g = parseInt(body.slice(2, 4), 16)
  const b = parseInt(body.slice(4, 6), 16)
  const a = body.length === 8 ? parseInt(body.slice(6, 8), 16) / 255 : 1
  return { r, g, b, a }
}

/**
 * WCAG 2.2 relative luminance of an sRGB hex colour.
 *
 * @param {string} hex
 * @returns {number} NaN when the colour is not a hex string
 */
export function relativeLuminance(hex) {
  const rgb = parseHexColor(hex)
  if (!rgb) return NaN
  const linear = (channel) => {
    const s = channel / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(rgb.r) + 0.7152 * linear(rgb.g) + 0.0722 * linear(rgb.b)
}

/**
 * WCAG 2.2 contrast ratio between two sRGB hex colours (1..21).
 *
 * @param {string} hex1
 * @param {string} hex2
 * @returns {number} NaN when either colour cannot be parsed
 */
export function contrastRatio(hex1, hex2) {
  const l1 = relativeLuminance(hex1)
  const l2 = relativeLuminance(hex2)
  if (!Number.isFinite(l1) || !Number.isFinite(l2)) return NaN
  const lighter = Math.max(l1, l2)
  const darker = Math.min(l1, l2)
  return (lighter + 0.05) / (darker + 0.05)
}

function designsOf(model) {
  const declared = Array.isArray(model?.designs) ? model.designs.map(String).filter(Boolean) : []
  const seen = new Set(declared)
  for (const role of Object.values(model?.roles ?? {})) {
    for (const design of Object.keys(role?.values ?? {})) {
      if (design) seen.add(String(design))
    }
  }
  return [...seen].sort()
}

function roleValue(model, role, design, mode) {
  const values = model?.roles?.[role]?.values
  const value = values && typeof values === 'object' ? values?.[design]?.[mode] : undefined
  return typeof value === 'string' ? value : ''
}

function normalizeScale(scale) {
  const out = { steps: {} }
  if (!scale) return out
  if (Array.isArray(scale)) {
    for (const step of scale) out.steps[String(step)] = undefined
    return out
  }
  if (typeof scale !== 'object') return out
  if (Array.isArray(scale.steps)) {
    for (const step of scale.steps) out.steps[String(step)] = undefined
    return out
  }
  const source =
    scale.steps && typeof scale.steps === 'object' ? scale.steps : scale
  const metaKeys = new Set([
    'var',
    'desc',
    'description',
    'steps',
    'values',
    'byDesign',
    'designs',
  ])
  for (const [key, value] of Object.entries(source)) {
    if (metaKeys.has(key)) continue
    if (Array.isArray(value)) {
      for (const step of value) out.steps[String(step)] = undefined
    } else if (value && typeof value === 'object') {
      const nested = normalizeScale(value)
      for (const [step, nestedValue] of Object.entries(nested.steps)) {
        out.steps[step] = nestedValue
      }
    } else {
      out.steps[String(key)] =
        value === undefined || value === null ? '' : String(value)
    }
  }
  return out
}

/**
 * Per-design scale maps, when the model carries them. The current model only
 * stores the active design in `scales`; a future model (or the CLI, which can
 * enrich it from `design/designs/*.json`) may expose `scalesByDesign`,
 * `designScales`, or `scales[key].values[design]`.
 */
function collectScaleMaps(model) {
  const maps = {}
  const addDesign = (design, scales) => {
    if (!design || !scales || typeof scales !== 'object') return
    if (!maps[design]) maps[design] = {}
    for (const [scaleKey, scale] of Object.entries(scales)) {
      maps[design][scaleKey] = normalizeScale(scale)
    }
  }
  for (const field of ['scalesByDesign', 'designScales']) {
    const container = model?.[field]
    if (container && typeof container === 'object' && !Array.isArray(container)) {
      for (const [design, scales] of Object.entries(container)) addDesign(design, scales)
    }
  }
  for (const [scaleKey, scale] of Object.entries(model?.scales ?? {})) {
    if (!scale || typeof scale !== 'object') continue
    for (const field of ['values', 'byDesign', 'designs']) {
      const container = scale[field]
      if (!container || typeof container !== 'object' || Array.isArray(container)) continue
      for (const [design, value] of Object.entries(container)) {
        if (!maps[design]) maps[design] = {}
        maps[design][scaleKey] = normalizeScale(value)
      }
    }
  }
  return maps
}

function compareIssues(a, b) {
  for (const key of ['design', 'mode', 'pair', 'role', 'scale', 'step', 'code']) {
    const av = String(a?.[key] ?? '')
    const bv = String(b?.[key] ?? '')
    if (av !== bv) return av < bv ? -1 : 1
  }
  return 0
}

function auditScales(model, designs, errors, warnings) {
  const scales = model?.scales && typeof model.scales === 'object' ? model.scales : {}
  const maps = collectScaleMaps(model)
  const mapDesigns = Object.keys(maps).sort()
  const scaleKeys = new Set([...REQUIRED_SCALES, ...Object.keys(scales)])
  for (const design of mapDesigns) {
    for (const scaleKey of Object.keys(maps[design])) scaleKeys.add(scaleKey)
  }
  const sortedScaleKeys = [...scaleKeys].sort()

  if (mapDesigns.length >= 2) {
    const designList = [...new Set([...designs, ...mapDesigns])].sort()
    for (const scaleKey of sortedScaleKeys) {
      let reference = null
      let referenceDesign = null
      for (const design of designList) {
        const steps = maps[design]?.[scaleKey]?.steps
        if (steps && Object.keys(steps).length) {
          reference = Object.keys(steps)
          referenceDesign = design
          break
        }
      }
      if (!reference) {
        for (const design of designList) {
          errors.push({
            code: 'scale-missing',
            scale: scaleKey,
            design,
            message: `设计 ${design} 缺少阶梯 ${scaleKey}`,
          })
        }
        continue
      }
      for (const design of designList) {
        const steps = maps[design]?.[scaleKey]?.steps
        if (!steps) {
          errors.push({
            code: 'scale-missing',
            scale: scaleKey,
            design,
            message: `设计 ${design} 缺少阶梯 ${scaleKey}`,
          })
          continue
        }
        const names = new Set(Object.keys(steps))
        for (const step of reference) {
          if (!names.has(step)) {
            errors.push({
              code: 'scale-step-missing',
              scale: scaleKey,
              design,
              step,
              reference: referenceDesign,
              message: `设计 ${design} 的 ${scaleKey} 缺少步骤 ${step}（参照 ${referenceDesign}）`,
            })
          }
        }
        for (const step of names) {
          if (!reference.includes(step)) {
            errors.push({
              code: 'scale-step-extra',
              scale: scaleKey,
              design,
              step,
              reference: referenceDesign,
              message: `设计 ${design} 的 ${scaleKey} 多出步骤 ${step}（参照 ${referenceDesign}）`,
            })
          }
        }
        for (const [step, value] of Object.entries(steps)) {
          if (value !== undefined && String(value).trim() === '') {
            errors.push({
              code: 'scale-value-missing',
              scale: scaleKey,
              design,
              step,
              message: `设计 ${design} 的 ${scaleKey}-${step} 没有值`,
            })
          }
        }
      }
    }
    return { checked: true, designs: designList, scales: sortedScaleKeys }
  }

  const active = model?.active ?? designs[0] ?? ''
  for (const scaleKey of REQUIRED_SCALES) {
    if (!scales[scaleKey]) {
      errors.push({
        code: 'scale-missing',
        scale: scaleKey,
        design: active,
        message: `模型缺少阶梯 ${scaleKey}`,
      })
    }
  }
  for (const [scaleKey, scale] of Object.entries(scales)) {
    const steps = normalizeScale(scale).steps
    const names = Object.keys(steps)
    if (!names.length) {
      errors.push({
        code: 'scale-empty',
        scale: scaleKey,
        design: active,
        message: `阶梯 ${scaleKey} 没有步骤`,
      })
    }
    for (const [step, value] of Object.entries(steps)) {
      if (value !== undefined && String(value).trim() === '') {
        errors.push({
          code: 'scale-value-missing',
          scale: scaleKey,
          design: active,
          step,
          message: `${active} 的 ${scaleKey}-${step} 没有值`,
        })
      }
    }
  }
  warnings.push({
    code: 'scale-parity-skipped',
    message: '模型只带 active 设计的阶梯值；跨设计阶梯名比较已跳过',
  })
  return { checked: false, designs: [active].filter(Boolean), scales: Object.keys(scales).sort() }
}

/* -------------------------------------------------------------------------- */
/* DSG7 §1.5 — source consistency, colour literals, token coverage and         */
/* generated-artifact parity. Kept beside the model-only audit: a caller that  */
/* passes only a model keeps the original verdict and the new sections stay   */
/* unchecked, so legacy assertions do not change.                             */
/* -------------------------------------------------------------------------- */

/** Kit stylesheet, relative to the design-system package root. */
const KIT_CSS_FILE = 'spec/kit.css'

/**
 * Documented exceptions for the no-colour-literal checks. Every entry needs a
 * reason. An allowlisted literal is reported as a warning (visible on every
 * audit run) instead of failing the gate; everything else is an error.
 */
export const COLOR_LITERAL_ALLOWLIST = [
  {
    target: 'kit',
    file: KIT_CSS_FILE,
    value: '#fff',
    selector:
      '.ds-switch.ds-switch--ok:is([aria-checked="true"], [data-state="checked"], .is-checked) .ds-switch__thumb',
    reason:
      '成功态开关的白色拇指：--ok 底色在三个设计里都偏亮，--on-accent 在深色设计下是深色；角色里没有「成功底色上的前景白」',
  },
]

/** Variables owned by the host / Radix runtime, never defined in kit.css. */
const RUNTIME_VAR_PREFIXES = ['--radix-', '--dsw-', '--cosyee-']

/** Undefined variables with these prefixes read like a role typo → error. */
const ROLE_VAR_PREFIXES = [
  '--bg',
  '--text',
  '--border',
  '--accent',
  '--on-',
  '--dot-',
  '--ok',
  '--danger',
  '--warn',
  '--new-',
]

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function readTextSource(file) {
  try {
    return { exists: true, text: fs.readFileSync(file, 'utf8') }
  } catch (error) {
    return { exists: false, error: error instanceof Error ? error.message : String(error) }
  }
}

function readJsonSource(file) {
  const read = readTextSource(file)
  if (!read.exists) return { exists: false, error: read.error }
  try {
    return { exists: true, value: JSON.parse(read.text) }
  } catch (error) {
    return { exists: true, error: error instanceof Error ? error.message : String(error) }
  }
}

/** `var(...)` references in a declaration value, with fallback detection. */
function varReferences(value) {
  const text = String(value ?? '')
  const out = []
  const re = /var\s*\(/gi
  let match
  while ((match = re.exec(text))) {
    const open = match.index + match[0].length - 1
    let depth = 0
    let close = -1
    let comma = -1
    for (let i = open + 1; i < text.length; i += 1) {
      const ch = text[i]
      if (ch === '(') depth += 1
      else if (ch === ')') {
        if (depth === 0) {
          close = i
          break
        }
        depth -= 1
      } else if (ch === ',' && depth === 0 && comma < 0) comma = i
    }
    const body = text.slice(open + 1, close < 0 ? text.length : close).trim()
    const name = body.match(/^(--[A-Za-z0-9_-]+)/)
    if (name) out.push({ name: name[1], hasFallback: comma >= 0 })
  }
  return out
}

/**
 * Colour literals in one stylesheet, using the same scanner as `no-raw-color`:
 * `transparent`, `currentColor`, `var()`, `color-mix()` and gradients built
 * from them are clean; literal stops inside a gradient or `color-mix()` and
 * `var()` fallbacks are still reported. `url(...)`, strings and comments are
 * masked by the shared scanner.
 */
function literalFindings(target, file, css, allowlist) {
  const root = tryParseCss(css, file)
  if (!root) return { parsed: false, total: 0, violations: [], allowlisted: [] }
  const violations = []
  const allowlisted = []
  root.walkDecls((decl) => {
    const literals = colorLiterals(decl.value)
    if (!literals.length) return
    const selector =
      decl.parent && decl.parent.type === 'rule' ? String(decl.parent.selector ?? '') : ''
    const line = decl.source?.start?.line
    for (const literal of literals) {
      const finding = {
        code: target === 'kit' ? 'kit-color-literal' : 'ui-react-color-literal',
        target,
        file,
        line,
        selector,
        prop: String(decl.prop ?? ''),
        literal: literal.text,
        message:
          `${file}${line ? `:${line}` : ''} ${decl.prop}: ${literal.text}` +
          `${selector ? `（${selector}）` : ''}`,
      }
      const allowed = allowlist.find(
        (entry) =>
          entry.target === target &&
          (!entry.file || entry.file === file) &&
          String(entry.value).toLowerCase() === String(literal.text).toLowerCase() &&
          (!entry.selector || entry.selector === selector),
      )
      if (allowed) {
        allowlisted.push({
          ...finding,
          code: `${finding.code}-allowlisted`,
          reason: String(allowed.reason ?? ''),
        })
      } else {
        violations.push(finding)
      }
    }
  })
  return {
    parsed: true,
    total: violations.length + allowlisted.length,
    violations,
    allowlisted,
  }
}

/** Every CSS variable kit.css may legitimately reference without a fallback. */
function definedVarsOf(spec, designs) {
  const defined = new Set()
  for (const role of Object.keys(isObject(spec?.roles?.color) ? spec.roles.color : {})) {
    defined.add(`--${role}`)
  }
  for (const scale of Object.values(spec?.scales ?? {})) {
    const prefix = String(scale?.var ?? '')
    if (!prefix) continue
    for (const step of scale?.steps ?? []) defined.add(`--${prefix}-${step}`)
  }
  for (const [id, component] of Object.entries(spec?.components ?? {})) {
    if (!component?.class || !isObject(component.slots)) continue
    const sizes =
      Array.isArray(component.sizes) && component.sizes.length ? component.sizes : [null]
    for (const design of designs) {
      for (const size of sizes) {
        const recipe = size ? design.data?.recipes?.[id]?.[size] : design.data?.recipes?.[id]
        if (!isObject(recipe)) continue
        for (const slot of Object.keys(component.slots)) {
          if (recipe[slot] === undefined) continue
          defined.add(`--${component.class}-${size ? `${size}-` : ''}${slot}`)
        }
      }
    }
  }
  for (const design of designs) {
    for (const mode of ['any', ...MODES]) {
      const passthrough = design.data?.passthrough?.[mode]
      if (!isObject(passthrough)) continue
      for (const key of Object.keys(passthrough)) {
        defined.add(key.startsWith('--') ? key : `--${key}`)
      }
    }
  }
  return defined
}

function auditKitVars(spec, designs, kitCss, errors, warnings) {
  const root = tryParseCss(kitCss)
  if (!root) return { parsed: false, refs: 0, defined: 0, unknown: [] }
  const defined = definedVarsOf(spec, designs)
  root.walkDecls((decl) => {
    if (String(decl.prop ?? '').startsWith('--')) defined.add(String(decl.prop))
  })
  const scalePrefixes = Object.values(spec?.scales ?? {})
    .map((scale) => String(scale?.var ?? ''))
    .filter(Boolean)
  const unknown = []
  let refs = 0
  root.walkDecls((decl) => {
    for (const ref of varReferences(decl.value)) {
      refs += 1
      if (defined.has(ref.name)) continue
      if (RUNTIME_VAR_PREFIXES.some((prefix) => ref.name.startsWith(prefix))) continue
      if (ref.hasFallback) continue
      const selector =
        decl.parent && decl.parent.type === 'rule' ? String(decl.parent.selector ?? '') : ''
      const line = decl.source?.start?.line
      const issue = {
        code: 'kit-undefined-var',
        var: ref.name,
        file: KIT_CSS_FILE,
        line,
        prop: String(decl.prop ?? ''),
        selector,
        message:
          `${KIT_CSS_FILE}${line ? `:${line}` : ''} 使用了未定义的变量 ${ref.name}` +
          '（没有回退值）',
      }
      if (scalePrefixes.some((prefix) => ref.name.startsWith(`--${prefix}-`))) {
        issue.code = 'kit-undefined-scale'
        unknown.push(issue)
        errors.push(issue)
        continue
      }
      if (ROLE_VAR_PREFIXES.some((prefix) => ref.name.startsWith(prefix))) {
        issue.code = 'kit-undefined-role'
        unknown.push(issue)
        errors.push(issue)
        continue
      }
      unknown.push(issue)
      warnings.push(issue)
    }
  })
  return { parsed: true, refs, defined: defined.size, unknown }
}

/** ui-spec.json ↔ designs/*.json: roles, scales, component slots and recipes. */
function auditSpecAgainstDesigns(spec, designs, errors, warnings) {
  const roles = isObject(spec?.roles?.color) ? Object.keys(spec.roles.color) : []
  const scales = isObject(spec?.scales) ? spec.scales : {}
  if (!designs.length) {
    warnings.push({
      code: 'designs-missing',
      message: 'design/designs/ 下没有设计文件，跳过规范↔设计一致性检查',
    })
    return { checked: false, roles: roles.length, designs: 0, components: 0 }
  }
  for (const design of designs) {
    const palette = design.data?.palette
    for (const mode of MODES) {
      const values = palette?.[mode]
      if (!isObject(values)) {
        errors.push({
          code: 'role-missing-in-design',
          design: design.id,
          mode,
          role: '(palette)',
          message: `设计 ${design.id} 缺少 ${mode} 调色板`,
        })
        continue
      }
      for (const role of roles) {
        if (!hasValue(values[role])) {
          errors.push({
            code: 'role-missing-in-design',
            design: design.id,
            mode,
            role,
            message: `设计 ${design.id}/${mode} 缺少 ui-spec.json 声明的角色 ${role} 的色值`,
          })
        }
      }
      for (const key of Object.keys(values)) {
        if (!roles.includes(key)) {
          warnings.push({
            code: 'role-undeclared-in-spec',
            design: design.id,
            mode,
            role: key,
            message: `设计 ${design.id}/${mode} 的调色板有 ui-spec.json 未声明的键 ${key}`,
          })
        }
      }
    }
  }
  for (const design of designs) {
    const designScales = isObject(design.data?.scales) ? design.data.scales : {}
    for (const [key, scale] of Object.entries(scales)) {
      const steps = Array.isArray(scale?.steps) ? scale.steps.map(String) : []
      const values = designScales[key]
      if (!isObject(values)) {
        errors.push({
          code: 'scale-missing-in-design',
          design: design.id,
          scale: key,
          message: `设计 ${design.id} 缺少 ui-spec.json 声明的阶梯 ${key}`,
        })
        continue
      }
      for (const step of steps) {
        if (!hasValue(values[step])) {
          errors.push({
            code: 'scale-step-missing-in-design',
            design: design.id,
            scale: key,
            step,
            message: `设计 ${design.id} 的 ${key}-${step} 没有值（ui-spec.json 声明了它）`,
          })
        }
      }
      for (const step of Object.keys(values)) {
        if (!steps.includes(step)) {
          warnings.push({
            code: 'scale-step-undeclared-in-spec',
            design: design.id,
            scale: key,
            step,
            message: `设计 ${design.id} 的阶梯 ${key} 有 ui-spec.json 未声明的步骤 ${step}`,
          })
        }
      }
    }
    for (const key of Object.keys(designScales)) {
      if (!Object.prototype.hasOwnProperty.call(scales, key)) {
        warnings.push({
          code: 'scale-key-undeclared-in-spec',
          design: design.id,
          scale: key,
          message: `设计 ${design.id} 有 ui-spec.json 未声明的阶梯 ${key}`,
        })
      }
    }
  }
  const varOwner = new Map()
  for (const [key, scale] of Object.entries(scales)) {
    const prefix = String(scale?.var ?? key)
    if (varOwner.has(prefix)) {
      warnings.push({
        code: 'scale-var-duplicate',
        scale: key,
        message: `阶梯 ${key} 与 ${varOwner.get(prefix)} 共用变量前缀 --${prefix}`,
      })
    } else varOwner.set(prefix, key)
  }
  const components = isObject(spec?.components) ? spec.components : {}
  const classOwner = new Map()
  for (const [id, component] of Object.entries(components)) {
    const base = String(component?.class ?? '')
    if (!base) {
      warnings.push({
        code: 'component-class-missing',
        component: id,
        message: `组件 ${id} 没有 class`,
      })
      continue
    }
    if (classOwner.has(base)) {
      warnings.push({
        code: 'component-class-duplicate',
        component: id,
        class: base,
        message: `组件 ${id} 与 ${classOwner.get(base)} 共用 class ${base}`,
      })
    } else classOwner.set(base, id)
    if (!isObject(component?.slots)) continue
    for (const [slot, scaleKey] of Object.entries(component.slots)) {
      if (!Object.prototype.hasOwnProperty.call(scales, scaleKey)) {
        errors.push({
          code: 'component-slot-scale-missing',
          component: id,
          slot,
          scale: scaleKey,
          message: `组件 ${id} 的 slot ${slot} 引用了 ui-spec.json 不存在的阶梯 ${scaleKey}`,
        })
      }
    }
    const sizes =
      Array.isArray(component.sizes) && component.sizes.length ? component.sizes : [null]
    for (const design of designs) {
      for (const size of sizes) {
        const recipe = size ? design.data?.recipes?.[id]?.[size] : design.data?.recipes?.[id]
        for (const [slot, scaleKey] of Object.entries(component.slots)) {
          if (!Object.prototype.hasOwnProperty.call(scales, scaleKey)) continue
          const step = isObject(recipe) ? recipe[slot] : undefined
          if (step === undefined) {
            warnings.push({
              code: 'recipe-slot-missing',
              component: id,
              design: design.id,
              size: size ?? 'default',
              slot,
              message:
                `设计 ${design.id} 缺少组件 ${id}${size ? `/${size}` : ''} 的 recipe.${slot}` +
                `（${scaleKey}）`,
            })
          } else if (!(scales[scaleKey]?.steps ?? []).map(String).includes(String(step))) {
            warnings.push({
              code: 'recipe-step-undeclared',
              component: id,
              design: design.id,
              size: size ?? 'default',
              slot,
              step: String(step),
              scale: scaleKey,
              message:
                `设计 ${design.id} 的 ${id}${size ? `/${size}` : ''} recipe.${slot} ` +
                `用了阶梯 ${scaleKey} 未声明的步骤 ${step}`,
            })
          }
        }
      }
    }
  }
  return {
    checked: true,
    roles: roles.length,
    designs: designs.length,
    scaleSteps: Object.values(scales).reduce(
      (count, scale) => count + (Array.isArray(scale?.steps) ? scale.steps.length : 0),
      0,
    ),
    components: Object.keys(components).length,
  }
}

/** dsh-map.json ↔ ui-spec.json: aliases/focus roles, radii steps, entry shapes. */
function auditDshMap(spec, dshMap, errors, warnings) {
  const roleNames = new Set(isObject(spec?.roles?.color) ? Object.keys(spec.roles.color) : [])
  const radiusSteps = new Set((spec?.scales?.radius?.steps ?? []).map(String))
  if (!isObject(dshMap)) {
    warnings.push({
      code: 'dsh-map-missing',
      message: '缺少 design/dsh-map.json，跳过宿主映射一致性检查',
    })
    return {
      checked: false,
      roleRefs: 0,
      mappedRoles: [],
      unmappedRoles: [...roleNames].sort(),
      mappedRadiusSteps: [],
      unmappedRadiusSteps: [...radiusSteps].sort(),
    }
  }
  const used = new Set()
  const mappedRadii = new Set()
  const invalid = []
  const inspect = (loc, entry) => {
    if (!isObject(entry)) {
      invalid.push({ code: 'dsh-map-entry-invalid', entry: loc, message: `${loc} 必须是对象` })
      return
    }
    let branches
    if (entry.pick !== undefined) {
      if (!isObject(entry.pick)) {
        invalid.push({
          code: 'dsh-map-entry-invalid',
          entry: loc,
          message: `${loc}.pick 必须是对象`,
        })
        return
      }
      branches = MODES.map((mode) => ({ mode, branch: entry.pick[mode] }))
    } else {
      branches = [{ mode: null, branch: entry }]
    }
    for (const { mode, branch } of branches) {
      const where = mode ? `${loc}.pick.${mode}` : loc
      if (!isObject(branch)) {
        invalid.push({
          code: 'dsh-map-entry-invalid',
          entry: where,
          message: `${where} 缺少映射定义`,
        })
        continue
      }
      const kinds = ['role', 'literal', 'mix'].filter((kind) => branch[kind] !== undefined)
      if (kinds.length !== 1) {
        invalid.push({
          code: 'dsh-map-entry-invalid',
          entry: where,
          message: `${where} 需要且只能有 role/literal/mix 之一`,
        })
        continue
      }
      if (branch.role !== undefined) {
        const role = String(branch.role)
        used.add(role)
        if (!roleNames.has(role)) {
          invalid.push({
            code: 'dsh-map-role-missing',
            entry: where,
            role,
            message: `${where} 引用了 ui-spec.json 不存在的角色 ${role}`,
          })
        }
      }
      if (branch.mix !== undefined) {
        if (!isObject(branch.mix)) {
          invalid.push({
            code: 'dsh-map-entry-invalid',
            entry: where,
            message: `${where}.mix 必须是对象`,
          })
          continue
        }
        const { role, base, pct } = branch.mix
        if (!hasValue(role)) {
          invalid.push({
            code: 'dsh-map-entry-invalid',
            entry: where,
            message: `${where}.mix 缺少 role`,
          })
        } else {
          used.add(String(role))
          if (!roleNames.has(String(role))) {
            invalid.push({
              code: 'dsh-map-role-missing',
              entry: where,
              role: String(role),
              message: `${where} 的 mix.role 引用了不存在的角色 ${role}`,
            })
          }
        }
        if (base !== 'transparent') {
          if (!hasValue(base)) {
            invalid.push({
              code: 'dsh-map-entry-invalid',
              entry: where,
              message: `${where}.mix 缺少 base`,
            })
          } else {
            used.add(String(base))
            if (!roleNames.has(String(base))) {
              invalid.push({
                code: 'dsh-map-role-missing',
                entry: where,
                role: String(base),
                message: `${where} 的 mix.base 引用了不存在的角色 ${base}`,
              })
            }
          }
        }
        if (!(typeof pct === 'number' && Number.isFinite(pct) && pct > 0 && pct <= 100)) {
          invalid.push({
            code: 'dsh-map-mix-invalid',
            entry: where,
            pct,
            message: `${where} 的 mix.pct 必须是 (0,100] 的数字`,
          })
        }
      }
      if (branch.literal !== undefined) {
        const literal = branch.literal
        if (!isObject(literal) || !hasValue(literal.light) || !hasValue(literal.dark)) {
          invalid.push({
            code: 'dsh-map-entry-invalid',
            entry: where,
            message: `${where}.literal 需要 light/dark 两个非空值`,
          })
        }
      }
    }
  }
  for (const [name, entry] of Object.entries(dshMap.aliases ?? {})) {
    inspect(`aliases.${name}`, entry)
  }
  for (const [name, entry] of Object.entries(dshMap.focus ?? {})) {
    if (!String(name).startsWith('--')) {
      invalid.push({
        code: 'dsh-map-focus-key-invalid',
        entry: name,
        message: `focus 的键必须是 -- 开头的 CSS 变量：${name}`,
      })
    }
    inspect(`focus.${name}`, entry)
  }
  for (const [name, step] of Object.entries(dshMap.radii ?? {})) {
    const value = String(step)
    if (!radiusSteps.has(value)) {
      invalid.push({
        code: 'dsh-map-radius-missing',
        entry: `radii.${name}`,
        step: value,
        message: `radii.${name} 引用了 ui-spec.json 不存在的圆角步骤 ${value}`,
      })
    } else mappedRadii.add(value)
  }
  errors.push(...invalid)
  const mappedRoles = [...used].filter((role) => roleNames.has(role)).sort()
  const unmappedRoles = [...roleNames].filter((role) => !used.has(role)).sort()
  if (unmappedRoles.length) {
    warnings.push({
      code: 'role-without-host-alias',
      roles: unmappedRoles,
      message: `角色没有被 dsh-map.json 映射到宿主 token（只在 kit 内部使用）：${unmappedRoles.join(', ')}`,
    })
  }
  const unmappedRadiusSteps = [...radiusSteps].filter((step) => !mappedRadii.has(step)).sort()
  if (unmappedRadiusSteps.length) {
    warnings.push({
      code: 'radius-step-without-host-alias',
      steps: unmappedRadiusSteps,
      message: `圆角步骤没有被 dsh-map.json 映射到宿主 token：${unmappedRadiusSteps.join(', ')}`,
    })
  }
  return {
    checked: true,
    roleRefs: used.size,
    mappedRoles,
    unmappedRoles,
    mappedRadiusSteps: [...mappedRadii].sort(),
    unmappedRadiusSteps,
  }
}

/**
 * New-token coverage: kit classes vs `ui-spec.json` components + the kit gap
 * register in `libs/ui-react/src/contracts.json`, plus UI_REACT_CSS classes
 * that kit does not define.
 */
function auditCoverage({ spec, kitClasses, contracts, uiReact }, errorOut, warningOut) {
  const components = isObject(spec?.components) ? spec.components : {}
  const componentEntries = Object.entries(components).filter(([, component]) => component?.class)
  const baseClasses = new Set(componentEntries.map(([, component]) => String(component.class)))
  const contractList = Array.isArray(contracts?.contracts) ? contracts.contracts : []
  const contractByName = new Map(contractList.map((entry) => [entry?.name, entry]))
  const gapList = Array.isArray(contracts?.kitGaps) ? contracts.kitGaps.filter(isObject) : []
  const declaredGaps = new Map(gapList.map((gap) => [String(gap.class), gap]))
  const kitSet = new Set(kitClasses)
  const uiOk = Boolean(uiReact?.ok)
  const uiClasses = uiOk
    ? new Set(
        [...String(uiReact.css ?? '').matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((match) => match[1]),
      )
    : null
  const errors = []
  const warnings = []

  const missingBase = []
  for (const [id, component] of componentEntries) {
    const base = String(component.class)
    if (kitSet.has(base)) continue
    const status = contractByName.get(id)?.status ?? 'unknown'
    const declared = declaredGaps.get(base)
    missingBase.push({ component: id, class: base, status, declared: Boolean(declared) })
    if (!declared) {
      errors.push({
        code: 'kit-gap-undeclared',
        component: id,
        class: base,
        status,
        message: `组件 ${id} 的基类 .${base} 不在 kit.css，也未登记在 ui-react/src/contracts.json 的 kitGaps`,
      })
    } else if (status === 'ready' && uiOk && !uiClasses.has(base)) {
      errors.push({
        code: 'kit-gap-uncovered',
        component: id,
        class: base,
        message: `ready 契约 ${id} 的基类 .${base} 既不在 kit.css，也没有被 UI_REACT_CSS 补齐`,
      })
    }
  }
  const staleGaps = []
  for (const gap of gapList) {
    const cls = String(gap.class)
    if (kitSet.has(cls)) staleGaps.push({ component: String(gap.contract ?? ''), class: cls })
    const status = contractByName.get(gap.contract)?.status
    if (status === 'ready' && uiOk && !uiClasses.has(cls)) {
      errors.push({
        code: 'kit-gap-uncovered',
        component: String(gap.contract ?? ''),
        class: cls,
        message: `ready 契约 ${gap.contract} 的基类 .${cls} 未在 UI_REACT_CSS 补齐`,
      })
    }
  }
  for (const gap of staleGaps) {
    warnings.push({
      code: 'kit-gap-stale',
      component: gap.component,
      class: gap.class,
      message: `contracts.json 的 kitGaps 仍登记 .${gap.class}，但 kit.css 已定义它`,
    })
  }
  const allClasses = new Set([...kitSet, ...(uiOk ? uiClasses : [])])
  const unimplemented = []
  for (const [id, component] of componentEntries) {
    const base = String(component.class)
    const variants = Array.isArray(component.variants) ? component.variants.map(String) : []
    for (const variant of variants.slice(1)) {
      const modifier = `${base}--${variant}`
      if (allClasses.has(modifier)) continue
      unimplemented.push({ component: id, kind: 'variant', modifier })
      warnings.push({
        code: 'component-modifier-unimplemented',
        component: id,
        kind: 'variant',
        modifier,
        message: `组件 ${id} 声明了变体 ${variant}，但 kit.css 与 UI_REACT_CSS 都没有 .${modifier}`,
      })
    }
    const sizes = Array.isArray(component.sizes) ? component.sizes.map(String) : []
    for (const size of sizes) {
      if (size === 'md') continue
      const modifier = `${base}--${size}`
      if (allClasses.has(modifier)) continue
      unimplemented.push({ component: id, kind: 'size', modifier })
      warnings.push({
        code: 'component-modifier-unimplemented',
        component: id,
        kind: 'size',
        modifier,
        message: `组件 ${id} 声明了尺寸 ${size}，但 kit.css 与 UI_REACT_CSS 都没有 .${modifier}`,
      })
    }
  }
  const buckets = { kit: [], gap: [], supplement: [], stateScope: [], helpers: [] }
  if (uiOk) {
    for (const name of [...uiClasses].sort()) {
      if (kitSet.has(name)) buckets.kit.push(name)
      else if (declaredGaps.has(name)) buckets.gap.push(name)
      else if (name === 'dsh-ds' || name.startsWith('is-')) buckets.stateScope.push(name)
      else if (
        [...baseClasses].some(
          (base) => name.startsWith(`${base}--`) || name.startsWith(`${base}__`),
        )
      ) {
        buckets.supplement.push(name)
      } else buckets.helpers.push(name)
    }
    if (buckets.helpers.length) {
      warnings.push({
        code: 'ui-react-extra-class',
        classes: buckets.helpers,
        message:
          `UI_REACT_CSS 有 ${buckets.helpers.length} 个类不在 kit.css、也不属于 ui-spec 组件基类或缺类登记` +
          `（辅助/组合类）：${buckets.helpers.join(', ')}`,
      })
    }
    if (String(uiReact.css ?? '').includes('${')) {
      errors.push({
        code: 'ui-react-template-interpolation',
        message: 'UI_REACT_CSS 含未求值的模板插值 ${',
      })
    }
  }
  errorOut.push(...errors)
  warningOut.push(...warnings)
  return {
    checked: true,
    components: componentEntries.length,
    kitClasses: kitClasses.length,
    kitGaps: { declared: gapList.length, missingBase, stale: staleGaps },
    modifiers: { unimplemented },
    uiReact: {
      checked: uiOk,
      classes: uiOk ? uiClasses.size : 0,
      inKit: buckets.kit.length,
      gaps: buckets.gap.length,
      supplements: buckets.supplement.length,
      stateScope: buckets.stateScope.length,
      helpers: buckets.helpers,
    },
  }
}

/** `design/model.json` vs the model `cli.mjs model` builds right now (warning only). */
function auditModelJson(root, kitClasses, warnings) {
  const file = path.join(root, 'design', 'model.json')
  const read = readJsonSource(file)
  if (!read.exists) return { exists: false, fresh: null, diffKeys: [], kitClasses: null }
  if (read.error || !isObject(read.value)) {
    warnings.push({
      code: 'model-json-invalid',
      message: `design/model.json 不是合法对象：${read.error ?? 'shape'}`,
    })
    return { exists: true, fresh: false, diffKeys: [], kitClasses: null }
  }
  const committed = read.value
  let fresh
  try {
    fresh = buildModel(root)
  } catch (error) {
    warnings.push({
      code: 'model-build-failed',
      message: `无法从源数据构建模型，跳过 model.json 新鲜度比较：${error instanceof Error ? error.message : String(error)}`,
    })
    return { exists: true, fresh: false, diffKeys: [], kitClasses: null }
  }
  const keys = new Set([...Object.keys(fresh), ...Object.keys(committed)])
  const diffKeys = [...keys]
    .filter((key) => stableJson(fresh[key]) !== stableJson(committed[key]))
    .sort()
  if (diffKeys.length) {
    warnings.push({
      code: 'model-json-stale',
      diffKeys,
      message: `design/model.json 与 node tools/design/cli.mjs model 现算不一致（差异字段：${diffKeys.join(', ')}）；只报 warning，请按该命令重新生成`,
    })
  }
  const committedKit = Array.isArray(committed.kitClasses)
    ? committed.kitClasses.map(String).sort()
    : null
  const liveKit = [...kitClasses].sort()
  const kitFresh = committedKit !== null && stableJson(committedKit) === stableJson(liveKit)
  if (committedKit !== null && !kitFresh) {
    warnings.push({
      code: 'model-kit-classes-stale',
      message: `design/model.json 的 kitClasses（${committedKit.length}）与 spec/kit.css 现算（${liveKit.length}）不一致`,
    })
  }
  return {
    exists: true,
    fresh: diffKeys.length === 0 && kitFresh,
    diffKeys,
    kitClasses: { committed: committedKit?.length ?? 0, live: liveKit.length, fresh: kitFresh },
  }
}

const THEME_EXPORTS = ['DESIGN_ACTIVE', 'DESIGN_META', 'HOST_TOKENS', 'DESIGN_CSS', 'THEME_ROW_CSS']

/** Parse the one-line `export const NAME ... = <json>` declarations build.mjs writes. */
function parseThemeText(text) {
  const out = {}
  for (const line of String(text ?? '').split('\n')) {
    const match = line.match(
      /^export const (DESIGN_ACTIVE|DESIGN_META|HOST_TOKENS|DESIGN_CSS|THEME_ROW_CSS)\b[^=]*=(.*)$/,
    )
    if (!match) continue
    try {
      out[match[1]] = JSON.parse(match[2].trim())
    } catch {
      return { ok: false, error: `无法解析 ${match[1]} 的 JSON 值` }
    }
  }
  const missing = THEME_EXPORTS.filter((name) => out[name] === undefined)
  if (missing.length) return { ok: false, error: `缺少导出 ${missing.join(', ')}` }
  return { ok: true, exports: out }
}

function hostValueOf(entry, design, mode) {
  const branch = entry?.pick ? entry.pick[mode] : entry
  const palette = design.data?.palette?.[mode] ?? {}
  if (!isObject(branch)) throw new Error('映射条目非法')
  if (branch.role !== undefined) return palette[branch.role]
  if (branch.literal !== undefined) return branch.literal[mode] ?? branch.literal.light
  if (branch.mix !== undefined) {
    const base = branch.mix.base === 'transparent' ? 'transparent' : palette[branch.mix.base]
    return `color-mix(in srgb, ${palette[branch.mix.role]} ${branch.mix.pct}%, ${base})`
  }
  throw new Error('映射条目缺少 role/literal/mix')
}

function expectedHostTokens(design, dshMap) {
  const out = {}
  for (const [name, entry] of Object.entries(dshMap?.aliases ?? {})) {
    out[`--dsw-alias-${name}`] = {
      light: hostValueOf(entry, design, 'light'),
      dark: hostValueOf(entry, design, 'dark'),
    }
  }
  for (const [name, step] of Object.entries(dshMap?.radii ?? {})) {
    const value = design.data?.scales?.radius?.[step]
    out[`--dsw-radius-${name}`] = { light: value, dark: value }
  }
  for (const [name, entry] of Object.entries(dshMap?.focus ?? {})) {
    out[name] = {
      light: hostValueOf(entry, design, 'light'),
      dark: hostValueOf(entry, design, 'dark'),
    }
  }
  return out
}

/** `src/generated/design-theme.ts` vs `design/**` + `spec/kit.css` (warnings only). */
function auditGeneratedTheme(root, spec, designs, active, dshMap, kitClasses, options, warnings) {
  const warningStart = warnings.length
  const file = path.join(root, 'src', 'generated', 'design-theme.ts')
  let exports
  let source
  if (isObject(options.themeModule)) {
    exports = options.themeModule
    source = 'injected'
  } else {
    const themePath = options.themePath ? path.resolve(String(options.themePath)) : file
    const read = readTextSource(themePath)
    if (!read.exists) return { exists: false, path: themePath, checked: false, fresh: null }
    const parsed = parseThemeText(read.text)
    if (!parsed.ok) {
      warnings.push({
        code: 'theme-parse-failed',
        path: themePath,
        message: `无法从生成物 ${themePath} 解析导出：${parsed.error}`,
      })
      return { exists: true, path: themePath, checked: false, fresh: false }
    }
    exports = parsed.exports
    source = 'text'
  }
  const issue = (code, fields, message) => warnings.push({ code, ...fields, message })

  if (active && exports.DESIGN_ACTIVE !== active) {
    issue(
      'theme-active-mismatch',
      { expected: active, actual: exports.DESIGN_ACTIVE },
      `design-theme.ts 的 DESIGN_ACTIVE=${exports.DESIGN_ACTIVE} 与 design/active.json（${active}）不一致`,
    )
  }
  const meta = isObject(exports.DESIGN_META) ? exports.DESIGN_META : {}
  const expectedRoles = Object.entries(
    isObject(spec?.roles?.color) ? spec.roles.color : {},
  ).map(([id, desc]) => ({ id, desc }))
  const expectedScales = Object.entries(spec?.scales ?? {}).map(([id, scale]) => ({
    id,
    var: String(scale?.var ?? id),
    steps: (scale?.steps ?? []).map(String),
  }))
  const expectedComponents = Object.entries(spec?.components ?? {}).map(([id, component]) => ({
    id,
    class: String(component?.class ?? ''),
    desc: String(component?.desc ?? ''),
  }))
  const expectedDesigns = designs.map((design) => ({
    id: design.id,
    name: String(design.data?.name || design.id),
    desc: String(design.data?.desc || ''),
    swatch: {
      light: [
        design.data?.palette?.light?.bg,
        design.data?.palette?.light?.['bg-elev'],
        design.data?.palette?.light?.accent,
      ],
      dark: [
        design.data?.palette?.dark?.bg,
        design.data?.palette?.dark?.['bg-elev'],
        design.data?.palette?.dark?.accent,
      ],
    },
  }))
  const metaChecks = [
    ['roles', expectedRoles],
    ['scales', expectedScales],
    ['components', expectedComponents],
    ['designs', expectedDesigns],
  ]
  for (const [field, expected] of metaChecks) {
    if (stableJson(meta[field]) !== stableJson(expected)) {
      issue(
        'theme-meta-mismatch',
        { field },
        `design-theme.ts 的 DESIGN_META.${field} 与源数据不一致`,
      )
    }
  }
  if (active && meta.active !== active) {
    issue(
      'theme-meta-mismatch',
      { field: 'active' },
      `design-theme.ts 的 DESIGN_META.active=${meta.active} 与 design/active.json（${active}）不一致`,
    )
  }
  const host = isObject(exports.HOST_TOKENS) ? exports.HOST_TOKENS : {}
  const expectedHostDesigns = designs.map((design) => design.id)
  if (stableJson(Object.keys(host).sort()) !== stableJson([...expectedHostDesigns].sort())) {
    issue(
      'theme-host-tokens-mismatch',
      {
        field: 'designs',
        expected: [...expectedHostDesigns].sort(),
        actual: Object.keys(host).sort(),
      },
      'design-theme.ts 的 HOST_TOKENS 设计集合与 design/designs/*.json 不一致',
    )
  }
  for (const design of designs) {
    const actual = isObject(host[design.id]) ? host[design.id] : null
    let expected
    try {
      expected = expectedHostTokens(design, dshMap)
    } catch (error) {
      issue(
        'theme-host-tokens-mismatch',
        { design: design.id },
        `无法从 design/dsh-map.json 计算 ${design.id} 的宿主 token：${error instanceof Error ? error.message : String(error)}`,
      )
      continue
    }
    const actualKeys = Object.keys(actual ?? {})
    const missing = Object.keys(expected).filter((key) => !actual || actual[key] === undefined)
    const extra = actualKeys.filter((key) => expected[key] === undefined)
    const mismatched = Object.keys(expected).filter(
      (key) =>
        actual &&
        actual[key] !== undefined &&
        stableJson(actual[key]) !== stableJson(expected[key]),
    )
    if (missing.length || extra.length || mismatched.length) {
      issue(
        'theme-host-tokens-mismatch',
        { design: design.id, missing, extra, mismatched },
        `design-theme.ts 的 HOST_TOKENS['${design.id}'] 与 design/dsh-map.json + 设计数据不一致：` +
          `缺 ${missing.length}、多 ${extra.length}、值不同 ${mismatched.length}`,
      )
    }
  }
  const css = typeof exports.DESIGN_CSS === 'string' ? exports.DESIGN_CSS : ''
  const roleMarkersMissing = []
  const colorRoles = Object.keys(isObject(spec?.roles?.color) ? spec.roles.color : {})
  for (const design of designs) {
    for (const mode of MODES) {
      const palette = design.data?.palette?.[mode] ?? {}
      for (const role of colorRoles) {
        const value = palette[role]
        if (!hasValue(value)) continue
        if (!css.includes(`--${role}: ${value};`)) roleMarkersMissing.push(`${design.id}/${mode}/${role}`)
      }
    }
  }
  if (roleMarkersMissing.length) {
    issue(
      'theme-css-role-values-missing',
      { missing: roleMarkersMissing },
      `design-theme.ts 的 DESIGN_CSS 缺少 ${roleMarkersMissing.length} 个设计/模式角色值`,
    )
  }
  const scaleMarkersMissing = []
  for (const design of designs) {
    for (const [key, scale] of Object.entries(spec?.scales ?? {})) {
      for (const step of scale?.steps ?? []) {
        const value = design.data?.scales?.[key]?.[step]
        if (!hasValue(value)) continue
        if (!css.includes(`--${scale?.var ?? key}-${step}: ${value};`)) {
          scaleMarkersMissing.push(`${design.id}/${key}-${step}`)
        }
      }
    }
  }
  if (scaleMarkersMissing.length) {
    issue(
      'theme-css-scale-values-missing',
      { missing: scaleMarkersMissing },
      `design-theme.ts 的 DESIGN_CSS 缺少 ${scaleMarkersMissing.length} 个设计阶梯值`,
    )
  }
  const escape = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const kitMissing = kitClasses.filter(
    (name) => !new RegExp(`\\.${escape(name)}(?![\\w-])`).test(css),
  )
  if (kitMissing.length) {
    issue(
      'theme-css-kit-classes-missing',
      { missing: kitMissing },
      `design-theme.ts 的 DESIGN_CSS 缺少 ${kitMissing.length} 个 kit 类`,
    )
  }
  return {
    exists: true,
    path: file,
    source,
    checked: true,
    fresh: warnings.slice(warningStart).every((entry) => !String(entry.code ?? '').startsWith('theme-')),
    active: { expected: active ?? null, actual: exports.DESIGN_ACTIVE ?? null },
    meta: {
      roles: expectedRoles.length,
      scales: expectedScales.length,
      components: expectedComponents.length,
      designs: expectedDesigns.length,
    },
    hostTokens: { designs: Object.keys(host).length, expectedDesigns: expectedHostDesigns.length },
    css: {
      roleMarkersMissing,
      scaleMarkersMissing,
      kitClassesMissing: kitMissing,
    },
  }
}

/**
 * Load `UI_REACT_CSS` for the audit by importing `libs/ui-react/src/styles.ts`
 * (Node 26 strips the types). Never throws: a missing file, a failed import or
 * a missing export returns `{ ok: false }`, so the audit records a warning
 * instead of crashing.
 *
 * @param {{ root?: string, uiReactCss?: string, uiReactStylesPath?: string }} [options]
 * @returns {Promise<{ ok: boolean, css?: string, path: string, source: string, missing: boolean, error?: string }>}
 */
export async function resolveUIReactCss(options = {}) {
  if (typeof options.uiReactCss === 'string') {
    return {
      ok: true,
      css: options.uiReactCss,
      path: options.uiReactStylesPath ?? '(injected)',
      source: 'injected',
      missing: false,
    }
  }
  const root = options.root ? path.resolve(String(options.root)) : ''
  const file = options.uiReactStylesPath
    ? path.resolve(String(options.uiReactStylesPath))
    : root
      ? path.resolve(root, '..', 'ui-react', 'src', 'styles.ts')
      : ''
  if (!file) {
    return {
      ok: false,
      path: '',
      source: 'import',
      missing: false,
      error: '缺少 root 或 uiReactStylesPath',
    }
  }
  if (!fs.existsSync(file)) return { ok: false, path: file, source: 'import', missing: true }
  try {
    const stat = fs.statSync(file)
    // mtime+size busts the ESM cache so repeated in-process audits see edits.
    const mod = await import(`${pathToFileURL(file).href}?v=${stat.mtimeMs}-${stat.size}`)
    if (typeof mod.UI_REACT_CSS !== 'string') {
      return {
        ok: false,
        path: file,
        source: 'import',
        missing: false,
        error: 'styles.ts 没有导出字符串 UI_REACT_CSS',
      }
    }
    return { ok: true, css: mod.UI_REACT_CSS, path: file, source: 'import', missing: false }
  } catch (error) {
    return {
      ok: false,
      path: file,
      source: 'import',
      missing: false,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

/**
 * Run the DSG7 §1.5 checks (sources ↔ generated artifacts ↔ kit/UI_REACT_CSS).
 * Reads files from `options.root` (the design-system package dir, e.g. libs/ui).
 * `options.uiReact` is a resolved `resolveUIReactCss()` result; `options.uiReactCss`
 * is accepted as an injected string for tests. Returns section data plus the
 * issues to merge into the top-level arrays.
 */
function auditExtensions(model, options) {
  const root = path.resolve(String(options.root))
  const errors = []
  const warnings = []
  const specRead = readJsonSource(path.join(root, 'design', 'ui-spec.json'))
  const spec = specRead.exists && isObject(specRead.value) ? specRead.value : null
  if (!spec) {
    warnings.push({
      code: 'sources-unavailable',
      message: `读不到 ${path.join(root, 'design', 'ui-spec.json')}${specRead.error ? `：${specRead.error}` : ''}；源一致性检查按空规范降级`,
    })
  }
  const specSafe = spec ?? { roles: { color: {} }, scales: {}, components: {} }
  const designDir = path.join(root, 'design', 'designs')
  let names = []
  try {
    names = fs.readdirSync(designDir).filter((name) => name.endsWith('.json')).sort()
  } catch {
    names = []
  }
  const designs = []
  for (const name of names) {
    const read = readJsonSource(path.join(designDir, name))
    if (!read.exists || read.error || !isObject(read.value)) {
      warnings.push({
        code: 'design-source-invalid',
        file: `design/designs/${name}`,
        message: `design/designs/${name} 无法读取：${read.error ?? '不存在'}`,
      })
      continue
    }
    designs.push({ id: name.replace(/\.json$/, ''), data: read.value })
  }
  const activeRead = readJsonSource(path.join(root, 'design', 'active.json'))
  const activeValue = activeRead.value
  const active = typeof activeValue === 'string' ? activeValue : activeValue?.id
  if (!activeRead.exists) {
    warnings.push({
      code: 'active-missing',
      message: '缺少 design/active.json，主题一致性检查跳过 active 比较',
    })
  }
  const dshRead = readJsonSource(path.join(root, 'design', 'dsh-map.json'))
  const dshMap = isObject(dshRead.value) ? dshRead.value : null
  const kitRead = readTextSource(path.join(root, 'spec', 'kit.css'))
  const kitCss = kitRead.exists ? kitRead.text : null
  const kitClasses = kitCss !== null ? kitClassesOf(kitCss) : []
  const contractsRead = readJsonSource(path.join(root, '..', 'ui-react', 'src', 'contracts.json'))
  const contracts = isObject(contractsRead.value) ? contractsRead.value : null
  const allowlist = Array.isArray(options.literalAllowlist)
    ? options.literalAllowlist
    : COLOR_LITERAL_ALLOWLIST
  const uiReact = isObject(options.uiReact)
    ? options.uiReact
    : typeof options.uiReactCss === 'string'
      ? {
          ok: true,
          css: options.uiReactCss,
          path: options.uiReactStylesPath ?? '(injected)',
          source: 'injected',
          missing: false,
        }
      : { ok: false, missing: false, path: '', source: 'none', error: 'not resolved' }

  const kit = {
    checked: false,
    file: KIT_CSS_FILE,
    parsed: false,
    total: 0,
    violations: [],
    allowlisted: [],
  }
  if (kitCss === null) {
    warnings.push({
      code: 'kit-css-missing',
      message: `读不到 ${KIT_CSS_FILE}；跳过 kit 颜色字面量与变量检查`,
    })
  } else {
    const lit = literalFindings('kit', KIT_CSS_FILE, kitCss, allowlist)
    Object.assign(kit, {
      checked: lit.parsed,
      parsed: lit.parsed,
      total: lit.total,
      violations: lit.violations,
      allowlisted: lit.allowlisted,
    })
    if (!lit.parsed) {
      warnings.push({
        code: 'kit-css-parse-failed',
        message: `${KIT_CSS_FILE} 解析失败（PostCSS 报错）；跳过颜色字面量检查`,
      })
    }
    errors.push(...lit.violations)
    for (const entry of lit.allowlisted) {
      warnings.push({
        ...entry,
        message: `已登记例外：${entry.message}${entry.reason ? `（${entry.reason}）` : ''}`,
      })
    }
  }
  const uiLiterals = {
    checked: false,
    path: uiReact.path ?? '',
    source: uiReact.source ?? '',
    total: 0,
    violations: [],
    allowlisted: [],
  }
  if (!uiReact.ok) {
    if (uiReact.source === 'none') {
      warnings.push({
        code: 'ui-react-styles-not-loaded',
        message:
          '未加载 UI_REACT_CSS（用 resolveUIReactCss() 或传 uiReactCss）；跳过其颜色字面量与类覆盖检查',
      })
    } else if (uiReact.missing) {
      warnings.push({
        code: 'ui-react-styles-missing',
        path: uiReact.path,
        message: `找不到 ${uiReact.path}；跳过 UI_REACT_CSS 颜色字面量与类覆盖检查`,
      })
    } else {
      warnings.push({
        code: 'ui-react-import-failed',
        path: uiReact.path,
        message: `无法 import ${uiReact.path}：${uiReact.error ?? '未知错误'}；跳过 UI_REACT_CSS 检查`,
      })
    }
  } else {
    const lit = literalFindings('ui-react', 'UI_REACT_CSS', uiReact.css, allowlist)
    Object.assign(uiLiterals, {
      checked: lit.parsed,
      total: lit.total,
      violations: lit.violations,
      allowlisted: lit.allowlisted,
    })
    if (!lit.parsed) {
      warnings.push({
        code: 'ui-react-css-parse-failed',
        message: 'UI_REACT_CSS 解析失败（PostCSS 报错）；跳过颜色字面量检查',
      })
    }
    errors.push(...lit.violations)
    for (const entry of lit.allowlisted) {
      warnings.push({
        ...entry,
        message: `已登记例外：${entry.message}${entry.reason ? `（${entry.reason}）` : ''}`,
      })
    }
  }
  const afterLiteralsErrors = errors.length
  const afterLiteralsWarnings = warnings.length

  const consistencyResult = {
    checked: Boolean(spec),
    roles: Object.keys(specSafe.roles?.color ?? {}).length,
    designs: auditSpecAgainstDesigns(specSafe, designs, errors, warnings),
    dshMap: auditDshMap(specSafe, dshMap, errors, warnings),
    vars:
      kitCss !== null
        ? auditKitVars(specSafe, designs, kitCss, errors, warnings)
        : { parsed: false, refs: 0, defined: 0, unknown: [] },
  }
  const consistencyErrors = errors.length - afterLiteralsErrors
  const consistencyWarnings = warnings.length - afterLiteralsWarnings
  const afterConsistencyErrors = errors.length
  const afterConsistencyWarnings = warnings.length

  const coverage = auditCoverage({ spec: specSafe, kitClasses, contracts, uiReact }, errors, warnings)
  const modelJson = auditModelJson(root, kitClasses, warnings)
  const theme = auditGeneratedTheme(root, specSafe, designs, active, dshMap, kitClasses, options, warnings)
  const coverageErrors = errors.length - afterConsistencyErrors
  const coverageWarnings = warnings.length - afterConsistencyWarnings

  return {
    consistency: consistencyResult,
    literals: { kit, uiReact: uiLiterals, allowlist },
    coverage: { ...coverage, modelJson },
    generated: { modelJson, theme },
    counts: {
      literalErrors: afterLiteralsErrors,
      literalWarnings: afterLiteralsWarnings,
      consistencyErrors,
      consistencyWarnings,
      coverageErrors,
      coverageWarnings,
    },
    errors,
    warnings,
  }
}

/**
 * Audit the design model: theme/mode parity, scale parity (when per-design
 * scales are available), and WCAG 2.2 contrast for the semantic pairs.
 *
 * @param {import('./contracts.mjs').Model & Record<string, any>} model
 * @param {{
 *   root?: string,
 *   uiReact?: { ok: boolean, css?: string, path?: string, source?: string, missing?: boolean, error?: string },
 *   uiReactCss?: string,
 *   uiReactStylesPath?: string,
 *   themeModule?: Record<string, any>,
 *   themePath?: string,
 *   literalAllowlist?: Array<Record<string, any>>
 * }} [options] When `root` is given, the DSG7 §1.5 checks run against the
 *   design-system package at that directory and merge their findings into
 *   `errors`/`warnings` plus the `consistency`, `literals`, `coverage` and
 *   `generated` sections. Without `root` those sections report `checked:false`
 *   and the verdict is identical to the model-only audit.
 * @returns {{
 *   ok: boolean,
 *   errors: Array<Record<string, any>>,
 *   warnings: Array<Record<string, any>>,
 *   parity: Record<string, any>,
 *   contrast: Record<string, any>,
 *   consistency: Record<string, any>,
 *   literals: Record<string, any>,
 *   coverage: Record<string, any>,
 *   generated: Record<string, any>,
 *   summary: Record<string, any>
 * }}
 */
export function auditTokens(model, options = {}) {
  if (!model || typeof model !== 'object') {
    throw new TypeError('auditTokens：model 必须是对象')
  }
  const designs = designsOf(model)
  const roles = Object.keys(model.roles ?? {}).sort()
  const errors = []
  const warnings = []

  if (!roles.length) {
    errors.push({ code: 'no-roles', message: '模型没有颜色角色' })
  }
  if (!designs.length) {
    errors.push({ code: 'no-designs', message: '模型没有设计' })
  }

  const missingRoles = []
  for (const role of roles) {
    for (const design of designs) {
      for (const mode of MODES) {
        const value = roleValue(model, role, design, mode)
        if (!hasValue(value)) {
          missingRoles.push({
            code: 'missing-role-value',
            role,
            design,
            mode,
            message: `角色 ${role} 缺少 ${design}/${mode} 的值`,
          })
        }
      }
    }
  }
  errors.push(...missingRoles)

  const scaleErrors = []
  const scaleParity = auditScales(model, designs, scaleErrors, warnings)
  errors.push(...scaleErrors)

  const contrastChecks = []
  const contrastFailures = []
  const invalidColors = []
  for (const design of designs) {
    for (const mode of MODES) {
      for (const pair of CONTRAST_PAIRS) {
        const fgValue = roleValue(model, pair.fg, design, mode)
        const bgValue = roleValue(model, pair.bg, design, mode)
        if (!hasValue(fgValue) || !hasValue(bgValue)) continue
        const ratio = contrastRatio(fgValue, bgValue)
        if (!Number.isFinite(ratio)) {
          invalidColors.push({
            code: 'invalid-color',
            design,
            mode,
            pair: `${pair.fg}/${pair.bg}`,
            fg: pair.fg,
            bg: pair.bg,
            fgValue,
            bgValue,
            message: `无法解析颜色：${pair.fg}=${fgValue}，${pair.bg}=${bgValue}`,
          })
          continue
        }
        const pass = ratio >= pair.min
        const check = {
          design,
          mode,
          pair: `${pair.fg}/${pair.bg}`,
          fg: pair.fg,
          bg: pair.bg,
          fgValue,
          bgValue,
          ratio,
          min: pair.min,
          kind: pair.kind,
          pass,
        }
        contrastChecks.push(check)
        if (!pass) {
          contrastFailures.push({
            code: 'contrast-failure',
            ...check,
            message: `${design} ${mode} ${pair.fg}/${pair.bg}：${fgValue} on ${bgValue} = ${ratio.toFixed(
              2,
            )} < ${pair.min}`,
          })
        }
      }
    }
  }
  errors.push(...invalidColors, ...contrastFailures)

  const extensions =
    options && typeof options === 'object' && options.root
      ? auditExtensions(model, options)
      : null
  if (extensions) {
    errors.push(...extensions.errors)
    warnings.push(...extensions.warnings)
  }
  errors.sort(compareIssues)
  contrastFailures.sort(compareIssues)

  const passed = contrastChecks.filter((check) => check.pass).length
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    parity: {
      missingRoles,
      scale: scaleParity,
      errors: [...missingRoles, ...scaleErrors].sort(compareIssues),
    },
    contrast: {
      pairs: CONTRAST_PAIRS,
      checks: contrastChecks,
      failures: contrastFailures,
      invalid: invalidColors,
      total: contrastChecks.length,
      passed,
      failed: contrastFailures.length,
    },
    consistency: extensions?.consistency ?? {
      checked: false,
      roles: 0,
      designs: { checked: false },
      dshMap: { checked: false },
      vars: { parsed: false, refs: 0, defined: 0, unknown: [] },
    },
    literals: extensions?.literals ?? {
      kit: { checked: false, parsed: false, total: 0, violations: [], allowlisted: [] },
      uiReact: { checked: false, total: 0, violations: [], allowlisted: [] },
      allowlist: COLOR_LITERAL_ALLOWLIST,
    },
    coverage: extensions?.coverage ?? {
      checked: false,
      components: 0,
      kitClasses: 0,
      kitGaps: { declared: 0, missingBase: [], stale: [] },
      modifiers: { unimplemented: [] },
      uiReact: { checked: false, classes: 0, helpers: [] },
      modelJson: { exists: false, fresh: null, diffKeys: [], kitClasses: null },
    },
    generated: extensions?.generated ?? {
      modelJson: { exists: false, fresh: null, diffKeys: [], kitClasses: null },
      theme: { exists: false, checked: false },
    },
    summary: {
      designs: designs.length,
      roles: roles.length,
      contrastChecks: contrastChecks.length,
      contrastFailures: contrastFailures.length,
      parityErrors: missingRoles.length + scaleErrors.length + invalidColors.length,
      errors: errors.length,
      warnings: warnings.length,
      sourceChecks: {
        consistencyErrors: extensions?.counts.consistencyErrors ?? 0,
        consistencyWarnings: extensions?.counts.consistencyWarnings ?? 0,
        literalErrors: extensions?.counts.literalErrors ?? 0,
        literalWarnings: extensions?.counts.literalWarnings ?? 0,
        coverageErrors: extensions?.counts.coverageErrors ?? 0,
        coverageWarnings: extensions?.counts.coverageWarnings ?? 0,
      },
      kitColorLiterals: extensions?.literals.kit.total ?? 0,
      kitColorLiteralsAllowlisted: extensions?.literals.kit.allowlisted.length ?? 0,
      uiReactColorLiterals: extensions?.literals.uiReact.total ?? 0,
      kitGaps: extensions?.coverage.kitGaps.declared ?? 0,
      kitGapUndeclared: extensions?.coverage.kitGaps.missingBase.filter((gap) => !gap.declared)
        .length ?? 0,
      modelFresh: extensions?.generated.modelJson.fresh ?? null,
      themeFresh: extensions?.generated.theme.fresh ?? null,
    },
  }
}

function dimensionValue(raw) {
  const text = String(raw ?? '').trim()
  const match = text.match(/^(-?(?:\d+\.?\d*|\.\d+))([a-zA-Z%]+)$/)
  if (!match) return { value: text, unit: '' }
  const value = Number(match[1])
  if (!Number.isFinite(value)) return { value: text, unit: '' }
  return { value, unit: match[2] }
}

/**
 * Export the model as a DTCG-like token file.
 *
 * `design` selects which design's color values become the single `$value`;
 * all designs and both light/dark values stay under
 * `$extensions["org.dsh.design-system"]`. Scales in the current model only
 * carry the active design, so the scale `$value` uses `model.scales` and the
 * extension records which design those values came from.
 *
 * @param {import('./contracts.mjs').Model & Record<string, any>} model
 * @param {string} [design='stone']
 * @returns {Record<string, any>}
 */
export function toDtcg(model, design = 'stone') {
  if (!model || typeof model !== 'object') {
    throw new TypeError('toDtcg：model 必须是对象')
  }
  const designs = designsOf(model)
  const requested = String(design ?? '')
  const selected = designs.includes(requested)
    ? requested
    : designs.includes(model.active)
    ? String(model.active)
    : designs[0] ?? requested

  const color = {
    $type: 'color',
    $description: 'Semantic color roles',
  }
  for (const role of Object.keys(model.roles ?? {}).sort()) {
    const values = {}
    for (const designId of designs) {
      const value = model.roles?.[role]?.values?.[designId] ?? {}
      values[designId] = {
        light: String(value.light ?? ''),
        dark: String(value.dark ?? ''),
      }
    }
    const selectedValues = values[selected] ?? { light: '', dark: '' }
    color[role] = {
      $type: 'color',
      $value:
        selectedValues[DEFAULT_DTCG_MODE] || selectedValues.light || selectedValues.dark || '',
      ...(model.roles?.[role]?.desc
        ? { $description: String(model.roles[role].desc) }
        : {}),
      $extensions: {
        [DTCG_EXTENSION_KEY]: {
          role,
          light: selectedValues.light,
          dark: selectedValues.dark,
          values,
        },
      },
    }
  }

  const scale = {
    $description: `Scale tokens (values from the ${model.active ?? selected} design)`,
    $extensions: {
      [DTCG_EXTENSION_KEY]: {
        scalesDesign: model.active ?? selected,
        note: 'model.scales currently stores the active design only; step values are exported as DTCG dimensions.',
      },
    },
  }
  for (const scaleKey of Object.keys(model.scales ?? {}).sort()) {
    const source = model.scales[scaleKey] ?? {}
    const group = {
      $type: 'dimension',
      $extensions: {
        [DTCG_EXTENSION_KEY]: {
          scale: scaleKey,
          var: String(source.var ?? scaleKey),
        },
      },
    }
    for (const [step, raw] of Object.entries(source.steps ?? {})) {
      group[step] = {
        $type: 'dimension',
        $value: dimensionValue(raw),
        $extensions: {
          [DTCG_EXTENSION_KEY]: {
            raw: String(raw ?? ''),
          },
        },
      }
    }
    scale[scaleKey] = group
  }

  const component = {
    $description: 'Component contracts (kit classes, variants, sizes)',
    $extensions: {
      [DTCG_EXTENSION_KEY]: {
        count: Object.keys(model.components ?? {}).length,
      },
    },
  }
  for (const id of Object.keys(model.components ?? {}).sort()) {
    const source = model.components[id] ?? {}
    component[id] = {
      ...(source.desc ? { $description: String(source.desc) } : {}),
      $extensions: {
        [DTCG_EXTENSION_KEY]: {
          component: id,
          classes: Array.isArray(source.classes) ? source.classes.map(String) : [],
          variants: Array.isArray(source.variants) ? source.variants.map(String) : [],
          sizes: Array.isArray(source.sizes) ? source.sizes.map(String) : [],
        },
      },
    }
  }

  return {
    $description: 'DSH design system tokens (DTCG-like export from design/model.json)',
    $extensions: {
      [DTCG_EXTENSION_KEY]: {
        format: 'dtcg-draft',
        note: 'DTCG is still a draft: a token carries one $value, so light/dark and all designs live under $extensions["org.dsh.design-system"].',
        design: selected,
        requestedDesign: requested,
        active: model.active ?? null,
        designs,
        defaultMode: DEFAULT_DTCG_MODE,
        scalesDesign: model.active ?? selected,
        generatedBy: 'node tools/design/tokens.mjs dtcg',
      },
    },
    color,
    scale,
    component,
  }
}
