/**
 * DSG7 §1 constraint tests: `no-shared-override` plus the extended scan
 * surfaces of the existing rules (SVG presentation attributes, `createElement`
 * / `h`, imperative DOM writes, `innerHTML` style attributes, control elements
 * and `className` facts).
 *
 * Fixtures live in `test/fixtures/constraints/`; a fixture's *virtual* repo path
 * decides scope (business vs `libs/ui*` vs DOM adapter), so the same text can be
 * checked under different paths.
 *
 * Run with: node --test tools/design/test/constraints.test.mjs
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { RULES } from '../lib/contracts.mjs'
import { REPO_ROOT } from '../lib/discover.mjs'
import { entryContributionFiles, isEntryContributionFile } from '../lib/entry-contributions.mjs'
import { extractFile } from '../lib/extract/index.mjs'
import { runRules } from '../lib/rules/index.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const FIXTURES = path.join(HERE, 'fixtures', 'constraints')
const MODEL = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, 'libs', 'ui', 'design', 'model.json'), 'utf8'),
)

function run(name, file = `modules/demo/src/client/${name}`) {
  const source = fs.readFileSync(path.join(FIXTURES, name), 'utf8')
  const blocks = extractFile(file, source)
  const findings = runRules({ model: MODEL, file, blocks, source })
  return { file, source, blocks, findings }
}

const ofRule = (findings, id) => findings.filter((finding) => finding.rule === id)
const lines = (findings) => findings.map((finding) => finding.line).sort((a, b) => a - b)

/** Structural invariants every finding must satisfy (mirrors rules.test.mjs). */
function assertShape(finding, source) {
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
    assert.match(text, /^var\(--[a-z0-9-]+\)$/)
    assert.equal(source.slice(0, start).split('\n').length, finding.line)
  }
  assert.ok(finding.line <= source.split('\n').length)
}

function assertAllShape(runResult) {
  for (const finding of runResult.findings) assertShape(finding, runResult.source)
}

// ------------------------------------------------- no-custom-component

test('no-custom-component: raw controls, dialog role and component classes in JSX', () => {
  const result = run('components.tsx')
  assertAllShape(result)
  const findings = ofRule(result.findings, 'no-custom-component')
  assert.deepEqual(lines(findings), [5, 6, 7, 8, 11, 12, 13])
  assert.deepEqual(
    findings.map((finding) => finding.message),
    [
      '业务自造控件 <button>',
      '业务自造控件 <button>',
      '业务自造控件 <input>',
      '业务自造控件 <select>',
      '业务自造控件 <textarea>',
      '业务自造弹层 role="dialog"',
      '自造组件类 .demopage-card',
    ],
  )
  for (const finding of findings) {
    assert.equal(finding.fixable, false)
    assert.match(finding.suggestion, /@dsh-harness\/ui-react/)
  }
  // `.ds-btn` and a non-component class are not reported.
  assert.ok(!findings.some((finding) => finding.message.includes('demopage-extra')))
  // The element facts are extracted next to the JSX style blocks.
  assert.deepEqual(
    result.blocks.filter((block) => block.kind === 'element').map((block) => block.element),
    [
      { tag: 'button', via: 'jsx' },
      { tag: 'button', via: 'jsx' },
      { tag: 'button', className: 'demopage-btn', via: 'jsx' },
      { tag: 'input', via: 'jsx' },
      { tag: 'select', via: 'jsx' },
      { tag: 'textarea', via: 'jsx' },
      { tag: 'div', role: 'dialog', via: 'jsx' },
      { tag: 'section', className: 'demopage-card', via: 'jsx' },
      { tag: 'div', className: 'ds-btn demopage-extra', via: 'jsx' },
    ],
  )
})

test('no-custom-component: React createElement/h is a control, document.createElement is not', () => {
  const result = run('create-element.ts')
  assertAllShape(result)
  const findings = ofRule(result.findings, 'no-custom-component')
  assert.deepEqual(lines(findings), [4, 5, 9])
  assert.deepEqual(
    findings.map((finding) => finding.message),
    ['业务自造控件 <button>', '业务自造控件 <select>', '业务自造弹层 role="dialog"'],
  )
  for (const finding of findings) assert.equal(finding.fixable, false)

  // The style object of `h('select', { style: … })` is extracted as `jsx`.
  assert.equal(result.blocks.filter((block) => block.kind === 'jsx').length, 3)

  // Vanilla DOM adapter: member call `doc.createElement`, no React facts.
  const adapter = run('dom-adapter.ts')
  assert.deepEqual(adapter.blocks, [])
  assert.deepEqual(adapter.findings, [])
})

test('no-custom-component: libs/ui* and entry-level contribution paths are out of scope', () => {
  const ds = run('components.tsx', 'libs/ui-react/src/components/Button.tsx')
  assert.deepEqual(ofRule(ds.findings, 'no-custom-component'), [])
  const ui = run('components.tsx', 'libs/ui/spec/kit.css')
  assert.deepEqual(ofRule(ui.findings, 'no-custom-component'), [])
  const adapter = run('components.tsx', 'modules/shell/src/client/leftpanel/adapter.ts')
  assert.deepEqual(ofRule(adapter.findings, 'no-custom-component'), [])
  const host = run('components.tsx', 'packages/dsh-harness/src/client/entry/host.tsx')
  assert.deepEqual(ofRule(host.findings, 'no-custom-component'), [])
  // Shell mounts cockpit / theme at boot from `install.ts`: entry-level
  // contributions have no ui-react page components available.
  for (const file of [
    'modules/shell/src/client/theme/DesignThemeSelector.tsx',
    'modules/shell/src/client/cockpit/CockpitPanel.tsx',
    'modules/shell/src/client/install.ts',
  ]) {
    const entry = run('components.tsx', file)
    assert.deepEqual(
      ofRule(entry.findings, 'no-custom-component'),
      [],
      `${file} is an entry-level contribution, not a page block`,
    )
  }
  // Page blocks of the same module are still judged.
  const page = run('components.tsx', 'modules/shell/src/client/DesignSystemPage.tsx')
  assert.equal(ofRule(page.findings, 'no-custom-component').length, 7)
})

test('no-custom-component: every module install.ts closure is an entry contribution, pages are not', () => {
  // Entry-level contributions derived from `modules/<id>/src/client/install.ts`
  // (context-domains' SkillDock / SkillPresetHeroOption / kit/*, memory's kit/*):
  // bundled into the entry chunk, so raw controls + `.ds-*` classes are legitimate.
  for (const file of [
    'modules/context-domains/src/client/install.ts',
    'modules/context-domains/src/client/SkillDock.tsx',
    'modules/context-domains/src/client/SkillPresetHeroOption.tsx',
    'modules/context-domains/src/client/kit/SkillReaderModal.tsx',
    'modules/context-domains/src/client/kit/index.ts',
    'modules/context-domains/src/client/styles.ts',
    'modules/memory/src/client/install.ts',
    'modules/memory/src/client/styles.ts',
    'modules/memory/src/client/kit/index.ts',
  ]) {
    const entry = run('components.tsx', file)
    assert.deepEqual(
      ofRule(entry.findings, 'no-custom-component'),
      [],
      `${file} is an entry-level contribution, not a page block`,
    )
  }
  // Pages of the same modules stay under the rule — the exemption is not a
  // module-wide pass.
  for (const file of [
    'modules/context-domains/src/client/SkillsPage.tsx',
    'modules/context-domains/src/client/SkillPresetManagerPage.tsx',
    'modules/context-domains/src/client/PresetEditor.tsx',
    'modules/memory/src/client/SettingsPage.tsx',
    'modules/memory/src/client/GraphPage.tsx',
  ]) {
    const page = run('components.tsx', file)
    assert.equal(
      ofRule(page.findings, 'no-custom-component').length,
      7,
      `${file} is a page block and must still be judged`,
    )
  }
  // A non-entry, non-page component file is judged too (not reachable from
  // `install.ts`).
  const plain = run('components.tsx', 'modules/context-domains/src/client/Switch.tsx')
  assert.equal(ofRule(plain.findings, 'no-custom-component').length, 7)
})

test('entry contributions: derived from the install.ts static-import closure minus module.json pages', () => {
  const fixtureRoot = path.join(HERE, 'fixtures', 'entry-contributions')
  assert.deepEqual([...entryContributionFiles(fixtureRoot)].sort(), [
    'modules/alpha/src/client/Dock.tsx',
    'modules/alpha/src/client/install.ts',
    'modules/alpha/src/client/kit/Modal.tsx',
    'modules/alpha/src/client/kit/index.ts',
    'modules/alpha/src/client/styles.ts',
  ])
  const inFixture = (file) => isEntryContributionFile(file, fixtureRoot)
  // Imported by install.ts → in the entry chunk.
  assert.equal(inFixture('modules/alpha/src/client/Dock.tsx'), true)
  assert.equal(inFixture('modules/alpha/src/client/kit/Modal.tsx'), true, 're-export is followed')
  assert.equal(inFixture('modules/alpha/src/client/styles.ts'), true)
  // Imported by install.ts but declared in module.json pages → page block.
  assert.equal(inFixture('modules/alpha/src/client/AlphaPage.tsx'), false)
  // `import type` is erased: not in the entry chunk.
  assert.equal(inFixture('modules/alpha/src/client/types.ts'), false)
  // Module without install.ts contributes nothing.
  assert.equal(inFixture('modules/beta/src/client/BetaPage.tsx'), false)
  // Shell's boot-time contributions keep their path exemption; its design page
  // (`design/**`) is a page block.
  assert.equal(inFixture('modules/shell/src/client/theme/DesignThemeSelector.tsx'), true)
  assert.equal(inFixture('modules/shell/src/client/design/views/ThemeView.tsx'), false)
  // Real repo: the closures are picked up, pages are not. (Only files that are
  // stable in the closure are asserted; staging migration may drop a kit module
  // from `install.ts` — the derivation follows the tree, not a hardcoded list.)
  assert.equal(isEntryContributionFile('modules/context-domains/src/client/SkillDock.tsx'), true)
  assert.equal(isEntryContributionFile('modules/memory/src/client/install.ts'), true)
  assert.equal(isEntryContributionFile('modules/memory/src/client/styles.ts'), true)
  assert.equal(isEntryContributionFile('modules/memory/src/client/SettingsPage.tsx'), false)
  assert.equal(isEntryContributionFile('modules/context-domains/src/client/SkillsPage.tsx'), false)
})

// ------------------------------------------------- no-raw-color

test('no-raw-color: DOM writes, presentation attributes and innerHTML style', () => {
  const result = run('dom.ts')
  assertAllShape(result)
  const findings = ofRule(result.findings, 'no-raw-color')
  assert.deepEqual(lines(findings), [3, 7, 8, 9, 11, 11, 14])

  const domWrite = findings.find((finding) => finding.line === 3)
  assert.match(domWrite.message, /color: 写死颜色 #123456/)
  assert.equal(domWrite.fixable, false, 'DOM writes are never auto-edited')
  assert.match(domWrite.suggestion, /DOM 写入/)

  const attr = findings.find((finding) => finding.line === 9)
  assert.match(attr.message, /fill: 写死颜色 #00ff00/)
  assert.equal(attr.fixable, false, 'presentation attributes cannot use var()')
  assert.match(attr.suggestion, /呈现属性/)

  // A static innerHTML style body is a verbatim slice of the file → editable.
  const inner = findings.find((finding) => finding.line === 14)
  assert.equal(inner.fixable, true)
  assert.ok(inner.edit)
  assert.equal(result.source.slice(inner.edit.start, inner.edit.end), '#ffffff')

  // A dynamic innerHTML style body yields a sentinel block with no literal.
  const dynamic = result.blocks.find(
    (block) => block.kind === 'dom' && block.line === 15,
  )
  assert.ok(dynamic)
  assert.ok(dynamic.text.includes('\u0000'))
  assert.deepEqual(
    dynamic.dynamic.map(([from, to]) => result.source.slice(from, to)),
    ['${dynamic}'],
  )

  // JSX style objects belong to no-inline-style-literal, not no-raw-color.
  assert.deepEqual(ofRule(run('create-element.ts').findings, 'no-raw-color'), [])
})

test('no-raw-color: SVG presentation attributes (JSX) are scanned and never edited', () => {
  const result = run('attributes.tsx')
  assertAllShape(result)
  const attrs = result.blocks.filter((block) => block.kind === 'attr')
  assert.deepEqual(
    attrs.map((block) => block.text),
    ['fill: #ffffff;', 'stroke: currentColor;', 'font-size: 15px;'],
  )
  const findings = ofRule(result.findings, 'no-raw-color')
  assert.equal(findings.length, 1)
  assert.equal(findings[0].line, 5)
  assert.match(findings[0].message, /fill: 写死颜色 #ffffff/)
  assert.equal(findings[0].fixable, false)
  assert.match(findings[0].suggestion, /呈现属性/)
})

// ------------------------------------------------- no-inline-style-literal

test('no-inline-style-literal: JSX style objects and DOM writes; attrs stay out', () => {
  const dom = run('dom.ts')
  const domFindings = ofRule(dom.findings, 'no-inline-style-literal')
  assert.deepEqual(lines(domFindings), [3, 4, 6, 7, 11])
  for (const finding of domFindings) assert.equal(finding.fixable, false)
  assert.ok(!domFindings.some((finding) => finding.line === 9 || finding.line === 10))
  // DOM colour writes are reported by both rules (documented double report).
  const at3 = dom.findings.filter((finding) => finding.line === 3).map((finding) => finding.rule)
  assert.deepEqual(at3.sort(), ['no-inline-style-literal', 'no-raw-color'])

  const ce = run('create-element.ts')
  const ceFindings = ofRule(ce.findings, 'no-inline-style-literal')
  assert.deepEqual(lines(ceFindings), [6, 6, 6])
  assert.deepEqual(
    ceFindings.map((finding) => finding.message).sort(),
    [
      '行内样式 border-radius: 8 写死尺寸',
      '行内样式 color 写死颜色 #abcdef',
      '行内样式 font-size: 15 写死尺寸',
    ],
  )

  // Custom-property declarations are not colour/size literals.
  const vars = run('overrides-jsx.tsx')
  assert.deepEqual(
    ofRule(vars.findings, 'no-inline-style-literal').map((finding) => finding.message),
    ['行内样式 color 写死颜色 #abcdef'],
  )
})

// ------------------------------------------------- scale rules

test('fs-on-scale / radius-on-scale: bare numbers on synthesized blocks are px', () => {
  const ce = run('create-element.ts')
  const fs = ofRule(ce.findings, 'fs-on-scale')
  assert.equal(fs.length, 1)
  assert.equal(fs[0].line, 6)
  assert.match(fs[0].message, /字号 15 不在阶梯内/)
  assert.match(fs[0].suggestion, /var\(--fs-/)
  assert.equal(fs[0].fixable, false)
  const radius = ofRule(ce.findings, 'radius-on-scale')
  assert.equal(radius.length, 1)
  assert.equal(radius[0].line, 6)
  assert.match(radius[0].message, /圆角 8 不在阶梯内/)
  assert.equal(radius[0].fixable, false)

  const dom = run('dom.ts')
  assert.deepEqual(lines(ofRule(dom.findings, 'fs-on-scale')), [4, 10])
  assert.deepEqual(lines(ofRule(dom.findings, 'radius-on-scale')), [6])
  for (const finding of [...ofRule(dom.findings, 'fs-on-scale'), ...ofRule(dom.findings, 'radius-on-scale')]) {
    assert.equal(finding.fixable, false)
  }

  const attrs = run('attributes.tsx')
  assert.deepEqual(lines(ofRule(attrs.findings, 'fs-on-scale')), [6])
  assert.equal(ofRule(attrs.findings, 'fs-on-scale')[0].fixable, false)

  // On-scale JSX values (13 / 10) are not scale findings.
  const onScale = run('on-scale.tsx')
  assert.deepEqual(ofRule(onScale.findings, 'fs-on-scale'), [])
  assert.deepEqual(ofRule(onScale.findings, 'radius-on-scale'), [])
  // …but an inline literal is still reported by no-inline-style-literal.
  assert.equal(ofRule(onScale.findings, 'no-inline-style-literal').length, 2)
})

// ------------------------------------------------- no-shared-override

test('no-shared-override: .ds-* appearance overrides vs layout wrappers', () => {
  const result = run('overrides.css')
  assertAllShape(result)
  const findings = ofRule(result.findings, 'no-shared-override')
  assert.deepEqual(lines(findings), [3, 11, 12, 15])
  const messages = findings.map((finding) => finding.message)
  assert.match(messages[0], /覆盖共享控件 \.ds-btn 外观（background, color）/)
  assert.match(messages[1], /局部重定义角色\/阶梯变量 --text/)
  assert.match(messages[2], /局部重定义角色\/阶梯变量 --fs-md/)
  assert.match(messages[3], /覆盖共享控件 \.ds-card 外观（border-radius）/)
  for (const finding of findings) {
    assert.equal(finding.fixable, false)
    assert.equal(finding.edit, undefined)
  }
})

test('no-shared-override: theme roots, --dsw-*, allow comment and ancestors are exempt', () => {
  const result = run('overrides.css')
  const findings = ofRule(result.findings, 'no-shared-override')
  const flagged = new Set(lines(findings))
  // `.ds-btn--layout` (margin/width only) is a legitimate wrapper.
  assert.ok(!flagged.has(6) && !flagged.has(7))
  // :root / html[data-ds-design] / body:not([data-ds-dark-theme]) define roles globally.
  assert.ok(!flagged.has(18) && !flagged.has(21) && !flagged.has(24))
  // `--dsw-*` host variables are not design-system variables.
  assert.ok(!flagged.has(27))
  // `/* dsh-design-allow no-shared-override: … */` inside the rule exempts it.
  assert.ok(!flagged.has(31))
  // `.ds-list .demopage-item` styles the business item, not the shared container.
  assert.ok(!flagged.has(33) && !flagged.has(34))
})

test('no-shared-override: JSX style objects and DOM setProperty redefinition', () => {
  const jsx = run('overrides-jsx.tsx')
  assertAllShape(jsx)
  const jsxFindings = ofRule(jsx.findings, 'no-shared-override')
  assert.equal(jsxFindings.length, 2)
  assert.deepEqual(
    jsxFindings.map((finding) => finding.message).sort(),
    [
      '局部重定义角色/阶梯变量 --fs-md',
      '局部重定义角色/阶梯变量 --text',
    ],
  )
  for (const finding of jsxFindings) {
    assert.equal(finding.line, 3)
    assert.equal(finding.fixable, false)
  }

  const dom = run('dom.ts')
  const domFindings = ofRule(dom.findings, 'no-shared-override')
  assert.equal(domFindings.length, 1)
  assert.equal(domFindings[0].line, 8)
  assert.match(domFindings[0].message, /--text/)
})

test('no-shared-override: only business files are in scope', () => {
  for (const file of [
    'libs/ui/spec/kit.css',
    'libs/ui-react/src/styles.ts',
    'tools/design/test/fixtures/constraints/overrides.css',
    'packages/dsh-harness/src/host/index.ts',
  ]) {
    const result = run('overrides.css', file)
    assert.deepEqual(
      ofRule(result.findings, 'no-shared-override'),
      [],
      `${file} must not be treated as business frontend`,
    )
  }
  const business = run('overrides.css', 'packages/demo/src/client/styles.css')
  assert.equal(ofRule(business.findings, 'no-shared-override').length, 4)
})

// ------------------------------------------------- extraction facts

test('extraction: synthesized blocks carry a line but no editable range', () => {
  const dom = run('dom.ts')
  const kinds = dom.blocks.map((block) => `${block.kind}@${block.line}`)
  assert.deepEqual(kinds, [
    'dom@3',
    'dom@4',
    'dom@5',
    'dom@6',
    'dom@7',
    'dom@8',
    'attr@9',
    'attr@10',
    'dom@11',
    'inline@14',
    'dom@15',
  ])
  const inline = dom.blocks.find((block) => block.kind === 'inline')
  assert.equal(
    dom.source.slice(inline.start, inline.start + inline.text.length),
    inline.text,
    'a static innerHTML style body is a verbatim slice',
  )
  const attr = dom.blocks.find((block) => block.kind === 'attr')
  assert.equal(attr.text, 'fill: #00ff00;')
  assert.equal(dom.source.slice(attr.start).startsWith('el.setAttribute'), true)

  const ce = run('create-element.ts')
  assert.deepEqual(
    ce.blocks.map((block) => `${block.kind}@${block.line}`),
    ['element@4', 'element@4', 'element@5', 'jsx@6', 'jsx@6', 'jsx@6', 'element@7', 'element@9'],
  )
})

test('no-shared-override: rule description and registry are wired', async () => {
  const { RULE_DESCRIPTIONS } = await import('../lib/report.mjs')
  assert.match(RULE_DESCRIPTIONS['no-shared-override'], /共享控件/)
  const { IMPLEMENTED_RULES } = await import('../lib/rules/index.mjs')
  assert.ok(IMPLEMENTED_RULES.includes('no-shared-override'))
})
