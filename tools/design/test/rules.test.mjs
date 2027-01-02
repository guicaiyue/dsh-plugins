/**
 * Rule + mapping tests: one fixture per rule, unit tests for the three mapping
 * modules, and a real-repo count over every discovered frontend file.
 *
 * Run with: node --test tools/design/test/rules.test.mjs
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { RULES } from '../lib/contracts.mjs'
import { REPO_ROOT, discoverProjects } from '../lib/discover.mjs'
import { extractFile } from '../lib/extract/index.mjs'
import { IMPLEMENTED_RULES, RULE_FNS, runRules } from '../lib/rules/index.mjs'
import { colorDistance, nearestRole, oklchOf, oklchText, parseColor } from '../lib/map/color.mjs'
import { formatPx, nearestStep, onScale, toPx } from '../lib/map/scale.mjs'
import { lastSegment, nearestComponent } from '../lib/map/class.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const FIXTURES = path.join(HERE, 'fixtures', 'rules')
const MODEL_PATH = path.join(REPO_ROOT, 'libs', 'ui', 'design', 'model.json')
const MODEL = JSON.parse(fs.readFileSync(MODEL_PATH, 'utf8'))

function fixture(name) {
  const file = path.join(FIXTURES, name)
  const source = fs.readFileSync(file, 'utf8')
  const blocks = extractFile(file, source)
  const findings = runRules({ model: MODEL, file: name, blocks, source })
  return { name, source, blocks, findings }
}

const byRule = (findings, id) => findings.filter((finding) => finding.rule === id)

/** 1-based line of the first line containing `needle`. */
function lineWith(source, needle) {
  const index = source.indexOf(needle)
  assert.ok(index >= 0, `fixture is missing ${needle}`)
  return source.slice(0, index).split('\n').length
}

function applyEdit(source, edit) {
  return source.slice(0, edit.start) + edit.text + source.slice(edit.end)
}

/** Structural invariants every finding must satisfy, whatever the rule. */
function assertShape(finding, source) {
  assert.equal(typeof finding.file, 'string')
  assert.ok(Number.isInteger(finding.line) && finding.line >= 1)
  assert.ok(RULES.includes(finding.rule), `unknown rule id ${finding.rule}`)
  assert.equal(typeof finding.message, 'string')
  assert.ok(finding.message.length > 0)
  assert.equal(typeof finding.suggestion, 'string')
  assert.ok(finding.confidence >= 0 && finding.confidence <= 1)
  assert.equal(typeof finding.fixable, 'boolean')
  if (finding.fixable) assert.ok(finding.edit, 'a fixable finding must carry an edit')
  else assert.equal(finding.edit, undefined, 'an unfixable finding must not carry an edit')
  if (finding.edit) {
    const { start, end, text } = finding.edit
    assert.ok(start >= 0 && end <= source.length && start < end)
    assert.ok(source.slice(start, end).length > 0)
    assert.match(text, /^var\(--[a-z0-9-]+\)$/, 'edits replace a token with a role/scale var')
    assert.equal(
      source.slice(0, start).split('\n').length,
      finding.line,
      'edit start sits on the reported line',
    )
  }
  assert.ok(finding.line <= source.split('\n').length, 'line is inside the file')
}

// ---------------------------------------------------------------- registry

test('registry: every contract rule is implemented, in order', () => {
  assert.deepEqual(IMPLEMENTED_RULES, RULES)
  for (const id of RULES) assert.equal(typeof RULE_FNS[id], 'function')
})

test('runRules: empty / malformed input is empty, not a throw', () => {
  assert.deepEqual(runRules(null), [])
  assert.deepEqual(runRules({ model: MODEL, file: 'x.js', blocks: [] }), [])
  const broken = [
    { kind: 'css', text: '.a { color: #fff;', start: 0, line: 1, dynamic: [] },
    { kind: 'css', text: '}}} not css {{{', start: 10, line: 2, dynamic: [] },
  ]
  assert.deepEqual(runRules({ model: MODEL, file: 'broken.css', blocks: broken }), [])
})

test('determinism: two runs over the same blocks are identical', () => {
  const first = fixture('scale.css')
  const second = fixture('scale.css')
  assert.deepEqual(first.findings, second.findings)
})

// ---------------------------------------------------------------- no-raw-color

test('no-raw-color: direct literals map to a role and carry an applicable edit', () => {
  const { source, findings } = fixture('color.css')
  const raw = byRule(findings, 'no-raw-color')
  assert.equal(raw.length, 6)

  const hex = raw.find((finding) => finding.message.includes('#ffffff'))
  assert.ok(hex)
  assert.equal(hex.line, lineWith(source, 'color: #ffffff'))
  assert.ok(hex.confidence >= 0.9)
  assert.equal(hex.fixable, true)
  assert.equal(source.slice(hex.edit.start, hex.edit.end), '#ffffff')
  assert.equal(hex.edit.text, 'var(--bg-elev)')
  assert.match(applyEdit(source, hex.edit), /color: var\(--bg-elev\);/)

  const short = raw.find((finding) => finding.message.includes('background-color: 写死颜色 #fff'))
  assert.ok(short)
  assert.equal(short.line, lineWith(source, 'background-color: #fff'))
  assert.equal(short.edit.text, 'var(--bg-elev)')
  assert.equal(source.slice(short.edit.start, short.edit.end), '#fff')
})

test('no-raw-color: a half-transparent shadow is low confidence and never auto-fixed', () => {
  const { findings } = fixture('color.css')
  const shadow = byRule(findings, 'no-raw-color').find((f) =>
    f.message.includes('rgba(0, 0, 0, .45)'),
  )
  assert.ok(shadow)
  assert.ok(shadow.confidence <= 0.7, `shadow confidence ${shadow.confidence}`)
  assert.equal(shadow.fixable, false)
  assert.equal(shadow.edit, undefined)
  assert.ok(!shadow.suggestion.includes('var(--'), 'a low-confidence mapping names no role')
})

test('no-raw-color: var() fallbacks are reported but unfixable, in the 0.6–0.8 band', () => {
  const { source, findings } = fixture('color.css')
  const fallback = byRule(findings, 'no-raw-color').find((f) => f.message.includes('兜底色'))
  assert.ok(fallback)
  assert.equal(fallback.line, lineWith(source, 'color: var(--text, #888)'))
  assert.ok(fallback.confidence >= 0.6 && fallback.confidence <= 0.8)
  assert.equal(fallback.fixable, false)
  assert.ok(fallback.suggestion.includes('兜底'))
})

test('no-raw-color: one finding per declaration; a multi-colour value gets no edit', () => {
  const { source, findings } = fixture('color.css')
  const multi = byRule(findings, 'no-raw-color').find((f) => f.message.includes('background-image'))
  assert.ok(multi)
  assert.equal(multi.line, lineWith(source, 'background-image: linear-gradient'))
  assert.equal(multi.fixable, false)
  assert.ok(multi.suggestion.includes('var(--bg-elev)'))
})

test('no-raw-color: var(), transparent/currentColor, url(#id) and strings are clean', () => {
  const { source, findings } = fixture('color.css')
  const lines = new Set(findings.map((f) => f.line))
  for (const clean of [
    'color: var(--text);',
    'border-color: transparent;',
    'background: currentColor;',
    'background: url(#gradient) no-repeat;',
    'content: "#fff";',
  ]) {
    const line = lineWith(source, clean)
    assert.ok(!lines.has(line), `${clean} should not be reported`)
  }
  assert.ok(findings.every((f) => !f.message.includes('#gradient')))
})

test('no-raw-color: oklch literals are scanned; off-palette colours get low confidence', () => {
  const { source, findings } = fixture('color.css')
  const oklch = byRule(findings, 'no-raw-color').find((f) => f.message.includes('oklch('))
  assert.ok(oklch)
  assert.equal(oklch.line, lineWith(source, 'color: oklch(62% 0.19 305)'))
  assert.ok(oklch.confidence <= 0.5, `off-palette confidence ${oklch.confidence}`)
  assert.equal(oklch.fixable, false)
  assert.ok(!oklch.suggestion.includes('var(--'), 'an off-palette colour names no role')
})

// ---------------------------------------------------------------- scale rules

test('fs-on-scale: on-scale clean, off-scale nearest step with edit', () => {
  const { source, findings } = fixture('scale.css')
  const fs = byRule(findings, 'fs-on-scale')
  assert.equal(fs.length, 1)
  const [finding] = fs
  assert.equal(finding.line, lineWith(source, 'font-size: 13.6px'))
  assert.equal(finding.suggestion.includes('var(--fs-md)'), true)
  assert.equal(finding.confidence, 0.9)
  assert.equal(finding.fixable, true)
  assert.equal(source.slice(finding.edit.start, finding.edit.end), '13.6px')
  assert.match(applyEdit(source, finding.edit), /font-size: var\(--fs-md\);/)
  assert.ok(!findings.some((f) => f.line === lineWith(source, 'font-size: 13px')))
})

test('radius-on-scale: on-scale clean, off-scale nearest, multi-value not editable', () => {
  const { source, findings } = fixture('scale.css')
  const radius = byRule(findings, 'radius-on-scale')
  assert.equal(radius.length, 2)

  const single = radius.find((f) => f.line === lineWith(source, 'border-radius: 8px;'))
  assert.ok(single)
  assert.ok(single.suggestion.includes('var(--r-sm)'), '8px ties 6/10 and picks the smaller step')
  assert.equal(single.fixable, true)
  assert.equal(source.slice(single.edit.start, single.edit.end), '8px')
  const applied = applyEdit(source, single.edit)
  assert.match(applied, /border-radius: var\(--r-sm\);/)

  const multi = radius.find((f) => f.line === lineWith(source, 'border-radius: 8px 8px 0 0;'))
  assert.ok(multi)
  assert.equal(multi.fixable, false)
  assert.equal(multi.edit, undefined)
  assert.ok(!findings.some((f) => f.line === lineWith(source, 'border-radius: 10px;')))
})

test('ctl-on-scale: only control selectors, only off-scale, static only', () => {
  const { source, findings } = fixture('scale.css')
  const ctl = byRule(findings, 'ctl-on-scale')
  assert.equal(ctl.length, 3)

  const tall = ctl.find((f) => f.message.includes('30px'))
  assert.ok(tall)
  assert.equal(tall.line, lineWith(source, 'height: 30px;'))
  assert.ok(tall.suggestion.includes('var(--ctl-md)'))
  assert.ok(tall.confidence >= 0.7 && tall.confidence <= 0.85)
  assert.equal(tall.fixable, true)
  assert.equal(source.slice(tall.edit.start, tall.edit.end), '30px')

  const short = ctl.find((f) => f.message.includes('26px') && f.message.includes('.off-scale-btn'))
  assert.ok(short)
  assert.ok(short.suggestion.includes('var(--ctl-sm)'))

  const tag = ctl.find((f) => f.message.includes('（button）'))
  assert.ok(tag, 'a bare button selector is a control too')

  // on-scale control heights, a non-control selector, and calc() stay clean
  assert.ok(!ctl.some((f) => f.message.includes('.plain-panel')))
  assert.ok(!ctl.some((f) => f.message.includes('.dynamic-height')))
  const onScaleLines = new Set(
    ['height: 28px;', 'min-height: 28px;', 'line-height: 28px;'].map((needle) =>
      lineWith(source, needle),
    ),
  )
  for (const finding of ctl)
    assert.ok(!onScaleLines.has(finding.line), `on-scale line ${finding.line}`)
})

test('no-fixed-width: threshold 200px, static only, never auto-fixed', () => {
  const { source, findings } = fixture('width.css')
  const width = byRule(findings, 'no-fixed-width')
  assert.equal(width.length, 3)
  const lines = width.map((f) => f.line).sort((a, b) => a - b)
  assert.deepEqual(
    lines,
    [
      lineWith(source, 'width: 320px;'),
      lineWith(source, 'min-width: 240px;'),
      lineWith(source, 'min-width: 200px;'),
    ].sort((a, b) => a - b),
  )
  for (const finding of width) {
    assert.equal(finding.confidence, 0.8)
    assert.equal(finding.fixable, false)
    assert.match(finding.suggestion, /flex|grid|max-width/)
  }
  const reported = new Set(findings.map((f) => f.line))
  for (const clean of ['width: 120px;', 'min-width: 50%;', 'width: calc(100% - 210px);']) {
    assert.ok(!reported.has(lineWith(source, clean)), `${clean} should not be reported`)
  }
})

// ---------------------------------------------------------------- component + inline + tailwind

test('no-custom-component: one finding per self-made component, kit classes skipped', () => {
  const { source, findings } = fixture('component.css')
  const custom = byRule(findings, 'no-custom-component')
  assert.equal(custom.length, 4)
  for (const finding of custom) {
    assert.equal(finding.fixable, false)
    assert.ok(
      finding.confidence >= 0.6 && finding.confidence <= 0.8,
      `confidence ${finding.confidence}`,
    )
  }

  const card = custom.find((f) => f.message.includes('.lp-card'))
  assert.ok(card)
  assert.equal(card.line, lineWith(source, '.lp-card {'))
  assert.ok(card.suggestion.includes('.ds-card'))
  assert.ok(
    !custom.some((f) => f.message.includes('.lp-card__title')),
    'modifiers dedupe to the block',
  )

  assert.ok(custom.find((f) => f.message.includes('.cdx-pill')).suggestion.includes('.ds-chip'))
  assert.ok(
    custom.find((f) => f.message.includes('.dsh-cv-badge')).suggestion.includes('.ds-badge'),
  )
  assert.ok(custom.find((f) => f.message.includes('.x-btn')).suggestion.includes('.ds-btn'))

  for (const clean of ['.ds-card', '.cdx-pop']) {
    assert.ok(!custom.some((f) => f.message.includes(clean)), `${clean} should not be reported`)
  }
})

test('no-inline-style-literal: JSX colour + size literals, dynamic/zero/unitless skipped', () => {
  const { source, findings } = fixture('inline.tsx')
  const inline = byRule(findings, 'no-inline-style-literal')
  assert.equal(inline.length, 3)

  const color = inline.find((f) => f.message.includes('color 写死颜色 #fff'))
  assert.ok(color)
  assert.equal(color.line, lineWith(source, "color: '#fff'"))
  assert.equal(color.confidence, 0.85)
  assert.equal(color.fixable, false)
  assert.ok(color.suggestion.includes('var(--bg-elev)'))

  const fontSize = inline.find((f) => f.message.includes('font-size: 13'))
  assert.ok(fontSize)
  const width = inline.find((f) => f.message.includes('width: 13px'))
  assert.ok(width)

  for (const ignored of ['line-height', 'display', 'margin-top', 'padding']) {
    assert.ok(!inline.some((f) => f.message.includes(ignored)), `${ignored} should not be reported`)
  }
  assert.equal(byRule(findings, 'no-fixed-width').length, 0)
})

test('no-tw-arbitrary: className arbitrary values found; CSS text is not', () => {
  const { source, findings } = fixture('tailwind.tsx')
  const tw = byRule(findings, 'no-tw-arbitrary')
  assert.equal(tw.length, 4)
  assert.deepEqual(tw.map((f) => f.message.replace('Tailwind 任意值 ', '')).sort(), [
    'bg-[#fff]',
    'rounded-[10px]',
    'text-[13px]',
    'w-[320px]',
  ])
  for (const finding of tw) {
    assert.equal(finding.confidence, 0.95)
    assert.equal(finding.fixable, false)
    assert.ok(finding.line <= lineWith(source, 'rounded-[10px]'))
  }
  // the same shape inside extracted CSS (`content: "w-[320px]"`) is skipped
  const cssLine = lineWith(source, 'content: "w-[320px]"')
  assert.ok(!tw.some((f) => f.line === cssLine))
  assert.ok(!tw.some((f) => f.message.includes('dap-btn--sm')))
})

// ---------------------------------------------------------------- dynamic blocks

test('dynamic templates: sentinel values are skipped and later offsets stay correct', () => {
  const { source, findings } = fixture('dynamic.js')
  assert.ok(findings.length >= 1)
  assert.equal(byRule(findings, 'no-raw-color').length, 0, 'a ${expr} colour is not a literal')
  const fs = byRule(findings, 'fs-on-scale')
  assert.equal(fs.length, 1)
  const [finding] = fs
  assert.equal(finding.line, lineWith(source, 'font-size: 13.6px;'))
  assert.equal(source.slice(finding.edit.start, finding.edit.end), '13.6px')
  assert.match(applyEdit(source, finding.edit), /\.dyn \{ font-size: var\(--fs-md\); \}/)
  assert.ok(!findings.some((f) => f.line === lineWith(source, '.dyn-size')))
})

// ---------------------------------------------------------------- mapping: colour

test('map/color: parseColor understands hex, rgb, hsl, oklch and alpha', () => {
  assert.deepEqual(parseColor('#fff'), { r: 255, g: 255, b: 255, a: 1 })
  const half = parseColor('#00000080')
  assert.equal(half.r, 0)
  assert.ok(Math.abs(half.a - 0.5) < 0.01, `hex8 alpha ${half.a}`)
  assert.deepEqual(parseColor('rgb(255 0 0 / .5)'), { r: 255, g: 0, b: 0, a: 0.5 })
  assert.deepEqual(parseColor('rgba(0, 0, 0, .45)'), { r: 0, g: 0, b: 0, a: 0.45 })
  assert.deepEqual(parseColor('hsl(0 100% 50%)'), { r: 255, g: 0, b: 0, a: 1 })
  const oklch = parseColor('oklch(62% 0.19 260)')
  assert.ok(oklch && oklch.b > oklch.r, 'oklch converts into sRGB')
  assert.equal(parseColor('transparent').a, 0)
  assert.equal(parseColor('var(--text)'), null)
  assert.equal(parseColor('not-a-colour'), null)
})

test('map/color: OKLCH + distance', () => {
  const white = oklchOf('#ffffff')
  assert.ok(Math.abs(white.l - 1) < 0.01)
  assert.ok(white.c < 0.005)
  assert.match(oklchText('#ffffff'), /^oklch\(100% 0 \d/)

  assert.equal(colorDistance(parseColor('#fff'), parseColor('#ffffff')), 0)
  const black = parseColor('#000000')
  const w = parseColor('#ffffff')
  assert.ok(Math.abs(colorDistance(w, black) - colorDistance(black, w)) < 1e-6)
  assert.ok(colorDistance(w, black) > 0.9)
  assert.ok(colorDistance(parseColor('#123456'), parseColor('#123456')) === 0)
})

test('map/color: nearestRole searches both modes and flags off-palette colours', () => {
  const light = nearestRole(MODEL, '#ffffff')
  assert.equal(light.role, 'bg-elev')
  assert.equal(light.mode, 'light')
  assert.equal(light.delta, 0)
  assert.ok(light.confidence >= 0.9)
  assert.equal(light.suggestion, 'var(--bg-elev)')

  const dark = nearestRole(MODEL, '#1b1916')
  assert.equal(dark.role, 'bg')
  assert.equal(dark.mode, 'dark')
  assert.equal(dark.delta, 0)
  assert.ok(dark.confidence >= 0.9)

  const off = nearestRole(MODEL, '#ff00ff')
  assert.ok(off.role, 'still reports the nearest candidate')
  assert.ok(off.delta > 0.2)
  assert.ok(off.confidence <= 0.45, `off-palette confidence ${off.confidence}`)

  const shadow = nearestRole(MODEL, 'rgba(0, 0, 0, .45)')
  assert.ok(shadow.confidence <= 0.5)
  assert.equal(nearestRole(MODEL, 'var(--x)').role, null)
})

// ---------------------------------------------------------------- mapping: scale

test('map/scale: toPx / formatPx / onScale', () => {
  assert.equal(toPx('13px'), 13)
  assert.equal(toPx('0.85rem'), 13.6)
  assert.ok(Math.abs(toPx('9pt') - 12) < 1e-9)
  assert.equal(toPx('50%'), null)
  assert.equal(toPx('auto'), null)
  assert.equal(formatPx(13.6000001), '13.6px')
  assert.equal(onScale(MODEL.scales.fs, 13), true)
  assert.equal(onScale(MODEL.scales.fs, 13.6), false)
})

test('map/scale: nearestStep picks the nearest step, ties go smaller, var name from the scale', () => {
  const fs = nearestStep(MODEL.scales.fs, 13)
  assert.equal(fs.step, 'sm')
  assert.equal(fs.varName, '--fs-sm')
  assert.equal(fs.delta, 0)
  assert.ok(fs.confidence >= 0.9)

  const radius = nearestStep(MODEL.scales.radius, 8)
  assert.equal(radius.step, 'sm', '8px ties 6/10 and must not grow')
  assert.equal(radius.varName, '--r-sm')
  assert.equal(radius.delta, 2)

  const ctl = nearestStep(MODEL.scales.ctl, 30)
  assert.equal(ctl.step, 'md')
  assert.equal(ctl.varName, '--ctl-md')

  assert.equal(nearestStep(MODEL.scales.fs, 40).step, 'xl', 'past the end falls to the last step')
  assert.equal(nearestStep({ var: 'x', steps: {} }, 10), null)
  assert.equal(nearestStep(MODEL.scales.fs, NaN), null)
})

// ---------------------------------------------------------------- mapping: class

test('map/class: class block + last segment + component candidate', () => {
  assert.equal(lastSegment('dap-btn--sm'), 'btn')
  assert.equal(lastSegment('dwc-card__title'), 'card')
  assert.equal(lastSegment('dsh-pu-button'), 'button')
  assert.equal(lastSegment('cdx-pop'), 'pop')

  const button = nearestComponent(MODEL, 'dap-btn')
  assert.equal(button.className, 'ds-btn')
  assert.equal(button.component, 'button')
  assert.equal(button.known, true)
  assert.equal(button.confidence, 0.8)

  const card = nearestComponent(MODEL, 'lp-card')
  assert.equal(card.className, 'ds-card')
  assert.equal(card.confidence, 0.8)

  // a component the kit has not shipped yet is still a candidate, with less certainty
  const unknown = nearestComponent({ ...MODEL, components: {}, kitClasses: [] }, 'lp-card')
  assert.equal(unknown.className, 'ds-card')
  assert.equal(unknown.known, false)
  assert.ok(unknown.confidence <= 0.6)

  assert.equal(nearestComponent(MODEL, 'cdx-pop').className, '')
})

// ---------------------------------------------------------------- fixtures: shape

test('all fixtures: every finding satisfies the Violation contract', () => {
  for (const name of fs.readdirSync(FIXTURES)) {
    const { source, findings } = fixture(name)
    for (const finding of findings) assertShape(finding, source)
  }
})

// ---------------------------------------------------------------- real repo

test('real repo: counts by rule / file / package over every frontend file', (t) => {
  const entries = discoverProjects(REPO_ROOT)
  const sources = new Map()
  const byRuleCounts = {}
  const byFileCounts = {}
  const byPackageCounts = {}
  const all = []
  let total = 0

  for (const entry of entries) {
    const source = fs.readFileSync(path.join(REPO_ROOT, entry.file), 'utf8')
    sources.set(entry.file, source)
    const blocks = extractFile(entry.file, source)
    const findings = runRules({ model: MODEL, file: entry.file, blocks, source })
    total += findings.length
    byFileCounts[entry.file] = findings.length
    byPackageCounts[entry.package] = (byPackageCounts[entry.package] ?? 0) + findings.length
    for (const finding of findings) {
      assertShape(finding, source)
      byRuleCounts[finding.rule] = (byRuleCounts[finding.rule] ?? 0) + 1
      all.push(finding)
    }
  }

  t.diagnostic(`total: ${total} over ${entries.length} files`)
  t.diagnostic(`byRule: ${JSON.stringify(byRuleCounts)}`)
  t.diagnostic(
    `byFile:\n${Object.entries(byFileCounts)
      .map(([file, n]) => `${n}\t${file}`)
      .join('\n')}`,
  )
  t.diagnostic(`byPackage: ${JSON.stringify(byPackageCounts)}`)

  assert.ok(entries.length >= 80, `discover found ${entries.length} files`)
  // Phase-4 migration debt is reported truthfully (self-made controls and
  // `.ds-*` overrides); the rules that were already converged must stay clean,
  // and every fixable finding must still be a mechanical token replacement.
  const CONVERGED = [
    'no-raw-color',
    'fs-on-scale',
    'radius-on-scale',
    'ctl-on-scale',
    'no-tw-arbitrary',
    'no-fixed-width',
  ]
  const PHASE4_DEBT = ['no-custom-component', 'no-shared-override', 'no-inline-style-literal']
  for (const rule of Object.keys(byRuleCounts)) {
    assert.ok(RULES.includes(rule), `unknown rule ${rule}`)
    assert.ok(PHASE4_DEBT.includes(rule), `converged rule ${rule} regressed in the real repo`)
  }
  for (const rule of CONVERGED) assert.equal(byRuleCounts[rule] ?? 0, 0, `${rule} must stay clean`)
  for (const id of Object.keys(byRuleCounts)) assert.ok(RULES.includes(id))

  // Rule coverage lives in the fixtures above; this test guards the real
  // workspace's converged rules and that discovery still sees every package.
  assert.ok(entries.some((entry) => entry.file.endsWith('modules/archify/src/client/styles.ts')))
  assert.ok(entries.some((entry) => entry.file.endsWith('modules/shell/src/client/leftpanel/styles.ts')))

  // Every auto-fixable finding must be a clean token → var replacement; today
  // the remaining real-repo findings are all human-decision (`fixable: false`).
  const fixable = all.filter((finding) => finding.fixable)
  assert.equal(fixable.length, 0)
  for (const finding of fixable) {
    assert.ok(finding.confidence >= 0.7, `fixable ${finding.rule} confidence ${finding.confidence}`)
    const source = sources.get(finding.file)
    assert.match(source.slice(finding.edit.start, finding.edit.end), /^(?:#|[-0-9.])/)
  }
})
