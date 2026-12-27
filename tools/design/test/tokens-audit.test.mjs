import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { buildModel, writeModel } from '../lib/model.mjs'
import { auditTokens, resolveUIReactCss } from '../lib/tokens.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const FIXTURE = path.join(HERE, 'fixtures', 'tokens-audit', 'base')

/** Copy the fixture tree to a temp dir so each test can mutate it freely. */
function makeWorkspace(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokens-audit-'))
  fs.cpSync(FIXTURE, dir, { recursive: true })
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const root = path.join(dir, 'libs', 'ui')
  return {
    dir,
    root,
    spec: path.join(root, 'design', 'ui-spec.json'),
    design: path.join(root, 'design', 'designs', 'stone.json'),
    dshMap: path.join(root, 'design', 'dsh-map.json'),
    active: path.join(root, 'design', 'active.json'),
    kit: path.join(root, 'spec', 'kit.css'),
    styles: path.join(dir, 'libs', 'ui-react', 'src', 'styles.ts'),
    contracts: path.join(dir, 'libs', 'ui-react', 'src', 'contracts.json'),
    theme: path.join(root, 'src', 'generated', 'design-theme.ts'),
  }
}

async function audit(root, extra = {}) {
  const uiReact = await resolveUIReactCss({ root })
  return auditTokens(buildModel(root), { root, uiReact, ...extra })
}

function editJson(file, mutate) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'))
  mutate(data)
  fs.writeFileSync(file, JSON.stringify(data, null, 2))
}

function appendCss(file, css) {
  fs.writeFileSync(file, `${fs.readFileSync(file, 'utf8')}\n${css}\n`)
}

function editThemeExport(file, name, mutate) {
  const lines = fs.readFileSync(file, 'utf8').split('\n')
  const index = lines.findIndex((line) => new RegExp(`^export const ${name}\\b`).test(line))
  assert.notEqual(index, -1, `theme export ${name}`)
  const line = lines[index]
  const eq = line.indexOf('=')
  const value = JSON.parse(line.slice(eq + 1).trim())
  lines[index] = `${line.slice(0, eq)}=${JSON.stringify(mutate(value))}`
  fs.writeFileSync(file, lines.join('\n'))
}

const codes = (issues) => issues.map((issue) => issue.code)
const hasCode = (issues, code) => issues.some((issue) => issue.code === code)

test('tokens-audit: clean fixture passes and reports every section', async (t) => {
  const { root } = makeWorkspace(t)
  const report = await audit(root)
  assert.equal(report.ok, true)
  assert.deepEqual(report.errors, [])
  assert.equal(report.consistency.checked, true)
  assert.equal(report.consistency.designs.checked, true)
  assert.equal(report.consistency.dshMap.checked, true)
  assert.equal(report.literals.kit.checked, true)
  assert.equal(report.literals.uiReact.checked, true)
  assert.equal(report.literals.kit.total, 0)
  assert.equal(report.literals.uiReact.total, 0)
  assert.equal(report.coverage.checked, true)
  assert.equal(report.coverage.uiReact.checked, true)
  assert.equal(report.coverage.uiReact.supplements, 2)
  assert.deepEqual(report.coverage.uiReact.helpers, [])
  assert.equal(report.coverage.kitGaps.declared, 0)
  assert.deepEqual(report.coverage.modifiers.unimplemented, [
    { component: 'drawer', kind: 'variant', modifier: 'ds-drawer--bottom' },
  ])
  assert.equal(report.generated.modelJson.exists, false)
  assert.equal(report.generated.theme.checked, true)
  assert.deepEqual(report.generated.theme.css.kitClassesMissing, [])
  assert.equal(report.summary.themeFresh, true)
  // The only non-legacy warning is the documented unimplemented drawer variant.
  const warningCodes = codes(report.warnings).filter((code) => code !== 'scale-parity-skipped')
  assert.deepEqual(warningCodes, ['component-modifier-unimplemented'])
})

test('tokens-audit: resolveUIReactCss imports UI_REACT_CSS from styles.ts', async (t) => {
  const { root } = makeWorkspace(t)
  const resolved = await resolveUIReactCss({ root })
  assert.equal(resolved.ok, true)
  assert.equal(resolved.source, 'import')
  assert.equal(resolved.missing, false)
  assert.match(resolved.css, /ds-btn__icon/)
})

test('tokens-audit: model-only call keeps new sections unchecked (back-compat)', async () => {
  const model = buildModel(path.join(FIXTURE, 'libs', 'ui'))
  const report = auditTokens(model)
  assert.equal(report.ok, true)
  assert.equal(report.consistency.checked, false)
  assert.equal(report.literals.kit.checked, false)
  assert.equal(report.literals.uiReact.checked, false)
  assert.equal(report.coverage.checked, false)
  assert.equal(report.generated.modelJson.exists, false)
  assert.equal(report.generated.theme.exists, false)
  assert.equal(report.summary.sourceChecks.consistencyErrors, 0)
  assert.equal(report.summary.kitColorLiterals, 0)
})

test('tokens-audit: a spec role missing in a design is an error', async (t) => {
  const { root, design } = makeWorkspace(t)
  editJson(design, (data) => {
    delete data.palette.dark.text
  })
  const report = await audit(root)
  assert.equal(report.ok, false)
  assert.ok(
    report.errors.some(
      (issue) =>
        issue.code === 'role-missing-in-design' &&
        issue.design === 'stone' &&
        issue.mode === 'dark' &&
        issue.role === 'text',
    ),
  )
  // legacy model check still reports its own code for the same gap
  assert.ok(hasCode(report.errors, 'missing-role-value'))
})

test('tokens-audit: a spec scale step missing in a design is an error', async (t) => {
  const { root, design } = makeWorkspace(t)
  editJson(design, (data) => {
    delete data.scales.fs.md
  })
  const report = await audit(root)
  assert.equal(report.ok, false)
  assert.ok(
    report.errors.some(
      (issue) =>
        issue.code === 'scale-step-missing-in-design' &&
        issue.scale === 'fs' &&
        issue.step === 'md',
    ),
  )
})

test('tokens-audit: dsh-map alias to an unknown role is an error', async (t) => {
  const { root, dshMap } = makeWorkspace(t)
  editJson(dshMap, (data) => {
    data.aliases.ghost = { role: 'nope' }
  })
  const report = await audit(root)
  assert.equal(report.ok, false)
  assert.ok(
    report.errors.some(
      (issue) => issue.code === 'dsh-map-role-missing' && issue.role === 'nope',
    ),
  )
})

test('tokens-audit: dsh-map unknown radius step and bad mix pct are errors', async (t) => {
  const { root, dshMap } = makeWorkspace(t)
  editJson(dshMap, (data) => {
    data.radii.huge = 'huge'
    data.aliases['accent-soft'].mix.pct = 150
  })
  const report = await audit(root)
  assert.equal(report.ok, false)
  assert.ok(report.errors.some((issue) => issue.code === 'dsh-map-radius-missing'))
  assert.ok(report.errors.some((issue) => issue.code === 'dsh-map-mix-invalid'))
})

test('tokens-audit: a non-allowlisted kit colour literal is an error', async (t) => {
  const { root, kit } = makeWorkspace(t)
  appendCss(kit, '.ds-extra { color: #123456; }')
  const report = await audit(root)
  assert.equal(report.ok, false)
  const issue = report.errors.find((entry) => entry.code === 'kit-color-literal')
  assert.ok(issue)
  assert.equal(issue.literal, '#123456')
  assert.equal(issue.file, 'spec/kit.css')
})

test('tokens-audit: the allowlisted white switch thumb is a warning, not an error', async (t) => {
  const { root, kit } = makeWorkspace(t)
  appendCss(
    kit,
    '.ds-switch.ds-switch--ok:is([aria-checked="true"], [data-state="checked"], .is-checked) .ds-switch__thumb { background: #fff; }',
  )
  const report = await audit(root)
  assert.equal(report.ok, true)
  assert.equal(report.literals.kit.violations.length, 0)
  assert.equal(report.literals.kit.allowlisted.length, 1)
  assert.equal(report.literals.kit.allowlisted[0].literal, '#fff')
  assert.ok(hasCode(report.warnings, 'kit-color-literal-allowlisted'))
  assert.ok(!hasCode(report.errors, 'kit-color-literal'))
})

test('tokens-audit: a UI_REACT_CSS colour literal is an error', async (t) => {
  const { root, styles } = makeWorkspace(t)
  fs.writeFileSync(
    styles,
    'export const UI_REACT_CSS = ".dsh-ds .ds-x { color: #123456; }"\n',
  )
  const report = await audit(root)
  assert.equal(report.ok, false)
  const issue = report.errors.find((entry) => entry.code === 'ui-react-color-literal')
  assert.ok(issue)
  assert.equal(issue.literal, '#123456')
})

test('tokens-audit: unevaluated template interpolation in UI_REACT_CSS is an error', async (t) => {
  const { root, styles } = makeWorkspace(t)
  fs.writeFileSync(
    styles,
    'export const UI_REACT_CSS = ".dsh-ds .ds-x { color: ' + '${color}' + '; }"\n',
  )
  const report = await audit(root)
  assert.equal(report.ok, false)
  assert.ok(hasCode(report.errors, 'ui-react-template-interpolation'))
})

test('tokens-audit: kit undefined role/scale variables are errors', async (t) => {
  const { root, kit } = makeWorkspace(t)
  appendCss(kit, '.ds-extra { color: var(--text-9); }\n.ds-extra2 { font-size: var(--fs-9); }')
  const report = await audit(root)
  assert.equal(report.ok, false)
  assert.ok(
    report.errors.some(
      (issue) => issue.code === 'kit-undefined-role' && issue.var === '--text-9',
    ),
  )
  assert.ok(
    report.errors.some(
      (issue) => issue.code === 'kit-undefined-scale' && issue.var === '--fs-9',
    ),
  )
})

test('tokens-audit: kit undefined non-role variable is only a warning', async (t) => {
  const { root, kit } = makeWorkspace(t)
  appendCss(kit, '.ds-extra { transition: opacity 1ms var(--ease-out); }')
  const report = await audit(root)
  assert.equal(report.ok, true)
  assert.ok(
    report.warnings.some(
      (issue) => issue.code === 'kit-undefined-var' && issue.var === '--ease-out',
    ),
  )
  assert.ok(!hasCode(report.errors, 'kit-undefined-var'))
})

test('tokens-audit: kit base class missing without a declared gap is an error', async (t) => {
  const { root, spec } = makeWorkspace(t)
  editJson(spec, (data) => {
    data.components.alert = { tier: 'optional', desc: '提示', class: 'ds-alert' }
  })
  const report = await audit(root)
  assert.equal(report.ok, false)
  assert.ok(
    report.errors.some(
      (issue) => issue.code === 'kit-gap-undeclared' && issue.class === 'ds-alert',
    ),
  )
})

test('tokens-audit: a declared planned kit gap is not an error', async (t) => {
  const { root, spec, contracts } = makeWorkspace(t)
  editJson(spec, (data) => {
    data.components.alert = { tier: 'optional', desc: '提示', class: 'ds-alert' }
  })
  editJson(contracts, (data) => {
    data.contracts.push({ name: 'alert', class: 'ds-alert', status: 'planned' })
    data.kitGaps.push({ contract: 'alert', class: 'ds-alert' })
  })
  const report = await audit(root)
  assert.equal(report.ok, true)
  assert.ok(!hasCode(report.errors, 'kit-gap-undeclared'))
  assert.ok(!hasCode(report.errors, 'kit-gap-uncovered'))
  assert.ok(
    report.coverage.kitGaps.missingBase.some(
      (gap) => gap.class === 'ds-alert' && gap.declared === true,
    ),
  )
})

test('tokens-audit: a declared ready kit gap must be covered by UI_REACT_CSS', async (t) => {
  const { root, spec, contracts } = makeWorkspace(t)
  editJson(spec, (data) => {
    data.components.alert = { tier: 'optional', desc: '提示', class: 'ds-alert' }
  })
  editJson(contracts, (data) => {
    data.contracts.push({ name: 'alert', class: 'ds-alert', status: 'ready' })
    data.kitGaps.push({ contract: 'alert', class: 'ds-alert' })
  })
  const uncovered = await audit(root)
  assert.equal(uncovered.ok, false)
  assert.ok(
    uncovered.errors.some(
      (issue) => issue.code === 'kit-gap-uncovered' && issue.class === 'ds-alert',
    ),
  )
})

test('tokens-audit: a ready kit gap covered by UI_REACT_CSS is not an error', async (t) => {
  const { root, spec, contracts, styles } = makeWorkspace(t)
  editJson(spec, (data) => {
    data.components.alert = { tier: 'optional', desc: '提示', class: 'ds-alert' }
  })
  editJson(contracts, (data) => {
    data.contracts.push({ name: 'alert', class: 'ds-alert', status: 'ready' })
    data.kitGaps.push({ contract: 'alert', class: 'ds-alert' })
  })
  fs.writeFileSync(
    styles,
    'export const UI_REACT_CSS = ".dsh-ds .ds-alert { color: var(--text); }"\n',
  )
  const report = await audit(root)
  assert.equal(report.ok, true)
  assert.ok(!hasCode(report.errors, 'kit-gap-uncovered'))
  assert.equal(report.coverage.uiReact.gaps, 1)
})

test('tokens-audit: a component slot referencing an unknown scale is an error', async (t) => {
  const { root, spec } = makeWorkspace(t)
  editJson(spec, (data) => {
    data.components.button.slots.gap = 'nope'
  })
  const report = await audit(root)
  assert.equal(report.ok, false)
  assert.ok(
    report.errors.some(
      (issue) =>
        issue.code === 'component-slot-scale-missing' && issue.scale === 'nope',
    ),
  )
})

test('tokens-audit: implementing drawer--bottom clears the variant warning', async (t) => {
  const { root, kit } = makeWorkspace(t)
  appendCss(kit, '.ds-drawer--bottom { bottom: 0; }')
  const report = await audit(root)
  assert.equal(report.ok, true)
  assert.ok(!hasCode(report.warnings, 'component-modifier-unimplemented'))
})

test('tokens-audit: stale design/model.json is a warning, not an error', async (t) => {
  const { root, design } = makeWorkspace(t)
  writeModel(root)
  editJson(design, (data) => {
    data.palette.light.bg = '#fefefe'
  })
  const report = await audit(root)
  assert.equal(report.ok, true)
  const warning = report.warnings.find((issue) => issue.code === 'model-json-stale')
  assert.ok(warning)
  assert.ok(warning.diffKeys.includes('roles'))
  assert.equal(report.generated.modelJson.fresh, false)
  assert.equal(report.summary.modelFresh, false)
})

test('tokens-audit: theme drift is a warning, not an error', async (t) => {
  const { root, theme } = makeWorkspace(t)
  editThemeExport(theme, 'DESIGN_CSS', (css) => css.replace('--text: #111111;', '--text: #000000;'))
  const report = await audit(root)
  assert.equal(report.ok, true)
  const warning = report.warnings.find((issue) => issue.code === 'theme-css-role-values-missing')
  assert.ok(warning)
  assert.ok(warning.missing.includes('stone/light/text'))
  assert.equal(report.summary.themeFresh, false)
})

test('tokens-audit: HOST_TOKENS drift is a warning, not an error', async (t) => {
  const { root, dshMap } = makeWorkspace(t)
  editJson(dshMap, (data) => {
    data.aliases['bg-base'].role = 'bg-menu'
  })
  const report = await audit(root)
  assert.equal(report.ok, true)
  const warning = report.warnings.find((issue) => issue.code === 'theme-host-tokens-mismatch')
  assert.ok(warning)
  assert.equal(warning.design, 'stone')
  assert.ok(warning.mismatched.includes('--dsw-alias-bg-base'))
})

test('tokens-audit: a missing styles.ts is a warning and the audit still passes', async (t) => {
  const { root, styles } = makeWorkspace(t)
  fs.rmSync(styles)
  const report = await audit(root)
  assert.equal(report.ok, true)
  assert.ok(hasCode(report.warnings, 'ui-react-styles-missing'))
  assert.equal(report.literals.uiReact.checked, false)
  assert.equal(report.coverage.uiReact.checked, false)
})

test('tokens-audit: UI_REACT_CSS helper classes are aggregated into one warning', async (t) => {
  const { root, styles } = makeWorkspace(t)
  fs.writeFileSync(
    styles,
    'export const UI_REACT_CSS = ".dsh-ds .ds-helper { color: var(--text); }"\n',
  )
  const report = await audit(root)
  assert.equal(report.ok, true)
  const warning = report.warnings.find((issue) => issue.code === 'ui-react-extra-class')
  assert.ok(warning)
  assert.deepEqual(warning.classes, ['ds-helper'])
  assert.deepEqual(report.coverage.uiReact.helpers, ['ds-helper'])
})

test('tokens-audit: unmapped roles and radius steps are warnings', async (t) => {
  const { root, dshMap } = makeWorkspace(t)
  editJson(dshMap, (data) => {
    delete data.aliases['bg-menu']
    delete data.radii.pill
  })
  const report = await audit(root)
  assert.equal(report.ok, true)
  const roleWarning = report.warnings.find((issue) => issue.code === 'role-without-host-alias')
  assert.ok(roleWarning)
  assert.deepEqual(roleWarning.roles, ['bg-menu'])
  const radiusWarning = report.warnings.find(
    (issue) => issue.code === 'radius-step-without-host-alias',
  )
  assert.ok(radiusWarning)
  assert.deepEqual(radiusWarning.steps, ['pill'])
})
