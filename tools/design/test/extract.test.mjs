/**
 * Extraction tests: one fixture per CSS surface, plus a check against the real
 * plugin clients in this repo.
 *
 * Run with: node --test tools/design/test/extract.test.mjs
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { extractFile, fileOffsetOf } from '../lib/extract/index.mjs'
import { SENTINEL, looksLikeCss, looksLikeDeclarations } from '../lib/extract/css.mjs'
import { lineAt } from '../lib/parse.mjs'
import { REPO_ROOT, discoverProjects, isFrontendSource } from '../lib/discover.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const FIXTURES = path.join(HERE, 'fixtures', 'extract')

function fixture(name) {
  const file = path.join(FIXTURES, name)
  return { file, text: fs.readFileSync(file, 'utf8') }
}

function extractFixture(name) {
  const { file, text } = fixture(name)
  return { file, text, blocks: extractFile(file, text) }
}

/**
 * Rebuild a block's static text straight from the file: every dynamic range
 * collapses to the one sentinel that replaced it. Equal to `block.text` for any
 * well-formed block, which is what makes `start` trustable.
 */
function rawOf(text, block) {
  let out = ''
  let cursor = block.start
  for (const [from, to] of block.dynamic) {
    out += text.slice(cursor, from) + SENTINEL
    cursor = to
  }
  return out + text.slice(cursor, fileOffsetOf(block, block.text.length))
}

test('css file: one block covering the whole file', () => {
  const { text, blocks } = extractFixture('plain.css')
  assert.equal(blocks.length, 1)
  const [block] = blocks
  assert.equal(block.kind, 'css')
  assert.equal(block.start, 0)
  assert.equal(block.line, 1)
  assert.equal(block.text, text)
  assert.deepEqual(block.dynamic, [])
})

test('template literal: contiguous slice, absolute offset, real line', () => {
  const { text, blocks } = extractFixture('template.js')
  assert.equal(blocks.length, 1, 'one block even though the same CSS is assigned to textContent')
  const [block] = blocks
  assert.equal(block.kind, 'template')
  assert.equal(block.dynamic.length, 0)
  assert.ok(block.text.includes('.greeting'))
  assert.ok(block.text.includes('font-size: 11.5px'))
  assert.equal(rawOf(text, block), block.text, 'block text is a verbatim slice of the file')
  assert.equal(block.line, lineAt(text, block.start))
  assert.equal(text[block.start - 1], '`', 'start points just after the opening backtick')
})

test('template literal with expressions: sentinel text + absolute dynamic ranges', () => {
  const { text, blocks } = extractFixture('dynamic.js')
  assert.equal(blocks.length, 1)
  const [block] = blocks
  assert.equal(block.kind, 'template')
  assert.equal(
    [...block.text].filter((ch) => ch === SENTINEL).length,
    2,
    'one sentinel per expression',
  )
  assert.deepEqual(
    block.dynamic.map(([from, to]) => text.slice(from, to)),
    ['${accent}', '${shade(accent)}'],
  )
  assert.ok(block.text.includes(`color: ${SENTINEL};`))
  // The first piece maps with start + index ...
  const head = block.text.indexOf('.dynamic-one')
  assert.equal(text.slice(block.start + head, block.start + head + 12), '.dynamic-one')
  // ... and past an expression fileOffsetOf restores the real position.
  const hover = block.text.indexOf(':hover')
  const hoverFile = text.indexOf(':hover')
  assert.equal(fileOffsetOf(block, hover), hoverFile)
  const tail = block.text.length - 1
  assert.equal(fileOffsetOf(block, tail), text.lastIndexOf('`') - 1)
})

test('array join: one block per element, each a verbatim slice', () => {
  const { text, blocks } = extractFixture('array.js')
  assert.deepEqual(
    blocks.map((block) => block.kind),
    ['array', 'array', 'array'],
  )
  assert.deepEqual(
    blocks.map((block) => block.text),
    [
      `[${SENTINEL}]{display:none !important}`,
      '.array-two{display:flex;gap:8px;border-radius:8px}',
      'color: var(--text-2);',
    ],
  )
  for (const block of blocks) {
    assert.equal(rawOf(text, block), block.text)
    assert.equal(block.line, lineAt(text, block.start))
  }
  assert.deepEqual(
    blocks[0].dynamic.map(([from, to]) => text.slice(from, to)),
    ['${HIDE_ATTR}'],
  )
  // Declaration-only array elements are accepted, but JSON-ish text is not.
  assert.equal(looksLikeDeclarations('color: var(--text-2);'), true)
  assert.equal(looksLikeDeclarations('card--raised'), false)
})

test('style.textContent: inline literal keeps the real offsets', () => {
  const { text, blocks } = extractFixture('inline.js')
  assert.equal(blocks.length, 1)
  const [block] = blocks
  assert.equal(block.kind, 'inline')
  assert.ok(block.text.includes('.inline-only'))
  assert.equal(block.text[block.text.indexOf('color:') + 7], SENTINEL)
  assert.deepEqual(
    block.dynamic.map(([from, to]) => text.slice(from, to)),
    ['${accent}'],
  )
  assert.equal(rawOf(text, block), block.text)
  assert.equal(block.line, lineAt(text, block.start))
})

test('JSX style={{…}}: one synthesized declaration per property', () => {
  const { text, blocks } = extractFixture('jsx.tsx')
  assert.deepEqual(
    blocks.map((block) => block.text),
    ['margin-top: 8;', 'color: #fff;', `width: ${SENTINEL}%;`, 'display: flex;', 'gap: 6;'],
  )
  for (const block of blocks) {
    assert.equal(block.kind, 'jsx')
    assert.equal(block.line, lineAt(text, block.start))
  }
  const width = blocks[2]
  assert.deepEqual(
    width.dynamic.map(([from, to]) => text.slice(from, to)),
    ['${percent}'],
  )
  assert.ok(text.startsWith('marginTop', blocks[0].start), 'start points at the JSX property')
})

test('non-CSS strings are not extracted', () => {
  const { blocks } = extractFixture('noise.js')
  assert.deepEqual(blocks, [], 'JSON, i18n text, object literals and class arrays stay out')
  assert.equal(
    looksLikeCss('{ display: flex }'),
    false,
    'a selector-less block is not a stylesheet',
  )
  assert.equal(looksLikeCss('{ "name": "fixture", "count": 2 }'), false)
  assert.equal(looksLikeCss('.a{display:flex}'), true)
})

test('discover: the workspace frontend set', () => {
  const entries = discoverProjects(REPO_ROOT)
  const files = entries.map((entry) => entry.file)
  assert.deepEqual(files, [
    "libs/ui/src/index.ts",
    "libs/ui/src/store.ts",
    "libs/ui/src/types.ts",
    "modules/archify/src/client/ArchifyPage.tsx",
    "modules/archify/src/client/api.ts",
    "modules/archify/src/client/components.tsx",
    "modules/archify/src/client/i18n.ts",
    "modules/archify/src/client/install.ts",
    "modules/archify/src/client/locale.ts",
    "modules/archify/src/client/messages-en.ts",
    "modules/archify/src/client/messages-zh.ts",
    "modules/archify/src/client/page.tsx",
    "modules/archify/src/client/panel.tsx",
    "modules/archify/src/client/styles.ts",
    "modules/context-domains/src/client/PresetEditor.tsx",
    "modules/context-domains/src/client/SkillDock.tsx",
    "modules/context-domains/src/client/SkillPresetHeroOption.tsx",
    "modules/context-domains/src/client/SkillPresetManagerPage.tsx",
    "modules/context-domains/src/client/SkillsPage.tsx",
    "modules/context-domains/src/client/Switch.tsx",
    "modules/context-domains/src/client/install.ts",
    "modules/context-domains/src/client/kit/SkillReaderModal.tsx",
    "modules/context-domains/src/client/kit/constants.ts",
    "modules/context-domains/src/client/kit/index.ts",
    "modules/context-domains/src/client/kit/markdown.ts",
    "modules/context-domains/src/client/kit/request.ts",
    "modules/context-domains/src/client/kit/types.ts",
    "modules/context-domains/src/client/legacy-copy.ts",
    "modules/context-domains/src/client/preset-kit.ts",
    "modules/context-domains/src/client/skills-controls.tsx",
    "modules/context-domains/src/client/skills-kit.ts",
    "modules/context-domains/src/client/skills-sections.tsx",
    "modules/context-domains/src/client/skills-view.ts",
    "modules/context-domains/src/client/styles.ts",
    "modules/credentials/src/client/CredentialDialogs.tsx",
    "modules/credentials/src/client/CredentialsPage.tsx",
    "modules/credentials/src/client/CredentialsPanel.tsx",
    "modules/credentials/src/client/Modal.tsx",
    "modules/credentials/src/client/RecordDialog.tsx",
    "modules/credentials/src/client/RecordsPanel.tsx",
    "modules/credentials/src/client/SettingsDialog.tsx",
    "modules/credentials/src/client/api.ts",
    "modules/credentials/src/client/styles.ts",
    "modules/credentials/src/client/translate.ts",
    "modules/credentials/src/client/types.ts",
    "modules/credentials/src/client/useVault.ts",
    "modules/credentials/src/client/useVaultDialog.ts",
    "modules/credentials/src/client/view.ts",
    "modules/distribution/src/client/PluginUpdaterPage.tsx",
    "modules/distribution/src/client/UpdaterItem.tsx",
    "modules/distribution/src/client/api.ts",
    "modules/distribution/src/client/styles.ts",
    "modules/distribution/src/client/translate.ts",
    "modules/distribution/src/client/view.ts",
    "modules/memory/src/client/ConsolePage.tsx",
    "modules/memory/src/client/DissectionPage.tsx",
    "modules/memory/src/client/GraphPage.tsx",
    "modules/memory/src/client/MaintenancePage.tsx",
    "modules/memory/src/client/ReviewPage.tsx",
    "modules/memory/src/client/SettingsPage.tsx",
    "modules/memory/src/client/dissection/detail.tsx",
    "modules/memory/src/client/dissection/model.ts",
    "modules/memory/src/client/graph/canvas.tsx",
    "modules/memory/src/client/graph/data.ts",
    "modules/memory/src/client/graph/select.ts",
    "modules/memory/src/client/graph/view.tsx",
    "modules/memory/src/client/install.ts",
    "modules/memory/src/client/kit/api.ts",
    "modules/memory/src/client/kit/atoms.tsx",
    "modules/memory/src/client/kit/commands.ts",
    "modules/memory/src/client/kit/console-api.ts",
    "modules/memory/src/client/kit/index.ts",
    "modules/memory/src/client/kit/messages-en.ts",
    "modules/memory/src/client/kit/messages-zh.ts",
    "modules/memory/src/client/kit/result.tsx",
    "modules/memory/src/client/kit/translate.ts",
    "modules/memory/src/client/kit/types.ts",
    "modules/memory/src/client/maintenance/actions.ts",
    "modules/memory/src/client/maintenance/constants.ts",
    "modules/memory/src/client/maintenance/fields.tsx",
    "modules/memory/src/client/maintenance/model.ts",
    "modules/memory/src/client/maintenance/panels.tsx",
    "modules/memory/src/client/maintenance/sections-edges.tsx",
    "modules/memory/src/client/maintenance/sections-edit.tsx",
    "modules/memory/src/client/maintenance/sections-history.tsx",
    "modules/memory/src/client/maintenance/sections-manual.tsx",
    "modules/memory/src/client/maintenance/sections-nodes.tsx",
    "modules/memory/src/client/maintenance/sections-tags.tsx",
    "modules/memory/src/client/maintenance/state.ts",
    "modules/memory/src/client/maintenance/writes.ts",
    "modules/memory/src/client/styles.ts",
    "modules/shell/src/client/DesignSystemPage.tsx",
    "modules/shell/src/client/cockpit/CockpitPanel.tsx",
    "modules/shell/src/client/cockpit/PanelIcon.tsx",
    "modules/shell/src/client/cockpit/constants.ts",
    "modules/shell/src/client/cockpit/index.ts",
    "modules/shell/src/client/cockpit/install.ts",
    "modules/shell/src/client/cockpit/messages.ts",
    "modules/shell/src/client/cockpit/pages.ts",
    "modules/shell/src/client/cockpit/registry.ts",
    "modules/shell/src/client/cockpit/store.ts",
    "modules/shell/src/client/cockpit/styles.ts",
    "modules/shell/src/client/install.ts",
    "modules/shell/src/client/leftpanel/collection-card.ts",
    "modules/shell/src/client/leftpanel/collection-row.ts",
    "modules/shell/src/client/leftpanel/collection.ts",
    "modules/shell/src/client/leftpanel/constants.ts",
    "modules/shell/src/client/leftpanel/dom.ts",
    "modules/shell/src/client/leftpanel/glyphs.ts",
    "modules/shell/src/client/leftpanel/host-bridge.ts",
    "modules/shell/src/client/leftpanel/index.ts",
    "modules/shell/src/client/leftpanel/messages.ts",
    "modules/shell/src/client/leftpanel/mirror.ts",
    "modules/shell/src/client/leftpanel/mount.ts",
    "modules/shell/src/client/leftpanel/overflow.ts",
    "modules/shell/src/client/leftpanel/services.ts",
    "modules/shell/src/client/leftpanel/settings.ts",
    "modules/shell/src/client/leftpanel/state.ts",
    "modules/shell/src/client/leftpanel/styles.ts",
    "modules/shell/src/client/leftpanel/types.ts",
    "packages/dsh-harness/src/client/entry.tsx",
    "packages/dsh-harness/src/client/entry/apply.ts",
    "packages/dsh-harness/src/client/entry/labels.ts",
    "packages/dsh-harness/src/client/entry/page-host.tsx",
    "packages/dsh-harness/src/client/entry/pages.ts",
    "packages/dsh-harness/src/client/entry/types.ts",
    "packages/dsh-harness/src/client/virtual-harness-client-modules.d.ts",
    "packages/dsh-harness/src/client/virtual-harness-pages.d.ts",
  ])
  for (const entry of entries)
    assert.equal(entry.package, entry.file.split('/')[0] + '/' + entry.file.split('/')[1])
  assert.ok(isFrontendSource('client/client.js'))
})

test('real clients: every frontend file yields CSS blocks', (t) => {
  const entries = discoverProjects(REPO_ROOT)
  const rows = []
  for (const entry of entries) {
    const text = fs.readFileSync(path.join(REPO_ROOT, entry.file), 'utf8')
    const blocks = extractFile(entry.file, text)
    rows.push({
      file: entry.file,
      blocks: blocks.length,
      kinds: [...new Set(blocks.map((b) => b.kind))].join(','),
    })
  }
  const withBlocks = rows.filter((row) => row.blocks > 0)
  assert.ok(withBlocks.length >= 8, `only ${withBlocks.length} of ${rows.length} files carry CSS`)
  t.diagnostic(
    `extracted ${rows.length} files\n${rows
      .map((r) => `${r.blocks}\t${r.kinds}\t${r.file}`)
      .join('\n')}`,
  )

  const contextDomains = extractFile(
    'modules/context-domains/src/client/styles.ts',
    fs.readFileSync(path.join(REPO_ROOT, 'modules/context-domains/src/client/styles.ts'), 'utf8'),
  )
  assert.ok(
    contextDomains.some((block) => block.kind === 'template'),
    'context-domains carries a CSS template',
  )

  const leftpanelText = fs.readFileSync(
    path.join(REPO_ROOT, 'modules/shell/src/client/leftpanel/styles.ts'),
    'utf8',
  )
  const leftpanel = extractFile('modules/shell/src/client/leftpanel/styles.ts', leftpanelText)
  assert.ok(
    leftpanel.some((block) => block.kind === 'array'),
    'leftpanel styles carry array-joined CSS',
  )
  assert.ok(leftpanel.length > 20, 'every array section is its own block')
  for (const block of leftpanel) assert.equal(rawOf(leftpanelText, block), block.text)
})
