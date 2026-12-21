/**
 * CSS Color 4 parsing + ΔE-ok2 role mapping + colour-literal scanning.
 *
 * Covers named colours, lab/lch, color(display-p3), color-mix, light-dark,
 * relative colours, the ΔE-ok2 distance, the exact/near/unsafe tiers, the top
 * two candidates, var() fallbacks and alpha handling — at the unit level and
 * through `no-raw-color` on a fixture.
 *
 * Run with: node --test tools/design/test/color.test.mjs
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { extractFile } from '../lib/extract/index.mjs'
import {
  JND,
  colorDistance,
  nearestRole,
  parseColor,
  parseColors,
  rgbToOklab,
} from '../lib/map/color.mjs'
import { NAMED_COLORS } from '../lib/map/color-data.mjs'
import { runRules } from '../lib/rules/index.mjs'
import { colorContext, colorLiterals } from '../lib/rules/shared.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const MODEL = JSON.parse(
  fs.readFileSync(
    path.resolve(HERE, '../../../packages/dsh-design-system/design/model.json'),
    'utf8',
  ),
)
const FIXTURE = path.join(HERE, 'fixtures', 'color', 'color4.css')

const WHITE = { r: 255, g: 255, b: 255, a: 1 }
const BLACK = { r: 0, g: 0, b: 0, a: 1 }

const texts = (value) => colorLiterals(value).map((literal) => literal.text)

function lineWith(source, needle) {
  const index = source.indexOf(needle)
  assert.ok(index >= 0, `fixture is missing ${needle}`)
  return source.slice(0, index).split('\n').length
}

function rawColorFindings() {
  const source = fs.readFileSync(FIXTURE, 'utf8')
  const blocks = extractFile(FIXTURE, source)
  const findings = runRules({ model: MODEL, file: 'color4.css', blocks, source })
  return { source, findings: findings.filter((finding) => finding.rule === 'no-raw-color') }
}

// ---------------------------------------------------------------- named colours

test('parseColor: all 148 named colours, case-insensitive, keywords excluded', () => {
  assert.equal(Object.keys(NAMED_COLORS).length, 148)
  assert.deepEqual(parseColor('rebeccapurple'), { r: 102, g: 51, b: 153, a: 1 })
  assert.deepEqual(parseColor('RebeccaPurple'), parseColor('rebeccapurple'))
  assert.deepEqual(parseColor('white'), WHITE)
  assert.deepEqual(parseColor('transparent'), { r: 0, g: 0, b: 0, a: 0 })
  assert.equal(parseColor('currentColor'), null)
  assert.equal(parseColor('#red'), null)
  assert.equal(parseColor('not-a-colour'), null)
})

// ---------------------------------------------------------------- lab / lch

test('parseColor: lab() and lch() convert CIE Lab (D50) into sRGB', () => {
  const white = parseColor('lab(100% 0 0)')
  assert.ok(white && white.r > 250 && white.g > 250 && white.b > 250)
  const black = parseColor('lab(0% 0 0)')
  assert.ok(black && black.r < 5 && black.g < 5 && black.b < 5)

  const grey = parseColor('lab(50% 0 0)')
  assert.ok(grey)
  assert.equal(grey.r, grey.g)
  assert.equal(grey.g, grey.b)
  assert.ok(grey.r > 100 && grey.r < 140)

  // LCH with hue 0 is Lab with (C, 0): the two syntaxes must agree.
  assert.deepEqual(parseColor('lch(50% 40 0)'), parseColor('lab(50% 40 0)'))
  const lch = parseColor('lch(50% 40 30)')
  assert.ok(lch && lch.r !== lch.g, 'a non-zero hue is chromatic')
  assert.equal(parseColor('lab(50% 0 0 / 50%)').a, 0.5)
})

// ---------------------------------------------------------------- color()

test('parseColor: color(display-p3) converts through linear light and clamps', () => {
  // P3 green is wider than sRGB green: 0.5 in P3 lands above 127.5 in sRGB.
  const p3 = parseColor('color(display-p3 0 0.5 0)')
  const srgb = parseColor('color(srgb 0 0.5 0)')
  assert.ok(p3 && srgb)
  assert.equal(srgb.g, 127.5)
  assert.ok(p3.g > 128 && p3.g < 132, `P3 green ${p3.g}`)
  assert.notEqual(p3.g, srgb.g)
  assert.ok([p3.r, p3.g, p3.b].every((value) => value >= 0 && value <= 255))

  // Out-of-gamut P3 red clips into sRGB red per channel.
  assert.deepEqual(parseColor('color(display-p3 1 0 0)'), { r: 255, g: 0, b: 0, a: 1 })
  assert.deepEqual(parseColor('color(srgb-linear 1 0 0)'), { r: 255, g: 0, b: 0, a: 1 })
  assert.equal(parseColor('color(display-p3 1 0 0 / 50%)').a, 0.5)

  for (const space of ['srgb', 'a98-rgb', 'prophoto-rgb', 'rec2020', 'xyz', 'xyz-d50', 'xyz-d65']) {
    const color = parseColor(`color(${space} 0.2 0.3 0.4)`)
    assert.ok(color, `${space} should parse`)
    assert.ok([color.r, color.g, color.b].every((value) => Number.isFinite(value)))
  }
  assert.equal(parseColor('color(not-a-space 1 0 0)'), null)
})

// ---------------------------------------------------------------- color-mix

test('parseColors: color-mix returns component colours; parseColor returns the first', () => {
  const mixed = parseColors('color-mix(in srgb, #fff 30%, #000 70%)')
  assert.equal(mixed.length, 2)
  assert.deepEqual(mixed[0], WHITE)
  assert.deepEqual(mixed[1], BLACK)
  assert.deepEqual(parseColor('color-mix(in srgb, #fff 30%, #000 70%)'), WHITE)

  assert.deepEqual(parseColors('color-mix(in srgb, var(--a), var(--b))'), [])
  assert.equal(parseColor('color-mix(in srgb, var(--a), var(--b))'), null)

  const withFunction = parseColors('color-mix(in oklch, rgb(255 0 0) 40%, var(--x))')
  assert.equal(withFunction.length, 1)
  assert.deepEqual(withFunction[0], parseColor('#ff0000'))

  const nested = parseColors('color-mix(in srgb, light-dark(#fff, #000) 50%, #f00)')
  assert.equal(nested.length, 3)
  assert.equal(parseColor('color-mix(in srgb, )'), null)

  // General multi-colour values work too: gradients yield their stops.
  assert.equal(parseColors('linear-gradient(#fff, rgb(0 0 0))').length, 2)
  assert.deepEqual(parseColor('linear-gradient(#fff, rgb(0 0 0))'), WHITE)
})

// ---------------------------------------------------------------- light-dark

test('light-dark: parseColors returns both branches, parseColor the first concrete one', () => {
  const both = parseColors('light-dark(#fff, #000)')
  assert.equal(both.length, 2)
  assert.deepEqual(both[0], WHITE)
  assert.deepEqual(both[1], BLACK)
  assert.deepEqual(parseColor('light-dark(#fff, var(--x))'), WHITE)
  assert.deepEqual(parseColor('light-dark(var(--x), #000)'), BLACK)
  assert.equal(parseColor('light-dark(var(--x), var(--y))'), null)
})

// ---------------------------------------------------------------- relative colours

test('relative colours: no concrete colour, and no crash on malformed input', () => {
  assert.equal(parseColor('rgb(from var(--x) r g b / a)'), null)
  assert.equal(parseColor('rgb(from #fff r g b)'), null)
  assert.equal(parseColor('oklch(from var(--x) l c h)'), null)
  assert.equal(parseColor('color(from var(--x) srgb r g b)'), null)
  assert.deepEqual(parseColors('rgb(from var(--x) r g b / a)'), [])

  assert.equal(parseColor('rgb('), null)
  assert.equal(parseColor('color-mix('), null)
  assert.equal(parseColor('light-dark('), null)
  assert.equal(parseColor('color(display-p3 1 0 0'), null)
  assert.equal(parseColor('rgb(255 0 0 / var(--a))'), null)
  assert.equal(parseColor('rgba(255, 0, 0, calc(.5))'), null)
  assert.deepEqual(parseColors(''), [])
  assert.deepEqual(parseColors(null), [])
})

// ---------------------------------------------------------------- literal scanning

test('colorLiterals: color-mix/light-dark surface inner literals, var() is never a colour', () => {
  assert.deepEqual(texts('color-mix(in srgb, #fff 30%, #000 70%)'), ['#fff', '#000'])
  assert.deepEqual(texts('color-mix(in srgb, var(--accent) 48%, var(--border))'), [])
  assert.deepEqual(texts('color-mix(in srgb, var(--accent, #fff) 48%, var(--border))'), ['#fff'])
  assert.deepEqual(texts('light-dark(#fff, #000)'), ['#fff', '#000'])
  assert.deepEqual(texts('rgba(0, 0, 0, .45)'), ['rgba(0, 0, 0, .45)'])
  assert.deepEqual(texts('color(display-p3 1 0 0)'), ['color(display-p3 1 0 0)'])
  assert.deepEqual(texts('color-mix(in srgb, #fff /* ) */ 30%, #000)'), ['#fff', '#000'])
})

test('colorLiterals: relative colours, named colours, url/strings/comments', () => {
  assert.deepEqual(texts('rgb(from var(--x) r g b / a)'), [])
  assert.deepEqual(texts('rgb(from #fff r g b)'), ['#fff'])
  assert.deepEqual(texts('url(#fff) "red" /* #000 */ rebeccapurple'), ['rebeccapurple'])
  assert.deepEqual(texts('#red'), [])
  assert.deepEqual(texts('var(--red)'), [])
  assert.deepEqual(texts('var(--text, #888)'), ['#888'])
  assert.deepEqual(texts('linear-gradient(#fff, transparent)'), ['#fff'])
  assert.deepEqual(texts('white-space: nowrap'), [])
})

test('colorContext: compound colour constructs, masked strings/url/comments', () => {
  assert.deepEqual(colorContext('color-mix(in srgb, #fff 30%, var(--x))'), {
    colorMix: true,
    lightDark: false,
    relative: false,
    gradient: false,
  })
  assert.equal(colorContext('light-dark(#fff, #000)').lightDark, true)
  assert.equal(colorContext('rgb(from #fff r g b)').relative, true)
  assert.equal(colorContext('oklch(from var(--x) l c h)').relative, true)
  assert.equal(colorContext('linear-gradient(#fff, red)').gradient, true)
  assert.equal(colorContext('-webkit-linear-gradient(#fff, red)').gradient, true)
  assert.equal(colorContext('"color-mix(in srgb, #fff, #000)"').colorMix, false)
  assert.equal(colorContext('/* light-dark(#fff, #000) */').lightDark, false)
  assert.equal(colorContext('url(light-dark(#fff, #000))').lightDark, false)
  assert.equal(colorContext('#fff').colorMix, false)
})

// ---------------------------------------------------------------- ΔE-ok2

test('colorDistance is ΔE-ok2: chroma axes weigh ×2 and JND is 0.02', () => {
  assert.equal(JND, 0.02)
  assert.equal(colorDistance(parseColor('#fff'), parseColor('#000')), 1)

  const red = parseColor('#ff0000')
  const green = parseColor('#00ff00')
  const lr = rgbToOklab(red)
  const lg = rgbToOklab(green)
  const expected = Math.sqrt((lr.L - lg.L) ** 2 + 4 * (lr.a - lg.a) ** 2 + 4 * (lr.b - lg.b) ** 2)
  assert.ok(Math.abs(colorDistance(red, green) - expected) < 5e-5)
  assert.equal(colorDistance(red, red), 0)
  assert.equal(colorDistance(red, green), colorDistance(green, red))

  // A pure chroma difference reads farther than plain ΔE-ok.
  const left = { r: 128, g: 128, b: 128 }
  const right = { r: 140, g: 128, b: 128 }
  const plain = Math.hypot(
    rgbToOklab(left).L - rgbToOklab(right).L,
    rgbToOklab(left).a - rgbToOklab(right).a,
    rgbToOklab(left).b - rgbToOklab(right).b,
  )
  assert.ok(colorDistance(left, right) > plain)
})

// ---------------------------------------------------------------- tiers / top 2

test('nearestRole: exact tier, continuous confidence and the top two candidates', () => {
  const exact = nearestRole(MODEL, '#ffffff')
  assert.equal(exact.role, 'bg-elev')
  assert.equal(exact.mode, 'light')
  assert.equal(exact.delta, 0)
  assert.equal(exact.tier, 'exact')
  assert.ok(exact.confidence >= 0.9)
  assert.equal(exact.suggestion, 'var(--bg-elev)')
  assert.equal(exact.alpha, 1)

  assert.equal(exact.candidates.length, 2)
  assert.equal(exact.candidates[0].role, 'bg-elev')
  assert.ok(exact.candidates[0].delta <= exact.candidates[1].delta)
  for (const candidate of exact.candidates) {
    assert.ok(['exact', 'near', 'unsafe'].includes(candidate.tier))
    assert.equal(candidate.suggestion, `var(--${candidate.role})`)
    assert.equal(candidate.alpha, 1)
    assert.equal(typeof candidate.confidence, 'number')
    assert.ok(candidate.confidence >= 0 && candidate.confidence <= 1)
  }

  const dark = nearestRole(MODEL, '#1b1916')
  assert.equal(dark.role, 'bg')
  assert.equal(dark.mode, 'dark')
  assert.equal(dark.tier, 'exact')
})

test('nearestRole: near tier inside 2.5 JND, unsafe beyond it', () => {
  const near = nearestRole(MODEL, '#a0a09c')
  assert.equal(near.tier, 'near')
  assert.ok(near.delta > JND && near.delta <= 2.5 * JND, `near ΔE ${near.delta}`)
  assert.ok(near.confidence > 0.5 && near.confidence < 1, `near confidence ${near.confidence}`)
  assert.equal(near.candidates.length, 2)

  const unsafe = nearestRole(MODEL, '#ff00ff')
  assert.equal(unsafe.tier, 'unsafe')
  assert.ok(unsafe.delta > 2.5 * JND)
  assert.ok(unsafe.confidence <= 0.45, `off-palette confidence ${unsafe.confidence}`)
  assert.equal(unsafe.candidates.length, 2)
  assert.equal(unsafe.candidates[0].tier, 'unsafe')
  assert.equal(unsafe.candidates[1].tier, 'unsafe')
})

test('nearestRole: alpha dampens confidence without changing the distance tier', () => {
  const translucent = nearestRole(MODEL, 'rgba(255, 255, 255, 0.5)')
  assert.equal(translucent.delta, 0)
  assert.equal(translucent.tier, 'exact')
  assert.equal(translucent.alpha, 0.5)
  assert.ok(translucent.confidence <= 0.5, `alpha confidence ${translucent.confidence}`)
  assert.equal(translucent.candidates.length, 2)

  const opaque = nearestRole(MODEL, '#ffffff')
  assert.ok(translucent.confidence < opaque.confidence)
})

test('nearestRole: unparsable colours and empty models degrade to an empty result', () => {
  const none = nearestRole(MODEL, 'var(--x)')
  assert.equal(none.role, null)
  assert.equal(none.delta, null)
  assert.equal(none.tier, 'unsafe')
  assert.deepEqual(none.candidates, [])
  assert.equal(none.alpha, 1)

  const emptyModel = nearestRole({ roles: {} }, '#fff')
  assert.equal(emptyModel.role, null)
  assert.deepEqual(emptyModel.candidates, [])
  assert.equal(emptyModel.alpha, 1)
})

// ---------------------------------------------------------------- no-raw-color fixture

test('no-raw-color: named/lab/lch/display-p3 literals are reported; exact named is fixable', () => {
  const { source, findings } = rawColorFindings()

  const exact = findings.find((finding) => finding.line === lineWith(source, 'color: white;'))
  assert.ok(exact)
  assert.equal(exact.fixable, true)
  assert.equal(exact.edit.text, 'var(--bg-elev)')
  assert.equal(source.slice(exact.edit.start, exact.edit.end), 'white')
  assert.match(exact.message, /ΔE-ok2 0/)
  assert.match(exact.message, /候选：.*bg-elev/)

  for (const needle of [
    'color: rebeccapurple;',
    'color: lab(50% 0 0);',
    'color: lch(50% 40 30);',
    'color: color(display-p3 0 0.5 0);',
  ]) {
    const finding = findings.find((entry) => entry.line === lineWith(source, needle))
    assert.ok(finding, `${needle} should be reported`)
    assert.equal(finding.fixable, false, `${needle} is not auto-fixable`)
    assert.match(finding.message, /ΔE-ok2/)
    assert.match(finding.message, /候选：/)
  }
})

test('no-raw-color: near opaque is fixable; compound/translucent stay suggestion-only', () => {
  const { source, findings } = rawColorFindings()

  const near = findings.find((finding) => finding.line === lineWith(source, 'color: #a0a09c;'))
  assert.ok(near)
  assert.equal(near.fixable, true)
  assert.equal(near.edit.text, 'var(--text-3)')
  assert.match(near.message, /near/)
  assert.match(near.message, /ΔE-ok2/)

  const nearAlpha = findings.find(
    (finding) => finding.line === lineWith(source, 'color: rgba(160, 160, 156, 0.5);'),
  )
  assert.ok(nearAlpha)
  assert.equal(nearAlpha.fixable, false)

  const dynamicAlpha = findings.find(
    (finding) => finding.line === lineWith(source, 'color: rgb(255 255 255 / var(--a));'),
  )
  assert.ok(dynamicAlpha)
  assert.equal(dynamicAlpha.fixable, false)

  const mix = findings.find((finding) => finding.line === lineWith(source, 'background: color-mix'))
  assert.ok(mix)
  assert.equal(mix.fixable, false)
  assert.equal(mix.edit, undefined)
  assert.match(mix.message, /ΔE-ok2 0/)
  assert.match(mix.message, /候选：/)
  assert.ok(mix.suggestion.includes('var(--bg-elev)'))
  assert.ok(mix.suggestion.includes('只作建议'))

  const lightDark = findings.find(
    (finding) => finding.line === lineWith(source, 'background: light-dark'),
  )
  assert.ok(lightDark)
  assert.equal(lightDark.fixable, false)
  assert.match(lightDark.message, /ΔE-ok2/)

  const relative = findings.find(
    (finding) => finding.line === lineWith(source, 'color: rgb(from #ffffff r g b);'),
  )
  assert.ok(relative)
  assert.equal(relative.fixable, false)
  assert.match(relative.message, /#ffffff/)
  assert.match(relative.message, /ΔE-ok2/)

  const gradient = findings.find(
    (finding) =>
      finding.line === lineWith(source, 'background-image: linear-gradient(#ffffff, transparent);'),
  )
  assert.ok(gradient)
  assert.equal(gradient.fixable, false)
  assert.match(gradient.message, /ΔE-ok2/)

  const alpha = findings.find(
    (finding) => finding.line === lineWith(source, 'color: rgba(255, 255, 255, 0.5);'),
  )
  assert.ok(alpha)
  assert.equal(alpha.fixable, false)
  assert.match(alpha.message, /ΔE-ok2/)
  assert.ok(!alpha.suggestion.includes('var(--'), 'a translucent literal names no role')
})

test('no-raw-color: var() inside color-mix/relative is not a literal; clean values stay clean', () => {
  const { source, findings } = rawColorFindings()
  const lines = new Set(findings.map((finding) => finding.line))

  assert.ok(
    !lines.has(
      lineWith(source, 'border-color: color-mix(in srgb, var(--accent) 48%, var(--border));'),
    ),
  )
  assert.ok(!lines.has(lineWith(source, 'color: color-mix(in srgb, var(--red) 50%, var(--blue));')))
  assert.ok(!lines.has(lineWith(source, 'color: rgb(from var(--x) r g b / a);')))
  assert.ok(!lines.has(lineWith(source, 'color: rgb(from var(--red) r g b / a);')))
  assert.ok(!lines.has(lineWith(source, 'color: var(--red);')))

  for (const clean of [
    'color: transparent;',
    'background: currentColor;',
    'background-image: url(#gradient);',
    "content: 'rebeccapurple';",
  ]) {
    assert.ok(!lines.has(lineWith(source, clean)), `${clean} should not be reported`)
  }
})

test('no-raw-color: var() fallback is reported with ΔE/candidates but never fixed', () => {
  const { source, findings } = rawColorFindings()
  const fallback = findings.find(
    (finding) => finding.line === lineWith(source, 'color: var(--text, #ffffff);'),
  )
  assert.ok(fallback)
  assert.match(fallback.message, /兜底色/)
  assert.match(fallback.message, /ΔE-ok2 0/)
  assert.match(fallback.message, /候选：/)
  assert.equal(fallback.fixable, false)
  assert.ok(fallback.confidence >= 0.6 && fallback.confidence <= 0.8)
})
