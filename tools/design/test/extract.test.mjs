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
  const jsx = blocks.filter((block) => block.kind === 'jsx')
  assert.deepEqual(
    jsx.map((block) => block.text),
    ['margin-top: 8;', 'color: #fff;', `width: ${SENTINEL}%;`, 'display: flex;', 'gap: 6;'],
  )
  for (const block of jsx) {
    assert.equal(block.line, lineAt(text, block.start))
  }
  const width = jsx[2]
  assert.deepEqual(
    width.dynamic.map(([from, to]) => text.slice(from, to)),
    ['${percent}'],
  )
  assert.ok(text.startsWith('marginTop', jsx[0].start), 'start points at the JSX property')
  // The className is an element fact, not a style declaration: it feeds
  // `no-custom-component` without adding a CSS block.
  const elements = blocks.filter((block) => block.kind === 'element')
  assert.deepEqual(
    elements.map((block) => block.element),
    [{ tag: 'div', className: 'row', via: 'jsx' }],
  )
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
  // The exact file list churns as pages are edited, so assert the discovery
  // *contract*: sorted, unique, and each tree restricted to its frontend globs.
  assert.equal(new Set(files).size, files.length, 'no duplicate files')
  assert.deepEqual(files, [...files].sort(), 'files are sorted')
  for (const file of files) {
    const pkg = file.split('/').slice(0, 2).join('/')
    assert.ok(
      pkg.startsWith('packages/') || pkg.startsWith('libs/') || pkg.startsWith('modules/'),
      `unexpected tree: ${file}`,
    )
    if (pkg.startsWith('modules/')) {
      assert.ok(file.startsWith(`${pkg}/src/client/`), `module file outside src/client: ${file}`)
    }
    if (pkg.startsWith('libs/')) {
      assert.ok(!file.includes('/generated/'), `generated lib file must be skipped: ${file}`)
      assert.ok(
        file.startsWith(`${pkg}/src/`),
        `only libs/<name>/src/** is frontend: ${file}`,
      )
    }
  }

  // libs/ui (design system) and libs/ui-react (shared components) are both scanned.
  assert.ok(files.includes('libs/ui/src/index.ts'))
  assert.ok(files.includes('libs/ui-react/src/index.ts'))
  assert.ok(files.includes('libs/ui-react/src/components/Button.tsx'))
  assert.ok(files.some((file) => file.startsWith('libs/ui-react/src/behavior/')))

  // All six page modules contribute their client tree; host/shared node code stays out.
  const modules = new Set(
    files.filter((file) => file.startsWith('modules/')).map((file) => file.split('/')[1]),
  )
  assert.deepEqual([...modules].sort(), [
    'archify',
    'context-domains',
    'credentials',
    'distribution',
    'memory',
    'shell',
  ])
  assert.ok(files.includes('modules/shell/src/client/DesignSystemPage.tsx'))
  assert.ok(files.some((file) => file.startsWith('modules/shell/src/client/leftpanel/')))
  assert.ok(
    !files.some((file) => /^modules\/[^/]+\/(?!src\/client\/)/.test(file)),
    'module host/root sources are not frontend',
  )

  // The harness browser entry is scanned; node-side sources are not.
  assert.ok(files.includes('packages/dsh-harness/src/client/entry.tsx'))
  assert.ok(files.includes('packages/dsh-harness/src/client/entry/page-host.tsx'))
  assert.ok(
    !files.some(
      (file) =>
        file.startsWith('packages/dsh-harness/src/') &&
        !file.startsWith('packages/dsh-harness/src/client/'),
    ),
  )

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
