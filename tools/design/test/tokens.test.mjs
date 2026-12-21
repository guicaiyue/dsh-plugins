/**
 * Token audit + DTCG export + adoption tests.
 *
 * Run with: node --test tools/design/test/tokens.test.mjs
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { REPO_ROOT } from '../lib/discover.mjs'
import {
  CONTRAST_PAIRS,
  DTCG_EXTENSION_KEY,
  auditTokens,
  contrastRatio,
  relativeLuminance,
  toDtcg,
} from '../lib/tokens.mjs'
import { adoptionReport } from '../lib/adoption.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const MODEL_PATH = path.join(REPO_ROOT, 'packages', 'dsh-design-system', 'design', 'model.json')
const MODEL = JSON.parse(fs.readFileSync(MODEL_PATH, 'utf8'))

const LIGHT = {
  bg: '#ffffff',
  'bg-elev': '#ffffff',
  'bg-menu': '#ffffff',
  text: '#000000',
  'text-2': '#333333',
  'text-3': '#595959',
  accent: '#0050b3',
  'on-accent': '#ffffff',
  danger: '#c00000',
  ok: '#006b3c',
  warn: '#8a5a00',
}

const DARK = {
  bg: '#000000',
  'bg-elev': '#111111',
  'bg-menu': '#111111',
  text: '#ffffff',
  'text-2': '#dddddd',
  'text-3': '#bbbbbb',
  accent: '#8ab4ff',
  'on-accent': '#000000',
  danger: '#ff6b6b',
  ok: '#3ddc97',
  warn: '#f5a524',
}

function goodModel() {
  const roles = {}
  for (const role of Object.keys(LIGHT)) {
    roles[role] = {
      desc: role,
      values: {
        stone: { light: LIGHT[role], dark: DARK[role] },
      },
    }
  }
  return {
    active: 'stone',
    designs: ['stone'],
    roles,
    scales: {
      fs: { var: 'fs', steps: { '2xs': '11px' } },
      radius: { var: 'r', steps: { sm: '6px' } },
      ctl: { var: 'ctl', steps: { md: '28px' } },
      space: { var: 'sp', steps: { 4: '16px' } },
    },
    components: {},
    kitClasses: [],
  }
}

test('contrastRatio: WCAG black/white extremes and invalid input', () => {
  assert.ok(Math.abs(contrastRatio('#000000', '#ffffff') - 21) < 1e-9)
  assert.equal(contrastRatio('#ffffff', '#ffffff'), 1)
  assert.equal(relativeLuminance('#ffffff'), 1)
  assert.equal(relativeLuminance('#000000'), 0)
  assert.ok(Math.abs(relativeLuminance('#808080') - 0.2158605) < 1e-5)
  assert.ok(Number.isNaN(contrastRatio('#fff', 'not-a-color')))
})

test('auditTokens: reports missing role values per design and mode', () => {
  const model = goodModel()
  delete model.roles['text-2'].values.stone.dark
  const report = auditTokens(model)
  assert.equal(report.ok, false)
  const missing = report.errors.find(
    (issue) =>
      issue.code === 'missing-role-value' &&
      issue.role === 'text-2' &&
      issue.design === 'stone' &&
      issue.mode === 'dark',
  )
  assert.ok(missing, 'expected missing-role-value for text-2 stone/dark')
  assert.match(missing.message, /text-2/)
  assert.equal(report.parity.missingRoles.length, 1)
})

test('auditTokens: passes a good palette and fails text/non-text contrast thresholds', () => {
  const good = goodModel()
  const passReport = auditTokens(good)
  assert.equal(passReport.ok, true)
  assert.equal(passReport.contrast.failures.length, 0)
  assert.equal(passReport.contrast.checks.length, good.designs.length * 2 * CONTRAST_PAIRS.length)
  const okCheck = passReport.contrast.checks.find(
    (check) => check.design === 'stone' && check.mode === 'light' && check.pair === 'ok/bg',
  )
  assert.equal(okCheck.min, 3)
  const textCheck = passReport.contrast.checks.find(
    (check) => check.design === 'stone' && check.mode === 'light' && check.pair === 'text/bg',
  )
  assert.equal(textCheck.min, 4.5)

  const bad = goodModel()
  bad.roles.text.values.stone.light = '#cccccc'
  bad.roles.ok.values.stone.light = '#3ddc97'
  const failReport = auditTokens(bad)
  assert.equal(failReport.ok, false)
  const textFail = failReport.contrast.failures.find(
    (failure) =>
      failure.design === 'stone' &&
      failure.mode === 'light' &&
      failure.pair === 'text/bg',
  )
  assert.ok(textFail, 'expected text/bg contrast failure')
  assert.equal(textFail.min, 4.5)
  assert.ok(textFail.ratio < 4.5)
  const okFail = failReport.contrast.failures.find(
    (failure) =>
      failure.design === 'stone' &&
      failure.mode === 'light' &&
      failure.pair === 'ok/bg',
  )
  assert.ok(okFail, 'expected ok/bg non-text contrast failure')
  assert.equal(okFail.min, 3)
  assert.ok(okFail.ratio < 3)
})

test('auditTokens: compares scale step names when per-design scales exist', () => {
  const model = goodModel()
  model.designs = ['stone', 'mist']
  for (const role of Object.values(model.roles)) {
    role.values.mist = { ...role.values.stone }
  }
  model.scalesByDesign = {
    stone: {
      fs: { '2xs': '11px', '3xs': '10px' },
      radius: { sm: '6px' },
      ctl: { md: '28px' },
      space: { 4: '16px' },
    },
    mist: {
      fs: { '2xs': '11px' },
      radius: { sm: '6px' },
      ctl: { md: '28px' },
      space: { 4: '16px' },
    },
  }
  const report = auditTokens(model)
  assert.equal(report.parity.scale.checked, true)
  const mismatch = report.errors.find(
    (issue) =>
      (issue.code === 'scale-step-extra' || issue.code === 'scale-step-missing') &&
      issue.scale === 'fs' &&
      issue.step === '3xs',
  )
  assert.ok(mismatch, 'expected a scale step mismatch for fs/3xs')
})

test('auditTokens: current model has full role parity and emits every contrast check', () => {
  const report = auditTokens(MODEL)
  assert.equal(report.parity.missingRoles.length, 0)
  assert.equal(report.contrast.checks.length, MODEL.designs.length * 2 * CONTRAST_PAIRS.length)
  for (const failure of report.contrast.failures) {
    assert.ok(failure.ratio < failure.min)
    assert.equal(typeof failure.fgValue, 'string')
    assert.equal(typeof failure.bgValue, 'string')
  }
})

test('toDtcg: DTCG-like color/dimension tokens with light/dark under $extensions', () => {
  const dtcg = toDtcg(MODEL, 'stone')
  assert.equal(dtcg.$extensions[DTCG_EXTENSION_KEY].format, 'dtcg-draft')
  assert.equal(dtcg.$extensions[DTCG_EXTENSION_KEY].design, 'stone')
  assert.equal(dtcg.color.$type, 'color')
  const bg = dtcg.color.bg
  assert.equal(bg.$type, 'color')
  assert.equal(typeof bg.$value, 'string')
  const ext = bg.$extensions[DTCG_EXTENSION_KEY]
  assert.equal(ext.light, MODEL.roles.bg.values.stone.light)
  assert.equal(ext.dark, MODEL.roles.bg.values.stone.dark)
  assert.equal(ext.values.stone.light, MODEL.roles.bg.values.stone.light)
  assert.equal(ext.values.mist.dark, MODEL.roles.bg.values.mist.dark)
  assert.equal(bg.$value, MODEL.roles.bg.values.stone.dark)
  assert.equal(dtcg.scale.fs.$type, 'dimension')
  const step = dtcg.scale.fs['2xs']
  assert.equal(step.$type, 'dimension')
  assert.deepEqual(step.$value, { value: 11, unit: 'px' })
  assert.equal(dtcg.component.button.$extensions[DTCG_EXTENSION_KEY].classes.includes('ds-btn'), true)
  assert.equal(typeof dtcg.component.button.$description, 'string')

  const mist = toDtcg(MODEL, 'mist')
  assert.equal(mist.color.bg.$value, MODEL.roles.bg.values.mist.dark)
  assert.deepEqual(JSON.parse(JSON.stringify(dtcg)), dtcg)
})

test('adoptionReport: counts tokens, raw colors, ds classes and custom classes per package', () => {
  const files = {
    'packages/demo/client/styles.css': `
      .ds-btn {
        color: var(--text);
        background: #ffffff;
        border-radius: var(--r-sm);
        font-size: var(--fs-md);
      }
      .foo-card { color: rgb(0, 0, 0); padding: var(--sp-4); }
      .dsh-ds .ds-card { height: var(--ctl-md); background: hsl(0 0% 100%); }
    `,
    'packages/other/client.js':
      "const CSS = `.bar { color: var(--accent); background: #000; }`",
  }
  const entries = [
    { file: 'packages/demo/client/styles.css', package: 'packages/demo' },
    { file: 'packages/other/client.js', package: 'packages/other' },
  ]
  const report = adoptionReport({
    model: goodModel(),
    entries,
    readFile: (file) => files[file],
  })
  const demo = report.packages['packages/demo']
  assert.equal(demo.tokenDeclarations, 5)
  assert.equal(demo.rawColorDeclarations, 3)
  assert.equal(demo.dsClassUses, 2)
  assert.equal(demo.customClassUses, 1)
  assert.equal(demo.customComponentUses, 1)
  assert.ok(Math.abs(demo.tokenCoverage - 5 / 8) < 1e-9)
  assert.ok(Math.abs(demo.classCoverage - 2 / 3) < 1e-9)

  const other = report.packages['packages/other']
  assert.equal(other.tokenDeclarations, 1)
  assert.equal(other.rawColorDeclarations, 1)
  assert.equal(other.dsClassUses, 0)
  assert.equal(other.customClassUses, 1)
  assert.equal(other.customComponentUses, 0)
  assert.ok(Math.abs(other.tokenCoverage - 0.5) < 1e-9)

  assert.equal(report.totals.tokenDeclarations, 6)
  assert.equal(report.totals.rawColorDeclarations, 4)
  assert.equal(report.totals.dsClassUses, 2)
  assert.equal(report.totals.customClassUses, 2)
  assert.equal(report.totals.customComponentUses, 1)
  assert.ok(Math.abs(report.totals.tokenCoverage - 0.6) < 1e-9)
  assert.deepEqual(report.errors, [])
})
