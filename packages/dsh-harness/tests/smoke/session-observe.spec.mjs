/**
 * 隔离浏览器冒烟：会话观测（session-observe）鼠标悬停气泡 / Esc 收起 / 工具抽屉焦点恢复。
 *
 * 验收命令：
 *   根入口：pnpm verify:smoke
 *   包目录：pnpm exec playwright test tests/smoke --workers=1
 *
 * 口径说明：
 * - 复用 K13 `start-dsh.mjs` 的隔离装配与启动流程；默认只构建当前源码的隔离 stage 副本再 link 安装，
 *   绝不自动拾取 build/release 下的旧 tarball；只有显式 `K13_PACKAGE_SOURCE` 才改装发布态 tarball。
 *   显式拒绝 `K13_PACKAGE_OVERRIDE`（并固定传 `overrides: {}`），防止外部变量偷换被测包。
 * - 仅本 smoke 调用传 `prepareRuntime: false`（不下载/安装 Horon uv 运行时，不连外部模型网络）；
 *   K13 `startDshEnvironment` 默认 `prepareRuntime: true` 保持不变。
 * - 会话数据：直接往隔离 `DSH_HOME/sessions` 落盘两条纯合成 V4 会话日志（DSH format catalog 编码 +
 *   双帧 zstd，落盘前全量校验、落盘后经 JsonlSessionPersistence 实测可读）。宿主读取层
 *   `sessionController.list` / `sessionQuery.readSession`、五区折叠、`/context-domains/api/observe/*`
 *   与浏览器真实 DOM 全部走真链路，**没有 API route 拦截或伪造响应**。
 * - 隔离与安全：每轮 mkdtemp 随机目录 + 端口 0 探测随机端口（避开 3080/13080/13187）；显式覆盖继承的
 *   DSH_HOME 并核对子进程 environ；只在 Node 侧用 token 换一次 cookie，浏览器只访问干净 origin URL，
 *   不开 trace，不打印 token/cookie，不触碰真实 ~/.dsh、真实会话与真实 profile。模块加载阶段零文件副作用，
 *   结束只清自身进程组与本轮临时目录。
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { expect, test } from 'playwright/test'
import { COCKPIT_ENTRY } from '../pages/page-catalog.mjs'
import {
  createSecretRedactor,
  exchangeTokenCookies,
  pickFreePort,
  resolveSmokeChrome,
  resolveSmokeDshBin,
  resolveSmokePackageSource,
  seedSyntheticSessions,
} from '../pages/smoke-helpers.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const inheritedDshHome = process.env.DSH_HOME ?? null

// 纯参数解析/拒绝（模块加载阶段不建目录、不改 env）：非法来源配置在起任何进程前就失败。
if ((process.env.K13_PACKAGE_OVERRIDE ?? '').trim() !== '') {
  throw new Error('拒绝运行：浏览器冒烟不接受 K13_PACKAGE_OVERRIDE（请清空后重跑）')
}
const dshBin = resolveSmokeDshBin(process.env)
const chromePath = resolveSmokeChrome(process.env)
const packageSource = resolveSmokePackageSource(process.env)

const state = {
  redactor: createSecretRedactor(),
  k13: null,
  env: null,
  context: null,
  page: null,
  origin: '',
  runRoot: '',
  port: 0,
  packageSource,
  installMode: '',
  artifact: '',
  pageErrors: [],
  observeFailures: [],
}

test.describe.configure({ mode: 'serial' })
test.use({
  trace: 'off',
  screenshot: 'off',
  launchOptions: { ...(chromePath !== undefined ? { executablePath: chromePath } : {}), args: ['--no-sandbox'] },
})
test.setTimeout(90_000)

async function dismissStartupDialogs(page) {
  for (const [name, timeout] of [['继续', 6000], ['关闭', 5000]]) {
    const button = page.getByRole('dialog').getByRole('button', { name })
    const deadline = Date.now() + timeout
    while (Date.now() < deadline) {
      if ((await button.count()) > 0) {
        await button.first().click().catch(() => {})
        await page.waitForTimeout(250)
        break
      }
      await page.waitForTimeout(100)
    }
  }
}

async function openSessionObservePage(page) {
  await page.goto(`${state.origin}/`, { waitUntil: 'domcontentloaded' })
  await expect(page.locator(COCKPIT_ENTRY.collectionRow).first(), '左栏集合入口可见（已用 cookie 免 token URL 登录）').toBeVisible({ timeout: 30_000 })
  expect(new URL(page.url()).searchParams.get('token'), '浏览器地址栏不含 token 参数').toBeNull()
  await dismissStartupDialogs(page)

  await page.evaluate(() => {
    try { localStorage.setItem('dsh-cockpit:active', 'session-observe') } catch { /* 忽略存储不可用 */ }
  })

  const row = page.locator(COCKPIT_ENTRY.collectionRow).first()
  await row.hover({ timeout: 10_000 })
  await page.waitForTimeout(300)
  const isFlyOpen = () => page.evaluate((sel) => document.querySelector(sel)?.hidden === false, COCKPIT_ENTRY.fly)
  if (!(await isFlyOpen())) {
    await row.click({ timeout: 10_000 })
    await page.waitForTimeout(300)
  }
  if (await isFlyOpen()) {
    await page.locator(COCKPIT_ENTRY.flyItem).first().click({ timeout: 10_000 })
  } else if ((await page.locator(COCKPIT_ENTRY.root).count()) === 0) {
    await page.locator('[data-plugin="dsh-harness"][data-slot-item]').first().click({ timeout: 10_000 })
  }
  await expect(page.locator(COCKPIT_ENTRY.root)).toBeVisible({ timeout: 20_000 })

  const tabs = page.locator(COCKPIT_ENTRY.tab)
  await tabs.first().waitFor({ state: 'visible', timeout: 10_000 })
  const labels = (await tabs.allTextContents()).map((text) => text.trim())
  const index = labels.indexOf('会话观测')
  expect(index, `驾驶舱标签应含「会话观测」，实际：${labels.join(' | ')}`).toBeGreaterThanOrEqual(0)
  await tabs.nth(index).click()
  await expect(page.locator('[data-testid="session-observe-page"]')).toBeVisible({ timeout: 20_000 })
  await expect.poll(() => page.evaluate(() => localStorage.getItem('dsh-cockpit:active'))).toBe('session-observe')
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000)
  try {
    const tmpBaseRaw = (process.env.SMOKE_ISO_BASE ?? '').trim()
    const tmpBase = tmpBaseRaw === '' ? os.tmpdir() : path.resolve(tmpBaseRaw)
    mkdirSync(tmpBase, { recursive: true })
    // 每轮独立随机临时目录；runRoot 由 mkdtemp 新建，绝不等于真实 ~/.dsh 或其祖先。
    const runRoot = mkdtempSync(path.join(tmpBase, 'dsh-smoke-'))
    const realHomeDotDsh = path.resolve(os.homedir(), '.dsh')
    if (path.resolve(runRoot) === realHomeDotDsh || realHomeDotDsh.startsWith(`${path.resolve(runRoot)}${path.sep}`)) {
      throw new Error('拒绝运行：随机隔离目录与真实 ~/.dsh 重叠')
    }
    state.runRoot = runRoot
    const isoRoot = path.join(runRoot, 'iso')
    const isoDshHome = path.join(isoRoot, 'home')
    const port = await pickFreePort()
    state.port = port

    // 在 import K13 start-dsh.mjs 之前把坐标全部钉死（模块级常量从 env 读取），并覆盖 runner 自身的 DSH_HOME。
    process.env.K13_PACKAGE_OVERRIDE = ''
    delete process.env.K13_PACKAGE_OVERRIDE
    process.env.K13_ISO_ROOT = isoRoot
    process.env.K13_PORT = String(port)
    process.env.K13_DSH_BIN = dshBin
    if (packageSource !== null) process.env.K13_PACKAGE_SOURCE = packageSource
    else delete process.env.K13_PACKAGE_SOURCE
    process.env.DSH_HOME = isoDshHome
    // 防止 agent 外壳导出的 profile 指针把子进程引向真实 profile；禁用遥测减少无关网络。
    delete process.env.DSH_PROFILE_DIR
    process.env.DSH_TELEMETRY_DISABLED = process.env.DSH_TELEMETRY_DISABLED ?? '1'
    expect(path.resolve(process.env.DSH_HOME)).toBe(path.resolve(isoDshHome))
    expect(inheritedDshHome === null || path.resolve(isoDshHome) !== path.resolve(inheritedDshHome)).toBe(true)

    // 加 query 强制新模块实例：即使与 K13 pages.spec 同 worker 加载，也只用本次随机坐标，绝不串 13187/iso-k13。
    const k13 = await import(`${pathToFileURL(path.join(HERE, '../pages/start-dsh.mjs')).href}?smokeRun=${encodeURIComponent(path.basename(runRoot))}`)
    if (path.resolve(k13.ISO_DSH_HOME) !== path.resolve(isoDshHome) || k13.PORT !== port) {
      throw new Error(`start-dsh.mjs 未采用 smoke 隔离坐标：ISO_DSH_HOME=${k13.ISO_DSH_HOME} PORT=${k13.PORT}`)
    }
    k13.assertIsolatedHome()
    state.k13 = k13

    const mainSessionId = `smoke-observe-main-${path.basename(runRoot).slice(-6)}`
    const secondSessionId = `smoke-observe-side-${path.basename(runRoot).slice(-6)}`
    state.env = await k13.startDshEnvironment({
      overrides: {},
      // 仅本 smoke 显式跳过 Horon 运行时安装（不改 K13 默认）；会话读取不依赖 Horon Python 服务。
      prepareRuntime: false,
      beforeStartDsh: async ({ isoDshHome: homeDir }) => {
        await seedSyntheticSessions({
          dshHome: homeDir,
          dshBin,
          cwd: path.join(runRoot, 'smoke-workdir'),
          specs: [{ sessionId: mainSessionId, tag: '甲' }, { sessionId: secondSessionId, tag: '乙' }],
        })
      },
    })

    const exchanged = await exchangeTokenCookies(state.env.tokenUrl, port, state.redactor)
    state.origin = exchanged.origin

    // 宿主 API 预检：证明合成会话已被真实 sessionController/sessionQuery 读取且折叠完成（轮询最多 20s）。
    let apiOk = false
    let lastStatus = 0
    const apiDeadline = Date.now() + 20_000
    while (Date.now() < apiDeadline) {
      try {
        const res = await fetch(`${state.origin}/context-domains/api/observe/session?sessionId=${encodeURIComponent(mainSessionId)}`, {
          headers: { cookie: exchanged.cookieHeader },
        })
        lastStatus = res.status
        if (res.status === 200) {
          const body = await res.json()
          const value = body?.value
          if (body?.ok === true && value?.systemPrompt?.items?.length === 3 && value?.tools?.items?.length === 2) {
            apiOk = true
            break
          }
        }
      } catch { /* 尚未就绪，稍后重试 */ }
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
    expect(apiOk, `合成会话详情应能通过宿主真实接口读取（最后 HTTP ${lastStatus}）`).toBe(true)

    // 浏览器只用干净 origin URL + 会话 cookie；手动 newContext 且不启用 tracing，trace 绝不落盘认证信息。
    state.context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
    await state.context.addCookies(exchanged.cookies)
    state.page = await state.context.newPage()
    state.page.on('pageerror', (error) => state.pageErrors.push(state.redactor.redact(error?.message ?? String(error))))
    state.page.on('response', (response) => {
      const url = response.url()
      if (response.status() >= 400 && url.includes('/context-domains/api/observe/')) {
        state.observeFailures.push(`${response.request().method()} ${state.redactor.redact(url)} -> ${response.status()}`)
      }
    })

    await openSessionObservePage(state.page)
    const page = state.page
    const select = page.locator('select[aria-label="会话"]')
    await expect(select).toBeEnabled({ timeout: 15_000 })
    await expect(select.locator(`option[value="${mainSessionId}"]`)).toHaveCount(1)
    await select.selectOption(mainSessionId)
    // 正文段（.cdx-so-seg）核对内容到达；提示触发器（[data-tip]）在 v4 为轨道节点、v3 为正文段。
    await expect(page.locator('#cdx-so-pane-system .cdx-so-flow .cdx-so-seg')).toHaveCount(3, { timeout: 15_000 })
    await expect(page.locator('#cdx-so-pane-system .cdx-so-flow .cdx-so-seg').first()).toContainText('SMOKE-PERSONA-甲')
    await expect(page.locator('#cdx-so-pane-system [data-tip]')).toHaveCount(3)

    // 核对实际装进 profile 的就是本轮声明的来源（tarball 或本轮隔离源码 stage），不被其它路径偷换。
    expect(state.env.installed.map((item) => item.packageName)).toEqual(['dsh-harness'])
    const installedPkg = state.env.installed[0]
    if (packageSource !== null) {
      state.installMode = 'tarball'
      state.artifact = packageSource
      expect(installedPkg.source).toBe(packageSource)
      expect(installedPkg.linkTarget).toBeNull()
    } else {
      state.installMode = 'source-stage-link'
      state.artifact = state.env.harnessStage
      expect(installedPkg.source).toBeUndefined()
      expect(typeof installedPkg.linkTarget === 'string' && path.resolve(installedPkg.linkTarget).startsWith(`${path.resolve(isoRoot)}${path.sep}`)).toBe(true)
    }
    console.log(`[smoke] 隔离会话观测就绪：mode=${state.installMode} artifact=${state.artifact} version=${installedPkg.version} origin=${state.origin} DSH_HOME=${k13.ISO_DSH_HOME} session=${mainSessionId}`)
  } catch (error) {
    // beforeAll 自身失败时立即收尸清目录（覆盖 afterAll 不会被执行的极端情况），错误信息统一脱敏。
    await cleanupResources().catch(() => {})
    throw new Error(state.redactor.redact(error?.message ?? String(error)))
  }
})

async function cleanupResources() {
  const problems = []
  if (state.context) {
    const ctx = state.context
    state.context = null
    await ctx.close().catch((error) => problems.push(state.redactor.redact(error?.message ?? String(error))))
  }
  if (state.env) {
    const env = state.env
    state.env = null
    const result = await env.stop({ keepArtifacts: false }).catch((error) => ({ errors: [state.redactor.redact(error?.message ?? String(error))] }))
    for (const item of result.errors ?? []) problems.push(item)
  }
  if (state.runRoot !== '') {
    try {
      // 只删本轮 mkdtemp 自建的 runRoot（DSH_HOME、stage、certs、artifacts 全部在其中），不碰任何外部目录。
      rmSync(state.runRoot, { recursive: true, force: true })
    } catch (error) {
      problems.push(`删除本轮临时目录失败：${state.redactor.redact(error?.message ?? String(error))}`)
    }
  }
  if (state.k13 && state.port > 0 && (await state.k13.portInUse(state.port))) {
    problems.push(`清理后随机端口 ${state.port} 仍被占用`)
  }
  return problems
}

test.afterAll(async () => {
  const problems = await cleanupResources()
  if (problems.length > 0) throw new Error(`冒烟清理未完成：\n${problems.join('\n')}`)
})

test('真实鼠标 hover [data-tip] 轨道节点出提示气泡，焦点不在触发器上时按 Esc 气泡消失', async () => {
  const page = state.page
  // [data-tip] 同时兼容 v3 正文段与 v4 轨道圆球节点；主路径 v4 下即右侧轨道节点（正文段不再带 data-tip）。
  const pane = page.locator('#cdx-so-pane-system')
  const triggers = pane.locator('[data-tip]')
  await expect(triggers).toHaveCount(3)
  const trigger = triggers.first()
  await expect(trigger).toBeVisible()
  expect(await trigger.getAttribute('title'), '提示触发器不应使用原生 title').toBeNull()
  const dataTip = await trigger.getAttribute('data-tip')
  expect(dataTip).toContain('persona:main')
  await expect(page.getByRole('tooltip')).toHaveCount(0)

  await page.mouse.move(3, 3)
  await trigger.hover()
  const tooltip = page.getByRole('tooltip')
  await expect(tooltip).toHaveCount(1, { timeout: 5_000 })
  await expect(tooltip).toBeVisible()
  await expect(tooltip).toContainText('persona:main')
  await expect(tooltip).toContainText('字节')
  expect(await tooltip.textContent()).toBe(dataTip)
  const tipId = await tooltip.getAttribute('id')
  expect(await trigger.getAttribute('aria-describedby')).toBe(tipId)

  // 焦点不在触发器上（纯鼠标悬停，未点击、未 focus；也不落在正文段上）。
  await expect(trigger).not.toBeFocused()
  const focusOnTrigger = await page.evaluate(() => {
    const el = document.activeElement
    return el !== null && (el.hasAttribute('data-tip') || el.classList.contains('cdx-so-seg'))
  })
  expect(focusOnTrigger, '按 Esc 前焦点不应位于任何提示触发器或正文段上').toBe(false)

  await page.keyboard.press('Escape')
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  expect(await trigger.getAttribute('aria-describedby')).toBeNull()
  // 鼠标指针仍停在原触发器上（排除 mouseleave 造成的假阴性），证明 Esc 事件本身收起气泡。
  expect(await trigger.evaluate((el) => el.matches(':hover')), 'Esc 后鼠标仍悬停在原触发器上').toBe(true)
})

test('键盘 focus 轨道触发器即时出气泡、blur 收起，自动注入轨道悬停与离开行为正确', async () => {
  const page = state.page
  const trigger = page.locator('#cdx-so-pane-system [data-tip]').nth(1)
  await page.mouse.move(3, 3)
  await trigger.focus()
  await expect(page.getByRole('tooltip')).toHaveCount(1)
  await expect(page.getByRole('tooltip')).toContainText('horon:policy')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  await expect(trigger).toBeFocused()

  // Esc 只收起气泡不抢焦点；重新触发聚焦需先 blur 再 focus（与真实 Tab 离开再回来一致）。
  await trigger.blur()
  await expect(trigger).not.toBeFocused()
  await trigger.focus()
  await expect(page.getByRole('tooltip')).toHaveCount(1)
  await expect(trigger).toBeFocused()
  await trigger.blur()
  await expect(trigger).not.toBeFocused()
  await expect(page.getByRole('tooltip')).toHaveCount(0)

  await page.getByRole('navigation', { name: '观测分区' }).getByRole('button', { name: /自动注入提示词/ }).click()
  const pane = page.locator('#cdx-so-pane-injections')
  await expect(pane).toBeVisible()
  // 正文条目在滚动内容区（.cdx-so-flow）内核对；提示触发器走该分区的 [data-tip]（v4 为注入轨道节点）。
  const segs = pane.locator('.cdx-so-flow .cdx-so-seg')
  await expect(segs).toHaveCount(2)
  await expect(segs.first()).toHaveText(/^\d{4}\/\d{1,2}\/\d{1,2}[\s\S]+\n合成/)

  const injTrigger = pane.locator('[data-tip]').first()
  await injTrigger.hover()
  await expect(page.getByRole('tooltip')).toHaveCount(1, { timeout: 5_000 })
  await expect(page.getByRole('tooltip')).toContainText('时间上下文 time-context')
  await expect(page.getByRole('tooltip')).toContainText('@deepseek-ai/dsh-time-context')
  await pane.locator('h3').hover()
  await expect(page.getByRole('tooltip')).toHaveCount(0)
})

test('工具列表内容区工具名点开共享抽屉展示描述与 JSON Schema，Esc 关闭后焦点回到触发按钮', async () => {
  const page = state.page
  await page.getByRole('navigation', { name: '观测分区' }).getByRole('button', { name: /工具列表/ }).click()
  const pane = page.locator('#cdx-so-pane-tools')
  await expect(pane).toBeVisible()
  // v4 轨道节点 aria-label 也是工具名：只在左侧内容列表 ul.cdx-so-list 内定位工具按钮，避免点到轨道节点。
  const toolList = pane.locator('ul.cdx-so-list')
  await expect(toolList.locator('button')).toHaveCount(2)
  await expect(pane.locator('.cdx-so-rail [data-tip="smoke_echo_tool"]')).toHaveCount(1)

  const trigger = toolList.getByRole('button', { name: 'smoke_echo_tool', exact: true })
  await expect(trigger).toHaveCount(1)
  await expect(trigger).toBeVisible()
  await trigger.focus()
  await trigger.click()

  const dialog = page.getByRole('dialog', { name: 'smoke_echo_tool', exact: true })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('描述')
  await expect(dialog).toContainText('参数 JSON Schema')
  await expect(dialog).toContainText('合成回显工具描述 甲')
  await expect(dialog).toContainText('"text"')

  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()

  // 真实浏览器只读观察结束：观测接口无 4xx/5xx，无未捕获异常，干净 origin 地址不含 token。
  expect(state.observeFailures, `观测接口失败响应：${state.observeFailures.join('; ')}`).toEqual([])
  expect(state.pageErrors, `页面未捕获异常：${state.pageErrors.join('; ')}`).toEqual([])
  expect(new URL(page.url()).searchParams.get('token')).toBeNull()
})
