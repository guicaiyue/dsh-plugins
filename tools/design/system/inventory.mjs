#!/usr/bin/env node
/**
 * 阶段 0 · 页面盘点（静态）
 *
 *   node tools/design/system/inventory.mjs
 *   node tools/design/system/inventory.mjs --out-json docs/plan/design-system/inventory.json --out-md docs/plan/design-system/INVENTORY.md
 *   node tools/design/system/inventory.mjs --stdout    # 机器 JSON 打到 stdout（不写文件，供 usage 生成器/其他脚本读取）
 *
 * 做什么：
 *   1. 从 `modules/<id>/module.json` 的 `pages[]` 生成页面清单（驾驶舱标签栏的唯一真源）；
 *   2. 对每页的浏览器入口做相对 import 递归，得到该页实际加载的浏览器文件集；
 *   3. 静态扫描这些文件（以及不属于任何页面的 `src/client/**` 文件）：
 *      `data-harness-page` 根标记、`.dsh-ds`、插槽、浮层、非 React DOM、SVG、iframe、
 *      加载/失败态、样式注入、`data-dsh-*`、localStorage 键、`--dsw-*` 宿主 token 引用；
 *   4. 与 K13 页面目录（`packages/dsh-harness/tests/pages/page-catalog.mjs`）交叉核对 key/顺序；
 *   5. 输出 `docs/plan/design-system/inventory.json` 与 `INVENTORY.md`（确定性输出，不写时间戳）。
 *
 * 这是文本级静态盘点，不是运行时验证；弱信号（Modal/Popover 等组件名与状态变量名）以
 * 「需人工」标注，阶段 4 的 12 页逐页核对以运行时结果为最终依据。
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { REPO_ROOT, expectedDesign, loadDesignSource, loadModuleManifests, loadPages } from './lib/design-data.mjs'

export const DEFAULT_JSON = path.join(REPO_ROOT, 'docs/plan/design-system/inventory.json')
export const DEFAULT_MD = path.join(REPO_ROOT, 'docs/plan/design-system/INVENTORY.md')
/** 设计系统页「规范与检查」读取的生成物（页面使用情况与待迁移项）。 */
export const DEFAULT_USAGE = path.join(REPO_ROOT, 'modules/shell/src/client/generated/usage.ts')
/** 设计系统页「组件」与「规范与检查」读取的生成物（契约 + 规范摘要 + 三套设计 token）。 */
export const DEFAULT_CATALOG = path.join(REPO_ROOT, 'modules/shell/src/client/generated/catalog.ts')
export const CHECK_COMMAND = 'node tools/design/system/inventory.mjs --check'
export const WRITE_COMMAND =
  'node tools/design/system/inventory.mjs --write-usage modules/shell/src/client/generated/usage.ts --write-catalog modules/shell/src/client/generated/catalog.ts'
export const K13_CATALOG_FILE = 'packages/dsh-harness/tests/pages/page-catalog.mjs'

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs'])
const CLIENT_EXTENSIONS = new Set([...SOURCE_EXTENSIONS, '.css'])

function toPosix(file) {
  return file.split(path.sep).join('/')
}

function relRepo(abs) {
  return toPosix(path.relative(REPO_ROOT, abs))
}

function lineLocator(text) {
  const starts = [0]
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) starts.push(i + 1)
  }
  return (index) => {
    let low = 0
    let high = starts.length - 1
    while (low < high) {
      const mid = Math.ceil((low + high) / 2)
      if (starts[mid] <= index) low = mid
      else high = mid - 1
    }
    return low + 1
  }
}

function snippetAt(text, lineNumber) {
  const lines = text.split('\n')
  const raw = lines[lineNumber - 1] ?? ''
  return raw.trim().slice(0, 160)
}

function isCommentLine(snippet) {
  return snippet.startsWith('*') || snippet.startsWith('//') || snippet.startsWith('/*') || snippet.startsWith('{/*')
}

/** 逐行扫一个正则；`build(match, line, snippet)` 返回记录（或 null 跳过）。 */
function scan(text, regex, build) {
  const out = []
  const locate = lineLocator(text)
  regex.lastIndex = 0
  let match
  while ((match = regex.exec(text)) !== null) {
    const line = locate(match.index)
    const snippet = snippetAt(text, line)
    if (!isCommentLine(snippet)) {
      const record = build(match, line, snippet)
      if (record !== null && record !== undefined) out.push(record)
    }
    if (match.index === regex.lastIndex) regex.lastIndex++
  }
  return out
}

const IMPORT_FROM = /^(?:import|export)\b[^'"]*?from\s*['"]([^'"]+)['"]/gm
const IMPORT_SIDE_EFFECT = /^import\s*['"]([^'"]+)['"]/gm
const IMPORT_DYNAMIC = /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g

/** 抽 import 说明符（去重、保持出现顺序）。 */
export function extractImportSpecifiers(text) {
  const specs = new Set()
  for (const regex of [IMPORT_FROM, IMPORT_SIDE_EFFECT, IMPORT_DYNAMIC]) {
    regex.lastIndex = 0
    let match
    while ((match = regex.exec(text)) !== null) specs.add(match[1])
  }
  return [...specs]
}

function tryResolve(base) {
  const candidates = [base]
  // TS 源码里的 ESM 写法把相对 import 写成 `./page.js`，真实文件是 `page.ts`/`page.tsx`。
  const jsLike = base.match(/^(.*)\.(?:js|jsx|mjs)$/)
  if (jsLike !== null) {
    for (const extension of SOURCE_EXTENSIONS) candidates.push(`${jsLike[1]}${extension}`)
  }
  for (const extension of SOURCE_EXTENSIONS) candidates.push(`${base}${extension}`)
  for (const extension of SOURCE_EXTENSIONS) candidates.push(path.join(base, `index${extension}`))
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate
  }
  return null
}

/** 相对 import → 模块内真实文件（绝对路径）；解析不了返回 null。 */
function resolveRelative(fromAbs, specifier) {
  if (!specifier.startsWith('.')) return null
  return tryResolve(path.resolve(path.dirname(fromAbs), specifier))
}

/**
 * 从入口递归相对 import。`rootAbs` 限制在模块目录内（不追进别的包）。
 * 返回 { files: 绝对路径[]（排序）, bareImportsByFile: Map<abs, string[]> }。
 */
export function collectBrowserFiles(entryAbs, rootAbs) {
  const seen = new Set()
  const bare = new Set()
  const bareImportsByFile = new Map()
  const queue = [entryAbs]
  while (queue.length > 0) {
    const file = queue.shift()
    if (seen.has(file)) continue
    seen.add(file)
    let text
    try {
      text = fs.readFileSync(file, 'utf8')
    } catch {
      continue
    }
    const fileBare = new Set()
    for (const specifier of extractImportSpecifiers(text)) {
      if (!specifier.startsWith('.')) {
        bare.add(specifier)
        fileBare.add(specifier)
        continue
      }
      const target = resolveRelative(file, specifier)
      if (target === null) continue
      const relativeToRoot = path.relative(rootAbs, target)
      if (relativeToRoot.startsWith('..') || path.isAbsolute(relativeToRoot)) continue
      if (!SOURCE_EXTENSIONS.has(path.extname(target))) continue
      queue.push(target)
    }
    bareImportsByFile.set(file, [...fileBare].sort())
  }
  return { files: [...seen].sort(), bareImports: [...bare].sort(), bareImportsByFile }
}

function walkFiles(dir) {
  const out = []
  if (!fs.existsSync(dir)) return out
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of entries) {
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walkFiles(abs))
    else if (entry.isFile() && CLIENT_EXTENSIONS.has(path.extname(entry.name))) out.push(abs)
  }
  return out
}

const DOTTED_SLOT = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/
const STATE_NAME = /(loading|error|fail|pending|empty|missing|offline|unavailable|busy|saving|saved|ready|idle|refreshing|updating|installing)/i

/** 一个源文件的信号集合（按组）。 */
export function scanFile(text) {
  const dedupe = (records, key) => {
    const map = new Map()
    for (const record of records) if (!map.has(record[key])) map.set(record[key], record)
    return [...map.values()]
  }

  const signals = {
    pageMarkers: scan(text, /data-harness-page['"]?\s*[:=]\s*["']([^"']+)["']/g, (m, line, snippet) => ({
      line,
      value: m[1],
      snippet,
    })),
    dsScope: scan(text, /\bdsh-ds\b/g, (_m, line) => ({ line })),
    slots: [
      ...scan(text, /\bslots\.inject\s*\(\s*(?:['"]([^'"]+)['"]|([A-Za-z_$][\w$]*))/g, (m, line, snippet) => ({
        line,
        signal: 'slots.inject',
        value: m[1] ?? `<${m[2]}>`,
        snippet,
      })),
      ...scan(text, /\bslots\.register\s*\(/g, (_m, line, snippet) => ({ line, signal: 'slots.register', snippet })),
      ...scan(text, /\brenderSlot\s*\(/g, (_m, line, snippet) => ({ line, signal: 'renderSlot', snippet })),
    ].sort((a, b) => a.line - b.line),
    slotNames: scan(text, /(?:name|slot)\s*:\s*['"]([^'"]+)['"]/g, (m, line, snippet) => {
      if (!DOTTED_SLOT.test(m[1]) && m[1] !== 'main') return null
      return { line, value: m[1], snippet }
    }),
    overlays: [
      ...scan(text, /role\s*=\s*["'](?:dialog|alertdialog)["']/g, (_m, line, snippet) => ({
        line,
        signal: 'role=dialog',
        strength: 'strong',
        snippet,
      })),
      ...scan(text, /\baria-modal\s*=/g, (_m, line, snippet) => ({ line, signal: 'aria-modal', strength: 'strong', snippet })),
      ...scan(text, /<dialog\b/g, (_m, line, snippet) => ({ line, signal: '<dialog>', strength: 'strong', snippet })),
      ...scan(text, /\.showModal\s*\(/g, (_m, line, snippet) => ({ line, signal: 'dialog.showModal()', strength: 'strong', snippet })),
      ...scan(text, /\bcreatePortal\s*\(/g, (_m, line, snippet) => ({ line, signal: 'createPortal', strength: 'medium', snippet })),
      ...scan(text, /\b([A-Z][A-Za-z0-9]*(?:Dialogs?|Modals?|Popovers?|Popups?|Drawers?|Overlays?|Tooltips?|Menus?))\b/g, (m, line, snippet) => ({
        line,
        signal: 'component-name',
        value: m[1],
        strength: 'weak',
        snippet,
      })),
      ...scan(text, /\b(?:Modal|Dialog|Popover|Popup|Drawer|Overlay|Tooltip)\b/g, (m, line, snippet) => ({
        line,
        signal: 'identifier',
        value: m[0],
        strength: 'weak',
        snippet,
      })),
    ].sort((a, b) => a.line - b.line || a.signal.localeCompare(b.signal)),
    nonReactDom: [
      ...scan(text, /\.createElement\s*\(\s*['"]([^'"]+)['"]/g, (m, line, snippet) => ({
        line,
        signal: 'createElement',
        value: m[1],
        snippet,
      })),
      ...scan(text, /\.appendChild\s*\(/g, (_m, line, snippet) => ({ line, signal: 'appendChild', snippet })),
      ...scan(text, /\.insertBefore\s*\(/g, (_m, line, snippet) => ({ line, signal: 'insertBefore', snippet })),
      ...scan(text, /\.removeChild\s*\(/g, (_m, line, snippet) => ({ line, signal: 'removeChild', snippet })),
      ...scan(text, /dangerouslySetInnerHTML/g, (_m, line, snippet) => ({ line, signal: 'dangerouslySetInnerHTML', snippet })),
      ...scan(text, /\.innerHTML\s*=/g, (_m, line, snippet) => ({ line, signal: 'innerHTML', snippet })),
      ...scan(text, /\.querySelector(?:All)?\s*\(/g, (m, line, snippet) => ({ line, signal: m[0].includes('All') ? 'querySelectorAll' : 'querySelector', snippet })),
      ...scan(text, /\bcreateRoot\s*\(/g, (_m, line, snippet) => ({ line, signal: 'createRoot', snippet })),
    ].sort((a, b) => a.line - b.line || a.signal.localeCompare(b.signal)),
    svg: [
      ...scan(text, /<svg\b/g, (_m, line, snippet) => ({ line, signal: '<svg>', snippet })),
      ...scan(text, /createElementNS\s*\(/g, (_m, line, snippet) => ({ line, signal: 'createElementNS', snippet })),
      ...scan(text, /viewBox\s*=/g, (_m, line, snippet) => ({ line, signal: 'viewBox', snippet })),
      ...scan(text, /([\w./-]+\.svg)\b/g, (m, line, snippet) => ({ line, signal: 'svg-asset', value: m[1], snippet })),
    ].sort((a, b) => a.line - b.line || a.signal.localeCompare(b.signal)),
    iframe: [
      ...scan(text, /<iframe\b/g, (_m, line, snippet) => ({ line, signal: '<iframe>', snippet })),
      ...scan(text, /\bsandbox\s*=/g, (_m, line, snippet) => ({ line, signal: 'sandbox', snippet })),
      ...scan(text, /\bsrcdoc\s*=/g, (_m, line, snippet) => ({ line, signal: 'srcdoc', snippet })),
      ...scan(text, /allow-same-origin/g, (_m, line, snippet) => ({ line, signal: 'allow-same-origin', snippet })),
    ].sort((a, b) => a.line - b.line || a.signal.localeCompare(b.signal)),
    states: [
      ...scan(text, /role\s*=\s*["'](alert|status)["']/g, (m, line, snippet) => ({
        line,
        signal: `role=${m[1]}`,
        strength: 'strong',
        snippet,
      })),
      ...scan(text, /\baria-busy\s*=/g, (_m, line, snippet) => ({ line, signal: 'aria-busy', strength: 'strong', snippet })),
      ...scan(text, /\baria-live\s*=/g, (_m, line, snippet) => ({ line, signal: 'aria-live', strength: 'strong', snippet })),
      ...scan(text, /\b(?:const|let)\s+\[\s*([A-Za-z_$][\w$]*)\s*,[^\]]*\]\s*=\s*(?:React\.)?use(?:State|Reducer)\b/g, (m, line, snippet) => {
        if (!STATE_NAME.test(m[1])) return null
        return { line, signal: 'useState', value: m[1], strength: 'strong', snippet }
      }),
      ...scan(text, /(?:className|class)\s*=\s*["'`]([^"'`]*(?:empty|error|loading|failed|offline|unavailable|missing|pending|fail)[^"'`]*)["'`]/gi, (m, line, snippet) => ({
        line,
        signal: 'className',
        value: m[1].trim().slice(0, 120),
        strength: 'weak',
        snippet,
      })),
    ].sort((a, b) => a.line - b.line || a.signal.localeCompare(b.signal)),
    styleInjection: [
      ...scan(text, /\.createElement\s*\(\s*['"]style['"]\s*\)/g, (_m, line, snippet) => ({ line, signal: "createElement('style')", snippet })),
      ...scan(text, /\.setAttribute\s*\(\s*['"](data-dsh-[a-z0-9-]+)['"]/g, (m, line, snippet) => ({
        line,
        signal: 'setAttribute(data-dsh-*)',
        value: m[1],
        snippet,
      })),
      ...scan(text, /\.setAttribute\s*\(\s*['"]data-plugin['"]\s*,\s*['"]([^'"]+)['"]/g, (m, line, snippet) => ({
        line,
        signal: 'setAttribute(data-plugin)',
        value: m[1],
        snippet,
      })),
      ...scan(text, /\.setAttribute\s*\(\s*['"]data-plugin['"]\s*,\s*([A-Z_][A-Z0-9_]*)/g, (m, line, snippet) => ({
        line,
        signal: 'setAttribute(data-plugin const)',
        value: `<${m[1]}>`,
        snippet,
      })),
      ...scan(text, /STYLE_PLUGIN_VALUE\s*=\s*['"]([^'"]+)['"]/g, (m, line, snippet) => ({
        line,
        signal: 'const STYLE_PLUGIN_VALUE',
        value: m[1],
        snippet,
      })),
      ...scan(text, /\bSTYLE_PLUGIN\s*=\s*['"]([^'"]+)['"]/g, (m, line, snippet) => ({
        line,
        signal: 'const STYLE_PLUGIN',
        value: m[1],
        snippet,
      })),
      ...scan(text, /\bSTYLE_TAG\s*=\s*['"]([^'"]+)['"]/g, (m, line, snippet) => ({
        line,
        signal: 'const STYLE_TAG',
        value: m[1],
        snippet,
      })),
      ...scan(text, /<style\b/g, (_m, line, snippet) => ({ line, signal: '<style>', snippet })),
      ...scan(text, /adoptedStyleSheets/g, (_m, line, snippet) => ({ line, signal: 'adoptedStyleSheets', snippet })),
      ...scan(text, /new\s+CSSStyleSheet/g, (_m, line, snippet) => ({ line, signal: 'new CSSStyleSheet', snippet })),
    ].sort((a, b) => a.line - b.line || a.signal.localeCompare(b.signal)),
    dataAttrs: dedupe(
      scan(text, /\bdata-dsh-[a-z0-9-]+/g, (m, line) => ({ line, value: m[0] })),
      'value',
    ),
    storageKeys: dedupe(
      scan(text, /localStorage\.(?:getItem|setItem|removeItem)\s*\(\s*['"]([^'"]+)['"]/g, (m, line) => ({ line, value: m[1] })),
      'value',
    ),
    hostTokens: dedupe(
      scan(text, /--dsw-[a-z0-9-]+/g, (m, line) => ({ line, value: m[0] })),
      'value',
    ),
  }
  return signals
}

/** 按组统计一个文件集合的信号数量（不重复计）。 */
function summarizeSignals(files, fileList) {
  const summary = {
    pageMarkers: 0,
    dsScope: 0,
    slotCalls: 0,
    slotNames: 0,
    overlaysStrong: 0,
    overlaysMedium: 0,
    overlaysWeak: 0,
    nonReactDom: 0,
    svg: 0,
    iframe: 0,
    statesStrong: 0,
    statesWeak: 0,
    styleInjection: 0,
    dataAttrs: new Set(),
    storageKeys: new Set(),
    hostTokens: new Set(),
    externalImports: new Set(),
  }
  const bySignal = { overlays: {}, nonReactDom: {}, svg: {}, iframe: {}, states: {}, styleInjection: {} }
  for (const rel of fileList) {
    const signals = files[rel]?.signals
    if (signals === undefined) continue
    summary.pageMarkers += signals.pageMarkers.length
    summary.dsScope += signals.dsScope.length
    summary.slotCalls += signals.slots.length
    summary.slotNames += signals.slotNames.length
    for (const item of signals.overlays) {
      if (item.strength === 'strong') summary.overlaysStrong++
      else if (item.strength === 'medium') summary.overlaysMedium++
      else {
        summary.overlaysWeak++
        const key = item.value ? `${item.signal}:${item.value}` : item.signal
        bySignal.overlays[key] = (bySignal.overlays[key] ?? 0) + 1
      }
    }
    for (const item of signals.nonReactDom) {
      summary.nonReactDom++
      bySignal.nonReactDom[item.signal] = (bySignal.nonReactDom[item.signal] ?? 0) + 1
    }
    for (const item of signals.svg) {
      summary.svg++
      bySignal.svg[item.signal] = (bySignal.svg[item.signal] ?? 0) + 1
    }
    for (const item of signals.iframe) {
      summary.iframe++
      bySignal.iframe[item.signal] = (bySignal.iframe[item.signal] ?? 0) + 1
    }
    for (const item of signals.states) {
      if (item.strength === 'strong') summary.statesStrong++
      else summary.statesWeak++
      const key = item.value ? `${item.signal}:${item.value}` : item.signal
      bySignal.states[key] = (bySignal.states[key] ?? 0) + 1
    }
    for (const item of signals.styleInjection) {
      summary.styleInjection++
      bySignal.styleInjection[item.signal] = (bySignal.styleInjection[item.signal] ?? 0) + 1
    }
    for (const item of signals.dataAttrs) summary.dataAttrs.add(item.value)
    for (const item of signals.storageKeys) summary.storageKeys.add(item.value)
    for (const item of signals.hostTokens) summary.hostTokens.add(item.value)
    for (const specifier of files[rel]?.externalImports ?? []) summary.externalImports.add(specifier)
  }
  return {
    summary: {
      ...summary,
      dataAttrs: [...summary.dataAttrs].sort(),
      storageKeys: [...summary.storageKeys].sort(),
      hostTokens: [...summary.hostTokens].sort(),
      externalImports: [...summary.externalImports].sort(),
    },
    bySignal,
  }
}

function formatCounts(counts) {
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([signal, count]) => `${signal}×${count}`)
    .join('、')
}

/** 按行locate 生成 `file:line` 例子列表（最多 max 条）。 */
function examples(files, fileList, picker, max = 6) {
  const out = []
  for (const rel of fileList) {
    const signals = files[rel]?.signals
    if (signals === undefined) continue
    for (const item of picker(signals)) {
      out.push({ file: rel, ...item })
      if (out.length >= max) return out
    }
  }
  return out
}

function exampleText(item, withValue = true) {
  const value = withValue && item.value !== undefined ? ` ${JSON.stringify(item.value)}` : ''
  return `\`${item.file}:${item.line}\`${value}`
}

/** 读 K13 页面目录并对比（纯静态）。 */
async function crossCheckK13(pages) {
  let catalog = null
  let entry = null
  try {
    const module = await import(pathToFileURL(path.join(REPO_ROOT, K13_CATALOG_FILE)).href)
    catalog = module.PAGE_CATALOG ?? null
    entry = module.COCKPIT_ENTRY ?? null
  } catch {
    catalog = null
    entry = null
  }
  if (catalog === null) {
    return { catalogFile: K13_CATALOG_FILE, available: false, keysMatch: null, orderMatch: null, rows: [] }
  }
  const catalogKeys = catalog.map((item) => item.key)
  const pageKeys = pages.map((page) => page.key)
  const rows = pages.map((page) => {
    const item = catalog.find((candidate) => candidate.key === page.key)
    return {
      key: page.key,
      label: page.label,
      order: page.order,
      k13Selector: item?.selector ?? null,
      k13Label: item?.label ?? null,
      k13DeclaredOrder: item?.declaredOrder ?? null,
      k13Source: item?.source ?? null,
      present: item !== undefined,
      labelMatch: item?.label === page.label,
      orderMatch: item?.declaredOrder === page.order,
    }
  })
  return {
    catalogFile: K13_CATALOG_FILE,
    available: true,
    keysMatch: JSON.stringify(catalogKeys) === JSON.stringify(pageKeys),
    orderMatch: rows.every((row) => row.present && row.labelMatch && row.orderMatch),
    onlyInModuleJson: pageKeys.filter((key) => !catalogKeys.includes(key)),
    onlyInK13: catalogKeys.filter((key) => !pageKeys.includes(key)),
    cockpitEntry: entry,
    rows,
  }
}

export async function buildInventory() {
  const manifests = loadModuleManifests()
  const pages = loadPages()
  const files = {}
  const pageEntries = []

  // 每页：入口 → 浏览器文件图
  const allPageFiles = new Set()
  for (const page of pages) {
    const moduleRoot = path.join(REPO_ROOT, 'modules', page.moduleId)
    const entryAbs = path.join(moduleRoot, page.component)
    if (!fs.existsSync(entryAbs)) {
      pageEntries.push({
        ...page,
        entry: relRepo(entryAbs),
        entryExists: false,
        browserFiles: [],
        browserFileCount: 0,
        markerFound: false,
        markerLocations: [],
        signalSummary: null,
        signalBreakdown: null,
      })
      continue
    }
    const graph = collectBrowserFiles(entryAbs, moduleRoot)
    for (const abs of graph.files) {
      const rel = relRepo(abs)
      allPageFiles.add(rel)
      if (files[rel] === undefined) {
        const text = fs.readFileSync(abs, 'utf8')
        files[rel] = {
          bytes: Buffer.byteLength(text, 'utf8'),
          externalImports: graph.bareImportsByFile.get(abs) ?? [],
          signals: scanFile(text),
        }
      }
    }
    const relFiles = graph.files.map(relRepo)
    const markerLocations = []
    for (const rel of relFiles) {
      for (const hit of files[rel]?.signals.pageMarkers ?? []) {
        if (hit.value === page.marker) markerLocations.push({ file: rel, line: hit.line })
      }
    }
    const { summary, bySignal } = summarizeSignals(files, relFiles)
    pageEntries.push({
      moduleId: page.moduleId,
      key: page.key,
      label: page.label,
      order: page.order,
      slot: page.slot,
      component: page.component,
      exportName: page.exportName,
      manifestPath: page.manifestPath,
      marker: page.marker,
      entry: relRepo(entryAbs),
      browserFiles: relFiles,
      browserFileCount: relFiles.length,
      markerFound: markerLocations.length > 0,
      markerLocations,
      signalSummary: summary,
      signalBreakdown: bySignal,
    })
  }

  // 非页面浏览器贡献：各模块 src/client 下不在任何页面图里的文件
  const nonPageContributions = []
  for (const manifest of manifests) {
    const moduleId = typeof manifest.id === 'string' ? manifest.id : manifest.dir
    const clientDir = path.join(REPO_ROOT, 'modules', moduleId, 'src/client')
    const allClient = walkFiles(clientDir).map(relRepo)
    const nonPage = allClient.filter((rel) => !allPageFiles.has(rel))
    for (const rel of nonPage) {
      if (files[rel] === undefined) {
        const text = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8')
        const specifiers = extractImportSpecifiers(text)
        files[rel] = {
          bytes: Buffer.byteLength(text, 'utf8'),
          externalImports: specifiers.filter((specifier) => !specifier.startsWith('.')).sort(),
          signals: scanFile(text),
        }
      }
    }
    if (nonPage.length === 0) continue
    const { summary, bySignal } = summarizeSignals(files, nonPage)
    nonPageContributions.push({
      moduleId,
      clientFileCount: allClient.length,
      nonPageFileCount: nonPage.length,
      files: nonPage,
      signalSummary: summary,
      signalBreakdown: bySignal,
    })
  }

  // 顶层 files 按路径排序（确定性）
  const sortedFiles = {}
  for (const rel of Object.keys(files).sort()) sortedFiles[rel] = files[rel]

  // 汇总
  const pagesWithRoot = pageEntries.filter((page) => page.markerFound).length
  const pagesWithDs = pageEntries.filter((page) => (page.signalSummary?.dsScope ?? 0) > 0).length
  const totals = {
    pages: pageEntries.length,
    pageBrowserFiles: allPageFiles.size,
    nonPageBrowserFiles: nonPageContributions.reduce((sum, item) => sum + item.nonPageFileCount, 0),
    pagesWithRootMarker: pagesWithRoot,
    pagesWithoutRootMarker: pageEntries.filter((page) => !page.markerFound).map((page) => page.key),
    pagesWithDsScopeClass: pagesWithDs,
    pagesWithoutDsScopeClass: pageEntries.filter((page) => (page.signalSummary?.dsScope ?? 0) === 0).map((page) => page.key),
    overlaysStrong: pageEntries.reduce((sum, page) => sum + (page.signalSummary?.overlaysStrong ?? 0), 0),
    overlaysWeak: pageEntries.reduce((sum, page) => sum + (page.signalSummary?.overlaysWeak ?? 0), 0),
    pagesWithOverlays: pageEntries.filter((page) => (page.signalSummary?.overlaysStrong ?? 0) + (page.signalSummary?.overlaysWeak ?? 0) > 0).map((page) => page.key),
    nonReactDom: pageEntries.reduce((sum, page) => sum + (page.signalSummary?.nonReactDom ?? 0), 0),
    pagesWithNonReactDom: pageEntries.filter((page) => (page.signalSummary?.nonReactDom ?? 0) > 0).map((page) => page.key),
    svg: pageEntries.reduce((sum, page) => sum + (page.signalSummary?.svg ?? 0), 0),
    iframe: pageEntries.reduce((sum, page) => sum + (page.signalSummary?.iframe ?? 0), 0),
    pagesWithIframe: pageEntries.filter((page) => (page.signalSummary?.iframe ?? 0) > 0).map((page) => page.key),
    statesStrong: pageEntries.reduce((sum, page) => sum + (page.signalSummary?.statesStrong ?? 0), 0),
    statesWeak: pageEntries.reduce((sum, page) => sum + (page.signalSummary?.statesWeak ?? 0), 0),
    styleInjection: pageEntries.reduce((sum, page) => sum + (page.signalSummary?.styleInjection ?? 0), 0),
    pagesWithStyleInjection: pageEntries.filter((page) => (page.signalSummary?.styleInjection ?? 0) > 0).map((page) => page.key),
    nonPageStyleInjection: nonPageContributions.reduce((sum, item) => sum + item.signalSummary.styleInjection, 0),
    nonPageNonReactDom: nonPageContributions.reduce((sum, item) => sum + item.signalSummary.nonReactDom, 0),
  }

  const k13 = await crossCheckK13(pageEntries)

  return {
    schemaVersion: 1,
    generator: 'tools/design/system/inventory.mjs',
    sources: {
      pages: 'modules/<id>/module.json → pages[]（驾驶舱标签栏唯一真源）',
      client: 'modules/<id>/src/client/**（页面入口 + 相对 import 图；非页面文件单独列）',
      k13Catalog: K13_CATALOG_FILE,
    },
    modules: manifests.map((manifest) => {
      const moduleId = typeof manifest.id === 'string' ? manifest.id : manifest.dir
      return {
        id: moduleId,
        name: manifest.name ?? moduleId,
        manifest: manifest.manifestPath,
        slot: manifest.client?.slot ?? 'cockpit.page',
        inject: manifest.client?.inject ?? [],
        pageKeys: pageEntries.filter((page) => page.moduleId === moduleId).map((page) => page.key),
        nonPageFiles: nonPageContributions.find((item) => item.moduleId === moduleId)?.files ?? [],
      }
    }),
    pages: pageEntries,
    nonPageContributions,
    totals,
    k13CrossCheck: k13,
    files: sortedFiles,
  }
}

function mdEscape(text) {
  return String(text).replace(/\|/g, '\\|')
}

/** 生成 INVENTORY.md 文本（确定性）。 */
export function renderMarkdown(inventory) {
  const lines = []
  const { totals, pages, nonPageContributions, k13CrossCheck } = inventory
  lines.push('# 设计系统改造 · 页面盘点（阶段 0）')
  lines.push('')
  lines.push('> 本文件由 `node tools/design/system/inventory.mjs` 生成，**不要手改**；改扫描规则或 `module.json` 后重跑。')
  lines.push('> 配套机器可读结果：`docs/plan/design-system/inventory.json`（同一次运行的完整信号、行号、文件图）。')
  lines.push('> 这是**文本级静态盘点**，不是运行时验证；标「弱」的信号（Modal/Popover 组件名、状态变量名）只作排查线索，结论以阶段 4 逐页运行时核对为准。')
  lines.push('')
  lines.push('## 1. 总览')
  lines.push('')
  lines.push(`- 页面：**${totals.pages} 页**（来自 \`modules/<id>/module.json\` 的 \`pages[]\`，按驾驶舱 order/key 排序）；页面浏览器文件（去重）：**${totals.pageBrowserFiles} 个**；非页面浏览器贡献：**${totals.nonPageBrowserFiles} 个文件**。`)
  lines.push(`- 页面根标记 \`data-harness-page="moduleId:key"\`：**${totals.pagesWithRootMarker}/${totals.pages} 页**命中（${totals.pagesWithoutRootMarker.length === 0 ? '无缺失' : `缺失：${totals.pagesWithoutRootMarker.join('、')}`}）。`)
  lines.push(`- 页面根带 \`.dsh-ds\`：**${totals.pagesWithDsScopeClass}/${totals.pages} 页**（${totals.pagesWithoutDsScopeClass.length === 0 ? '全部带' : `未带：${totals.pagesWithoutDsScopeClass.join('、')}`}）。`)
  lines.push(`- 浮层：强信号 **${totals.overlaysStrong}** 处（\`role=dialog\` / \`aria-modal\` / \`<dialog>\` / \`showModal()\`），弱信号 **${totals.overlaysWeak}** 处（组件名/标识符）；涉及 **${totals.pagesWithOverlays.length}** 页。`)
  lines.push(`- 非 React DOM 操作：**${totals.nonReactDom}** 处，涉及 **${totals.pagesWithNonReactDom.length}** 页（${totals.pagesWithNonReactDom.join('、') || '无'}）。`)
  lines.push(`- SVG **${totals.svg}** 处；iframe **${totals.iframe}** 处（页面：${totals.pagesWithIframe.map((key) => `\`${key}\``).join('、') || '无'}）。`)
  lines.push(`- 加载/失败态：强信号 **${totals.statesStrong}** 处、弱信号 **${totals.statesWeak}** 处；样式注入（页面文件内）：**${totals.styleInjection}** 处（页面：${totals.pagesWithStyleInjection.map((key) => `\`${key}\``).join('、') || '无'}）；另有非页面模块样式注入 **${totals.nonPageStyleInjection}** 处、非页面非 React DOM **${totals.nonPageNonReactDom}** 处（见第 3 节，页面样式常由这里注入）。`)
  lines.push('')
  lines.push('### 模块 → 页面')
  lines.push('')
  lines.push('| 模块 | name | 页面数 | 页面 key（order） | 非页面 `src/client` 文件 |')
  lines.push('| --- | --- | ---: | --- | ---: |')
  const pageByKey = new Map(pages.map((page) => [page.key, page]))
  for (const module of inventory.modules) {
    const pageKeys = module.pageKeys.map((key) => {
      const page = pageByKey.get(key)
      return `${key} (${page?.order})`
    })
    lines.push(`| \`${module.id}\` | ${mdEscape(module.name)} | ${module.pageKeys.length} | ${pageKeys.join('、')} | ${module.nonPageFiles.length} |`)
  }
  lines.push('')
  lines.push('### 页面清单（驾驶舱顺序）')
  lines.push('')
  lines.push('| order | 标签 | key（`moduleId:key`） | 入口组件 | 文件数 | 根标记 | `.dsh-ds` | 插槽 | 浮层强/弱 | 非 React DOM | SVG | iframe | 状态强/弱 | 样式注入 |')
  lines.push('| ---: | --- | --- | --- | ---: | --- | --- | ---: | --- | ---: | ---: | ---: | --- | ---: |')
  for (const page of pages) {
    const summary = page.signalSummary ?? {}
    lines.push(
      `| ${page.order} | ${mdEscape(page.label)} | \`${page.marker}\` | \`${page.component}\` | ${page.browserFileCount} | ${page.markerFound ? `✓ (${page.markerLocations.length})` : '✗'} | ${(summary.dsScope ?? 0) > 0 ? `✓ (${summary.dsScope})` : '✗'} | ${(summary.slotCalls ?? 0) + (summary.slotNames ?? 0)} | ${summary.overlaysStrong ?? 0} / ${summary.overlaysWeak ?? 0} | ${summary.nonReactDom ?? 0} | ${summary.svg ?? 0} | ${summary.iframe ?? 0} | ${summary.statesStrong ?? 0} / ${summary.statesWeak ?? 0} | ${summary.styleInjection ?? 0} |`,
    )
  }
  lines.push('')
  lines.push('## 2. 每页信号明细')
  lines.push('')
  lines.push('每页列：入口与浏览器文件、根标记命中位置、变量/组件的覆盖点。带「弱」的项是文本启发式（组件名、状态变量名、类名），需要人工确认；`files` 里的行号可直接跳到源码。')
  lines.push('')
  pages.forEach((page, index) => {
    const summary = page.signalSummary ?? {}
    const breakdown = page.signalBreakdown ?? {}
    lines.push(`### 2.${index + 1} ${page.label}（\`${page.marker}\`，order ${page.order}）`)
    lines.push('')
    lines.push(`- 入口：\`modules/${page.moduleId}/${page.component}\`（export \`${page.exportName}\`，slot \`${page.slot}\`）；浏览器文件 ${page.browserFileCount} 个：${page.browserFiles.map((file) => `\`${file}\``).join('、')}`)
    if (!page.markerFound) {
      lines.push(`- **页面根标记缺失**：没有找到 \`data-harness-page="${page.marker}"\`。`)
    } else {
      lines.push(`- 根标记：${page.markerLocations.map((hit) => `\`${hit.file}:${hit.line}\``).join('、')}`)
    }
    lines.push(`- \`.dsh-ds\`：${summary.dsScope ?? 0} 处；插槽：call ${summary.slotCalls ?? 0} / name ${summary.slotNames ?? 0}`)
    const overlays = examples(inventory.files, page.browserFiles, (signals) => signals.overlays.filter((item) => item.strength !== 'weak'))
    if (overlays.length > 0) {
      lines.push(`- 浮层（强/中）：${overlays.map((item) => `${exampleText(item, false)}（${item.signal}${item.snippet ? `：\`${mdEscape(item.snippet.slice(0, 90))}\`` : ''}）`).join('；')}${summary.overlaysStrong + summary.overlaysMedium > overlays.length ? `；等 ${summary.overlaysStrong + summary.overlaysMedium} 处` : ''}`)
    } else {
      lines.push('- 浮层（强/中）：无')
    }
    if (summary.overlaysWeak > 0) {
      lines.push(`- 浮层（弱，需人工）：${formatCounts(breakdown.overlays ?? {})}`)
    }
    if (summary.nonReactDom > 0) {
      lines.push(`- 非 React DOM：${formatCounts(breakdown.nonReactDom ?? {})}；例：${examples(inventory.files, page.browserFiles, (signals) => signals.nonReactDom, 4).map((item) => `\`${item.file}:${item.line}\``).join('、')}`)
    } else {
      lines.push('- 非 React DOM：无')
    }
    if (summary.svg > 0) {
      lines.push(`- SVG：${formatCounts(breakdown.svg ?? {})}`)
    } else {
      lines.push('- SVG：无')
    }
    if (summary.iframe > 0) {
      const hits = examples(inventory.files, page.browserFiles, (signals) => signals.iframe, 6)
      lines.push(`- iframe：${formatCounts(breakdown.iframe ?? {})}；位置：${hits.map((item) => `\`${item.file}:${item.line}\``).join('、')}${summary.iframe > hits.length ? ` 等 ${summary.iframe} 处` : ''}`)
    }
    if (summary.statesStrong + summary.statesWeak > 0) {
      lines.push(`- 加载/失败态：强 ${summary.statesStrong} / 弱 ${summary.statesWeak}；${formatCounts(breakdown.states ?? {})}`)
    } else {
      lines.push('- 加载/失败态：无强信号（需人工核对空态/错误态是否覆盖）')
    }
    if (summary.styleInjection > 0) {
      lines.push(`- 样式注入：${formatCounts(breakdown.styleInjection ?? {})}；例：${examples(inventory.files, page.browserFiles, (signals) => signals.styleInjection, 4).map((item) => `\`${item.file}:${item.line}\``).join('、')}`)
    } else {
      lines.push('- 样式注入：无')
    }
    const moduleNonPage = nonPageContributions.find((item) => item.moduleId === page.moduleId)
    const moduleStyleHits = moduleNonPage === undefined
      ? []
      : examples(inventory.files, moduleNonPage.files, (signals) => signals.styleInjection, 6)
    if (moduleStyleHits.length > 0) {
      lines.push(`- 模块级样式注入（**非页面文件**，随模块入口常驻；不在本页 import 图里）：${moduleStyleHits.map((item) => `\`${item.file}:${item.line}\`${item.value ? ` ${JSON.stringify(item.value)}` : ''}`).join('、')}${moduleNonPage.signalSummary.styleInjection > moduleStyleHits.length ? ` 等 ${moduleNonPage.signalSummary.styleInjection} 处` : ''}`)
    }
    if ((summary.dataAttrs ?? []).length > 0) lines.push(`- \`data-dsh-*\`：${summary.dataAttrs.map((value) => `\`${value}\``).join('、')}`)
    if ((summary.storageKeys ?? []).length > 0) lines.push(`- localStorage：${summary.storageKeys.map((value) => `\`${value}\``).join('、')}`)
    if ((summary.hostTokens ?? []).length > 0) lines.push(`- 宿主 token 引用（\`--dsw-*\`）：${summary.hostTokens.map((value) => `\`${value}\``).join('、')}`)
    lines.push('')
  })

  lines.push('## 3. 非页面浏览器贡献（`src/client/**` 中不在任何页面 import 图里的文件）')
  lines.push('')
  lines.push('这些文件随模块的浏览器入口一起加载，但不是某个驾驶舱页面的一部分。阶段 1 的「启动即主题」要覆盖它们：宿主侧栏/驾驶舱外壳不是 React 页面，最容易漏。')
  lines.push('')
  lines.push('| 模块 | 非页面文件数 | `.dsh-ds` | 插槽 call/name | 浮层强/弱 | 非 React DOM | SVG | iframe | 状态强/弱 | 样式注入 |')
  lines.push('| --- | ---: | ---: | --- | --- | ---: | ---: | ---: | --- | ---: |')
  for (const item of nonPageContributions) {
    const summary = item.signalSummary
    lines.push(
      `| \`${item.moduleId}\` | ${item.nonPageFileCount} | ${summary.dsScope} | ${summary.slotCalls} / ${summary.slotNames} | ${summary.overlaysStrong} / ${summary.overlaysWeak} | ${summary.nonReactDom} | ${summary.svg} | ${summary.iframe} | ${summary.statesStrong} / ${summary.statesWeak} | ${summary.styleInjection} |`,
    )
  }
  lines.push('')
  for (const item of nonPageContributions) {
    const summary = item.signalSummary
    const breakdown = item.signalBreakdown
    lines.push(`### 3.${nonPageContributions.indexOf(item) + 1} ${item.moduleId}`)
    lines.push('')
    lines.push(`- 文件（${item.nonPageFileCount}/${item.clientFileCount}）：${item.files.map((file) => `\`${file.replace(`modules/${item.moduleId}/src/client/`, '')}\``).join('、')}`)
    const pieces = []
    if (summary.dsScope > 0) pieces.push(`\`.dsh-ds\` ${summary.dsScope}`)
    if (summary.slotCalls + summary.slotNames > 0) pieces.push(`插槽 ${summary.slotCalls + summary.slotNames}`)
    if (summary.overlaysStrong + summary.overlaysWeak > 0) pieces.push(`浮层 ${summary.overlaysStrong} 强 / ${summary.overlaysWeak} 弱（${formatCounts(breakdown.overlays)}）`)
    if (summary.nonReactDom > 0) pieces.push(`非 React DOM ${summary.nonReactDom}（${formatCounts(breakdown.nonReactDom)}）`)
    if (summary.svg > 0) pieces.push(`SVG ${summary.svg}`)
    if (summary.iframe > 0) pieces.push(`iframe ${summary.iframe}`)
    if (summary.statesStrong + summary.statesWeak > 0) pieces.push(`状态 ${summary.statesStrong} 强 / ${summary.statesWeak} 弱（${formatCounts(breakdown.states)}）`)
    if (summary.styleInjection > 0) pieces.push(`样式注入 ${summary.styleInjection}（${formatCounts(breakdown.styleInjection)}）`)
    if (summary.storageKeys.length > 0) pieces.push(`localStorage ${summary.storageKeys.map((value) => `\`${value}\``).join('、')}`)
    if (summary.hostTokens.length > 0) pieces.push(`宿主 token ${summary.hostTokens.map((value) => `\`${value}\``).join('、')}`)
    lines.push(`- 关键信号：${pieces.length > 0 ? pieces.join('；') : '无'}`)
    if (item.moduleId === 'shell' && item.files.some((file) => file.includes('/leftpanel/'))) {
      lines.push('- 说明：`leftpanel/**` 是**纯 DOM 挂载**（`createElement` / `appendChild` / 自注入 `<style data-plugin="dsh-leftpanel">`，见 `mount.ts`），驱动宿主左侧栏与「集合 / 驾驶舱」入口；它不在 React 页面树里，宿主换肤是否覆盖它必须单独核对。')
    }
    if (item.moduleId === 'shell' && item.files.some((file) => file.includes('/cockpit/'))) {
      lines.push('- 说明：`cockpit/**` 是驾驶舱外壳（`CockpitPanel` / 页面清单 / 标签），自注入 `<style data-dsh-harness-cockpit>`；`[data-harness-page]` 根由各页面组件提供，外壳只负责 `renderSlot`。')
    }
    lines.push('')
  }

  lines.push('## 4. 与 K13 页面目录的交叉核对')
  lines.push('')
  if (k13CrossCheck.available) {
    lines.push(`- 对照文件：\`${k13CrossCheck.catalogFile}\``)
    lines.push(`- key 顺序一致：**${k13CrossCheck.keysMatch ? '是' : '否'}**；标签/order 一致：**${k13CrossCheck.orderMatch ? '是' : '否'}**`)
    if (k13CrossCheck.onlyInModuleJson.length > 0) lines.push(`- 只在 module.json：${k13CrossCheck.onlyInModuleJson.join('、')}`)
    if (k13CrossCheck.onlyInK13.length > 0) lines.push(`- 只在 K13：${k13CrossCheck.onlyInK13.join('、')}`)
    lines.push(`- 驾驶舱入口选择器（K13 \`COCKPIT_ENTRY\`）：${Object.entries(k13CrossCheck.cockpitEntry ?? {}).map(([name, selector]) => `\`${name}\`=\`${selector}\``).join('、')}`)
    lines.push('')
    lines.push('| key | 标签 | order | K13 选择器 | K13 source |')
    lines.push('| --- | --- | ---: | --- | --- |')
    for (const row of k13CrossCheck.rows) {
      lines.push(`| \`${row.key}\` | ${mdEscape(row.label)} | ${row.order} | ${row.k13Selector === null ? '—' : `\`${mdEscape(row.k13Selector)}\``} | ${row.k13Source ?? '—'} |`)
    }
  } else {
    lines.push('- K13 页面目录读不到（文件缺失或语法变了）；跳过交叉核对。')
  }
  lines.push('')
  lines.push('## 5. 怎么用这份盘点（阶段 1/2/3 的检查清单）')
  lines.push('')
  lines.push(`- **根入口样式必须覆盖全部 12 页**：所有页面根都带 \`.dsh-ds\`（${totals.pagesWithDsScopeClass}/12），根入口的限定作用域样式直接命中；不再依赖「设计系统」页注入。`)
  lines.push(`- **浮层/弹窗不能只靠普通后代选择器**：${totals.overlaysStrong} 处强信号（多为 \`role="dialog"\` / \`aria-modal\` / \`createPortal\`，例如 archify \`components.tsx\`、context-domains \`SkillDock.tsx\`、credentials 对话框）可能挂在 / 挂到其他容器；它们也带 \`.dsh-ds\` 或需要 \`data-ds-design\` 继承，阶段 2 逐页核对时要专门看浮层里的 token 是否生效。`)
  lines.push(`- **纯 DOM / 命令式挂载**：${totals.pagesWithNonReactDom.length} 页有 \`createElement\` / \`appendChild\` / \`querySelector\` 等；非页面贡献里的 shell \`leftpanel/**\` 更是整套 DOM 挂载。根入口样式要能覆盖异步挂载的节点（或这些节点显式带 \`.dsh-ds\`），不能只在首次挂载时处理。`)
  lines.push(`- **SVG / iframe**：SVG 由 \`currentColor\` 继承文字色为主；iframe 内容（${totals.pagesWithIframe.join('、') || '无'}）是独立文档，设计 token 不跨边界，属于「少碰」清单，需在逐页核对时确认外框样式即可。`)
  lines.push(`- **加载/失败态**：强信号集中在 \`role="alert"/"status"\`、\`aria-busy\` 与少数状态变量；阶段 2 要检查空态/错误态/加载态的底色与文字色（这些态常由 class 切换，弱信号需人工确认）。`)
  lines.push(`- **样式注入**：页面文件内 ${totals.styleInjection} 处、非页面模块级 ${totals.nonPageStyleInjection} 处（明细见各页与第 3 节）。页面/外壳自注入的 \`<style data-plugin=...>\` / \`<style data-dsh-...>\` 与设计系统样式是两条生命周期；设计系统基础样式由根入口常驻后，这些自注入样式可以继续存在，但要核对加载顺序与具体性（尤其在 \`.ds-*\` 与页面自有 class 同名时）。`)
  lines.push('')
  return `${lines.join('\n')}\n`
}

export async function writeInventory(options = {}) {
  const jsonPath = options.jsonPath ?? DEFAULT_JSON
  const mdPath = options.mdPath ?? DEFAULT_MD
  const inventory = await buildInventory()
  fs.mkdirSync(path.dirname(jsonPath), { recursive: true })
  fs.mkdirSync(path.dirname(mdPath), { recursive: true })
  fs.writeFileSync(jsonPath, `${JSON.stringify(inventory, null, 2)}\n`)
  fs.writeFileSync(mdPath, renderMarkdown(inventory))
  return { inventory, jsonPath, mdPath }
}

// ───────────────────────────────────────────────────────────────────────────
// 生成物（设计系统页「组件 / 规范与检查」的数据源）
//
// `usage`  = 12 页使用情况与待迁移项（静态扫描 module.json 页面图）
// `catalog`= 51 项契约（contracts.json）+ 规范摘要（ui-spec.json）+ 三套设计 token
//            （从 libs/ui 生成物 DESIGN_CSS 解析，页面局部试色/主题数值展示用它）
//
// 两份生成物都带 digest；`--check` 重算生成物并与文件做确定性正文比较（只剔除
// generatedAt / gitHead 注释行与对应的导出常量行），手改正文或数据变了没重跑都以非 0 退出。
// ───────────────────────────────────────────────────────────────────────────

const DESIGN_PAGE_MARKER = 'shell:design-system'
const DESIGN_PAGE_ENTRY = 'modules/shell/src/client/DesignSystemPage.tsx'
const DESIGN_PAGE_DIR_PREFIX = 'modules/shell/src/client/design/'
const CONTRACTS_FILE = 'libs/ui-react/src/contracts.json'
const CONTRACTS_MD = 'libs/ui-react/CONTRACTS.md'
const SPEC_FILE = 'libs/ui/design/ui-spec.json'
const DESIGN_THEME_FILE = 'libs/ui/src/generated/design-theme.ts'

/** 未实现（planned）契约的替代建议（页面「替代关系」一栏用；不是契约数据）。 */
const PLANNED_ALTERNATIVES = {
  slider: ['暂无等价组件：数值范围先用 Input + Switch 组合', '需要键盘/aria 规范后补 ds-slider kit'],
  'sortable-list': ['List / ListRow（无拖拽排序）', '排序操作可先用 Button 上移/下移占位'],
  combobox: ['Select + TextField（先下拉选择，再按需输入过滤）'],
  'file-upload': ['Button + 隐藏 input[type=file]（自建上传流程）'],
  'date-picker': ['TextField（占位文本日期，或接入原生日期输入）'],
  'context-menu': ['DropdownMenu（常规下拉菜单）', 'Button 触发的操作菜单'],
  'hover-card': ['Tooltip（短提示）/ Popover（可交互内容）'],
  'command-palette': ['DropdownMenu + TextField（搜索式菜单）'],
}

function gitHeadShort() {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
  } catch {
    return 'unknown'
  }
}

function sha256(text) {
  return createHash('sha256').update(text).digest('hex')
}

/** 正则匹配位置 → 1 起行号（只用于静态扫描结果里的行号线索）。 */
function lineOfIndex(text, index) {
  let line = 1
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) line++
  return line
}

/** 正则位置所在行是否只是注释（避免把注释里的 `<button>` 当自造控件）。 */
function isCommentAt(text, index) {
  const start = text.lastIndexOf('\n', index - 1) + 1
  const end = text.indexOf('\n', index)
  const line = text.slice(start, end === -1 ? text.length : end).trim()
  return isCommentLine(line)
}

/** 取某个 bare specifier 的具名导入（跳过 `import type`）。 */
function importBindingsFrom(text, specifier) {
  const out = []
  const escaped = specifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`import\\s+(type\\s+)?\\{([^}]*)\\}\\s*from\\s*['"]${escaped}['"]`, 'g')
  let match
  while ((match = re.exec(text)) !== null) {
    if (match[1] !== undefined) continue
    const line = lineOfIndex(text, match.index)
    for (const part of match[2].split(',')) {
      const name = part.trim().split(/\s+as\s+/)[0].trim()
      if (name !== '') out.push({ name, line })
    }
  }
  return out
}

function addUnique(list, seen, key, entry) {
  if (seen.has(key)) return
  seen.add(key)
  list.push(entry)
}

/** 页面使用情况（12 页）。数据全部来自 module.json 页面图 + 源文本静态扫描。 */
export function buildUsageData() {
  const pages = loadPages()
  const entries = []
  for (const page of pages) {
    const moduleRoot = path.join(REPO_ROOT, 'modules', page.moduleId)
    const entryAbs = path.join(moduleRoot, page.component)
    const graph = fs.existsSync(entryAbs) ? collectBrowserFiles(entryAbs, moduleRoot) : { files: [] }
    const files = graph.files.map(relRepo)
    const shared = []
    const sharedSeen = new Set()
    const customControls = []
    const customSeen = new Set()
    const styleInjections = []
    const styleSeen = new Set()
    const legacy = []
    const legacySeen = new Set()

    for (const rel of files) {
      if (!/\.(ts|tsx|js|jsx|mjs)$/.test(rel)) continue
      // 生成物（`generated/usage.ts` / `generated/catalog.ts` 等）是工具的产物，不是页面手写源码：
      // 它们的内容里带着 `<button>` 之类的字符串与页面标记字面量，扫进来会造成自引用（写入 → 下次
      // 扫描多出假信号 → `--check` 立刻过期）。页面文件清单仍保留它们，只跳过信号扫描。
      if (/\/generated\//.test(rel)) continue
      const text = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8')

      // 共享组件：从 @dsh-harness/ui-react 的具名导入
      for (const { name, line } of importBindingsFrom(text, '@dsh-harness/ui-react')) {
        addUnique(shared, sharedSeen, name, { name, file: rel, line })
      }

      // 自造控件：裸控件标签 + 自造类名词（btn/button/chip/pill/tag/badge/card 结尾）
      for (const match of text.matchAll(/<(button|input|select|textarea)\b/g)) {
        if (isCommentAt(text, match.index)) continue
        addUnique(customControls, customSeen, `${rel}:${match.index}`, {
          tag: `<${match[1]}>`,
          file: rel,
          line: lineOfIndex(text, match.index),
        })
      }
      for (const match of text.matchAll(/\.createElement\s*\(\s*['"](button|input|select|textarea)['"]/g)) {
        addUnique(customControls, customSeen, `${rel}:${match.index}`, {
          tag: `createElement('${match[1]}')`,
          file: rel,
          line: lineOfIndex(text, match.index),
        })
      }
      for (const match of text.matchAll(/className\s*=\s*(?:"([^"]*)"|'([^']*)'|\{`([^`]*)`\})/g)) {
        const raw = match[1] ?? match[2] ?? match[3] ?? ''
        for (const token of raw.split(/\s+/)) {
          if (!/^(?!(?:ds|dsg|dsh)-)[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*[-_](?:btn|button|chip|pill|tag|badge|card)$/i.test(token)) continue
          addUnique(customControls, customSeen, `${rel}:${token}`, {
            tag: `.${token}`,
            file: rel,
            line: lineOfIndex(text, match.index),
          })
        }
      }

      // 样式注入：复用盘点扫描（createElement('style') / setAttribute(data-dsh-*) / <style> 等）
      for (const item of scanFile(text).styleInjection) {
        addUnique(styleInjections, styleSeen, `${rel}:${item.line}:${item.signal}`, {
          signal: item.signal,
          ...(item.value === undefined ? {} : { value: item.value }),
          file: rel,
          line: item.line,
        })
      }

      // 旧皮肤线索：图库 HTML / 旧主题入口 / 宿主 token / localStorage。样式注入本身已由
      // styleInjections 单独统计（页面布局 CSS 是允许的），这里不再重复报 `data-dsh-design-system*`
      // 标记，否则设计系统页自己的根标记会被误判成旧皮肤；注释里的字样也不算。
      const legacyPatterns = [
        { signal: 'gallery-html', re: /\bGALLERY_HTML\b/g, detail: (m) => m[0] },
        { signal: 'dangerously-set-html', re: /dangerouslySetInnerHTML\s*=/g, detail: () => '' },
        { signal: 'ui-theme-import', re: /from\s+['"]@dsh-harness\/ui\/theme['"]/g, detail: () => '' },
        { signal: 'ui-gallery-import', re: /from\s+['"]@dsh-harness\/ui\/gallery['"]/g, detail: () => '' },
        { signal: 'host-token', re: /--dsw-[a-z0-9-]+/g, detail: (m) => m[0] },
        { signal: 'local-storage', re: /localStorage\.(?:getItem|setItem|removeItem)\s*\(\s*['"]([^'"]+)['"]/g, detail: (m) => m[1] },
      ]
      for (const pattern of legacyPatterns) {
        for (const match of text.matchAll(pattern.re)) {
          if (isCommentAt(text, match.index)) continue
          const detail = pattern.detail(match)
          addUnique(legacy, legacySeen, `${rel}:${match.index}:${pattern.signal}:${detail}`, {
            signal: pattern.signal,
            ...(detail === '' ? {} : { detail }),
            file: rel,
            line: lineOfIndex(text, match.index),
          })
        }
      }
    }

    shared.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.name.localeCompare(b.name))
    customControls.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.tag.localeCompare(b.tag))
    styleInjections.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.signal.localeCompare(b.signal))
    legacy.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.signal.localeCompare(b.signal))

    const migration = []
    if (shared.length === 0) migration.push('未引用 @dsh-harness/ui-react 共享组件')
    if (customControls.length > 0) {
      const counts = new Map()
      for (const item of customControls) counts.set(item.tag, (counts.get(item.tag) ?? 0) + 1)
      const summary = [...counts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([tag, count]) => `${tag}×${count}`)
        .join('、')
      migration.push(`自造控件 ${summary} → 改用 @dsh-harness/ui-react 对应组件`)
    }
    if (styleInjections.length > 0 && page.marker !== DESIGN_PAGE_MARKER) {
      migration.push(`页面自注入样式 ×${styleInjections.length} → 核对是否仍需要（改用组件类或入口常驻基础样式）`)
    }
    if (legacy.length > 0) {
      const counts = new Map()
      for (const item of legacy) counts.set(item.signal, (counts.get(item.signal) ?? 0) + 1)
      const summary = [...counts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([signal, count]) => `${signal}×${count}`)
        .join('、')
      migration.push(`旧皮肤线索 ${summary} → 迁移时清掉页面自有皮肤，改读角色/刻度变量`)
    }

    entries.push({
      module: page.moduleId,
      moduleName: page.moduleName,
      key: page.key,
      label: page.label,
      order: page.order,
      component: page.component,
      marker: page.marker,
      entry: relRepo(entryAbs),
      files,
      fileCount: files.length,
      sharedComponents: shared,
      sharedComponentCount: shared.length,
      customControls,
      customControlCount: customControls.length,
      styleInjections,
      styleInjectionCount: styleInjections.length,
      legacySignals: legacy,
      legacySignalCount: legacy.length,
      migration,
    })
  }

  const sum = (pick) => entries.reduce((total, entry) => total + pick(entry), 0)
  const totals = {
    pages: entries.length,
    sharedComponentRefs: sum((entry) => entry.sharedComponentCount),
    pagesWithSharedComponents: entries.filter((entry) => entry.sharedComponentCount > 0).length,
    pagesWithoutSharedComponents: entries.filter((entry) => entry.sharedComponentCount === 0).map((entry) => entry.marker),
    customControlCount: sum((entry) => entry.customControlCount),
    pagesWithCustomControls: entries.filter((entry) => entry.customControlCount > 0).length,
    styleInjectionCount: sum((entry) => entry.styleInjectionCount),
    pagesWithStyleInjection: entries.filter((entry) => entry.styleInjectionCount > 0).length,
    legacySignalCount: sum((entry) => entry.legacySignalCount),
    pagesWithLegacySignals: entries.filter((entry) => entry.legacySignalCount > 0).length,
    migrationPageCount: entries.filter((entry) => entry.migration.length > 0).length,
    migrationItemCount: sum((entry) => entry.migration.length),
  }
  return { pages: entries, totals }
}

/** 读 `libs/ui/src/generated/design-theme.ts` 里的 `DESIGN_CSS` 字符串字面量。 */
function readDesignCss() {
  const text = fs.readFileSync(path.join(REPO_ROOT, DESIGN_THEME_FILE), 'utf8')
  const key = 'export const DESIGN_CSS: string = '
  const start = text.indexOf(key)
  if (start < 0) throw new Error(`${DESIGN_THEME_FILE} 里找不到 DESIGN_CSS`)
  const litStart = start + key.length
  let end = litStart + 1
  let escaped = false
  for (; end < text.length; end++) {
    const ch = text[end]
    if (escaped) {
      escaped = false
      continue
    }
    if (ch === '\\') {
      escaped = true
      continue
    }
    if (ch === '"') break
  }
  return JSON.parse(text.slice(litStart, end + 1))
}

/** 解析一个 `.dsh-ds` 设计 token 块里的声明（`--name: value;`）。 */
function parseTokenBlock(css, selector) {
  const start = css.indexOf(selector)
  if (start < 0) return {}
  const bodyStart = start + selector.length
  const bodyEnd = css.indexOf('}', bodyStart)
  if (bodyEnd < 0) return {}
  const body = css.slice(bodyStart, bodyEnd)
  const map = {}
  for (const match of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    map[match[1]] = match[2].trim().replace(/\s+/g, ' ')
  }
  return map
}

/** 取 `CONTRACTS.md` 里「未实现的 8 项」表格的说明（补充 planned 项描述）。 */
function readPlannedNotes() {
  const text = fs.readFileSync(path.join(REPO_ROOT, CONTRACTS_MD), 'utf8')
  const section = text.slice(text.indexOf('## 未实现的'), text.indexOf('## kit 缺失'))
  const notes = {}
  for (const line of section.split('\n')) {
    const match = line.match(/^\|\s*([a-z][\w-]*)\s*\|\s*`[^`]+`\s*\|\s*(.+?)\s*\|$/)
    if (match !== null) notes[match[1]] = match[2].trim()
  }
  return notes
}

/** 取 `CONTRACTS.md` 的「维护规则」编号条目作为「组件新增与替换流程」。 */
function readMaintainFlow() {
  const text = fs.readFileSync(path.join(REPO_ROOT, CONTRACTS_MD), 'utf8')
  const start = text.indexOf('## 维护规则')
  if (start < 0) return []
  const section = text.slice(start).split('\n').slice(1)
  const steps = []
  let current = null
  const clean = (value) => value.replace(/\*\*/g, '').replace(/`/g, '').replace(/\s+/g, ' ').trim()
  for (const line of section) {
    if (line.startsWith('#')) break
    const numbered = line.match(/^(\d+)\.\s+(.*)$/)
    if (numbered !== null) {
      if (current !== null) steps.push({ step: current.step, text: clean(current.text) })
      current = { step: Number(numbered[1]), text: numbered[2] }
    } else if (current !== null && line.trim() !== '') {
      // 续行在 Markdown 里是为了折行，拼回去时不留空格（中文句子直接被折断）。
      current.text += line.trim()
    }
  }
  if (current !== null) steps.push({ step: current.step, text: clean(current.text) })
  return steps
}

/** 扫描业务页对 `@dsh-harness/ui-react` 的导入位置（不含设计系统页自身）。 */
function scanUiReactRefs() {
  const refs = new Map()
  for (const manifest of loadModuleManifests()) {
    const moduleId = typeof manifest.id === 'string' ? manifest.id : manifest.dir
    const clientDir = path.join(REPO_ROOT, 'modules', moduleId, 'src/client')
    for (const abs of walkFiles(clientDir)) {
      if (!/\.(ts|tsx|js|jsx|mjs)$/.test(abs)) continue
      const rel = relRepo(abs)
      if (rel === DESIGN_PAGE_ENTRY || rel.startsWith(DESIGN_PAGE_DIR_PREFIX)) continue
      const text = fs.readFileSync(abs, 'utf8')
      for (const { name, line } of importBindingsFrom(text, '@dsh-harness/ui-react')) {
        const list = refs.get(name) ?? []
        const hit = `${rel}:${line}`
        if (!list.includes(hit)) list.push(hit)
        refs.set(name, list)
      }
    }
  }
  for (const list of refs.values()) list.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  return refs
}

/** 组件/规范/设计 token（catalog）。 */
export function buildCatalogData() {
  const source = loadDesignSource()
  const spec = source.spec
  const css = readDesignCss()
  const designIds = Object.keys(source.designs).sort()

  const designs = designIds.map((id) => ({
    id,
    name: source.designs[id].name ?? id,
    desc: source.designs[id].desc ?? '',
  }))

  // token 映射：浅色块是完整集合；深色块只含覆盖值，合并后即为深色模式的自定义属性集合。
  const tokens = {}
  for (const id of designIds) {
    const light = parseTokenBlock(css, `:where(html[data-ds-design="${id}"]) .dsh-ds {`)
    const darkOnly = parseTokenBlock(css, `:where(html[data-ds-design="${id}"]) :where(body[data-ds-dark-theme]) .dsh-ds {`)
    tokens[id] = { light, dark: { ...light, ...darkOnly } }
  }

  const activeDesign = source.active
  const fallback = expectedDesign(activeDesign, 'light').scales
  const roles = Object.entries(spec.roles?.color ?? {}).map(([name, desc]) => ({ name, desc }))
  const scales = Object.entries(spec.scales ?? {}).map(([key, scale]) => ({
    key,
    var: scale.var,
    desc: scale.desc,
    steps: (scale.steps ?? []).map((step) => ({
      step,
      token: `--${scale.var}-${step}`,
      fallback: fallback[`--${scale.var}-${step}`] ?? '',
    })),
  }))
  const rules = (spec.rules ?? []).map((rule) => ({ id: rule.id, check: rule.check, text: rule.text }))
  const patterns = Object.entries(spec.patterns ?? {}).map(([id, pattern]) => ({
    id,
    desc: pattern.desc,
    uses: pattern.uses ?? [],
  }))

  const contractsJson = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, CONTRACTS_FILE), 'utf8'))
  const refs = scanUiReactRefs()
  const plannedNotes = readPlannedNotes()
  const specComponents = spec.components ?? {}
  const contracts = (contractsJson.contracts ?? []).map((contract) => {
    const specInfo = specComponents[contract.name] ?? {}
    const exportNames = String(contract.export ?? '')
      .split(',')
      .map((name) => name.trim())
      .filter((name) => name !== '')
    const refList = []
    for (const exportName of exportNames) {
      for (const hit of refs.get(exportName) ?? []) if (!refList.includes(hit)) refList.push(hit)
    }
    refList.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    return {
      name: contract.name,
      class: contract.class,
      tier: contract.tier,
      status: contract.status,
      export: contract.export ?? '',
      notes: contract.notes ?? '',
      desc: specInfo.desc ?? plannedNotes[contract.name] ?? '',
      a11y: specInfo.a11y ?? '',
      variants: specInfo.variants ?? [],
      sizes: specInfo.sizes ?? [],
      states: specInfo.states ?? [],
      refs: refList,
      alternatives: PLANNED_ALTERNATIVES[contract.name] ?? [],
    }
  })
  const contractTotals = {
    total: contracts.length,
    ready: contracts.filter((contract) => contract.status === 'ready').length,
    planned: contracts.filter((contract) => contract.status === 'planned').length,
  }

  return {
    activeDesign,
    designs,
    tokens,
    roles,
    scales,
    rules,
    patterns,
    contracts,
    contractTotals,
    kitGaps: contractsJson.kitGaps ?? [],
    maintainFlow: readMaintainFlow(),
  }
}

function generatedHeader({ generatedAt, gitHead, digest }) {
  return [
    '// 本文件由 tools/design/system/inventory.mjs 生成，不要手改。',
    `// 生成命令：${WRITE_COMMAND}`,
    `// 检查命令：${CHECK_COMMAND}`,
    `// generatedAt: ${generatedAt}`,
    `// gitHead: ${gitHead}`,
    `// digest: ${digest}（对除 generatedAt / gitHead 以外的全部数据取 sha256）`,
  ].join('\n')
}

function usagePayload(data) {
  return { schemaVersion: 1, checkCommand: CHECK_COMMAND, ...data }
}

function catalogPayload(data) {
  return { schemaVersion: 1, checkCommand: CHECK_COMMAND, ...data }
}

function renderUsageTs(data, { generatedAt, gitHead, digest }) {
  return [
    generatedHeader({ generatedAt, gitHead, digest }),
    '',
    'export const USAGE_SCHEMA_VERSION = 1',
    `export const USAGE_GENERATED_AT = ${JSON.stringify(generatedAt)}`,
    `export const USAGE_GIT_HEAD = ${JSON.stringify(gitHead)}`,
    `export const USAGE_CHECK_COMMAND = ${JSON.stringify(CHECK_COMMAND)}`,
    `export const USAGE = ${JSON.stringify(data, null, 2)} as const`,
    '',
  ].join('\n')
}

function renderCatalogTs(data, { generatedAt, gitHead, digest }) {
  return [
    generatedHeader({ generatedAt, gitHead, digest }),
    '',
    'export const CATALOG_SCHEMA_VERSION = 1',
    `export const CATALOG_GENERATED_AT = ${JSON.stringify(generatedAt)}`,
    `export const CATALOG_GIT_HEAD = ${JSON.stringify(gitHead)}`,
    `export const CATALOG_CHECK_COMMAND = ${JSON.stringify(CHECK_COMMAND)}`,
    `export const CATALOG = ${JSON.stringify(data, null, 2)} as const`,
    '',
  ].join('\n')
}

function usageFile(now = new Date()) {
  const data = buildUsageData()
  const digest = sha256(JSON.stringify(usagePayload(data)))
  const generatedAt = now.toISOString()
  const gitHead = gitHeadShort()
  return { kind: 'usage', text: renderUsageTs(data, { generatedAt, gitHead, digest }), digest, data }
}

function catalogFile(now = new Date()) {
  const data = buildCatalogData()
  const digest = sha256(JSON.stringify(catalogPayload(data)))
  const generatedAt = now.toISOString()
  const gitHead = gitHeadShort()
  return { kind: 'catalog', text: renderCatalogTs(data, { generatedAt, gitHead, digest }), digest, data }
}

// 只忽略生成器实际输出的元数据值；不要同时忽略一行中的其他内容。
const TIMESTAMP = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/.source
const SHORT_HEAD = /(?:[0-9a-f]{4,64}|unknown)/.source
const METADATA_LINE = new RegExp(
  `^(?:// generatedAt: ${TIMESTAMP}|// gitHead: ${SHORT_HEAD}|` +
    `export const (?:USAGE|CATALOG)_GENERATED_AT = "${TIMESTAMP}"|` +
    `export const (?:USAGE|CATALOG)_GIT_HEAD = "${SHORT_HEAD}")$`, 'gm',
)

/** 生成物正文比较的规范化视图：仅去掉时间戳 / gitHead 元数据行。 */
export function stripGeneratedMetadata(text) {
  return text.replace(METADATA_LINE, '')
}

/**
 * 写/查生成物。`writeUsage` / `writeCatalog` 为要写的绝对路径；`check` 为 true 时
 * 对同一批路径（都没给时的默认路径）核对生成正文（忽略上述元数据行），过期或缺失返回 ok:false。
 */
export function writeGenerated(options = {}) {
  const now = options.now instanceof Date ? options.now : new Date()
  const writeUsage = options.writeUsage ?? null
  const writeCatalog = options.writeCatalog ?? null
  const checkUsage = options.checkUsage ?? null
  const checkCatalog = options.checkCatalog ?? null
  const check = options.check === true
  const results = []
  if (writeUsage !== null) {
    const file = usageFile(now)
    fs.mkdirSync(path.dirname(writeUsage), { recursive: true })
    fs.writeFileSync(writeUsage, file.text)
    results.push({ kind: 'usage', path: writeUsage, action: 'write', digest: file.digest, pages: file.data.totals.pages })
  }
  if (writeCatalog !== null) {
    const file = catalogFile(now)
    fs.mkdirSync(path.dirname(writeCatalog), { recursive: true })
    fs.writeFileSync(writeCatalog, file.text)
    results.push({
      kind: 'catalog',
      path: writeCatalog,
      action: 'write',
      digest: file.digest,
      contracts: file.data.contractTotals,
    })
  }
  const checkTargets = []
  if (check) {
    // 显式 check 路径优先（可以在别处生成、只查已写出的文件）；都没给时查本次写出的
    // 路径；连写也没有则查默认生成物（`--check` 的常用形式）。
    if (checkUsage !== null) checkTargets.push({ kind: 'usage', path: checkUsage })
    else if (writeUsage !== null) checkTargets.push({ kind: 'usage', path: writeUsage })
    if (checkCatalog !== null) checkTargets.push({ kind: 'catalog', path: checkCatalog })
    else if (writeCatalog !== null) checkTargets.push({ kind: 'catalog', path: writeCatalog })
    if (checkTargets.length === 0) {
      checkTargets.push({ kind: 'usage', path: DEFAULT_USAGE }, { kind: 'catalog', path: DEFAULT_CATALOG })
    }
  }
  let ok = true
  for (const target of checkTargets) {
    const fresh = target.kind === 'usage' ? usageFile(now) : catalogFile(now)
    let contents = null
    try {
      contents = fs.readFileSync(target.path, 'utf8')
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    const actual = contents?.match(/^\/\/ digest: ([0-9a-f]{64})/m)?.[1] ?? null
    const match = contents !== null && stripGeneratedMetadata(contents) === stripGeneratedMetadata(fresh.text)
    if (!match) ok = false
    results.push({
      kind: target.kind,
      path: target.path,
      action: 'check',
      ok: match,
      missing: contents === null,
      expected: fresh.digest,
      actual,
    })
  }
  return { ok, results }
}

function parseArgs(argv) {
  const options = {
    jsonPath: DEFAULT_JSON,
    mdPath: DEFAULT_MD,
    writeUsage: null,
    writeCatalog: null,
    checkUsage: null,
    checkCatalog: null,
    check: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--out-json') options.jsonPath = path.resolve(argv[++i])
    else if (arg === '--out-md') options.mdPath = path.resolve(argv[++i])
    else if (arg === '--stdout') options.stdout = true
    else if (arg === '--write-usage') options.writeUsage = path.resolve(argv[++i])
    else if (arg === '--write-catalog') options.writeCatalog = path.resolve(argv[++i])
    else if (arg === '--check-usage') options.checkUsage = path.resolve(argv[++i])
    else if (arg === '--check-catalog') options.checkCatalog = path.resolve(argv[++i])
    else if (arg === '--check') options.check = true
    else if (arg === '--help' || arg === '-h') {
      options.help = true
    } else {
      throw new Error(
        `未知参数：${arg}（支持 --stdout / --out-json <file> / --out-md <file> / --write-usage <file> / --write-catalog <file> / --check-usage <file> / --check-catalog <file> / --check）`,
      )
    }
  }
  return options
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const options = parseArgs(process.argv.slice(2))
    if (options.help) {
      process.stdout.write(
        [
          '用法：node tools/design/system/inventory.mjs [--stdout | --out-json <file> --out-md <file>]',
          '      node tools/design/system/inventory.mjs --write-usage <file> --write-catalog <file>',
          '      node tools/design/system/inventory.mjs --check   # 重算生成物并比对正文（仅忽略 generatedAt/gitHead 行），过期退出 1',
          '      node tools/design/system/inventory.mjs --check-usage <file> --check-catalog <file>   # 只查指定文件',
          '',
        ].join('\n'),
      )
      process.exitCode = 0
    } else if (
      options.writeUsage !== null ||
      options.writeCatalog !== null ||
      options.checkUsage !== null ||
      options.checkCatalog !== null ||
      options.check
    ) {
      const result = writeGenerated({
        ...options,
        // `--check-usage` / `--check-catalog` 本身就意味着要检查（不必再写 --check）。
        check: options.check || options.checkUsage !== null || options.checkCatalog !== null,
      })
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
      if (!result.ok) {
        process.stderr.write(
          `生成物已过期：请重跑 \`${WRITE_COMMAND}\`（详细差异见上面的 check 结果）\n`,
        )
        process.exitCode = 1
      }
    } else if (options.stdout === true) {
      // 只读盘点：把完整 inventory JSON 打到 stdout，不写文件（避免生成器/CI 产生副作用）。
      const inventory = await buildInventory()
      process.stdout.write(`${JSON.stringify(inventory, null, 2)}\n`)
    } else {
      const { inventory, jsonPath, mdPath } = await writeInventory(options)
      process.stdout.write(
        `${JSON.stringify(
          {
            pages: inventory.pages.length,
            pageBrowserFiles: inventory.totals.pageBrowserFiles,
            nonPageBrowserFiles: inventory.totals.nonPageBrowserFiles,
            k13KeysMatch: inventory.k13CrossCheck.keysMatch,
            totals: inventory.totals,
            json: relRepo(jsonPath),
            md: relRepo(mdPath),
          },
          null,
          2,
        )}\n`,
      )
    }
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
    process.exitCode = 2
  }
}
