/**
 * Adoption view tests: `@dsh-harness/ui-react` imports → contracts, per-module
 * usage, page-level migration, and the report's adoption section.
 *
 * Run with: node --test tools/design/test/adoption.test.mjs
 */

import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { buildResult } from '../cli.mjs'
import { uiReactAdoption } from '../lib/adoption.mjs'
import { REPO_ROOT } from '../lib/discover.mjs'
import { render } from '../lib/report.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const FIXTURES = path.join(HERE, 'fixtures', 'adoption')

const ENTRIES = ['HomePage.tsx', 'LegacyPage.tsx', 'helpers.ts', 'unused.ts', 'local.tsx', 'unmapped.ts'].map(
  (name) => ({ file: `modules/demo/src/client/${name}`, package: 'modules/demo' }),
)

const FINDINGS = [
  { rule: 'no-shared-override', file: 'modules/demo/src/client/helpers.ts' },
  { rule: 'no-custom-component', file: 'modules/demo/src/client/helpers.ts' },
  { rule: 'no-shared-override', file: 'libs/ui/spec/kit.css' },
]

test('uiReactAdoption: imports map to contracts, pages to migration state', () => {
  const adoption = uiReactAdoption({
    root: FIXTURES,
    entries: ENTRIES,
    findings: FINDINGS,
  })
  assert.equal(adoption.ok, true)
  assert.deepEqual(adoption.errors, [])
  assert.equal(adoption.contractCount, 3)
  assert.deepEqual(adoption.totals, {
    modules: 1,
    modulesUsing: 1,
    files: 6,
    importingFiles: 4,
    pages: 2,
    migratedPages: 1,
    unmigratedPages: 1,
    symbols: 3,
    contracts: 3,
    unmappedSymbols: 1,
    overrideFindings: 1,
  })
  const demo = adoption.modules['modules/demo']
  assert.equal(demo.usesUiReact, true)
  assert.equal(demo.files, 6)
  assert.equal(demo.importingFiles, 4)
  assert.deepEqual(demo.symbols, ['Button', 'Card', 'Dialog'])
  assert.deepEqual(demo.contracts, ['ds-btn', 'ds-card', 'ds-dialog'])
  assert.deepEqual(demo.unusedSymbols, ['Button'])
  assert.deepEqual(demo.unmappedSymbols, ['Mystery'])
  assert.equal(demo.styleImports, 1)
  assert.deepEqual(demo.pages, ['demo-home', 'demo-legacy'])
  assert.deepEqual(demo.migratedPages, ['demo-home'])
  assert.deepEqual(demo.unmigratedPages, ['demo-legacy'])
  assert.equal(demo.overrideFindings, 1, 'only business-file override findings are counted')
  // `Dialog as D` is attributed to the contract's export name, not the alias.
  const dialogImport = demo.imports.find((item) => item.exportName === 'Dialog')
  assert.equal(dialogImport.local, 'D')
  assert.equal(dialogImport.uses, 1)
  assert.equal(dialogImport.contract, 'ds-dialog')
})

test('uiReactAdoption: a missing contracts.json is reported, not thrown', () => {
  const adoption = uiReactAdoption({
    root: path.join(HERE, 'fixtures', 'entries', 'good'),
    entries: [],
  })
  assert.equal(adoption.ok, false)
  assert.equal(adoption.errors.length, 1)
  assert.equal(adoption.errors[0].file, 'libs/ui-react/src/contracts.json')
  assert.equal(adoption.contractCount, 0)
})

test('report: adoption section renders in markdown / json / agent only when passed', () => {
  const adoption = uiReactAdoption({
    root: FIXTURES,
    entries: ENTRIES,
    findings: FINDINGS,
  })
  const issues = [
    {
      file: 'modules/demo/src/client/helpers.ts',
      line: 1,
      rule: 'no-shared-override',
      message: '局部重定义角色/阶梯变量 --text',
      suggestion: '改用主题根',
      confidence: 0.8,
      fixable: false,
    },
  ]
  const result = buildResult(['modules/demo/src/client/helpers.ts'], issues, 1)

  const md = render(result, { format: 'markdown', adoption })
  assert.match(md, /## @dsh-harness\/ui-react 采用/)
  assert.match(md, /\| 组件契约总数 \| 3 \|/)
  assert.match(md, /\| 导入 ui-react 的文件 \| 4 \/ 6 \|/)
  assert.match(md, /\| 已迁移页面（页面组件直接 import） \| 1 \/ 2 \|/)
  assert.match(md, /未映射到 3 项契约的导入符号.*`Mystery`/)
  assert.match(md, /`modules\/demo` \| 4\/6 \| 3 \| 1\/2 \| `demo-legacy` \| 1/)

  const json = JSON.parse(render(result, { format: 'json', adoption }))
  assert.equal(json.adoption.contractCount, 3)
  assert.equal(json.adoption.totals.importingFiles, 4)

  const agent = render(result, { format: 'agent', adoption })
  const adoptionLine = agent
    .split('\n')
    .map((line) => {
      try {
        return JSON.parse(line)
      } catch {
        return null
      }
    })
    .find((item) => item?.type === 'adoption')
  assert.equal(adoptionLine.contractCount, 3)
  assert.equal(adoptionLine.totals.pages, 2)

  // Without the option, nothing about adoption appears (existing renderers unchanged).
  for (const format of ['markdown', 'json', 'agent']) {
    const plain = render(result, { format })
    assert.doesNotMatch(plain, /@dsh-harness\/ui-react 采用|"adoption"|"type":"adoption"/)
  }
})

test('report: byPackage groups modules and libs, not only packages/*', () => {
  const issues = [
    { file: 'modules/demo/src/client/a.ts', line: 1, rule: 'no-custom-component', message: 'x', suggestion: 'y', confidence: 0.7, fixable: false },
    { file: 'libs/ui/spec/kit.css', line: 1, rule: 'no-raw-color', message: 'x', suggestion: 'y', confidence: 0.7, fixable: false },
    { file: 'packages/demo/src/client/b.ts', line: 1, rule: 'no-raw-color', message: 'x', suggestion: 'y', confidence: 0.7, fixable: false },
    { file: 'README.md', line: 1, rule: 'no-raw-color', message: 'x', suggestion: 'y', confidence: 0.7, fixable: false },
  ]
  const result = buildResult(['modules/demo/src/client/a.ts'], issues, 1)
  assert.deepEqual(result.stats.byPackage, {
    'libs/ui': 1,
    'modules/demo': 1,
    other: 1,
    'packages/demo': 1,
  })
})

test('uiReactAdoption: the real repo reports all 12 pages and the 51 contracts', () => {
  const adoption = uiReactAdoption({ root: REPO_ROOT })
  assert.deepEqual(adoption.errors, [])
  assert.equal(adoption.contractCount, 51)
  assert.equal(adoption.totals.pages, 12)
  assert.equal(adoption.totals.migratedPages + adoption.totals.unmigratedPages, 12)
  assert.equal(adoption.totals.modules, 7)
  assert.ok(adoption.modules['modules/credentials'])
  assert.ok(adoption.modules['modules/memory'])
  assert.equal(adoption.totals.overrideFindings, 0, 'no findings were passed')
})
