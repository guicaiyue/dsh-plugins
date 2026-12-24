#!/usr/bin/env node
// pages:check —— 静态比对「模块清单的页面」与 K13 的页面目录 / 基线（纯 Node，不启动 DSH）。
//
// 真源：`modules/*/module.json` 的 `pages[]`（key / label / order）。
// 消费方（两处都要跟着改，但只由真源推导，不猜选择器）：
//   - `packages/dsh-harness/tests/pages/page-catalog.mjs` 的 `PAGE_CATALOG`（key / label / declaredOrder / selector）
//   - `packages/dsh-harness/tests/pages/baseline.json` 的 `cockpit.pages`（K13 实测录制，不自动写）
//
// 判据：key / label / order 三者。**不看 `source` 行号**（插一行注释不算页面漂移）。
// 退出码：0 = 一致；1 = 有缺失 / 多余 / 顺序 / 标签 / order 不一致；2 = 用法错误。
//
// 用法：
//   node tools/harness-manifest/pages-check.mjs [--root <dir>] [--json]
//
// 它替代的是「等 1–2 分钟的 K13 才看到多出一个 Settings」：加页后 0.2s 就能点名要改哪些文件。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const CATALOG_REL = 'packages/dsh-harness/tests/pages/page-catalog.mjs'
export const BASELINE_REL = 'packages/dsh-harness/tests/pages/baseline.json'

/** 与 `modules/shell` 的 `comparePages` 同口径：order 升序，同 order 按 key（纯 ASCII）。 */
export function comparePages(a, b) {
  return a.order - b.order || a.key.localeCompare(b.key)
}

function readModulePages(root) {
  const issues = []
  const pages = []
  const modulesDir = path.join(root, 'modules')
  if (!fs.existsSync(modulesDir)) {
    return { pages, issues: ['找不到 modules/ 目录'] }
  }
  const dirs = fs
    .readdirSync(modulesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
  for (const dir of dirs) {
    const rel = `modules/${dir}/module.json`
    const file = path.join(root, rel)
    if (!fs.existsSync(file)) continue
    let manifest
    try {
      manifest = JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch (error) {
      issues.push(`${rel}: 不是合法 JSON（${error instanceof Error ? error.message : String(error)}）`)
      continue
    }
    for (const page of Array.isArray(manifest.pages) ? manifest.pages : []) {
      if (!page || typeof page.key !== 'string') continue
      pages.push({
        key: page.key,
        label: typeof page.label === 'string' ? page.label : '',
        order: typeof page.order === 'number' ? page.order : 0,
        moduleId: dir,
        manifest: rel,
      })
    }
  }
  return { pages, issues }
}

async function readCatalog(root) {
  const file = path.join(root, CATALOG_REL)
  if (!fs.existsSync(file)) return { pages: null, issues: [`${CATALOG_REL}: 文件不存在`] }
  let mod
  try {
    // 加 mtime 查询串：同一进程里多次检查不同夹具时不吃 ESM 缓存。
    mod = await import(`${pathToFileURL(file).href}?v=${fs.statSync(file).mtimeMs}`)
  } catch (error) {
    return { pages: null, issues: [`${CATALOG_REL}: 加载失败（${error instanceof Error ? error.message : String(error)}）`] }
  }
  if (!Array.isArray(mod.PAGE_CATALOG)) {
    return { pages: null, issues: [`${CATALOG_REL}: 没有导出 PAGE_CATALOG 数组`] }
  }
  return {
    pages: mod.PAGE_CATALOG.map((page) => ({
      key: page.key,
      label: page.label,
      order: typeof page.declaredOrder === 'number' ? page.declaredOrder : 0,
    })),
    issues: [],
  }
}

function readBaseline(root) {
  const file = path.join(root, BASELINE_REL)
  if (!fs.existsSync(file)) return { pages: null, issues: [`${BASELINE_REL}: 文件不存在（K13 首次跑会生成）`] }
  let raw
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    return { pages: null, issues: [`${BASELINE_REL}: 不是合法 JSON（${error instanceof Error ? error.message : String(error)}）`] }
  }
  const pages = raw?.cockpit?.pages
  if (!Array.isArray(pages)) return { pages: null, issues: [`${BASELINE_REL}: 没有 cockpit.pages 数组`] }
  return {
    pages: pages.map((page) => ({
      key: page.key,
      label: page.label,
      order: typeof page.declaredOrder === 'number' ? page.declaredOrder : 0,
    })),
    issues: [],
  }
}

/**
 * 比较「期望页面」与某一消费方（目录或基线）。
 * @param {string} target 人读名字（page-catalog.mjs / baseline.json）
 * @param {string} targetRel 仓库相对路径
 */
function compareTarget(expected, actual, target, targetRel) {
  const issues = []
  const expectedByKey = new Map(expected.map((page) => [page.key, page]))
  const actualByKey = new Map(actual.map((page) => [page.key, page]))

  for (const page of expected) {
    if (!actualByKey.has(page.key)) {
      issues.push(
        `${target} 缺页: ${page.key}（${page.label}，order ${page.order}；来源 ${page.manifest}）→ 补进 ${targetRel}`,
      )
    }
  }
  for (const page of actual) {
    if (!expectedByKey.has(page.key)) {
      issues.push(
        `${target} 多出页面: ${page.key}（${page.label}，order ${page.order}）→ 清单里没有这个页面，删掉 ${targetRel} 里的条目或补 module.json`,
      )
    }
  }
  // 顺序：只对两边都有的 key 报，位置以期望顺序（manifest 排序）为准。
  for (let index = 0; index < expected.length; index += 1) {
    const page = expected[index]
    if (!actualByKey.has(page.key)) continue
    const actualIndex = actual.findIndex((candidate) => candidate.key === page.key)
    if (actualIndex !== index) {
      issues.push(
        `${target} 顺序不一致: ${page.key} 期望第 ${index + 1} 位（${page.order} 排序），实际第 ${actualIndex + 1} 位；来源 ${page.manifest}`,
      )
    }
  }
  for (const page of expected) {
    const found = actualByKey.get(page.key)
    if (!found) continue
    if (found.label !== page.label) {
      issues.push(
        `${target} 标签不一致: ${page.key}（清单 "${page.label}" / ${target} "${found.label}"；来源 ${page.manifest}）`,
      )
    }
    if (found.order !== page.order) {
      issues.push(
        `${target} order 不一致: ${page.key}（清单 ${page.order} / ${target} ${found.order}；来源 ${page.manifest}）`,
      )
    }
  }
  return issues
}

/** 要手改的文件与命令（给人照着做；不自动写 baseline）。 */
export function pendingFiles(expected, issues = []) {
  // 优先只列「本次差异涉及的模块」（从 issue 里的 `modules/<id>/module.json` 反查）；
  // 差异不落在某个模块上（例如 catalog 多出一页）时退回列出全部有页面的模块。
  const touched = new Set()
  for (const issue of issues) {
    for (const match of String(issue).matchAll(/modules\/([a-z0-9-]+)\/module\.json/g)) {
      touched.add(match[1])
    }
  }
  const moduleIds = [...(touched.size > 0 ? touched : new Set(expected.map((page) => page.moduleId)))].sort()
  return [
    ...moduleIds.map((id) => `modules/${id}/module.json（页面清单真源：key/label/order/component/export）`),
    ...moduleIds.map((id) => `modules/${id}/test/*.test.mjs（模块内页面 pin 测试：写死的页面数/元组）`),
    'modules/memory/test/pages-contract.test.mjs（跨模块页面顺序 pin，加页/改顺序必红）',
    `${CATALOG_REL}（key/label/declaredOrder/selector/source；selector 必须来自真实 DOM，不要猜）`,
    `${BASELINE_REL}（K13 实测录制，生成器/本检查都不自动写）`,
    'libs/kernel/src/locale.ts（page.<key>.title 文案表，可选）',
    'tools/contract-guard/identifiers.json（cockpit.page.* 对外契约，可选）',
    'tools/harness-manifest/check-isolated.mjs（静态选择器断言读 page-catalog，不用手改）',
  ]
}

export const PENDING_COMMANDS = [
  'node tools/harness-manifest/assemble-horon.mjs --repo <Horon clone>   # 干净 checkout 先准备 horon-src（K13 需要）',
  'cd packages/dsh-harness && K13_PORT=13187 K13_UPDATE_BASELINE=1 pnpm exec playwright test   # 真跑隔离 DSH 录 baseline',
  'pnpm -s nx run workspace-tools:pages   # 重跑本检查（0.2s）',
]

/**
 * 跑静态页面检查。
 * @returns {{ ok: boolean, expected: Array<object>, issues: string[], files: string[], commands: string[], count: number }}
 */
export async function checkPages({ root = DEFAULT_ROOT } = {}) {
  const issues = []
  const { pages: manifestPages, issues: manifestIssues } = readModulePages(root)
  issues.push(...manifestIssues)
  const expected = manifestPages.slice().sort(comparePages)
  const catalog = await readCatalog(root)
  const baseline = readBaseline(root)
  issues.push(...catalog.issues, ...baseline.issues)
  if (catalog.pages !== null) {
    issues.push(...compareTarget(expected, catalog.pages, 'page-catalog.mjs', CATALOG_REL))
  }
  if (baseline.pages !== null) {
    issues.push(...compareTarget(expected, baseline.pages, 'baseline.json', BASELINE_REL))
  }
  return {
    ok: issues.length === 0,
    expected,
    issues,
    files: pendingFiles(expected, issues),
    commands: PENDING_COMMANDS,
    count: expected.length,
  }
}

/** 人读输出（CLI 与生成器 callback 共用）。 */
export function formatReport(result) {
  const lines = []
  if (result.ok) {
    lines.push(
      `pages:check ok: ${result.count} 页与 page-catalog.mjs / baseline.json 一致（key / label / order；不看 source 行号）`,
    )
    return lines.join('\n')
  }
  lines.push(`pages:check FAILED: ${result.issues.length} 处不一致`)
  for (const issue of result.issues) lines.push(`  - ${issue}`)
  lines.push('要改的文件：')
  for (const file of result.files) lines.push(`  - ${file}`)
  lines.push('命令：')
  for (const command of result.commands) lines.push(`  ${command}`)
  return lines.join('\n')
}

async function main() {
  const argv = process.argv.slice(2)
  let root = DEFAULT_ROOT
  let json = false
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--json') json = true
    else if (arg === '--root') {
      const value = argv[index + 1]
      if (value === undefined) {
        console.error('pages-check: --root 需要一个目录参数')
        return 2
      }
      root = path.resolve(value)
      index += 1
    } else if (arg.startsWith('--root=')) {
      root = path.resolve(arg.slice('--root='.length))
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        '用法：node tools/harness-manifest/pages-check.mjs [--root <dir>] [--json]\n' +
          '  静态比对 modules/*/module.json 的 pages 与 K13 page-catalog.mjs / baseline.json（key/label/order）。',
      )
      return 0
    } else {
      console.error(`pages-check: 未知参数 ${arg}`)
      return 2
    }
  }
  const result = await checkPages({ root })
  if (json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  else if (result.ok) console.log(formatReport(result))
  else console.error(formatReport(result))
  return result.ok ? 0 : 1
}

const invokedDirectly =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) {
  // 不用顶层 await：生成器通过 next-steps.mjs 静态 import 本模块，而 Nx 用 require() 加载
  // 生成器工厂；ESM 图里有顶层 await 会直接报 "require() cannot be used on an ESM graph with
  // top-level await"。所以入口改成 then 回调。
  void main().then((code) => {
    process.exitCode = code
  })
}
