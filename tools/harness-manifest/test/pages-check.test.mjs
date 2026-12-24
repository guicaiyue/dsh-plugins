// pages-check 自测（F3）：静态比对模块清单页面与 K13 page-catalog / baseline。
//
// 用临时仓库根（--root）造夹具，不碰真实工作树：
//   - 正常绿；缺页 / 多页 / 顺序错 / 标签错 / order 错 → 红并点名；
//   - catalog 的 `source` 行号过期不报（只看 key/label/order）；
//   - CLI 红灯输出「要改哪些文件 + 命令」（含 K13 录 baseline 的命令）。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { checkPages, formatReport } from '../pages-check.mjs'

const SCRIPT = fileURLToPath(new URL('../pages-check.mjs', import.meta.url))

const MODULES = {
  alpha: [
    { key: 'alpha-one', label: '甲一', order: 10 },
    { key: 'alpha-two', label: '甲二', order: 20 },
  ],
  beta: [{ key: 'beta-one', label: '乙一', order: 15 }],
}

const CATALOG = [
  { key: 'alpha-one', label: '甲一', declaredOrder: 10, selector: '.alpha-one', source: 'modules/alpha/module.json:5' },
  { key: 'beta-one', label: '乙一', declaredOrder: 15, selector: '.beta-one', source: 'modules/beta/module.json:5' },
  { key: 'alpha-two', label: '甲二', declaredOrder: 20, selector: '.alpha-two', source: 'modules/alpha/module.json:9' },
]
const BASELINE = [
  { key: 'alpha-one', label: '甲一', declaredOrder: 10 },
  { key: 'beta-one', label: '乙一', declaredOrder: 15 },
  { key: 'alpha-two', label: '甲二', declaredOrder: 20 },
]

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}

function fixture({ modules = MODULES, catalog = CATALOG, baseline = BASELINE } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pages-check-'))
  for (const [id, pages] of Object.entries(modules)) {
    writeJson(path.join(root, 'modules', id, 'module.json'), { id, pages })
  }
  const pagesDir = path.join(root, 'packages', 'dsh-harness', 'tests', 'pages')
  fs.mkdirSync(pagesDir, { recursive: true })
  fs.writeFileSync(
    path.join(pagesDir, 'page-catalog.mjs'),
    `export const PAGE_CATALOG = ${JSON.stringify(catalog, null, 2)}\n`,
  )
  writeJson(path.join(pagesDir, 'baseline.json'), { cockpit: { pages: baseline } })
  return root
}

const issuesOf = (result) => result.issues.join('\n')

test('正常：清单排序（order 升序、同 order 按 key）与 catalog / baseline 一致 → 绿', async () => {
  const root = fixture()
  const result = await checkPages({ root })
  assert.equal(result.ok, true, issuesOf(result))
  assert.deepEqual(result.expected.map((page) => page.key), ['alpha-one', 'beta-one', 'alpha-two'])
  assert.equal(result.count, 3)
  assert.match(formatReport(result), /pages:check ok: 3 页与 page-catalog\.mjs \/ baseline\.json 一致/)
})

test('缺页：catalog 与 baseline 各点名缺哪个页面，并列出要改的文件/命令', async () => {
  const root = fixture({
    catalog: CATALOG.filter((page) => page.key !== 'alpha-two'),
    baseline: BASELINE.filter((page) => page.key !== 'alpha-two'),
  })
  const result = await checkPages({ root })
  assert.equal(result.ok, false)
  const issues = issuesOf(result)
  assert.match(issues, /page-catalog\.mjs 缺页: alpha-two（甲二，order 20；来源 modules\/alpha\/module\.json）/)
  assert.match(issues, /baseline\.json 缺页: alpha-two（甲二，order 20；来源 modules\/alpha\/module\.json）/)
  const report = formatReport(result)
  assert.match(report, /要改的文件：/)
  assert.match(report, /modules\/alpha\/module\.json/)
  assert.match(report, /modules\/memory\/test\/pages-contract\.test\.mjs/)
  assert.match(report, /packages\/dsh-harness\/tests\/pages\/page-catalog\.mjs/)
  assert.match(report, /packages\/dsh-harness\/tests\/pages\/baseline\.json/)
  assert.match(report, /libs\/kernel\/src\/locale\.ts/)
  assert.match(report, /K13_UPDATE_BASELINE=1 pnpm exec playwright test/)
  assert.match(report, /assemble-horon\.mjs --repo <Horon clone>/)
})

test('多页：catalog 与 baseline 多出的页面被点名', async () => {
  const ghost = { key: 'ghost-page', label: '幽灵', declaredOrder: 99, selector: '.ghost', source: 'x:1' }
  const root = fixture({
    catalog: [...CATALOG, ghost],
    baseline: [...BASELINE, { key: 'ghost-page', label: '幽灵', declaredOrder: 99 }],
  })
  const result = await checkPages({ root })
  assert.equal(result.ok, false)
  assert.match(issuesOf(result), /page-catalog\.mjs 多出页面: ghost-page（幽灵，order 99）/)
  assert.match(issuesOf(result), /baseline\.json 多出页面: ghost-page（幽灵，order 99）/)
})

test('顺序错：按 key 点名期望位次与实际位次', async () => {
  const swapped = [CATALOG[1], CATALOG[0], CATALOG[2]]
  const root = fixture({ catalog: swapped, baseline: swapped.map(({ key, label, declaredOrder }) => ({ key, label, declaredOrder })) })
  const result = await checkPages({ root })
  assert.equal(result.ok, false)
  assert.match(issuesOf(result), /page-catalog\.mjs 顺序不一致: alpha-one 期望第 1 位（10 排序），实际第 2 位/)
  assert.match(issuesOf(result), /baseline\.json 顺序不一致: alpha-one 期望第 1 位（10 排序），实际第 2 位/)
})

test('标签 / order 不一致：分别点名', async () => {
  const catalog = CATALOG.map((page) =>
    page.key === 'beta-one' ? { ...page, label: '乙一改', declaredOrder: 16 } : page,
  )
  const root = fixture({ catalog })
  const result = await checkPages({ root })
  assert.equal(result.ok, false)
  assert.match(
    issuesOf(result),
    /page-catalog\.mjs 标签不一致: beta-one（清单 "乙一" \/ page-catalog\.mjs "乙一改"；来源 modules\/beta\/module\.json）/,
  )
  assert.match(
    issuesOf(result),
    /page-catalog\.mjs order 不一致: beta-one（清单 15 \/ page-catalog\.mjs 16；来源 modules\/beta\/module\.json）/,
  )
})

test('source 行号过期不报：只看 key/label/order', async () => {
  const catalog = CATALOG.map((page) => ({ ...page, source: 'modules/alpha/module.json:9999' }))
  const root = fixture({ catalog })
  const result = await checkPages({ root })
  assert.equal(result.ok, true, issuesOf(result))
})

test('CLI：绿 exit 0；红 exit 1 且 stderr 给出文件清单与命令', () => {
  const green = fixture()
  const okRun = spawnSync(process.execPath, [SCRIPT, '--root', green], { encoding: 'utf8' })
  assert.equal(okRun.status, 0, okRun.stderr)
  assert.match(okRun.stdout, /pages:check ok: 3 页/)

  const red = fixture({
    catalog: CATALOG.filter((page) => page.key !== 'alpha-two'),
    baseline: BASELINE.filter((page) => page.key !== 'alpha-two'),
  })
  const badRun = spawnSync(process.execPath, [SCRIPT, '--root', red], { encoding: 'utf8' })
  assert.equal(badRun.status, 1)
  assert.match(badRun.stderr, /pages:check FAILED: 2 处不一致/)
  assert.match(badRun.stderr, /要改的文件：/)
  assert.match(badRun.stderr, /K13_UPDATE_BASELINE=1 pnpm exec playwright test/)
})
