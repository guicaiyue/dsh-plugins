#!/usr/bin/env node
// tools/design/visual/check.mjs —— 视觉矩阵检查（DSG7 阶段 5）
//
// 矩阵：页面（tools/design/visual/targets.json，由 modules/*/module.json 生成，默认 12 页）
//     × 设计（--designs，默认 stone,mist,paper）
//     × 明暗（--themes，默认 light,dark）
//     × 视口（--viewports，默认 1440x900）
// 默认 = 12 × 3 × 2 × 1 = 72 张截图。每个组合用全新浏览器 context：
//   - 设计走真实偏好路径：addInitScript 写 localStorage['dsh-design-system:design'] 后冷启动
//     （等价于用户存过偏好再刷新；根入口启动即读并落到 html[data-ds-design]）。
//   - 明暗走宿主 theme 服务：context 的 colorScheme 模拟 prefers-color-scheme；3080 profile 的
//     ui-theme.preference 固定为 light，因此 tool 只在**本 context 内**把
//     POST /api/settings/describe 的 ui-theme.preference 改写成 system（等价于用户把外观设为
//     「跟随系统」），不改 3080 profile，也不手改 body 属性。
// 断言：页面根全部角色/阶梯 token + 宿主 --dsw-* token + 代表元素（按钮/输入/卡片/徽标/下拉）
// 计算样式（颜色/字号/圆角/高度）与 expectedDesign/recipes 的期望一致；另检查未捕获异常、
// 失败请求、HTTP>=400、可选的 axe（@axe-core/playwright 缺失时跳过而非失败）。
// 输出：out/screenshots/<design>__<mode>/<key>.png、out/report.json、
//      out/expected-styles.json、out/diff-report.json；--update 写 baseline/<design>__<mode>/。
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CHROME_PATH,
  HOST_VARS,
  REPO_ROOT,
  buildFingerprint,
  gitHead,
  valuesEqual,
} from '../system/lib/browser.mjs'
import { loadDesignSource } from '../system/lib/design-data.mjs'
import {
  REPRESENTATIVE_KINDS,
  REPRESENTATIVE_SELECTORS,
  buildComponentExpectations,
  expectedElementStyle,
  expectedRootVars,
} from './lib/expect.mjs'
import {
  DEFAULT_BASE_URL,
  DEFAULT_COOKIE_FILE,
  EnvironmentError,
  displayPath,
  launchBrowser,
  openComboSession,
  preflightRegistry,
  probeTarget,
  resolveCookies,
  settle,
  switchToTarget,
} from './lib/session.mjs'
import {
  TARGETS_PATH,
  buildTargetManifest,
  compareTargets,
  parseTargetsDocument,
  readTargetsFile,
} from './targets.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const DEFAULT_OUT = join(HERE, 'out')
const DEFAULT_BASELINE = join(HERE, 'baseline')
const ALL_DESIGNS = ['stone', 'mist', 'paper']
const ALL_THEMES = ['light', 'dark']
const DEFAULT_VIEWPORT = { width: 1440, height: 900 }

const HELP = `用法：
  node tools/design/visual/check.mjs [选项]

视觉矩阵：页面（默认 12 页，tools/design/visual/targets.json，由 modules/*/module.json 生成）
        × 设计（--designs，默认 stone,mist,paper）× 明暗（--themes，默认 light,dark）
        × 视口（--viewports，默认 1440x900）
默认 = 12 × 3 × 2 × 1 = 72 张截图。每个组合用全新 context：设计走 localStorage 偏好 + 冷启动；
明暗走宿主 colorScheme + 本 context 内把 settings/describe 的 ui-theme.preference 改写成 system
（3080 profile 固定 preference=light，详见 README；不改 profile、不手改 body 属性）。

选项：
  --base-url <url>         测试台地址（默认 http://127.0.0.1:3080，或 $DSH_VISUAL_BASE_URL）
  --targets <file>         页面目标 JSON（默认 tools/design/visual/targets.json）
  --routes <spec>          旧用法：逗号分隔的 URL 路径（/,/settings）或 targets JSON；传了它就不读 --targets
  --from-manifest          直接从 modules/*/module.json 现算页面清单（仍比对 targets.json 是否过期）
  --designs <list>         设计：stone,mist,paper（默认全部）
  --themes <list>          明暗：light,dark（默认全部）。v1 的 --themes 指设计，现在改用 --designs
  --viewports <list>       视口：1440x900,390x844（默认 1440x900；多视口时文件名加 __<WxH>）
  --pages <keys>           只跑指定页面 key（逗号分隔；调试用）
  --out <dir>              输出目录（默认 tools/design/visual/out）
  --baseline-dir <dir>     基线目录（默认 tools/design/visual/baseline）
  --update                 把本次截图写入基线（不比较；axe/断言仍会判失败）
  --no-axe                 跳过 axe（未安装 @axe-core/playwright 时自动跳过，不算失败）
  --cookie-file <file>     cookies.txt（默认 ~/.local/state/dsh-dev/cookies.txt，存在才用）
  --cookie <name=value>    直接给 cookie（优先于 --cookie-file）
  -h, --help               显示本帮助

退出码：0 全过（允许 new 基线 / axe 跳过）；1 有断言/截图差异/页面错误/axe 违规/targets 过期；
        2 环境或用法问题（缺 playwright 或 Chrome、cookie 失效、测试台不可达、参数错误）。
`

function parseViewport(spec) {
  const match = /^(\d+)x(\d+)$/i.exec(spec.trim())
  if (!match) throw new EnvironmentError(`无效 viewport：${spec}（格式为 宽x高，例如 1440x900）`)
  const width = Number(match[1])
  const height = Number(match[2])
  if (width <= 0 || height <= 0) throw new EnvironmentError(`无效 viewport：${spec}`)
  return { width, height }
}

function parseList(value, name) {
  const list = String(value)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
  if (list.length === 0) throw new EnvironmentError(`${name} 不能为空`)
  return list
}

function parseArgs(argv) {
  const options = {
    baseUrl: process.env.DSH_VISUAL_BASE_URL ?? DEFAULT_BASE_URL,
    routes: undefined,
    targets: TARGETS_PATH,
    fromManifest: false,
    designs: [...ALL_DESIGNS],
    themes: [...ALL_THEMES],
    viewports: [{ ...DEFAULT_VIEWPORT }],
    pages: null,
    out: DEFAULT_OUT,
    baselineDir: DEFAULT_BASELINE,
    update: false,
    axe: true,
    cookieFile:
      process.env.DSH_VISUAL_COOKIE_FILE
      ?? (existsSync(DEFAULT_COOKIE_FILE) ? DEFAULT_COOKIE_FILE : ''),
    cookie: process.env.DSH_VISUAL_COOKIE ?? '',
  }
  const seen = new Set()
  const setOnce = (key) => {
    if (seen.has(key)) throw new EnvironmentError(`重复参数：--${key}`)
    seen.add(key)
  }
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i]
    if (raw === '-h' || raw === '--help') {
      process.stdout.write(HELP)
      return { help: true }
    }
    if (!raw.startsWith('--')) throw new EnvironmentError(`未知参数：${raw}（--help 看用法）`)
    const eq = raw.indexOf('=')
    const key = eq >= 0 ? raw.slice(2, eq) : raw.slice(2)
    const inlineValue = eq >= 0 ? raw.slice(eq + 1) : undefined
    const takeValue = () => {
      if (inlineValue !== undefined) return inlineValue
      const value = argv[++i]
      if (value === undefined) throw new EnvironmentError(`缺少参数值：--${key}`)
      return value
    }
    switch (key) {
      case 'base-url':
        options.baseUrl = takeValue()
        break
      case 'routes':
        options.routes = takeValue()
        break
      case 'targets':
        setOnce('targets')
        options.targets = resolve(process.cwd(), takeValue())
        break
      case 'from-manifest':
        options.fromManifest = true
        break
      case 'designs':
        options.designs = parseList(takeValue(), '--designs')
        break
      case 'themes':
        options.themes = parseList(takeValue(), '--themes')
        break
      case 'viewports':
        options.viewports = parseList(takeValue(), '--viewports').map(parseViewport)
        break
      case 'pages':
        options.pages = parseList(takeValue(), '--pages')
        break
      case 'out':
        options.out = resolve(process.cwd(), takeValue())
        break
      case 'baseline-dir':
        options.baselineDir = resolve(process.cwd(), takeValue())
        break
      case 'update':
        options.update = true
        break
      case 'no-axe':
        options.axe = false
        break
      case 'cookie-file':
        options.cookieFile = resolve(process.cwd(), takeValue())
        break
      case 'cookie':
        options.cookie = takeValue()
        break
      default:
        throw new EnvironmentError(`未知参数：--${key}（--help 看用法）`)
    }
  }
  if (options.viewports.length === 0) throw new EnvironmentError('--viewports 不能为空')
  try {
    new URL(options.baseUrl)
  } catch {
    throw new EnvironmentError(`--base-url 不是合法 URL：${options.baseUrl}`)
  }
  // --themes 只接受 light/dark；旧用法传设计名时给明确指引。
  for (const theme of options.themes) {
    if (theme === 'light' || theme === 'dark') continue
    if (ALL_DESIGNS.includes(theme)) {
      throw new EnvironmentError(
        `--themes 现在只接受 light,dark（收到 ${theme}）。设计改用 --designs，例如：--designs ${theme} --themes light,dark`,
      )
    }
    throw new EnvironmentError(`无效 --themes 值：${theme}（只接受 light,dark；设计用 --designs）`)
  }
  const knownDesigns = Object.keys(loadDesignSource().designs)
  for (const design of options.designs) {
    if (!knownDesigns.includes(design)) {
      throw new EnvironmentError(`--designs 里有未知设计：${design}（现有：${knownDesigns.join(', ')}）`)
    }
  }
  if (options.designs.length !== new Set(options.designs).size) {
    throw new EnvironmentError('--designs 有重复')
  }
  if (options.themes.length !== new Set(options.themes).size) {
    throw new EnvironmentError('--themes 有重复')
  }
  return options
}

function makeSlug(value) {
  const slug = String(value)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug || 'target'
}

/** 证据里只留可读路径：家目录缩成 ~，其余按 cwd 相对路径。 */
function displayUserPath(file) {
  const home = homedir()
  if (file === home) return '~'
  if (file.startsWith(`${home}/`)) return `~/${file.slice(home.length + 1)}`
  return displayPath(file)
}

function assignShotSlugs(targets) {
  const seen = new Map()
  for (const target of targets) {
    let base = typeof target.key === 'string' ? target.key : makeSlug(target.route ?? target.label ?? 'route')
    const count = seen.get(base) ?? 0
    seen.set(base, count + 1)
    if (count > 0) base = `${base}-${count + 1}`
    target.shotSlug = base
  }
  return targets
}

async function loadTargets(options) {
  const manifest = buildTargetManifest()
  const summarize = (targets) => ({
    kinds: {
      page: targets.filter((target) => typeof target.key === 'string').length,
      route: targets.filter((target) => typeof target.key !== 'string').length,
    },
    targets,
  })
  if (options.routes !== undefined) {
    const spec = options.routes
    const maybePath = resolve(process.cwd(), spec)
    let isFile = false
    try {
      isFile = statSync(maybePath).isFile()
    } catch {
      isFile = false
    }
    if (isFile || spec.trim().toLowerCase().endsWith('.json')) {
      let document
      try {
        document = JSON.parse(readFileSync(maybePath, 'utf8'))
      } catch (error) {
        throw new EnvironmentError(`读不到/解析不了 --routes 文件：${maybePath}（${error?.message ?? error}）`)
      }
      const parsed = parseTargetsDocument(document, displayPath(maybePath))
      const targets = assignShotSlugs(parsed.targets)
      const hasPageTargets = targets.some((target) => typeof target.key === 'string')
      const drift = hasPageTargets ? compareTargets(manifest, targets) : null
      return { ...summarize(targets), source: displayPath(maybePath), drift }
    }
    const routes = parseList(spec, '--routes')
    const targets = assignShotSlugs(
      routes.map((route, index) => ({
        key: null,
        module: null,
        label: route,
        order: index,
        selector: null,
        marker: null,
        route,
        package: 'dsh-harness',
        legacyRoute: true,
      })),
    )
    return { ...summarize(targets), source: `--routes ${spec}`, drift: null }
  }
  let targets
  let source
  let drift = null
  if (options.fromManifest) {
    targets = manifest.targets.map((target) => ({ ...target }))
    source = 'modules/*/module.json（--from-manifest）'
    try {
      const actual = readTargetsFile(options.targets)
      drift = compareTargets(manifest, actual.targets)
    } catch (error) {
      drift = {
        ok: false,
        expectedCount: manifest.targets.length,
        actualCount: 0,
        missing: manifest.targets.map((target) => target.key),
        extra: [],
        changed: [],
        note: error?.message ?? String(error),
      }
    }
  } else {
    let parsed
    try {
      parsed = readTargetsFile(options.targets)
    } catch (error) {
      throw new EnvironmentError(error?.message ?? String(error))
    }
    targets = parsed.targets
    source = displayPath(options.targets)
    drift = targets.some((target) => typeof target.key === 'string') ? compareTargets(manifest, targets) : null
  }
  assignShotSlugs(targets)
  return { ...summarize(targets), source, drift }
}

function shotFileBase(target, viewport, viewports) {
  if (viewports.length > 1) return `${target.shotSlug}__${viewport.width}x${viewport.height}`
  return target.shotSlug
}

function sha16(buffer) {
  return createHash('sha256').update(buffer).digest('hex').slice(0, 16)
}

function handleBaseline({ update, shotPath, basePath }) {
  const buffer = readFileSync(shotPath)
  if (update) {
    mkdirSync(dirname(basePath), { recursive: true })
    writeFileSync(basePath, buffer)
    return { status: 'updated', path: displayPath(basePath), bytes: buffer.length }
  }
  if (!existsSync(basePath)) {
    return { status: 'new', path: displayPath(basePath), note: '无基线；用 --update 生成' }
  }
  const baseline = readFileSync(basePath)
  if (baseline.equals(buffer)) {
    return { status: 'pass', path: displayPath(basePath), bytes: buffer.length }
  }
  const min = Math.min(baseline.length, buffer.length)
  let diffBytes = Math.abs(baseline.length - buffer.length)
  let firstDiffIndex = -1
  for (let index = 0; index < min; index++) {
    if (baseline[index] !== buffer[index]) {
      diffBytes += 1
      if (firstDiffIndex < 0) firstDiffIndex = index
    }
  }
  return {
    status: 'diff',
    path: displayPath(basePath),
    baselineBytes: baseline.length,
    currentBytes: buffer.length,
    diffBytes,
    firstDiffIndex,
  }
}

async function loadAxe(options) {
  if (!options.axe) return { AxeBuilder: null, reason: '--no-axe' }
  try {
    const module = await import('@axe-core/playwright')
    const AxeBuilder =
      typeof module.default === 'function' ? module.default : module.AxeBuilder ?? module.default?.AxeBuilder
    if (typeof AxeBuilder !== 'function') {
      return { AxeBuilder: null, reason: '@axe-core/playwright 导出不符合预期（缺 AxeBuilder）' }
    }
    return { AxeBuilder, reason: null }
  } catch {
    return {
      AxeBuilder: null,
      reason: '@axe-core/playwright 未安装（可选依赖：pnpm add -D -w @axe-core/playwright 后自动启用）',
    }
  }
}

async function runAxe(AxeBuilder, page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  return {
    violations: (results.violations ?? []).map((violation) => ({
      id: violation.id,
      impact: violation.impact ?? null,
      help: violation.help,
      helpUrl: violation.helpUrl,
      tags: violation.tags ?? [],
      nodes: (violation.nodes ?? []).map((node) => ({
        target: node.target,
        html: typeof node.html === 'string' ? node.html.slice(0, 300) : node.html,
        failureSummary: node.failureSummary ?? '',
      })),
    })),
    passes: results.passes?.length ?? 0,
    incomplete: results.incomplete?.length ?? 0,
    inapplicable: results.inapplicable?.length ?? 0,
  }
}

/**
 * 断言：设计/明暗、宿主 token、页面根 token、代表元素计算样式、页面错误、截图基线、axe。
 * 缺口（找不到代表元素 / 元素不可见）只记 gaps，不算失败。
 */
function evaluateTarget({
  target,
  design,
  mode,
  pageMode,
  probe,
  openError,
  errorLog,
  rootExpected,
  screenshot,
  axeResult,
}) {
  const checks = []
  const gaps = []
  const add = (category, name, pass, expected, actual, kind) => {
    checks.push({
      category,
      name,
      pass: Boolean(pass),
      ...(expected !== undefined ? { expected } : {}),
      ...(actual !== undefined ? { actual } : {}),
      ...(kind !== undefined ? { kind } : {}),
    })
  }
  for (const message of errorLog.pageErrors) {
    add('errors', 'pageerror', false, '无未捕获异常', message)
  }
  for (const message of errorLog.httpErrors) {
    add('errors', 'http-error', false, '无 HTTP >= 400', message)
  }
  for (const message of errorLog.failedRequests) {
    add('errors', 'request-failed', false, '无失败请求', message)
  }
  if (openError !== null && openError !== undefined) {
    add('errors', 'page-open', false, '页面打开并读到快照', openError)
  }

  if (probe !== null) {
    add('design', 'design-applied', probe.html.design === design, design, probe.html.design ?? '(unknown)')
    add(
      'design',
      'dark-theme-attr',
      probe.html.bodyDark === (mode === 'dark'),
      mode === 'dark',
      probe.html.bodyDark ?? '(unknown)',
    )
    add('design', 'design-base-style', probe.baseStylePresent === true, true, probe.baseStylePresent ?? '(unknown)')
    for (const [name, expected] of Object.entries(rootExpected.host)) {
      const actual = probe.host[name] ?? ''
      const kind = name.includes('radius') ? 'length' : 'color'
      add('host', `host:${name}`, valuesEqual(kind, expected, actual), expected, actual || '(empty)', kind)
    }
    if (pageMode) {
      add('root', 'root:exists', probe.rootFound === true, target.selector, probe.rootFound ? 'found' : 'missing')
      if (probe.rootFound === true) {
        add('root', 'root:marker', probe.marker === target.marker, target.marker, probe.marker ?? '(null)')
        add('root', 'root:ds-class', probe.rootHasDs === true, true, probe.rootHasDs)
        for (const [name, expected] of Object.entries(rootExpected.roles)) {
          const actual = probe.rootVars[name] ?? ''
          add('tokens', `token:${name}`, valuesEqual('color', expected, actual), expected, actual || '(empty)', 'color')
        }
        for (const [name, expected] of Object.entries(rootExpected.scales)) {
          const actual = probe.rootVars[name] ?? ''
          add('tokens', `token:${name}`, valuesEqual('length', expected, actual), expected, actual || '(empty)', 'length')
        }
        for (const kind of REPRESENTATIVE_KINDS) {
          const element = probe.elements[kind]
          if (element === undefined || element.found !== true) {
            gaps.push({
              kind,
              selector: REPRESENTATIVE_SELECTORS[kind],
              reason: '页面根内没有匹配元素（可能未迁移到 .ds-*，或该页本来没有这类控件）',
            })
            continue
          }
          if (element.visible !== true) {
            gaps.push({
              kind,
              selector: REPRESENTATIVE_SELECTORS[kind],
              reason: '匹配元素不可见（display:none 或尺寸为 0），跳过样式断言',
            })
            continue
          }
          const spec = expectedElementStyle(design, mode, kind, element.className)
          for (const [prop, expectation] of Object.entries(spec.style)) {
            const actual = element.style[prop] ?? ''
            add(
              'elements',
              `element:${kind}:${prop}`,
              valuesEqual(expectation.kind, expectation.value, actual),
              expectation.value,
              actual || '(empty)',
              expectation.kind,
            )
          }
        }
      }
    }
  }

  if (screenshot?.baseline?.status === 'diff') {
    add(
      'screenshot',
      'baseline:diff',
      false,
      '与基线逐字节一致',
      `bytes=${screenshot.baseline.diffBytes}（first@${screenshot.baseline.firstDiffIndex}，baseline ${screenshot.baseline.baselineBytes}B / current ${screenshot.baseline.currentBytes}B）`,
    )
  }
  if (axeResult !== null && axeResult !== undefined && Array.isArray(axeResult.violations)) {
    for (const violation of axeResult.violations) {
      add(
        'axe',
        `axe:${violation.id}`,
        false,
        '0 条 wcag2a/wcag2aa 违规',
        `${violation.impact ?? 'unknown'} impact，${violation.nodes?.length ?? 0} 个节点`,
      )
    }
  }

  return { checks, gaps }
}

function summarizeElements(probe) {
  if (probe === null) return null
  const out = {}
  for (const kind of REPRESENTATIVE_KINDS) {
    const element = probe.elements[kind]
    out[kind] =
      element?.found === true
        ? { found: true, visible: element.visible === true, className: element.className, count: element.count }
        : { found: false }
  }
  return out
}

function countChecks(checks) {
  const byCategory = {}
  for (const check of checks) {
    const entry = (byCategory[check.category] ??= { total: 0, passed: 0, failed: 0 })
    entry.total += 1
    if (check.pass) entry.passed += 1
    else entry.failed += 1
  }
  return {
    total: checks.length,
    passed: checks.filter((check) => check.pass).length,
    failed: checks.filter((check) => !check.pass).length,
    byCategory,
  }
}

function buildExpectedStylesDocument({ combos, targets, generatedAt }) {
  const pageTargets = targets.filter((target) => typeof target.key === 'string')
  return {
    tool: 'tools/design/visual/check.mjs',
    version: 2,
    generatedAt,
    source: {
      designData:
        'tools/design/system/lib/design-data.mjs expectedDesign()（libs/ui/design/ui-spec.json + designs/*.json + dsh-map.json）',
      recipes: 'libs/ui/design/designs/*.json recipes → 构建生成的 --ds-*-<size>-* 覆盖',
      kit: 'libs/ui/spec/kit.css（类 → 角色/阶梯映射编码在 tools/design/visual/lib/expect.mjs）',
      note: '数值全由设计数据现算，本文件不手写第二份颜色/阶梯表',
    },
    representativeKinds: REPRESENTATIVE_KINDS,
    representativeSelectors: REPRESENTATIVE_SELECTORS,
    combos: combos.map(({ design, mode }) => {
      const rootExpected = expectedRootVars(design, mode)
      const components = buildComponentExpectations(design, mode).components
      return {
        design,
        mode,
        tokens: { roles: rootExpected.roles, scales: rootExpected.scales, host: rootExpected.host },
        components,
        pages: pageTargets.map((target) => ({
          key: target.key,
          module: target.module,
          label: target.label,
          order: target.order,
          selector: target.selector,
          expected: {
            rootVars: { roles: rootExpected.roles, scales: rootExpected.scales },
            hostVars: rootExpected.host,
            representative: REPRESENTATIVE_KINDS.map((kind) => ({
              kind,
              selector: REPRESENTATIVE_SELECTORS[kind],
              baseStyle: expectedElementStyle(design, mode, kind, '').style,
              note: '运行时按找到元素的 class 解析修饰符（--sm/--primary/--ghost/--danger/is-solid/--raised/色调等）；实际对比见 diff-report.json',
            })),
          },
        })),
      }
    }),
  }
}

async function run(options) {
  const startedAt = Date.now()
  const generatedAt = new Date(startedAt).toISOString()
  const command = `node tools/design/visual/check.mjs ${process.argv.slice(2).join(' ')}`.trim()
  const outDir = options.out
  const baselineDir = options.baselineDir
  const targetsInfo = await loadTargets(options)
  let targets = targetsInfo.targets
  if (options.pages !== null) {
    const pageKeys = targets.filter((target) => typeof target.key === 'string').map((target) => target.key)
    const unknown = options.pages.filter((key) => !pageKeys.includes(key))
    if (unknown.length > 0) {
      throw new EnvironmentError(`--pages 里有未知 key：${unknown.join(', ')}（现有：${pageKeys.join(', ')}）`)
    }
    targets = targets.filter((target) => typeof target.key === 'string' && options.pages.includes(target.key))
  }
  if (targets.length === 0) throw new EnvironmentError('没有可跑的页面/路由目标')
  const combos = []
  for (const design of options.designs) {
    for (const mode of options.themes) combos.push({ design, mode })
  }
  const cookies = resolveCookies({
    baseUrl: options.baseUrl,
    cookieFile: options.cookieFile,
    cookie: options.cookie,
  })

  console.log(
    `视觉矩阵：${targets.length} 目标 × ${options.designs.length} 设计 × ${options.themes.length} 明暗 × ${options.viewports.length} 视口`
      + ` = ${targets.length * combos.length * options.viewports.length} 张截图`,
  )
  console.log(`目标来源：${targetsInfo.source}；输出：${displayPath(outDir)}；基线：${displayPath(baselineDir)}`)
  if (targetsInfo.drift !== null && !targetsInfo.drift.ok) {
    console.log(
      `警告：targets 与 module.json 不一致（missing=${JSON.stringify(targetsInfo.drift.missing)} extra=${JSON.stringify(targetsInfo.drift.extra)} changed=${JSON.stringify(targetsInfo.drift.changed.map((item) => item.key))}）；跑 node tools/design/visual/targets.mjs --write`,
    )
  }
  if (cookies.length === 0) {
    console.log('提示：没有 cookie（--cookie-file/--cookie）；若 3080 需要登录，preflight 会以退出码 2 停下')
  }

  const registry = await preflightRegistry({ baseUrl: options.baseUrl, cookies })
  console.log(`preflight：${registry.package ?? '?'} · ${registry.activeModules.length} 模块 · ${registry.pages.length} 页（cookie 有效）`)

  const env = {
    baseUrl: options.baseUrl,
    gitHead: gitHead(),
    node: process.version,
    playwright: readPlaywrightVersion(),
    chrome: CHROME_PATH,
    chromeFound: existsSync(CHROME_PATH),
    cookieFile: options.cookieFile === '' ? null : displayUserPath(options.cookieFile),
    cookieSource:
      cookies.length === 0 ? 'none' : typeof options.cookie === 'string' && options.cookie.trim() !== '' ? '--cookie' : 'cookies.txt',
    cookieCount: cookies.length,
    targetsSource: targetsInfo.source,
    targetsDrift: targetsInfo.drift,
    registry: { package: registry.package, activeModules: registry.activeModules, pages: registry.pages.length },
    settingsPreferenceOverride:
      'per-context POST /api/settings/describe: ui-theme.preference → system（3080 profile 固定 light；不改 profile、不手改 body 属性）',
    context: { locale: 'zh-CN', reducedMotion: 'reduce', deviceScaleFactor: 1, freshContextPerCombo: true },
    fingerprint: buildFingerprint(),
    startedAt: generatedAt,
    durationMs: null,
  }
  const config = {
    designs: options.designs,
    themes: options.themes,
    viewports: options.viewports,
    viewportNames: options.viewports.map((viewport) => `${viewport.width}x${viewport.height}`),
    outDir: displayPath(outDir),
    baselineDir: displayPath(baselineDir),
    update: options.update,
    axe: options.axe,
    pages: options.pages,
    routes: options.routes ?? null,
    targetsFile: options.routes === undefined && !options.fromManifest ? displayPath(options.targets) : null,
  }

  const axeState = await loadAxe(options)
  if (axeState.AxeBuilder === null) console.log(`axe：跳过（${axeState.reason}）`)
  else console.log('axe：已启用（@axe-core/playwright）')

  mkdirSync(join(outDir, 'screenshots'), { recursive: true })
  const results = []
  const screenshots = []
  const gaps = []
  const pageErrors = []
  const consoleErrors = []
  const failures = []
  const axeReport = { violations: [], pages: 0, errors: [] }

  const browser = await launchBrowser({ headless: true })
  try {
    for (const combo of combos) {
      const { design, mode } = combo
      const rootExpected = expectedRootVars(design, mode)
      const roleTokens = Object.keys(rootExpected.roles)
      const scaleTokens = Object.keys(rootExpected.scales)
      const session = await openComboSession({
        browser,
        baseUrl: options.baseUrl,
        design,
        mode,
        viewport: options.viewports[0],
        cookies,
      })
      console.log(`[${design}/${mode}] 打开（themeLog: ${session.themeLog.join('; ') || 'settings/describe 未改写'}）`)
      try {
        for (const [viewportIndex, viewport] of options.viewports.entries()) {
          if (viewportIndex > 0) {
            await session.page.setViewportSize(viewport)
            await settle(session.page, 300)
          }
          const viewportName = `${viewport.width}x${viewport.height}`
          for (const target of targets) {
            const pageMode = typeof target.key === 'string'
            session.errors.begin()
            let openError = null
            try {
              await switchToTarget(session, target, { timeout: 20000, settleMs: 650 })
            } catch (error) {
              openError = error?.message ?? String(error)
            }
            let probe = null
            if (openError === null) {
              try {
                probe = await probeTarget(session.page, {
                  target,
                  roleTokens,
                  scaleTokens,
                  hostVars: HOST_VARS,
                })
              } catch (error) {
                openError = `读取页面快照失败：${error?.message ?? error}`
              }
            }
            const errorLog = session.errors.take()

            const fileBase = shotFileBase(target, viewport, options.viewports)
            const shotPath = join(outDir, 'screenshots', `${design}__${mode}`, `${fileBase}.png`)
            let screenshot = null
            try {
              mkdirSync(dirname(shotPath), { recursive: true })
              await session.page.screenshot({ path: shotPath, type: 'png', fullPage: false, animations: 'disabled' })
              const buffer = readFileSync(shotPath)
              const basePath = join(baselineDir, `${design}__${mode}`, `${fileBase}.png`)
              const baseline = handleBaseline({ update: options.update, shotPath, basePath })
              screenshot = {
                path: displayPath(shotPath),
                bytes: buffer.length,
                sha256: sha16(buffer),
                baseline,
              }
            } catch (error) {
              openError = openError ?? `截图失败：${error?.message ?? error}`
            }

            let axeResult = null
            if (axeState.AxeBuilder !== null && openError === null && probe !== null) {
              try {
                axeResult = await runAxe(axeState.AxeBuilder, session.page)
                axeReport.pages += 1
                for (const violation of axeResult.violations) {
                  axeReport.violations.push({
                    design,
                    mode,
                    viewport: viewportName,
                    key: target.key ?? target.shotSlug,
                    ...violation,
                  })
                }
              } catch (error) {
                axeReport.errors.push({
                  design,
                  mode,
                  viewport: viewportName,
                  key: target.key ?? target.shotSlug,
                  message: error?.message ?? String(error),
                })
              }
            } else if (axeState.AxeBuilder === null) {
              axeResult = { skipped: true, reason: axeState.reason }
            }

            const evaluated = evaluateTarget({
              target,
              design,
              mode,
              pageMode,
              probe,
              openError,
              errorLog,
              rootExpected,
              screenshot,
              axeResult,
            })
            const checkStats = countChecks(evaluated.checks)
            const resultFailures = evaluated.checks
              .filter((check) => !check.pass)
              .map((check) => ({
                check: check.name,
                category: check.category,
                ...(check.expected !== undefined ? { expected: check.expected } : {}),
                ...(check.actual !== undefined ? { actual: check.actual } : {}),
                ...(check.kind !== undefined ? { kind: check.kind } : {}),
              }))
            const status = resultFailures.length === 0 ? 'pass' : 'fail'
            const record = {
              design,
              mode,
              viewport: viewportName,
              key: target.key ?? null,
              route: target.route,
              module: target.module ?? null,
              label: target.label,
              order: target.order,
              selector: target.selector ?? null,
              marker: target.marker ?? null,
              status,
              checks: checkStats,
              failures: resultFailures,
              gaps: evaluated.gaps,
              elements: summarizeElements(probe),
              errors: {
                console: errorLog.consoleErrors,
                uncaught: errorLog.pageErrors,
                http: errorLog.httpErrors,
                requestFailed: errorLog.failedRequests,
              },
              screenshot,
              axe:
                axeResult === null
                  ? null
                  : axeResult.skipped === true
                    ? { skipped: true, reason: axeResult.reason }
                    : { violations: axeResult.violations.length, passes: axeResult.passes, incomplete: axeResult.incomplete },
            }
            results.push(record)
            if (screenshot !== null) screenshots.push({ design, mode, viewport: viewportName, ...screenshot })
            for (const failure of resultFailures) {
              failures.push({
                design,
                mode,
                viewport: viewportName,
                key: target.key ?? target.shotSlug,
                ...failure,
              })
            }
            for (const gap of evaluated.gaps) {
              gaps.push({
                design,
                mode,
                viewport: viewportName,
                key: target.key ?? target.shotSlug,
                ...gap,
              })
            }
            for (const message of errorLog.consoleErrors) {
              consoleErrors.push({ design, mode, viewport: viewportName, key: target.key ?? target.shotSlug, message })
            }
            const errorKinds = [
              ['uncaught', errorLog.pageErrors],
              ['http', errorLog.httpErrors],
              ['requestFailed', errorLog.failedRequests],
            ]
            for (const [kind, messages] of errorKinds) {
              for (const message of messages) {
                pageErrors.push({ design, mode, viewport: viewportName, key: target.key ?? target.shotSlug, kind, message })
              }
            }
            const gapText = evaluated.gaps.length > 0 ? ` gaps=${evaluated.gaps.map((gap) => gap.kind).join(',')}` : ''
            const failText =
              resultFailures.length > 0
                ? ` FAIL ${resultFailures.slice(0, 4).map((failure) => failure.check).join(',')}${resultFailures.length > 4 ? ` +${resultFailures.length - 4}` : ''}`
                : ''
            console.log(
              `[${design}/${mode}]${options.viewports.length > 1 ? ` ${viewportName}` : ''} ${target.key ?? target.route}: ${status}`
                + ` checks=${checkStats.passed}/${checkStats.total}${gapText}${failText}`,
            )
          }
        }
      } finally {
        await session.close()
      }
    }
  } finally {
    await browser.close().catch(() => {})
  }

  const drift = targetsInfo.drift
  const driftFailures =
    drift !== null && !drift.ok
      ? [
          {
            design: null,
            mode: null,
            viewport: null,
            key: null,
            check: 'targets-drift',
            category: 'targets',
            expected: `targets.json 与 module.json 一致（${drift.expectedCount} 页）`,
            actual:
              `missing=${JSON.stringify(drift.missing)} extra=${JSON.stringify(drift.extra)} changed=${JSON.stringify(drift.changed.map((item) => item.key))}`
              + (drift.note !== undefined ? ` note=${drift.note}` : ''),
          },
        ]
      : []
  const allFailures = [...driftFailures, ...failures]
  const totalChecks = results.reduce((sum, result) => sum + result.checks.total, 0)
  const failedChecks = results.reduce((sum, result) => sum + result.checks.failed, 0)
  const screenshotStats = { expected: targets.length * combos.length * options.viewports.length, produced: screenshots.length, new: 0, pass: 0, diff: 0, updated: 0 }
  for (const record of results) {
    const status = record.screenshot?.baseline?.status
    if (status !== undefined && screenshotStats[status] !== undefined) screenshotStats[status] += 1
  }
  const durationMs = Date.now() - startedAt
  env.durationMs = durationMs
  const exitCode = allFailures.length > 0 ? 1 : 0
  const summary = {
    combinations: combos.length,
    targets: targets.length,
    pages: results.length,
    checks: { total: totalChecks, passed: totalChecks - failedChecks, failed: failedChecks },
    failures: allFailures.length,
    gaps: gaps.length,
    pageErrors: {
      total: pageErrors.length,
      uncaught: pageErrors.filter((entry) => entry.kind === 'uncaught').length,
      http: pageErrors.filter((entry) => entry.kind === 'http').length,
      requestFailed: pageErrors.filter((entry) => entry.kind === 'requestFailed').length,
    },
    consoleErrors: consoleErrors.length,
    screenshots: screenshotStats,
    axe: {
      available: axeState.AxeBuilder !== null,
      skipped: axeState.AxeBuilder === null,
      reason: axeState.reason,
      pages: axeReport.pages,
      violations: axeReport.violations.length,
      errors: axeReport.errors.length,
    },
    targetsDrift: drift,
    exitCode,
    durationMs,
  }

  const targetsSummary = targets.map((target) => ({
    key: target.key ?? null,
    route: target.route,
    module: target.module ?? null,
    label: target.label,
    order: target.order,
    selector: target.selector ?? null,
    marker: target.marker ?? null,
    package: target.package ?? null,
  }))

  const expectedDocument = buildExpectedStylesDocument({ combos, targets, generatedAt })
  const diffReport = {
    tool: 'tools/design/visual/check.mjs',
    version: 2,
    generatedAt,
    command,
    env,
    config,
    summary,
    targetsDrift: drift,
    failures: allFailures,
    gaps,
    pageErrors,
    consoleErrors,
    screenshots,
    axe: {
      available: axeState.AxeBuilder !== null,
      skipped: axeState.AxeBuilder === null,
      reason: axeState.reason,
      pages: axeReport.pages,
      errors: axeReport.errors,
      violations: axeReport.violations,
    },
  }
  const report = {
    tool: 'tools/design/visual/check.mjs',
    version: 2,
    generatedAt,
    command,
    env,
    config,
    targets: targetsSummary,
    targetsDrift: drift,
    counts: {
      targets: targets.length,
      pageTargets: targets.filter((target) => typeof target.key === 'string').length,
      routeTargets: targets.filter((target) => typeof target.key !== 'string').length,
      designs: options.designs.length,
      themes: options.themes.length,
      viewports: options.viewports.length,
      combinations: combos.length,
      expectedScreenshots: screenshotStats.expected,
      screenshots: screenshotStats.produced,
    },
    summary,
    results,
  }
  mkdirSync(outDir, { recursive: true })
  writeFileSync(join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  writeFileSync(join(outDir, 'expected-styles.json'), `${JSON.stringify(expectedDocument, null, 2)}\n`, 'utf8')
  writeFileSync(join(outDir, 'diff-report.json'), `${JSON.stringify(diffReport, null, 2)}\n`, 'utf8')

  console.log('')
  console.log(
    `完成：${results.length} 页次，${screenshots.length}/${screenshotStats.expected} 张截图，`
      + `检查 ${totalChecks} 项（失败 ${failedChecks}），失败项 ${allFailures.length}，缺口 ${gaps.length}，`
      + `页面错误 ${pageErrors.length}，axe ${axeState.AxeBuilder === null ? `跳过（${axeState.reason}）` : `${axeReport.violations.length} 条违规`}`,
  )
  console.log(
    `  截图：new ${screenshotStats.new} / pass ${screenshotStats.pass} / diff ${screenshotStats.diff} / updated ${screenshotStats.updated}`,
  )
  console.log(`  耗时：${(durationMs / 1000).toFixed(1)}s；退出码：${exitCode}`)
  console.log(`  报告：${displayPath(join(outDir, 'report.json'))}、${displayPath(join(outDir, 'diff-report.json'))}、${displayPath(join(outDir, 'expected-styles.json'))}`)
  return exitCode
}

function readPlaywrightVersion() {
  try {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'node_modules', 'playwright', 'package.json'), 'utf8'))
    return pkg.version ?? null
  } catch {
    return null
  }
}

async function main() {
  let options
  try {
    options = parseArgs(process.argv.slice(2))
  } catch (error) {
    console.error(error?.message ?? error)
    return 2
  }
  if (options.help === true) return 0
  try {
    return await run(options)
  } catch (error) {
    if (error instanceof EnvironmentError) {
      console.error(`环境/用法问题：${error.message}`)
      return 2
    }
    console.error(`检查失败：${error?.stack ?? error}`)
    return 1
  }
}

main()
  .then((code) => {
    process.exitCode = code
  })
  .catch((error) => {
    console.error(`检查失败：${error?.stack ?? error}`)
    process.exitCode = 1
  })
