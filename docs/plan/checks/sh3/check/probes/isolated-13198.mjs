#!/usr/bin/env node
// 检查子代理自己的隔离 DSH 实测（端口 13198，隔离目录
// /home/xirizhi/work/tmp/2026-12-23/chk-sh3/iso/home）。
//
// 只装 `dsh-harness`（不装旧 dsh-leftpanel：同名路由/存储键会冲突）。做的事：
//   1. profile 只有 dsh-harness；DSH 进程自己的 DSH_HOME 是隔离目录；
//   2. 宿主行 harness-leftpanel 在注册表里 ACTIVE；/api/left-panel/state 在认证栅栏里
//      （无 cookie 401、带 cookie 200）；POST 写到隔离 $DSH_HOME/left-panel.json；
//   3. 重启 DSH 后状态还在；
//   4. 真 Chrome + 真 DSH 页面：
//      - 先看「只装 dsh-harness」时左侧面板的 DOM 钩子在不在（SH4 才接浏览器入口，预期不在）；
//      - 再用 tsdown 把 mountLeftpanel 打成普通脚本注入真页面（与开发那条路等价，但断言自己写）：
//        集合行/卡片/钉标记、卡片阅读序与侧栏行序一致、隐藏一条 → 宿主文件 + 镜像 →
//        刷新（并清掉镜像）后仍隐藏、集合开关前后 DOM 干净、控制台 0 error。
//
// 隔离：脚本开头无条件钉 DSH_HOME 与 HOME，子进程回报 /proc/<pid>/environ；只监听
// 127.0.0.1:13198；不碰 ~/.dsh、dsh-dev、13080/:3080；结束杀自己起的 DSH 并核对端口释放。
//
//   node docs/plan/checks/sh3/check/probes/isolated-13198.mjs
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const WORKTREE = process.env.SH3_WORKTREE ?? path.resolve(HERE, '../../../../../..')
const PLUGIN_DIR = path.join(WORKTREE, 'packages/dsh-harness')

const ISO_ROOT = '/home/xirizhi/work/tmp/2026-12-23/chk-sh3/iso'
const ISO_DSH_HOME = path.join(ISO_ROOT, 'home')
const ISO_USER_HOME = path.join(ISO_ROOT, 'home-user')
const ISO_OUT = path.join(ISO_ROOT, 'out')
const STATE_FILE = path.join(ISO_DSH_HOME, 'left-panel.json')

const DSH_BIN = process.env.SH3_DSH_BIN ?? '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const CHROME = '/usr/bin/google-chrome-stable'
const HOST = '127.0.0.1'
const PORT = 13198
const BASE = `http://${HOST}:${String(PORT)}`

process.env.DSH_HOME = ISO_DSH_HOME
process.env.HOME = ISO_USER_HOME
if (path.resolve(process.env.DSH_HOME) !== ISO_DSH_HOME) {
  process.stderr.write(`拒绝运行：DSH_HOME=[${process.env.DSH_HOME}] 不是隔离目录 ${ISO_DSH_HOME}\n`)
  process.exit(3)
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const tail = (text, lines = 20) => String(text ?? '').trimEnd().split('\n').slice(-lines).join('\n')
let PASS = 0
const FAILED = []
const say = (line = '') => process.stdout.write(`${line}\n`)
async function check(id, description, run) {
  try {
    const detail = await run()
    PASS += 1
    say(`PASS [${id}] ${description}${detail === undefined ? '' : `\n       ${detail}`}`)
  } catch (error) {
    FAILED.push(id)
    say(`FAIL [${id}] ${description}\n       ${error instanceof Error ? error.message : String(error)}`)
  }
}
const expect = (condition, message) => {
  if (!condition) throw new Error(message)
}
const info = (text) => say(`INFO ${text}`)

const childEnv = () => ({ ...process.env, DSH_HOME: ISO_DSH_HOME, HOME: ISO_USER_HOME })
function portInUse(port = PORT) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: HOST })
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(value)
    }
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
    socket.setTimeout(500, () => finish(false))
  })
}
const ssLine = () =>
  (spawnSync('ss', ['-ltnpH'], { encoding: 'utf8' }).stdout ?? '')
    .split('\n')
    .filter((line) => line.includes(`:${String(PORT)} `))
    .join('\n')

async function resetIso() {
  await rm(ISO_ROOT, { recursive: true, force: true })
  await mkdir(ISO_DSH_HOME, { recursive: true })
  await mkdir(ISO_USER_HOME, { recursive: true })
  await mkdir(ISO_OUT, { recursive: true })
}
function installPlugin() {
  const result = spawnSync(process.execPath, [DSH_BIN, 'plugin', '--profile', 'web', 'add', PLUGIN_DIR], {
    cwd: ISO_ROOT,
    env: childEnv(),
    encoding: 'utf8',
    timeout: 300_000,
  })
  if (result.status !== 0) throw new Error(`装插件失败（${String(result.status)}）\n${tail(`${result.stdout ?? ''}${result.stderr ?? ''}`, 30)}`)
  return tail(`${result.stdout ?? ''}${result.stderr ?? ''}`, 5)
}
const tokenUrlOf = (log) => {
  const match = /=?dsh web: (http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_-]+)/u.exec(log)
  return match === null ? null : match[1]
}
async function startDsh() {
  const logPath = path.join(ISO_OUT, 'dsh-web.log')
  const child = spawn(
    process.execPath,
    [DSH_BIN, 'web', '--no-open', '--host', HOST, '--port', String(PORT), '--trusted-host', `${HOST}:${String(PORT)}`],
    { cwd: ISO_ROOT, env: childEnv(), stdio: ['ignore', 'pipe', 'pipe'], detached: true },
  )
  let log = ''
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', (chunk) => (log += chunk))
  child.stderr.on('data', (chunk) => (log += chunk))
  const state = { child, logPath, log: () => log, tokenUrl: null }
  const deadline = Date.now() + 120_000
  while (Date.now() < deadline) {
    const tokenUrl = tokenUrlOf(log)
    if (tokenUrl !== null) {
      state.tokenUrl = tokenUrl
      break
    }
    if (child.exitCode !== null) {
      await writeFile(logPath, log, 'utf8').catch(() => {})
      throw new Error(`DSH 提前退出（${String(child.exitCode)}）：\n${tail(log, 40)}`)
    }
    await sleep(100)
  }
  if (state.tokenUrl === null) {
    await writeFile(logPath, log, 'utf8').catch(() => {})
    throw new Error(`DSH 120 秒内没打印带令牌的地址：\n${tail(log, 40)}`)
  }
  await writeFile(logPath, log, 'utf8').catch(() => {})
  return state
}
async function stopDsh(state) {
  if (state === null || state.child === undefined) return
  const child = state.child
  if (child.exitCode !== null || child.signalCode !== null) return
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {
    try {
      child.kill('SIGTERM')
    } catch {
      /* already gone */
    }
  }
  const exited = await Promise.race([
    new Promise((resolve) => child.once('exit', () => resolve(true))),
    sleep(8000).then(() => false),
  ])
  if (!exited) {
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {
      /* already gone */
    }
    await Promise.race([new Promise((resolve) => child.once('exit', resolve)), sleep(3000)])
  }
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    if (!(await portInUse())) return
    await sleep(100)
  }
  throw new Error(`DSH 停了但端口 ${String(PORT)} 还被占着：\n${ssLine()}`)
}
async function login(tokenUrl) {
  const response = await fetch(tokenUrl, { redirect: 'manual' })
  const cookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : []
  const pairs = cookies.map((entry) => String(entry).split(';')[0]).filter((entry) => entry.includes('='))
  if (response.status !== 303 && response.status !== 200) throw new Error(`登录失败：${String(response.status)}`)
  if (pairs.length === 0) throw new Error('登录失败：没有 set-cookie')
  return pairs.join('; ')
}
async function api(pathname, { cookie, init = {} } = {}) {
  const headers = { ...(init.headers ?? {}) }
  if (cookie !== undefined) headers.cookie = cookie
  const response = await fetch(`${BASE}${pathname}`, { ...init, headers, redirect: 'manual' })
  const text = await response.text()
  let body = null
  try {
    body = JSON.parse(text)
  } catch {
    body = null
  }
  return { status: response.status, text, body }
}

/** tsdown 把浏览器半边打成普通脚本（React 内联），只用于把挂载注入真页面。 */
function buildBrowserProbe() {
  const dir = path.join(ISO_OUT, 'probe-bundle')
  mkdirSync(dir, { recursive: true })
  const entry = path.join(dir, 'entry.ts')
  const config = path.join(dir, 'tsdown.config.mjs')
  writeFileSync(
    entry,
    [
      `import { mountLeftpanel } from ${JSON.stringify(path.join(WORKTREE, 'modules/shell/src/client/leftpanel/index.ts'))}`,
      'globalThis.__chkLeftpanel = { mount: mountLeftpanel }',
      '',
    ].join('\n'),
  )
  writeFileSync(
    config,
    [
      'export default {',
      `  entry: { probe: ${JSON.stringify(entry)} },`,
      `  outDir: ${JSON.stringify(dir)},`,
      "  format: 'iife',",
      "  platform: 'browser',",
      "  target: 'es2022',",
      '  minify: false,',
      '  dts: false,',
      '  clean: false,',
      '  outExtensions: () => ({ js: ".js" }),',
      '}',
      '',
    ].join('\n'),
  )
  const tsdown = path.join(WORKTREE, 'node_modules/.bin/tsdown')
  const result = spawnSync(tsdown, ['-c', config], { cwd: WORKTREE, encoding: 'utf8', timeout: 120_000 })
  if (result.status !== 0) throw new Error(`浏览器半边打包失败：\n${tail(`${result.stdout ?? ''}${result.stderr ?? ''}`, 20)}`)
  const out = ['probe.iife.js', 'probe.js'].map((name) => path.join(dir, name)).find((file) => existsSync(file))
  if (out === undefined) throw new Error('tsdown 没产出 probe 脚本')
  return readFileSync(out, 'utf8')
}

async function main() {
  say(`SH3 检查 · 隔离 DSH 实测 · ${new Date().toISOString()}`)
  say(`worktree=${WORKTREE}`)
  say(`iso=${ISO_ROOT}  port=${PORT}`)
  say(`DSH_HOME=${process.env.DSH_HOME}`)
  if (!existsSync(DSH_BIN)) {
    say(`找不到 DSH：${DSH_BIN}`)
    return 3
  }
  if (await portInUse()) {
    say(`端口 ${String(PORT)} 已被占用，拒绝运行：\n${ssLine()}`)
    return 3
  }

  let state = null
  try {
    say('\n===== 0. 准备：清隔离目录、只装 dsh-harness、起 DSH =====')
    await resetIso()
    say(`  ${installPlugin().split('\n').join('\n  ')}`)
    const profilePkg = JSON.parse(await readFile(path.join(ISO_DSH_HOME, 'profiles/web/package.json'), 'utf8'))
    await check('0a', 'profile 里只装了 dsh-harness，没有旧 dsh-leftpanel', () => {
      const deps = JSON.stringify(profilePkg.dependencies ?? {})
      expect(deps.includes('dsh-harness'), `dependencies=${deps}`)
      expect(!deps.includes('dsh-leftpanel'), `profile 出现旧包：${deps}`)
      return deps
    })
    state = await startDsh()
    const procHome = await readFile(`/proc/${String(state.child.pid)}/environ`, 'utf8')
      .then((environ) => environ.split('\0').find((entry) => entry.startsWith('DSH_HOME='))?.slice('DSH_HOME='.length) ?? null)
    await check('0b', 'DSH 进程自己的 DSH_HOME 是隔离目录', () => {
      expect(procHome === ISO_DSH_HOME, `实际 [${String(procHome)}]`)
      return procHome
    })
    const cookie = await login(state.tokenUrl)
    say('  登录：拿到 cookie')

    say('\n===== 1. 装配与路由 =====')
    const registry = await api('/api/harness/registry', { cookie })
    await check('1a', 'harness-leftpanel 行在注册表里 ACTIVE', () => {
      const row = (registry.body?.rows ?? []).find((entry) => entry.id === 'harness-leftpanel')
      expect(row !== undefined, `注册表里没有 harness-leftpanel：${registry.text.slice(0, 300)}`)
      expect(row.name === 'dsh-harness/leftpanel', `row.name=${String(row.name)}`)
      expect(row.active === true, `active=${String(row.active)} fiber=${String(row.fiberState)}`)
      return `${row.id} ${row.name} fiber=${String(row.fiberState)}`
    })
    const anonymous = await api('/api/left-panel/state')
    await check('1b', '无 cookie → 401', () => {
      expect(anonymous.status === 401, `状态码 ${String(anonymous.status)} body=${anonymous.text.slice(0, 120)}`)
      return '401'
    })
    const fresh = await api('/api/left-panel/state', { cookie })
    await check('1c', '带 cookie 的 GET 回默认文档，且不建文件', () => {
      expect(fresh.status === 200, `状态码 ${String(fresh.status)}`)
      expect(JSON.stringify(fresh.body) === JSON.stringify({ version: 1, hidden: [], collection: { enabled: true, selectedId: null } }), `body=${fresh.text}`)
      expect(!existsSync(STATE_FILE), `读就建了文件`)
      return fresh.text
    })

    say('\n===== 2. 数据落在隔离 $DSH_HOME =====')
    const posted = await api('/api/left-panel/state', {
      cookie,
      init: { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ collection: { enabled: true, selectedId: null } }) },
    })
    await check('2a', 'POST 写进隔离 $DSH_HOME/left-panel.json，响应=落盘', async () => {
      expect(posted.status === 200, `状态码 ${String(posted.status)}`)
      const raw = await readFile(STATE_FILE, 'utf8')
      expect(raw.endsWith('\n'), '文件没有末尾换行')
      expect(JSON.stringify(JSON.parse(raw)) === JSON.stringify(posted.body), `file=${raw} body=${posted.text}`)
      expect(STATE_FILE.startsWith(ISO_DSH_HOME), '数据文件不在隔离目录')
      return `${STATE_FILE} = ${JSON.stringify(JSON.parse(raw))}`
    })

    say('\n===== 3. 重启 DSH：状态还在 =====')
    await stopDsh(state)
    state = await startDsh()
    const cookie2 = await login(state.tokenUrl)
    const afterRestart = await api('/api/left-panel/state', { cookie: cookie2 })
    await check('3a', '重启 DSH 后 GET 仍是刚才那份文档', () => {
      expect(afterRestart.status === 200, `状态码 ${String(afterRestart.status)}`)
      expect(JSON.stringify(afterRestart.body) === JSON.stringify(posted.body), `重启后=${afterRestart.text}`)
      return afterRestart.text
    })

    say('\n===== 4. 真 Chrome + 真 DSH 页面 =====')
    const bundle = buildBrowserProbe()
    const { chromium } = await import('playwright')
    const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] })
    try {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
      const page = await context.newPage()
      const consoleErrors = []
      page.on('console', (message) => {
        if (message.type() === 'error') consoleErrors.push(message.text())
      })
      page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`))
      await page.goto(state.tokenUrl, { waitUntil: 'domcontentloaded' })
      await page.waitForTimeout(2500)
      for (const label of ['继续', '关闭', 'Continue', 'Close']) {
        const button = page.getByRole('button', { name: label }).first()
        if ((await button.count()) > 0 && (await button.isVisible().catch(() => false))) {
          await button.click().catch(() => {})
          await page.waitForTimeout(300)
        }
      }

      const sidebar = await page.evaluate(() => {
        const rows = []
        for (const nav of [...document.querySelectorAll('nav')]) {
          const entries = [...nav.children]
            .map((node) => {
              const button = node.tagName === 'BUTTON' ? node : node.firstElementChild
              if (button === null || button === undefined || button.tagName !== 'BUTTON') return null
              return { label: button.getAttribute('aria-label') ?? '', launcher: button.getAttribute('aria-haspopup') === 'menu' }
            })
            .filter((entry) => entry !== null)
          if (entries.length > 0 && entries.every((entry) => entry.label !== '')) rows.push(entries)
        }
        return {
          rows,
          leftpanelHooks: {
            collection: document.querySelectorAll('[data-dsh-leftpanel-collection]').length,
            card: document.querySelectorAll('[data-dsh-leftpanel-card]').length,
            pinned: document.querySelectorAll('[data-dsh-leftpanel-pinned]').length,
            section: document.querySelectorAll('[data-section="panels"]').length,
          },
        }
      })
      await check('4a', '真页面里有侧栏行列表（nav 下的具名行）', () => {
        expect(sidebar.rows.length > 0, `页面里找不到行列表：${JSON.stringify(sidebar)}`)
        return JSON.stringify(sidebar.rows.map((row) => row.map((entry) => entry.label)))
      })
      info(
        `只装 dsh-harness（不注入浏览器半边）时，左侧面板 DOM 钩子：${JSON.stringify(sidebar.leftpanelHooks)}` +
          ' —— SH2 的 install.ts 尚未调用 mountLeftpanel，这一项归 SH4 收口；下面用注入的挂载验证浏览器半边本身。',
      )
      const row = sidebar.rows.find((entries) => entries.every((entry) => entry.label !== ''))
      const labels = row.filter((entry) => !entry.launcher).map((entry) => entry.label)
      expect(labels.length >= 2, `侧栏面板行不足 2 条：${JSON.stringify(labels)}`)

      // 注入挂载（与开发验证同一路：tsdown iife + 假 slots 接口），做 4b–4g。
      const mountInPage = async (entries) => {
        await page.evaluate(
          async ({ entries, bundle: code }) => {
            new Function(code)()
            const slotApi = {
              entriesOfSlot: () => entries.map((entry) => ({ options: entry })),
              inject: (_owner, callback) => callback(),
              register: (options, component) => {
                globalThis.__chkSection = { options, component }
                return () => {}
              },
              subscribe: () => () => {},
            }
            const effects = []
            const handle = globalThis.__chkLeftpanel.mount({
              slots: slotApi,
              effect(factory, label) {
                effects.push(label)
                const dispose = factory()
                return typeof dispose === 'function' ? dispose : () => {}
              },
            })
            globalThis.__chkHandle = handle
            globalThis.__chkEffects = effects
          },
          { entries, bundle },
        )
        await page.waitForTimeout(600)
      }
      await page.evaluate((list) => {
        globalThis.__chkLabels = list
      }, labels)
      const entries = labels.map((label, order) => ({ id: label, label, order }))
      await mountInPage(entries)

      await check('4b', '挂载后：集合行注入、面板行全折起、行列表钉住、卡片在 body 上', async () => {
        const dom = await page.evaluate(() => {
          const nav = [...document.querySelectorAll('nav')].find(
            (candidate) => candidate.querySelector('[data-dsh-leftpanel-collection]') !== null,
          )
          if (nav === undefined) return { error: 'no nav with collection row' }
          const rows = [...nav.children]
            .filter((node) => node.getAttribute('data-dsh-leftpanel-collection') === null)
            .map((node) => {
              const button = node.tagName === 'BUTTON' ? node : node.firstElementChild
              return {
                label: button?.getAttribute('aria-label') ?? '',
                launcher: button?.getAttribute('aria-haspopup') === 'menu',
                hidden: node.hasAttribute('data-dsh-leftpanel-hidden'),
              }
            })
          return {
            pinned: nav.hasAttribute('data-dsh-leftpanel-pinned'),
            first: nav.firstElementChild?.getAttribute('data-dsh-leftpanel-collection') !== null,
            rows,
            card: document.querySelector('[data-dsh-leftpanel-card]') !== null,
            cardHidden: document.querySelector('[data-dsh-leftpanel-card]')?.hidden ?? null,
          }
        })
        expect(dom.error === undefined, JSON.stringify(dom))
        expect(dom.pinned === true, '行列表没钉住')
        expect(dom.first === true, '集合行不在最上面')
        expect(dom.card === true, '卡片没挂到 body')
        expect(dom.cardHidden === true, '卡片一开始应当关着')
        expect(
          dom.rows.filter((r) => !r.launcher).every((r) => r.hidden === true),
          `有面板行没折起：${JSON.stringify(dom.rows)}`,
        )
        return `折叠 ${dom.rows.length} 行，钉住=${String(dom.pinned)}`
      })

      await check('4c', '排序/投影：卡片阅读序与侧栏行序一致，逐行摊两列（左偶右奇）', async () => {
        const columns = await page.evaluate(() => {
          const card = document.querySelector('[data-dsh-leftpanel-card]')
          const cols = card.firstElementChild.children
          const nameOf = (item) => item.querySelector('.lp-fly-item-name')?.textContent ?? ''
          return {
            left: [...cols[0].children].map(nameOf),
            right: [...cols[1].children].map(nameOf),
          }
        })
        const reading = []
        for (let index = 0; index < Math.max(columns.left.length, columns.right.length); index += 1) {
          if (columns.left[index] !== undefined) reading.push(columns.left[index])
          if (columns.right[index] !== undefined) reading.push(columns.right[index])
        }
        expect(
          JSON.stringify(reading.slice(0, labels.length)) === JSON.stringify(labels),
          `阅读序=${JSON.stringify(reading)}，前 ${labels.length} 项应是侧栏行序 ${JSON.stringify(labels)}`,
        )
        const expectedLeft = reading.filter((_, index) => index % 2 === 0)
        const expectedRight = reading.filter((_, index) => index % 2 === 1)
        expect(JSON.stringify(columns.left) === JSON.stringify(expectedLeft), `左列=${JSON.stringify(columns.left)}`)
        expect(JSON.stringify(columns.right) === JSON.stringify(expectedRight), `右列=${JSON.stringify(columns.right)}`)
        return `阅读序 ${JSON.stringify(reading)}`
      })

      await check('4d', '隐藏一条 → 写宿主 + 写首屏镜像（键名与格式不变），落盘文件里有', async () => {
        const result = await page.evaluate(async (firstLabel) => {
          globalThis.__chkHandle.actions.toggle(firstLabel)
          await new Promise((resolve) => setTimeout(resolve, 400))
          return {
            snapshotHidden: [...globalThis.__chkHandle.view.getSnapshot().hidden],
            mirror: localStorage.getItem('dsh-leftpanel:hidden'),
            sectionId: globalThis.__chkSection?.options?.id ?? null,
            sectionLabel:
              typeof globalThis.__chkSection?.options?.label === 'function' ? globalThis.__chkSection.options.label() : null,
          }
        }, labels[0])
        expect(JSON.stringify(result.snapshotHidden) === JSON.stringify([labels[0]]), `snapshot.hidden=${JSON.stringify(result.snapshotHidden)}`)
        expect(result.mirror === JSON.stringify([labels[0]]), `mirror=${String(result.mirror)}`)
        expect(result.sectionId === 'left-panel', `settings section id=${String(result.sectionId)}`)
        const host = await api('/api/left-panel/state', { cookie: cookie2 })
        expect(host.body?.hidden?.includes(labels[0]), `宿主读回里没有刚隐藏的项：${host.text}`)
        const raw = JSON.parse(await readFile(STATE_FILE, 'utf8'))
        expect(raw.hidden.includes(labels[0]), `文件里没有刚隐藏的项：${JSON.stringify(raw)}`)
        return `host.hidden=${JSON.stringify(host.body.hidden)} mirror=${String(result.mirror)} file=${JSON.stringify(raw)}`
      })

      // 刷新页面并把镜像清掉：宿主文件必须仍是权威。
      await page.evaluate(() => {
        localStorage.removeItem('dsh-leftpanel:hidden')
        localStorage.removeItem('dsh-leftpanel:collection')
      })
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.waitForTimeout(2500)
      for (const label of ['继续', '关闭', 'Continue', 'Close']) {
        const button = page.getByRole('button', { name: label }).first()
        if ((await button.count()) > 0 && (await button.isVisible().catch(() => false))) {
          await button.click().catch(() => {})
          await page.waitForTimeout(300)
        }
      }
      await mountInPage(entries)
      await check('4e', '刷新（清掉镜像）后：宿主状态是权威，隐藏项仍隐藏、其它显示', async () => {
        const result = await page.evaluate(async () => {
          const handle = globalThis.__chkHandle
          const before = { hidden: [...handle.view.getSnapshot().hidden], collection: { ...handle.view.getSnapshot().collection } }
          handle.actions.toggleCollection() // 先把集合模式关掉，才能看到具体哪一行隐藏
          await new Promise((resolve) => setTimeout(resolve, 400))
          const wanted = new Set(globalThis.__chkLabels ?? [])
          const isRowNav = (candidate) =>
            [...candidate.children].some((node) => {
              const button = node.tagName === 'BUTTON' ? node : node.firstElementChild
              return button !== null && button !== undefined && button.tagName === 'BUTTON' && wanted.has(button.getAttribute('aria-label') ?? '')
            })
          const nav = [...document.querySelectorAll('nav')].find(isRowNav) ?? [...document.querySelectorAll('nav')].find((candidate) => candidate.querySelector('[aria-label]') !== null)
          const rows = (nav === undefined ? [] : [...nav.children])
            .map((node) => {
              const button = node.tagName === 'BUTTON' ? node : node.firstElementChild
              if (button === null || button === undefined || button.tagName !== 'BUTTON') return null
              return { label: button.getAttribute('aria-label') ?? '', hidden: node.hasAttribute('data-dsh-leftpanel-hidden'), launcher: button.getAttribute('aria-haspopup') === 'menu' }
            })
            .filter((entry) => entry !== null)
          return {
            before,
            mirror: localStorage.getItem('dsh-leftpanel:hidden'),
            rows,
            collectionRow: document.querySelectorAll('[data-dsh-leftpanel-collection]').length,
            card: document.querySelectorAll('[data-dsh-leftpanel-card]').length,
            pinned: [...document.querySelectorAll('nav')].some((candidate) => candidate.hasAttribute('data-dsh-leftpanel-pinned')),
          }
        })
        expect(JSON.stringify(result.before.hidden) === JSON.stringify([labels[0]]), `宿主读回来 hidden=${JSON.stringify(result.before.hidden)}`)
        expect(JSON.stringify(result.rows.filter((r) => !r.launcher && r.hidden).map((r) => r.label)) === JSON.stringify([labels[0]]), `隐藏行=${JSON.stringify(result.rows)}`)
        expect(result.collectionRow === 0 && result.card === 0 && result.pinned === false, `关集合模式后 DOM 没清：${JSON.stringify(result)}`)
        return `hidden=${JSON.stringify(result.before.hidden)} 行=${JSON.stringify(result.rows.map((r) => `${r.label}:${r.hidden ? 'hidden' : 'shown'}`))}`
      })

      await check('4f', '集合模式开关前后 DOM 干净（关：行/卡片/钉/更多 全清；开：只一份）', async () => {
        const state = await page.evaluate(async () => {
          const handle = globalThis.__chkHandle
          const snapshot = () => ({
            collectionRow: document.querySelectorAll('[data-dsh-leftpanel-collection]').length,
            card: document.querySelectorAll('[data-dsh-leftpanel-card]').length,
            pinned: [...document.querySelectorAll('nav')].filter((candidate) => candidate.hasAttribute('data-dsh-leftpanel-pinned')).length,
            moreHidden: document.querySelectorAll('[data-dsh-leftpanel-more-hidden]').length,
          })
          const off = snapshot()
          handle.actions.toggleCollection()
          await new Promise((resolve) => setTimeout(resolve, 400))
          const on = snapshot()
          handle.actions.toggleCollection()
          await new Promise((resolve) => setTimeout(resolve, 400))
          const offAgain = snapshot()
          return { off, on, offAgain, collection: { ...handle.view.getSnapshot().collection } }
        })
        expect(state.off.collectionRow === 0 && state.off.card === 0 && state.off.pinned === 0, `关着时 DOM 不干净：${JSON.stringify(state.off)}`)
        expect(state.on.collectionRow === 1 && state.on.card === 1 && state.on.pinned === 1, `打开后不是一份：${JSON.stringify(state.on)}`)
        expect(state.offAgain.collectionRow === 0 && state.offAgain.card === 0 && state.offAgain.pinned === 0, `再关又脏了：${JSON.stringify(state.offAgain)}`)
        return `关=${JSON.stringify(state.off)} 开=${JSON.stringify(state.on)} 再关=${JSON.stringify(state.offAgain)}`
      })

      await check('4g', '控制台 0 error', () => {
        expect(consoleErrors.length === 0, `控制台错误：\n${consoleErrors.slice(0, 8).join('\n')}`)
        return '0 error'
      })
    } finally {
      await browser.close()
    }

    say('\n===== 5. 最后再重启一次：状态还在，文件在隔离 $DSH_HOME =====')
    await stopDsh(state)
    state = await startDsh()
    const cookie3 = await login(state.tokenUrl)
    const finalState = await api('/api/left-panel/state', { cookie: cookie3 })
    await check('5a', '重启后 GET 带隐藏项（最后状态），文件在隔离目录', async () => {
      const raw = JSON.parse(await readFile(STATE_FILE, 'utf8'))
      expect(finalState.status === 200, `状态码 ${String(finalState.status)}`)
      expect(JSON.stringify(finalState.body) === JSON.stringify(raw), `GET=${finalState.text} file=${JSON.stringify(raw)}`)
      expect(raw.hidden.length >= 1, `重启后 hidden 丢了：${JSON.stringify(raw)}`)
      expect(STATE_FILE.startsWith(ISO_DSH_HOME), '文件不在隔离目录')
      return `${STATE_FILE} = ${JSON.stringify(raw)}`
    })
  } catch (error) {
    say(`\nERROR ${error instanceof Error ? error.stack : String(error)}`)
    return 1
  } finally {
    try {
      await stopDsh(state)
      say(`\nDSH 已停；端口 ${String(PORT)} 占用：${ssLine() === '' ? '空' : ssLine()}`)
    } catch (error) {
      say(`\n停止 DSH 失败：${error instanceof Error ? error.message : String(error)}`)
      return 1
    }
  }

  say(`\n===== 汇总：PASS ${String(PASS)}，FAIL ${String(FAILED.length)}${FAILED.length > 0 ? `（${FAILED.join(', ')}）` : ''} =====`)
  return FAILED.length === 0 ? 0 : 1
}

process.exitCode = await main()
