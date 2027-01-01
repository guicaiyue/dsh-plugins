/**
 * 隔离浏览器冒烟：会话观测（session-observe）选择会话弹窗 / 段前序号悬停气泡 / Esc 收起 /
 * 工具抽屉焦点恢复 / 切换会话与离开再进入。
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
  mainSessionId: '',
  secondSessionId: '',
  observeDetailRequests: [],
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
  await expect(
    page.getByRole('dialog', { name: '选择会话', exact: true }),
    '进入会话观测页应先弹出共享 Dialog「选择会话」',
  ).toBeVisible({ timeout: 15_000 })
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
    state.mainSessionId = mainSessionId
    state.secondSessionId = secondSessionId
    state.env = await k13.startDshEnvironment({
      overrides: {},
      // 仅本 smoke 显式跳过 Horon 运行时安装（不改 K13 默认）；会话读取不依赖 Horon Python 服务。
      prepareRuntime: false,
      beforeStartDsh: async ({ isoDshHome: homeDir }) => {
        await seedSyntheticSessions({
          dshHome: homeDir,
          dshBin,
          cwd: path.join(runRoot, 'smoke-workdir'),
          specs: [
            { sessionId: mainSessionId, tag: '甲' },
            { sessionId: secondSessionId, tag: '乙', parentSession: mainSessionId, agentPreset: null },
          ],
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
    // 详情读取必须由「查看会话」触发：进入页面、Esc 取消、筛选、仅选中选项都不应发详情请求。
    state.page.on('request', (request) => {
      const url = request.url()
      if (request.method() === 'GET' && url.includes('/context-domains/api/observe/session?')) {
        state.observeDetailRequests.push(state.redactor.redact(url))
      }
    })
    state.page.on('response', (response) => {
      const url = response.url()
      if (response.status() >= 400 && url.includes('/context-domains/api/observe/')) {
        state.observeFailures.push(`${response.request().method()} ${state.redactor.redact(url)} -> ${response.status()}`)
      }
    })

    await openSessionObservePage(state.page)
    const page = state.page
    // 确认前不隐式读取详情：只允许列表请求（/observe/sessions），详情请求（/observe/session?）为 0。
    expect(state.observeDetailRequests, '进入会话观测页未选会话前不应隐式读取详情').toEqual([])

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

test('进入页面先弹共享 Dialog「选择会话」：确认前不读详情、Esc 取消不切换，点「查看会话」后才加载', async () => {
  const page = state.page
  const root = page.locator('[data-testid="session-observe-page"]')
  const toolbar = root.locator('.cdx-so-toolbar')
  const dialog = page.getByRole('dialog', { name: '选择会话', exact: true })
  await expect(dialog).toBeVisible()
  await expect(dialog).toHaveClass(/\bds-dialog\b/)
  await expect(dialog).toHaveAttribute('aria-modal', 'true')
  await expect(dialog.locator('.ds-dialog__title')).toHaveText('选择会话')
  expect(
    await dialog.evaluate((element) => element.closest('[data-ds-portal]') !== null),
    '「选择会话」应走共享 Dialog 的 portal（挂到 body，不在页面根里）',
  ).toBe(true)

  // 原生 Select 命名为「会话」，旁边是「筛选会话」输入框；两者都在共享 Dialog 里。
  const select = dialog.getByRole('combobox', { name: '会话', exact: true })
  await expect(select).toBeVisible()
  await expect(select).toBeEnabled({ timeout: 15_000 })
  expect(await select.evaluate((element) => element.tagName), '会话选择器应是原生 select').toBe('SELECT')
  const filter = dialog.getByRole('textbox', { name: '筛选会话', exact: true })
  await expect(filter).toBeVisible()
  await expect(select.locator('option')).toHaveCount(3)
  await expect(select.locator(`option[value="${state.mainSessionId}"]`)).toHaveCount(1)
  await expect(select.locator(`option[value="${state.secondSessionId}"]`)).toHaveCount(1)

  // 预设与类型可叠加，关联项跨预设选中，但仍在弹窗里等待确认。
  const preset = dialog.getByRole('combobox', { name: '预设', exact: true })
  await preset.selectOption({ label: '其它（无预设）' })
  await expect(select.locator('option')).toHaveCount(2)
  await dialog.getByRole('button', { name: '子会话 1', exact: true }).click()
  await select.selectOption(state.secondSessionId)
  await expect(dialog).toContainText('父会话：合成冒烟会话 甲')
  await dialog.getByRole('button', { name: '选中主会话', exact: true }).click()
  await expect(select).toHaveValue(state.mainSessionId)
  await expect(select).toBeFocused()
  await expect(dialog.getByRole('status').filter({ hasText: '已定位到主会话「合成冒烟会话 甲」' })).toBeVisible()
  await expect(preset).toHaveValue('')
  await preset.selectOption({ label: '标准模式' })
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await dialog.getByRole('combobox', { name: '关联子会话（1）' }).selectOption(state.secondSessionId)
  await expect(select).toHaveValue(state.secondSessionId)
  await expect(select).toBeFocused()
  await expect(dialog.getByRole('status').filter({ hasText: '已定位到子会话' })).toBeVisible()
  await expect(preset).toHaveValue('')
  await page.setViewportSize({ width: 1440, height: 900 })
  expect(state.observeDetailRequests).toEqual([])

  // 未选会话：工具栏里没有 Select/Input，只有「选择会话」与禁用的「预设检查」动作，没有元信息与正文。
  await expect(toolbar.locator('select, input')).toHaveCount(0)
  await expect(toolbar.getByRole('button')).toHaveCount(2)
  await expect(toolbar.getByRole('button', { name: '选择会话', exact: true })).toBeVisible()
  await expect(toolbar.getByRole('button', { name: 'Preset 预设检查', exact: true })).toBeDisabled()
  await expect(root.locator('dt')).toHaveCount(0)
  await expect(root.locator('.cdx-so-seg')).toHaveCount(0)
  expect(state.observeDetailRequests).toEqual([])

  // Esc 取消弹窗：尚未确认的选择不会切换会话，也不会带到下次打开。
  await select.selectOption(state.secondSessionId)
  await expect(select).toHaveValue(state.secondSessionId)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(root.getByText('尚未选择会话', { exact: true })).toBeVisible()
  await expect(toolbar.getByRole('button', { name: '选择会话', exact: true })).toBeVisible()
  await expect(root.locator('dt')).toHaveCount(0)
  await expect(root.locator('.cdx-so-seg')).toHaveCount(0)
  expect(state.observeDetailRequests).toEqual([])

  // 从工具栏重新打开；筛选只收窄选项，不读详情，也不自动选中/切换。
  await toolbar.getByRole('button', { name: '选择会话', exact: true }).click()
  await expect(dialog).toBeVisible()
  const reopenedSelect = dialog.getByRole('combobox', { name: '会话', exact: true })
  await expect(reopenedSelect).toBeEnabled({ timeout: 15_000 })
  await expect(reopenedSelect).toHaveValue('')
  await dialog.getByRole('textbox', { name: '筛选会话', exact: true }).fill(state.mainSessionId)
  await expect(reopenedSelect.locator('option')).toHaveCount(2)
  await expect(reopenedSelect.locator(`option[value="${state.mainSessionId}"]`)).toHaveCount(1)
  await expect(reopenedSelect.locator(`option[value="${state.secondSessionId}"]`)).toHaveCount(0)
  expect(state.observeDetailRequests).toEqual([])
  await reopenedSelect.selectOption(state.mainSessionId)
  await expect(reopenedSelect).toHaveValue(state.mainSessionId)
  await page.waitForTimeout(250)
  await expect(dialog).toBeVisible()
  await expect(root.locator('dt')).toHaveCount(0)
  await expect(root.locator('.cdx-so-seg')).toHaveCount(0)
  expect(state.observeDetailRequests, '仅在下拉里选中选项不应隐式读取详情').toEqual([])

  // 点「查看会话」才发详情请求、关弹窗并渲染内容。
  const confirm = dialog.getByRole('button', { name: '查看会话', exact: true })
  await expect(confirm).toBeEnabled()
  await confirm.click()
  await expect(dialog).toHaveCount(0)
  // 正文段（.cdx-so-seg）核对内容到达；段标题提示在每段前的序号按钮（.cdx-so-explain）上，正文与分区不再使用 [data-tip]。
  await expect(root.locator('#cdx-so-pane-system .cdx-so-flow .cdx-so-seg')).toHaveCount(3, { timeout: 15_000 })
  await expect(root.locator('#cdx-so-pane-system .cdx-so-flow .cdx-so-seg').first()).toContainText('SMOKE-PERSONA-甲')
  await expect(root.locator('#cdx-so-pane-system .cdx-so-explain')).toHaveCount(3)
  await expect(root.locator('#cdx-so-pane-system [data-tip]')).toHaveCount(0)

  // 弹窗外工具栏只有四项元信息 dt 与「切换会话」「预设检查」动作；页面根里没有其它 dt，工具栏里没有 Select/Input。
  const meta = toolbar.locator('dl.cdx-so-meta-line')
  await expect(meta).toHaveCount(1)
  await expect(meta.locator('dt')).toHaveText(['模型', '工作区', '会话类型', '最后事件时间'])
  const dds = meta.locator('dd')
  await expect(dds).toHaveCount(4)
  await expect(dds.nth(0)).toContainText('smoke-synthetic/smoke-model-1')
  await expect(dds.nth(1)).toContainText('smoke-workdir')
  await expect(dds.nth(2)).toHaveText('主会话')
  await expect(dds.nth(3)).not.toHaveText('未读取')
  await expect(root.locator('dt')).toHaveCount(4)
  await expect(toolbar.locator('dt')).toHaveCount(4)
  await expect(toolbar.locator('select, input')).toHaveCount(0)
  await expect(toolbar.getByRole('button')).toHaveCount(2)
  await expect(toolbar.getByRole('button', { name: '切换会话', exact: true })).toBeVisible()
  await expect(toolbar.getByRole('button', { name: 'Preset 预设检查', exact: true })).toBeEnabled()
  expect(state.observeDetailRequests.length).toBe(1)
  expect(state.observeDetailRequests[0]).toContain(`sessionId=${encodeURIComponent(state.mainSessionId)}`)
})

test('六个分区用内联 aria-hidden SVG 图标；系统段前序号 1..3 悬停出说明气泡（role=dialog），Esc 关闭', async () => {
  const page = state.page
  const nav = page.getByRole('navigation', { name: '观测分区' })
  const navButtons = nav.getByRole('button')
  await expect(navButtons).toHaveCount(6)
  const icons = nav.locator('svg.cdx-so-nav-icon')
  await expect(icons).toHaveCount(6)
  expect(
    await icons.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-hidden'))),
    '六个分区图标都应 aria-hidden',
  ).toEqual(['true', 'true', 'true', 'true', 'true', 'true'])
  expect(
    await icons.evaluateAll((nodes) => nodes.every((node) => node.namespaceURI === 'http://www.w3.org/2000/svg')),
    '分区图标应是内联 SVG',
  ).toBe(true)
  await expect(nav.locator('img')).toHaveCount(0)
  await expect(navButtons.locator('.cdx-so-nav-text')).toHaveText([
    '系统提示词',
    '自动注入提示词',
    '用户消息',
    '工具列表',
    'MCP 列表',
    'Skill 列表',
  ])

  const pane = page.locator('#cdx-so-pane-system')
  const triggers = pane.locator('.cdx-so-explain')
  await expect(triggers).toHaveCount(3)
  await expect(triggers).toHaveText(['1', '2', '3'])
  const trigger = triggers.first()
  await expect(trigger).toBeVisible()
  const box = await trigger.boundingBox()
  expect(Math.abs(box.width - box.height), '段号应以圆形呈现').toBeLessThan(1)
  await expect(trigger).toHaveCSS('font-weight', '700')
  expect(await trigger.getAttribute('title'), '序号按钮不应使用原生 title').toBeNull()
  expect(await trigger.textContent()).toBe('1')
  const label = await trigger.getAttribute('aria-label')
  expect(label).toContain('persona:main')
  await expect(page.locator('.cdx-so-explain-bubble')).toHaveCount(0)

  await page.mouse.move(3, 3)
  await trigger.hover()
  const bubble = page.locator('.cdx-so-explain-bubble')
  await expect(bubble).toHaveCount(1, { timeout: 5_000 })
  await expect(bubble).toHaveAttribute('role', 'dialog')
  await expect(bubble).toBeVisible()
  await expect(bubble).toContainText('persona:main')
  await expect(bubble).toContainText('字节')
  expect(await bubble.textContent()).toBe(label.replace(/^第 1 段：/, ''))
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')

  await page.keyboard.press('Escape')
  await expect(page.locator('.cdx-so-explain-bubble')).toHaveCount(0)
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  expect(await trigger.evaluate((el) => el.matches(':hover')), 'Esc 后鼠标仍悬停在原符号上').toBe(true)
  await page.mouse.move(3, 3)
})

test('键盘 focus 段前序号即时出说明气泡、blur 收起，自动注入段前序号 1..2 悬停与离开行为正确', async () => {
  const page = state.page
  const trigger = page.locator('#cdx-so-pane-system .cdx-so-explain').nth(1)
  expect(await trigger.textContent()).toBe('2')
  await page.mouse.move(3, 3)
  await trigger.focus()
  const bubble = page.locator('.cdx-so-explain-bubble')
  await expect(bubble).toHaveCount(1)
  await expect(bubble).toContainText('horon:policy')
  await page.keyboard.press('Escape')
  await expect(page.locator('.cdx-so-explain-bubble')).toHaveCount(0)
  await expect(trigger).toBeFocused()

  await trigger.blur()
  await expect(trigger).not.toBeFocused()
  await trigger.focus()
  await expect(bubble).toHaveCount(1)
  await trigger.blur()
  await expect(bubble).toHaveCount(0)

  await page.getByRole('navigation', { name: '观测分区' }).getByRole('button', { name: /自动注入提示词/ }).click()
  const pane = page.locator('#cdx-so-pane-injections')
  await expect(pane).toBeVisible()
  const segs = pane.locator('.cdx-so-flow .cdx-so-seg')
  await expect(segs).toHaveCount(2)
  await expect(segs.first()).toHaveText(/^\d{4}\/\d{1,2}\/\d{1,2}[\s\S]+\n合成/)
  await expect(pane.locator('.cdx-so-explain')).toHaveText(['1', '2'])

  const injTrigger = pane.locator('.cdx-so-explain').first()
  await injTrigger.hover()
  const injBubble = pane.locator('.cdx-so-explain-bubble')
  await expect(injBubble).toHaveCount(1, { timeout: 5_000 })
  await expect(injBubble).toContainText('时间上下文 time-context')
  await expect(injBubble).toContainText('@deepseek-ai/dsh-time-context')
  await pane.locator('h3').hover()
  await expect(injBubble).toHaveCount(0)
})

test('工具列表内容区工具名点开共享抽屉展示描述与 JSON Schema，Esc 关闭后焦点回到触发按钮', async () => {
  const page = state.page
  await page.getByRole('navigation', { name: '观测分区' }).getByRole('button', { name: /工具列表/ }).click()
  const pane = page.locator('#cdx-so-pane-tools')
  await expect(pane).toBeVisible()
  const toolList = pane.locator('ul.cdx-so-tile-grid')
  await expect(toolList.locator('.cdx-so-tile')).toHaveCount(2)
  await expect(pane.locator('.cdx-so-rail-node')).toHaveCount(0)
  await expect(pane.locator('.cdx-so-rail-track')).toHaveCount(1)

  const trigger = toolList.locator('.cdx-so-tile', { hasText: 'smoke_echo_tool' })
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

test('Preset 预设检查：未选会话禁用，选中后打开弹窗并请求真实 /observe/preset，关闭后恢复页面', async () => {
  const page = state.page
  const root = page.locator('[data-testid="session-observe-page"]')
  const toolbar = root.locator('.cdx-so-toolbar')
  const presetButton = toolbar.getByRole('button', { name: 'Preset 预设检查', exact: true })
  // 前面的用例已经选中会话；离开再回到本页让页面重新挂载，恢复「未选会话」状态。
  const tabs = page.locator(COCKPIT_ENTRY.tab)
  const labels = (await tabs.allTextContents()).map((text) => text.trim())
  const observeIndex = labels.indexOf('会话观测')
  const designIndex = labels.indexOf('设计系统')
  expect(observeIndex).toBeGreaterThanOrEqual(0)
  expect(designIndex).toBeGreaterThanOrEqual(0)
  await tabs.nth(designIndex).click()
  await expect(page.locator('[data-harness-page="shell:design-system"]')).toBeVisible({ timeout: 20_000 })
  await tabs.nth(observeIndex).click()
  await expect(root).toBeVisible({ timeout: 20_000 })
  const pickerDialog = page.getByRole('dialog', { name: '选择会话', exact: true })
  await expect(pickerDialog).toBeVisible({ timeout: 15_000 })
  await page.keyboard.press('Escape')
  await expect(pickerDialog).toHaveCount(0)
  await expect(presetButton).toBeDisabled()

  await toolbar.getByRole('button', { name: '选择会话', exact: true }).click()
  const picker = page.getByRole('dialog', { name: '选择会话', exact: true })
  await picker.getByRole('combobox', { name: '会话', exact: true }).selectOption(state.mainSessionId)
  await picker.getByRole('button', { name: '查看会话', exact: true }).click()
  await expect(picker).toHaveCount(0)
  await expect(presetButton).toBeEnabled({ timeout: 15_000 })

  const presetResponse = page.waitForResponse((res) =>
    res.request().method() === 'GET' && res.url().includes('/context-domains/api/observe/preset?sessionId='), { timeout: 20_000 })
  await presetButton.click()
  const response = await presetResponse
  expect(response.status()).toBe(200)

  const dialog = page.getByRole('dialog', { name: 'Preset 预设检查', exact: true })
  await expect(dialog).toBeVisible({ timeout: 15_000 })
  await expect(dialog.locator('[data-testid="preset-check-body"]')).toContainText('最开始预设', { timeout: 15_000 })
  await expect(dialog.locator('[data-testid="preset-check-body"]')).toContainText('standard')

  await dialog.locator('.ds-dialog__foot').getByRole('button', { name: '关闭', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(state.observeFailures, `观测接口失败响应：${state.observeFailures.join('; ')}`).toEqual([])
  expect(state.pageErrors, `页面未捕获异常：${state.pageErrors.join('; ')}`).toEqual([])
})

test('切换会话：筛选与 Esc 不切换当前详情，确认另一会话后保持当前分区；离开再回来重新弹「选择会话」', async () => {
  const page = state.page
  const root = page.locator('[data-testid="session-observe-page"]')
  const toolbar = root.locator('.cdx-so-toolbar')
  const nav = page.getByRole('navigation', { name: '观测分区' })
  const toolsTab = nav.getByRole('button', { name: /工具列表/ })
  const toolsPane = root.locator('#cdx-so-pane-tools')
  const systemText = async () => (await root.locator('#cdx-so-pane-system').textContent()) ?? ''

  // 先停在工具列表分区，验证切换会话后仍留在同一分区。
  await toolsTab.click()
  await expect(toolsPane).toBeVisible()
  await expect(toolsPane.locator('ul.cdx-so-tile-grid .cdx-so-tile')).toHaveCount(2)
  await expect(toolsTab).toHaveAttribute('aria-current', 'page')
  expect(await systemText()).toContain('SMOKE-PERSONA-甲')
  const detailBefore = state.observeDetailRequests.length

  // 打开「切换会话」弹窗：默认带当前选中项；筛选掉它后不自动选结果、不切换详情、不发详情请求。
  await toolbar.getByRole('button', { name: '切换会话', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '选择会话', exact: true })
  await expect(dialog).toBeVisible()
  const select = dialog.getByRole('combobox', { name: '会话', exact: true })
  await expect(select).toBeEnabled({ timeout: 15_000 })
  await expect(select).toHaveValue(state.mainSessionId)
  const filter = dialog.getByRole('textbox', { name: '筛选会话', exact: true })
  await filter.fill(state.secondSessionId)
  await expect(select.locator('option')).toHaveCount(2)
  await expect(select).toHaveValue('')
  await expect(select.locator(`option[value="${state.mainSessionId}"]`)).toHaveCount(0)
  await expect(select.locator(`option[value="${state.secondSessionId}"]`)).toHaveCount(1)
  await page.waitForTimeout(250)
  expect(await systemText(), '筛选不应切换当前详情').toContain('SMOKE-PERSONA-甲')
  await expect(toolsPane).toBeVisible()
  await expect(toolbar.locator('dd').nth(2)).toHaveText('主会话')
  expect(state.observeDetailRequests.length, '筛选与仅选选项不应发详情请求').toBe(detailBefore)

  // Esc 取消：仍保持甲、工具分区和「切换会话」，不发详情请求。
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(toolsPane).toBeVisible()
  await expect(toolsTab).toHaveAttribute('aria-current', 'page')
  expect(await systemText()).toContain('SMOKE-PERSONA-甲')
  await expect(toolbar.getByRole('button', { name: '切换会话', exact: true })).toBeVisible()
  expect(state.observeDetailRequests.length).toBe(detailBefore)

  // 重新打开，筛选后选中乙并点「查看会话」：才发新详情请求并换内容，分区保持工具列表。
  await toolbar.getByRole('button', { name: '切换会话', exact: true }).click()
  await expect(dialog).toBeVisible()
  const secondSelect = dialog.getByRole('combobox', { name: '会话', exact: true })
  await expect(secondSelect).toBeEnabled({ timeout: 15_000 })
  await dialog.getByRole('textbox', { name: '筛选会话', exact: true }).fill(state.secondSessionId)
  await expect(secondSelect.locator('option')).toHaveCount(2)
  await secondSelect.selectOption(state.secondSessionId)
  await expect(secondSelect).toHaveValue(state.secondSessionId)
  await dialog.getByRole('button', { name: '查看会话', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect.poll(systemText, { timeout: 15_000 }).toContain('SMOKE-PERSONA-乙')
  await expect(toolbar.locator('dd').nth(2)).toHaveText('子会话')
  expect(await systemText()).not.toContain('SMOKE-PERSONA-甲')
  await expect(toolsPane).toBeVisible()
  await expect(toolsTab).toHaveAttribute('aria-current', 'page')
  await expect(toolsPane.locator('ul.cdx-so-tile-grid .cdx-so-tile')).toHaveCount(2)
  await expect(toolsPane).toContainText('smoke_lookup_tool')
  expect(state.observeDetailRequests.length).toBe(detailBefore + 1)
  expect(state.observeDetailRequests.at(-1)).toContain(`sessionId=${encodeURIComponent(state.secondSessionId)}`)

  // 离开到另一个标签再回来：页面重新挂载并自动弹「选择会话」，不隐式读详情、也不保留旧选择。
  const tabs = page.locator(COCKPIT_ENTRY.tab)
  const labels = (await tabs.allTextContents()).map((text) => text.trim())
  const observeIndex = labels.indexOf('会话观测')
  const designIndex = labels.indexOf('设计系统')
  expect(observeIndex, `驾驶舱标签应含「会话观测」，实际：${labels.join(' | ')}`).toBeGreaterThanOrEqual(0)
  expect(designIndex, `驾驶舱标签应含「设计系统」，实际：${labels.join(' | ')}`).toBeGreaterThanOrEqual(0)
  await tabs.nth(designIndex).click()
  await expect(page.locator('[data-harness-page="shell:design-system"]')).toBeVisible({ timeout: 20_000 })
  const beforeReturn = state.observeDetailRequests.length
  await tabs.nth(observeIndex).click()
  await expect(root).toBeVisible({ timeout: 20_000 })
  await expect(dialog, '重新进入会话观测页应再次弹出「选择会话」').toBeVisible({ timeout: 15_000 })
  await expect(toolbar.getByRole('button', { name: '选择会话', exact: true })).toBeVisible()
  await expect(root.locator('dt')).toHaveCount(0)
  await expect(root.locator('.cdx-so-seg')).toHaveCount(0)
  expect(state.observeDetailRequests.length, '重新进入页面未选会话前不应隐式读取详情').toBe(beforeReturn)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)

  // 真实浏览器只读观察结束：观测接口无 4xx/5xx，无未捕获异常，干净 origin 地址不含 token。
  expect(state.observeFailures, `观测接口失败响应：${state.observeFailures.join('; ')}`).toEqual([])
  expect(state.pageErrors, `页面未捕获异常：${state.pageErrors.join('; ')}`).toEqual([])
  expect(new URL(page.url()).searchParams.get('token')).toBeNull()
})
