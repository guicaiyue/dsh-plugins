#!/usr/bin/env node
// tools/design/visual/targets.mjs —— 视觉检查目标（12 页）的唯一生成器 / 校验器
//
// 目标清单来自 `modules/*/module.json` 的 `pages[]`（经 tools/design/system/lib/design-data.mjs
// 的 loadPages() 只读复用），不是手写第二份页面表。模块加页/改标签/改 order 后跑：
//
//   node tools/design/visual/targets.mjs --write    # 重写 tools/design/visual/targets.json
//   node tools/design/visual/targets.mjs --check    # 只校验文件是否与 module.json 一致（不一致退出 1）
//   node tools/design/visual/targets.mjs --stdout   # 打印 JSON（不写文件）
//
// targets.json 也是「新入口漏登记」三处一致性比对的第三处（module.json / K13 page-catalog /
// visual/targets.json）。每条页面目标必须带 `key` + `module` + `label` + `order`，稳定选择器用
// `[data-harness-page="<moduleId>:<key>"]`（页面根标记，见 design-data.mjs 的 page.marker）。
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadPages } from '../system/lib/design-data.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
export const TARGETS_PATH = join(HERE, 'targets.json')
export const TARGETS_VERSION = 2
export const TARGET_PACKAGE = 'dsh-harness'
export const TARGET_ROUTE = '/'

const HELP = `用法：
  node tools/design/visual/targets.mjs [选项]

选项：
  --write     从 modules/*/module.json 生成并覆盖 tools/design/visual/targets.json
  --check     校验 targets.json 与 module.json 一致（缺页 / 多页 / 字段变更 → 退出码 1）
  --stdout    打印生成结果到 stdout（不写文件）
  --file <f>  配合 --check 指定要校验的 targets JSON（默认 tools/design/visual/targets.json）
  -h, --help  显示本帮助

字段（每条 target）：
  key       页面主键（module.json pages[].key）
  module    模块 id（modules/<id>/module.json 的 id）
  label     驾驶舱标签文案（pages[].label）
  order     驾驶舱排序（pages[].order）
  selector  页面根选择器 [data-harness-page="<module>:<key>"]
  marker    data-harness-page 的值 "<module>:<key>"
  route     DSH Web 是单页应用，统一占位 "/"
  package   装配包 dsh-harness
`

const NOTE =
  'DSH Web 是单页应用，12 个页面挂在 / 的驾驶舱标签里，route 只是占位；selector 是页面根标记 '
  + '[data-harness-page="<module>:<key>"]（等号右侧的值也保存在 marker 字段）。本文件由 '
  + 'modules/*/module.json 生成（node tools/design/visual/targets.mjs --write），不要手改。'

/** 从 page 列表（loadPages() 形状）生成 targets 清单。纯函数，便于测试缺页/多页。 */
export function buildTargetManifestFromPages(pages) {
  const targets = []
  const byModule = {}
  const seen = new Set()
  for (const page of pages) {
    const moduleId = page.moduleId ?? page.module
    if (typeof moduleId !== 'string' || moduleId === '') {
      throw new Error(`页面缺少 moduleId：${JSON.stringify(page)}`)
    }
    if (typeof page.key !== 'string' || page.key === '') {
      throw new Error(`页面缺少 key：${JSON.stringify(page)}`)
    }
    if (seen.has(page.key)) {
      throw new Error(`页面 key 重复：${page.key}（module.json 里每个 page.key 必须唯一）`)
    }
    seen.add(page.key)
    const marker = `${moduleId}:${page.key}`
    const order = typeof page.order === 'number' && Number.isFinite(page.order) ? page.order : 0
    targets.push({
      key: page.key,
      module: moduleId,
      label: typeof page.label === 'string' && page.label !== '' ? page.label : page.key,
      order,
      selector: `[data-harness-page="${marker}"]`,
      marker,
      route: TARGET_ROUTE,
      package: TARGET_PACKAGE,
    })
    byModule[moduleId] = (byModule[moduleId] ?? 0) + 1
  }
  targets.sort((a, b) => a.order - b.order || a.key.localeCompare(b.key))
  return {
    version: TARGETS_VERSION,
    generatedBy: 'node tools/design/visual/targets.mjs --write',
    source: 'modules/*/module.json（tools/design/system/lib/design-data.mjs loadPages）',
    note: NOTE,
    coverage: {
      pages: targets.length,
      modules: Object.keys(byModule).sort().length,
      byModule: Object.fromEntries(Object.entries(byModule).sort(([a], [b]) => a.localeCompare(b))),
    },
    targets,
  }
}

/** 现算当前 module.json 的 targets 清单。 */
export function buildTargetManifest() {
  return buildTargetManifestFromPages(loadPages())
}

/**
 * 读并规范化一个 targets JSON 文件（兼容旧格式）。
 * - 页面目标（有 `key`）：必须有 module / label / order（缺字段直接报错——三处一致性检查靠它们）；
 *   selector 缺省用 `[data-harness-page="<module>:<key>"]`。
 * - 旧路由目标（没有 `key`）：只要求 route（保留 `--routes <json>` / 逗号路由的既有用法）。
 */
export function parseTargetsDocument(document, label = 'targets') {
  const rawList = Array.isArray(document) ? document : document?.targets
  if (!Array.isArray(rawList)) {
    throw new Error(`${label}：缺少 targets 数组（期望 { targets: [...] } 或 [...]）`)
  }
  if (rawList.length === 0) {
    throw new Error(`${label}：targets 为空`)
  }
  const seenKeys = new Set()
  const targets = rawList.map((raw, index) => {
    const where = `${label} targets[${index}]`
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error(`${where} 不是对象`)
    }
    if (raw.key !== undefined) {
      if (typeof raw.key !== 'string' || raw.key === '') throw new Error(`${where}：key 必须是非空字符串`)
      if (typeof raw.module !== 'string' || raw.module === '') {
        throw new Error(`${where}（key=${raw.key}）：缺少 module 字段（入口一致性检查需要 module）`)
      }
      if (typeof raw.label !== 'string' || raw.label === '') {
        throw new Error(`${where}（key=${raw.key}）：缺少 label 字段`)
      }
      if (typeof raw.order !== 'number' || !Number.isFinite(raw.order)) {
        throw new Error(`${where}（key=${raw.key}）：缺少数字 order 字段`)
      }
      if (seenKeys.has(raw.key)) throw new Error(`${where}：页面 key 重复 ${raw.key}`)
      seenKeys.add(raw.key)
      const marker = typeof raw.marker === 'string' && raw.marker !== '' ? raw.marker : `${raw.module}:${raw.key}`
      const selector =
        typeof raw.selector === 'string' && raw.selector !== ''
          ? raw.selector
          : `[data-harness-page="${marker}"]`
      return {
        key: raw.key,
        module: raw.module,
        label: raw.label,
        order: raw.order,
        selector,
        marker,
        route: typeof raw.route === 'string' && raw.route !== '' ? raw.route : TARGET_ROUTE,
        package: typeof raw.package === 'string' && raw.package !== '' ? raw.package : TARGET_PACKAGE,
        ...(typeof raw.click === 'string' ? { click: raw.click } : {}),
        ...(typeof raw.waitFor === 'string' ? { waitFor: raw.waitFor } : {}),
      }
    }
    if (typeof raw.route !== 'string' || raw.route === '') {
      throw new Error(`${where}：旧路由目标缺少 route（页面目标请带 key/module/label/order）`)
    }
    return {
      key: null,
      module: typeof raw.module === 'string' ? raw.module : null,
      label: typeof raw.label === 'string' && raw.label !== '' ? raw.label : raw.route,
      order: typeof raw.order === 'number' ? raw.order : index,
      selector: typeof raw.waitFor === 'string' ? raw.waitFor : null,
      marker: null,
      route: raw.route,
      package: typeof raw.package === 'string' && raw.package !== '' ? raw.package : TARGET_PACKAGE,
      legacyRoute: true,
      ...(typeof raw.click === 'string' ? { click: raw.click } : {}),
      ...(typeof raw.waitFor === 'string' ? { waitFor: raw.waitFor } : {}),
    }
  })
  return { version: document?.version ?? 1, targets }
}

export function readTargetsFile(file = TARGETS_PATH) {
  if (!existsSync(file)) {
    throw new Error(`找不到 targets 文件：${file}（先跑 node tools/design/visual/targets.mjs --write）`)
  }
  const document = JSON.parse(readFileSync(file, 'utf8'))
  return parseTargetsDocument(document, relative(process.cwd(), file) || file)
}

/**
 * 对比 module.json 现算清单与文件（或另一份清单）。
 * 页面目标按 key 比对：missing（module.json 有、文件没有）、extra（文件多出）、changed（同 key 字段不同）。
 */
export function compareTargets(expectedManifest, actualTargets) {
  const expected = expectedManifest.targets
  const actual = actualTargets.filter((target) => typeof target.key === 'string')
  const expectedByKey = new Map(expected.map((target) => [target.key, target]))
  const actualByKey = new Map(actual.map((target) => [target.key, target]))
  const missing = expected.filter((target) => !actualByKey.has(target.key)).map((target) => target.key)
  const extra = actual.filter((target) => !expectedByKey.has(target.key)).map((target) => target.key)
  const changed = []
  const fields = ['module', 'label', 'order', 'selector', 'marker', 'route']
  for (const target of expected) {
    const other = actualByKey.get(target.key)
    if (other === undefined) continue
    const diff = {}
    for (const field of fields) {
      if (target[field] !== other[field]) diff[field] = { expected: target[field], actual: other[field] }
    }
    if (Object.keys(diff).length > 0) changed.push({ key: target.key, diff })
  }
  return {
    ok: missing.length === 0 && extra.length === 0 && changed.length === 0,
    expectedCount: expected.length,
    actualCount: actual.length,
    missing,
    extra,
    changed,
  }
}

function formatReport(result) {
  if (result.ok) {
    return `targets 与 module.json 一致：${result.expectedCount} 页（${result.actualCount} 条页面目标）`
  }
  const lines = [`targets 与 module.json 不一致（期望 ${result.expectedCount} 页，文件里 ${result.actualCount} 条）：`]
  if (result.missing.length > 0) lines.push(`  缺页（module.json 有、targets 没有）：${result.missing.join(', ')}`)
  if (result.extra.length > 0) lines.push(`  多页（targets 有、module.json 没有）：${result.extra.join(', ')}`)
  for (const item of result.changed) {
    lines.push(`  字段变更 ${item.key}：${JSON.stringify(item.diff)}`)
  }
  lines.push('修复：node tools/design/visual/targets.mjs --write')
  return lines.join('\n')
}

function main(argv) {
  let write = false
  let check = false
  let stdout = false
  let file = TARGETS_PATH
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') {
      process.stdout.write(HELP)
      return 0
    }
    if (arg === '--write') {
      write = true
      continue
    }
    if (arg === '--check') {
      check = true
      continue
    }
    if (arg === '--stdout') {
      stdout = true
      continue
    }
    if (arg === '--file') {
      const value = argv[++i]
      if (value === undefined) throw new Error('缺少参数值：--file')
      file = resolve(process.cwd(), value)
      continue
    }
    throw new Error(`未知参数：${arg}（--help 看用法）`)
  }
  if (!write && !check && !stdout) {
    process.stdout.write(HELP)
    return 0
  }
  const manifest = buildTargetManifest()
  if (write) {
    writeFileSync(TARGETS_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
    console.log(
      `已写入 ${relative(process.cwd(), TARGETS_PATH)}：${manifest.coverage.pages} 页 / ${manifest.coverage.modules} 模块`
        + `（${JSON.stringify(manifest.coverage.byModule)}）`,
    )
  }
  if (stdout) {
    process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`)
  }
  if (check) {
    const actual = readTargetsFile(file)
    const result = compareTargets(manifest, actual.targets)
    console.log(formatReport(result))
    return result.ok ? 0 : 1
  }
  return 0
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  try {
    process.exitCode = main(process.argv.slice(2))
  } catch (error) {
    console.error(`targets 失败：${error?.message ?? error}`)
    process.exitCode = 1
  }
}
