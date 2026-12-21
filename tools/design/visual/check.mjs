#!/usr/bin/env node
// tools/design/visual/check.mjs —— 可选视觉回归 + 无障碍（axe）检查
//
// 针对 7 个 DSH 前端插件的页面：按 targets.json（或 --routes）打开页面，
// 在每个 viewport × theme 下截图并与 baseline/ 对比，同时跑 axe（wcag2a/wcag2aa），
// 最后写 out/report.json。
//
// 依赖不写进 package.json：运行时动态 import `playwright` 和 `@axe-core/playwright`，
// 缺失时打印安装命令并以退出码 2 结束。
//
// 退出码：0 通过；1 有 axe 违规 / 截图差异 / 页面错误；2 缺少可选依赖。

import { existsSync } from 'node:fs'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..', '..', '..')
const DEFAULT_ROUTES = join(HERE, 'targets.json')
const BASELINE_DIR = join(HERE, 'baseline')
const DEFAULT_OUT = join(HERE, 'out')
const DEFAULT_THEMES = ['stone', 'mist', 'paper']
const DEFAULT_VIEWPORTS = ['1440x900', '390x844']
const INSTALL_COMMAND =
  'pnpm add -D -w playwright @axe-core/playwright && pnpm exec playwright install chromium'

const HELP = `用法：
  node tools/design/visual/check.mjs [选项]

选项：
  --base-url <url>         DSH Web 地址，默认 http://127.0.0.1:3080
  --routes <spec>          逗号分隔的路由列表，或 targets JSON 文件路径（默认 targets.json）
  --out <dir>              输出目录，默认 tools/design/visual/out
  --update                 把本次截图写入 baseline/（不改 axe 判定）
  --themes <list>          逗号分隔主题，默认 stone,mist,paper
  --viewports <list>       逗号分隔视口，默认 1440x900,390x844
  --cookie-file <file>     Netscape cookies.txt（取 dsh-auth 行）；默认读 DSH_VISUAL_COOKIE_FILE
  --cookie <name=value>    直接传 cookie；默认读 DSH_VISUAL_COOKIE
  -h, --help               显示本帮助

依赖（不写进 package.json，需手动装）：
  ${INSTALL_COMMAND}

说明：
  * 截图存到 out/screenshots/<slug>/<theme>__<WxH>.png；
    基线存到 baseline/<slug>/<theme>__<WxH>.png（入库）。
  * 没有基线时记为 new（不算失败），用 --update 生成基线。
  * 对比是 PNG 字节 diff；需要像素级比较请改用 Playwright 的 toHaveScreenshot。
  * 主题通过 document.documentElement.dataset.dsDesign 与
    localStorage['dsh-design-system:design'] 切换。
`

function printHelp() {
  process.stdout.write(HELP)
}

function parseArgs(argv) {
  const options = {
    baseUrl: 'http://127.0.0.1:3080',
    routes: DEFAULT_ROUTES,
    out: DEFAULT_OUT,
    update: false,
    themes: DEFAULT_THEMES,
    viewports: DEFAULT_VIEWPORTS,
    cookieFile: process.env.DSH_VISUAL_COOKIE_FILE ?? '',
    cookie: process.env.DSH_VISUAL_COOKIE ?? '',
    help: false,
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--update') {
      options.update = true
      continue
    }
    if (arg === '--help' || arg === '-h') {
      options.help = true
      continue
    }
    if (!arg.startsWith('--')) throw new Error(`未知参数：${arg}`)

    const eq = arg.indexOf('=')
    const key = eq === -1 ? arg.slice(2) : arg.slice(2, eq)
    let value
    if (eq !== -1) {
      value = arg.slice(eq + 1)
    } else {
      value = argv[++i]
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`缺少参数值：--${key}`)
      }
    }

    switch (key) {
      case 'base-url':
        options.baseUrl = value
        break
      case 'routes':
        options.routes = value
        break
      case 'out':
        options.out = value
        break
      case 'themes':
        options.themes = value.split(',').map((s) => s.trim()).filter(Boolean)
        break
      case 'viewports':
        options.viewports = value.split(',').map((s) => s.trim()).filter(Boolean)
        break
      case 'cookie-file':
        options.cookieFile = value
        break
      case 'cookie':
        options.cookie = value
        break
      default:
        throw new Error(`未知参数：--${key}`)
    }
  }

  if (options.themes.length === 0) throw new Error('--themes 不能为空')
  if (options.viewports.length === 0) throw new Error('--viewports 不能为空')
  try {
    new URL(options.baseUrl)
  } catch {
    throw new Error(`--base-url 不是合法 URL：${options.baseUrl}`)
  }
  return options
}

function parseViewport(spec) {
  const match = /^(\d+)x(\d+)$/i.exec(spec.trim())
  if (!match) throw new Error(`无效 viewport：${spec}（格式为 宽x高，例如 1440x900）`)
  const width = Number(match[1])
  const height = Number(match[2])
  if (width <= 0 || height <= 0) throw new Error(`无效 viewport：${spec}`)
  return { width, height }
}

function makeSlug(value) {
  const slug = String(value)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug || 'target'
}

function normalizeTarget(entry, index) {
  if (!entry || typeof entry !== 'object') {
    throw new Error(`targets[${index}] 必须是对象`)
  }
  const route =
    typeof entry.route === 'string' && entry.route.trim() ? entry.route.trim() : '/'
  const pkg = typeof entry.package === 'string' ? entry.package.trim() : ''
  const label =
    typeof entry.label === 'string' && entry.label.trim()
      ? entry.label.trim()
      : pkg || route
  return {
    package: pkg,
    route,
    label,
    slug: makeSlug(pkg || route || `target-${index + 1}`),
    click: typeof entry.click === 'string' && entry.click ? entry.click : undefined,
    waitFor:
      typeof entry.waitFor === 'string' && entry.waitFor ? entry.waitFor : undefined,
  }
}

async function loadTargets(spec) {
  const maybePath = resolve(process.cwd(), spec)
  let isFile = false
  try {
    isFile = (await stat(maybePath)).isFile()
  } catch {
    isFile = false
  }

  if (isFile || spec.trim().toLowerCase().endsWith('.json')) {
    let raw
    try {
      raw = await readFile(maybePath, 'utf8')
    } catch (error) {
      throw new Error(`读不到 routes 文件：${maybePath}（${error.message}）`)
    }
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch (error) {
      throw new Error(`routes 文件不是合法 JSON：${maybePath}（${error.message}）`)
    }
    const list = Array.isArray(parsed) ? parsed : parsed?.targets
    if (!Array.isArray(list) || list.length === 0) {
      throw new Error(`routes 文件里没有非空的 targets 数组：${maybePath}`)
    }
    return list.map((entry, index) => normalizeTarget(entry, index))
  }

  const routes = spec.split(',').map((s) => s.trim()).filter(Boolean)
  if (routes.length === 0) throw new Error('--routes 为空')
  return routes.map((route, index) => normalizeTarget({ route }, index))
}

function dedupeSlugs(targets) {
  const seen = new Map()
  for (const target of targets) {
    const count = seen.get(target.slug) ?? 0
    seen.set(target.slug, count + 1)
    if (count > 0) target.slug = `${target.slug}-${count + 1}`
  }
  return targets
}

function targetUrl(baseUrl, route) {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`
  return new URL(route.replace(/^\/+/, ''), base).toString()
}

function parseCookieFile(raw) {
  for (const line of raw.split(/\r?\n/)) {
    if (!line) continue
    if (line.startsWith('#') && !line.startsWith('#HttpOnly_')) continue
    const clean = line.startsWith('#HttpOnly_')
      ? line.slice('#HttpOnly_'.length)
      : line
    const fields = clean.split('\t')
    if (fields.length >= 7 && fields[5] === 'dsh-auth') {
      return { name: fields[5], value: fields[6] }
    }
  }
  return undefined
}

async function loadCookie(cookieFile, cookieValue) {
  if (cookieValue) {
    const eq = cookieValue.indexOf('=')
    if (eq <= 0) throw new Error('--cookie 需要 name=value 形式')
    return { name: cookieValue.slice(0, eq), value: cookieValue.slice(eq + 1) }
  }
  if (!cookieFile) return undefined
  let raw
  try {
    raw = await readFile(cookieFile, 'utf8')
  } catch (error) {
    throw new Error(`读不到 cookie 文件：${cookieFile}（${error.message}）`)
  }
  const cookie = parseCookieFile(raw)
  if (!cookie) {
    console.error(`提示：cookie 文件里没有 dsh-auth 行：${cookieFile}`)
  }
  return cookie
}

async function loadDeps() {
  try {
    const playwright = await import('playwright')
    const axeModule = await import('@axe-core/playwright')
    const AxeBuilder =
      typeof axeModule.default === 'function'
        ? axeModule.default
        : axeModule.AxeBuilder ?? axeModule.default?.AxeBuilder
    if (!playwright.chromium || typeof AxeBuilder !== 'function') {
      throw new Error('模块导出不符合预期（需要 playwright.chromium 与 AxeBuilder）')
    }
    return { chromium: playwright.chromium, AxeBuilder }
  } catch (error) {
    console.error('缺少可选依赖：playwright 和/或 @axe-core/playwright。')
    console.error(`原因：${error?.message ?? error}`)
    console.error('安装命令（不会写进 package.json，需要手动执行）：')
    console.error(`  ${INSTALL_COMMAND}`)
    process.exit(2)
  }
}

async function applyTheme(page, theme) {
  await page.evaluate((design) => {
    document.documentElement.dataset.dsDesign = design
    try {
      window.localStorage.setItem('dsh-design-system:design', design)
    } catch {
      // localStorage 不可用时只靠 dataset
    }
  }, theme)
}

async function settle(page) {
  await page.evaluate(async () => {
    if (document.fonts?.ready) await document.fonts.ready
    await new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve))
    })
  })
  await page.waitForTimeout(150)
}

async function runAxe(AxeBuilder, page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze()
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

// 简单的 PNG 字节对比。压缩流里一个字节的差异可能对应很多像素，
// 所以这里只用于“变没变”的门禁；像素级对比请用 Playwright 的 toHaveScreenshot。
function comparePng(baseline, current) {
  if (baseline.equals(current)) return { equal: true }
  const min = Math.min(baseline.length, current.length)
  const max = Math.max(baseline.length, current.length)
  let diffBytes = 0
  let firstDiffIndex = -1
  for (let i = 0; i < min; i++) {
    if (baseline[i] !== current[i]) {
      diffBytes += 1
      if (firstDiffIndex === -1) firstDiffIndex = i
    }
  }
  diffBytes += max - min
  if (firstDiffIndex === -1) firstDiffIndex = min
  return {
    equal: false,
    baselineBytes: baseline.length,
    currentBytes: current.length,
    diffBytes,
    diffRatio: max === 0 ? 0 : Number((diffBytes / max).toFixed(6)),
    firstDiffIndex,
    note: '按 PNG 字节比较（压缩流差异 ≠ 像素差异）；像素级比较请用 Playwright toHaveScreenshot 或 pixelmatch。',
  }
}

function displayPath(path) {
  const rel = relative(REPO_ROOT, path)
  return rel && !rel.startsWith('..') ? rel : path
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    printHelp()
    return 0
  }

  const { chromium, AxeBuilder } = await loadDeps()
  const targets = dedupeSlugs(await loadTargets(options.routes))
  const viewports = options.viewports.map(parseViewport)
  const outDir = resolve(options.out)
  const shotsDir = join(outDir, 'screenshots')
  const reportPath = join(outDir, 'report.json')

  await mkdir(shotsDir, { recursive: true })

  const cookie = await loadCookie(options.cookieFile, options.cookie)
  if (!cookie) {
    console.error('提示：未提供 dsh-auth cookie；如果 DSH 需要登录，截图可能停在登录页。')
  }

  const browser = await chromium.launch({ headless: true })
  const context = await browser.newContext({
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
  })
  if (cookie) {
    const baseOrigin = new URL(options.baseUrl).origin
    await context.addCookies([
      { name: cookie.name, value: cookie.value, url: `${baseOrigin}/` },
    ])
  }

  const results = []
  let screenshotCount = 0
  let passedScreenshots = 0
  let screenshotFailures = 0
  let newBaselines = 0
  let updatedBaselines = 0
  let axeViolations = 0
  let axeViolationNodes = 0
  let errors = 0

  try {
    for (const target of targets) {
      const url = targetUrl(options.baseUrl, target.route)
      const entry = {
        package: target.package,
        label: target.label,
        route: target.route,
        url,
        slug: target.slug,
        screenshots: [],
        axe: [],
        errors: [],
      }

      for (const viewport of viewports) {
        const viewportName = `${viewport.width}x${viewport.height}`
        for (const theme of options.themes) {
          const fileName = `${theme}__${viewportName}.png`
          const baselinePath = join(BASELINE_DIR, target.slug, fileName)
          const shotPath = join(shotsDir, target.slug, fileName)
          const page = await context.newPage()
          try {
            await page.setViewportSize(viewport)
            await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 })
            await page.waitForSelector('body', { state: 'attached', timeout: 15_000 })
            await applyTheme(page, theme)
            if (target.waitFor) {
              await page.waitForSelector(target.waitFor, { timeout: 15_000 })
            }
            if (target.click) {
              await page.click(target.click)
              await page.waitForTimeout(150)
            }
            await settle(page)

            const buffer = await page.screenshot({
              type: 'png',
              fullPage: false,
              animations: 'disabled',
            })
            await mkdir(dirname(shotPath), { recursive: true })
            await writeFile(shotPath, buffer)
            screenshotCount += 1

            const record = {
              theme,
              viewport: viewportName,
              file: displayPath(shotPath),
              baseline: displayPath(baselinePath),
              bytes: buffer.length,
              status: 'ok',
            }

            if (options.update) {
              await mkdir(dirname(baselinePath), { recursive: true })
              await writeFile(baselinePath, buffer)
              record.status = 'updated'
              updatedBaselines += 1
            } else if (existsSync(baselinePath)) {
              const baseline = await readFile(baselinePath)
              const diff = comparePng(baseline, buffer)
              if (diff.equal) {
                record.status = 'pass'
                passedScreenshots += 1
              } else {
                record.status = 'diff'
                record.diff = diff
                screenshotFailures += 1
              }
            } else {
              record.status = 'new'
              record.note = '没有 baseline；用 --update 生成基线'
              newBaselines += 1
            }

            const axeResult = await runAxe(AxeBuilder, page)
            const violationNodes = axeResult.violations.reduce(
              (count, violation) => count + violation.nodes.length,
              0,
            )
            axeViolations += axeResult.violations.length
            axeViolationNodes += violationNodes
            entry.axe.push({
              theme,
              viewport: viewportName,
              violationNodes,
              violations: axeResult.violations,
              passes: axeResult.passes,
              incomplete: axeResult.incomplete,
            })

            entry.screenshots.push(record)
          } catch (error) {
            errors += 1
            entry.errors.push({
              theme,
              viewport: viewportName,
              message: error?.message ?? String(error),
            })
          } finally {
            await page.close().catch(() => {})
          }
        }
      }

      results.push(entry)
    }
  } finally {
    await context.close().catch(() => {})
    await browser.close().catch(() => {})
  }

  const report = {
    generatedAt: new Date().toISOString(),
    baseUrl: options.baseUrl,
    routes: options.routes,
    themes: options.themes,
    viewports: options.viewports,
    update: options.update,
    baselineDir: displayPath(BASELINE_DIR),
    outDir: displayPath(outDir),
    summary: {
      targets: targets.length,
      screenshots: screenshotCount,
      screenshotPassed: passedScreenshots,
      screenshotDiffs: screenshotFailures,
      screenshotNew: newBaselines,
      screenshotUpdated: updatedBaselines,
      axeViolations,
      axeViolationNodes,
      errors,
    },
    results,
  }

  await mkdir(outDir, { recursive: true })
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')

  console.log(
    `视觉/无障碍检查完成：${targets.length} 个目标，${screenshotCount} 张截图（${viewports.length} 视口 × ${options.themes.length} 主题）`,
  )
  console.log(
    `  截图：pass ${passedScreenshots} / diff ${screenshotFailures} / new ${newBaselines} / updated ${updatedBaselines}`,
  )
  console.log(`  axe：${axeViolations} 条规则违规，${axeViolationNodes} 个节点`)
  if (errors > 0) console.log(`  页面错误：${errors}`)
  console.log(`  报告：${displayPath(reportPath)}`)

  return screenshotFailures > 0 || axeViolations > 0 || errors > 0 ? 1 : 0
}

main()
  .then((code) => {
    process.exitCode = code
  })
  .catch((error) => {
    console.error(`检查失败：${error?.stack ?? error}`)
    process.exitCode = 1
  })
