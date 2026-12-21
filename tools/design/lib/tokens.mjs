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

/**
 * Audit the design model: theme/mode parity, scale parity (when per-design
 * scales are available), and WCAG 2.2 contrast for the semantic pairs.
 *
 * @param {import('./contracts.mjs').Model & Record<string, any>} model
 * @returns {{
 *   ok: boolean,
 *   errors: Array<Record<string, any>>,
 *   warnings: Array<Record<string, any>>,
 *   parity: Record<string, any>,
 *   contrast: Record<string, any>,
 *   summary: Record<string, any>
 * }}
 */
export function auditTokens(model) {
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
    summary: {
      designs: designs.length,
      roles: roles.length,
      contrastChecks: contrastChecks.length,
      contrastFailures: contrastFailures.length,
      parityErrors: missingRoles.length + scaleErrors.length + invalidColors.length,
      errors: errors.length,
      warnings: warnings.length,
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
