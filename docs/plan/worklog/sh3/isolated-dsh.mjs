#!/usr/bin/env node
// SH3 隔离 DSH 实测（端口 13194，隔离目录 /home/xirizhi/work/tmp/2026-12-23/iso-sh3/home）。
//
// 只装 `dsh-harness`（**不装旧 dsh-leftpanel**：同名路由 / 存储键会冲突）。
// 测什么：
//   1. 装配：`harness-leftpanel` 行装上了（注册表里 ACTIVE），路由 `/api/left-panel/state`
//      在认证栅栏里（无 cookie 401、带 cookie 200）；
//   2. 数据：POST 写进隔离 `$DSH_HOME/left-panel.json`，重启 DSH 后状态还在；
//   3. 浏览器半边（真 Chrome + 真侧栏 DOM）：注入模块构建的浏览器半边，在真实 DSH 页面上
//      验证「收纳（集合行折起面板行）/ 隐藏 / 排序（投影顺序与卡片双列）/ 悬浮卡片 / 键盘 /
//      持久化」，并收集控制台 error。
//
// 隔离与地界（照 M2-RULES）：开头无条件钉 DSH_HOME 与 HOME，子进程回报；只监听
// 127.0.0.1:13194；不碰 ~/.dsh、不碰 dsh-dev、不访问 13080 / 3080；结束杀掉 DSH 并核对端口释放。
//
//   node docs/plan/worklog/sh3/isolated-dsh.mjs [--probe]
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const WORKTREE = path.resolve(HERE, '../../../..')
const PLUGIN_DIR = path.join(WORKTREE, 'packages/dsh-harness')

const ISO_ROOT = '/home/xirizhi/work/tmp/2026-12-23/iso-sh3'
const ISO_DSH_HOME = path.join(ISO_ROOT, 'home')
const ISO_USER_HOME = path.join(ISO_ROOT, 'home-user')
const ISO_OUT = path.join(ISO_ROOT, 'out')
const STATE_FILE = path.join(ISO_DSH_HOME, 'left-panel.json')
const PROBE = process.argv.includes('--probe')

const DSH_BIN = process.env.SH3_DSH_BIN ?? '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const CHROME = '/usr/bin/google-chrome-stable'
const HOST = '127.0.0.1'
const PORT = 13194
const BASE = `http://${HOST}:${PORT}`

// 隔离检查（任何写操作之前）：无条件赋值，绝不沿用外层继承的 ~/.dsh。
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
    return true
  } catch (error) {
    FAILED.push(id)
    say(`FAIL [${id}] ${description}\n       ${error instanceof Error ? error.message : String(error)}`)
    return false
  }
}
function expect(condition, message) {
  if (!condition) throw new Error(message)
}

function childEnv() {
  return { ...process.env, DSH_HOME: ISO_DSH_HOME, HOME: ISO_USER_HOME }
}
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
function ssLine() {
  return (spawnSync('ss', ['-ltnpH'], { encoding: 'utf8' }).stdout ?? '').split('\n').filter((line) => line.includes(`:${String(PORT)} `)).join('\n')
}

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
  if (result.status !== 0) throw new Error(`装插件失败（退出码 ${String(result.status)}）\n${tail(`${result.stdout ?? ''}${result.stderr ?? ''}`, 30)}`)
  return tail(`${result.stdout ?? ''}${result.stderr ?? ''}`, 6)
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
  const collect = (chunk) => {
    log += chunk
  }
  child.stdout.on('data', collect)
  child.stderr.on('data', collect)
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
  const exited = await Promise.race([new Promise((resolve) => child.once('exit', () => resolve(true))), sleep(8000).then(() => false)])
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
  if (response.status !== 303 && response.status !== 200) throw new Error(`登录失败：入口 URL 返回 ${String(response.status)}`)
  if (pairs.length === 0) throw new Error('登录失败：没有拿到 set-cookie')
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
  return { status: response.status, headers: response.headers, text, body }
}

/** 用 tsdown 把模块的浏览器半边打成一个普通脚本（React 内联；只给实测注入用，不入库）。 */
function buildBrowserProbe() {
  const dir = path.join(ISO_OUT, 'probe-bundle')
  mkdirSync(dir, { recursive: true })
  const entry = path.join(dir, 'entry.ts')
  const config = path.join(dir, 'tsdown.config.mjs')
  writeFileSync(entry, [
    `import { mountLeftpanel } from ${JSON.stringify(path.join(WORKTREE, 'modules/shell/src/client/leftpanel/index.ts'))}`,
    'globalThis.__sh3Leftpanel = { mount: mountLeftpanel }',
    '',
  ].join('\n'))
  // 不 import tsdown：配置在隔离目录里，解析不到仓库的 node_modules；tsdown 认普通对象配置。
  writeFileSync(config, [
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
  ].join('\n'))
  const tsdown = path.join(WORKTREE, 'node_modules/.bin/tsdown')
  const result = spawnSync(tsdown, ['-c', config], { cwd: WORKTREE, encoding: 'utf8', timeout: 120_000 })
  if (result.status !== 0) throw new Error(`浏览器半边打包失败：\n${tail(`${result.stdout ?? ''}${result.stderr ?? ''}`, 20)}`)
  const out = ['probe.iife.js', 'probe.js'].map((name) => path.join(dir, name)).find((file) => existsSync(file))
  if (out === undefined) throw new Error('tsdown 没产出 probe 脚本')
  return readFileSync(out, 'utf8')
}

async function main() {
  say(`SH3 隔离 DSH 实测 · ${new Date().toISOString()}`)
  say(`worktree=${WORKTREE}`)
  say(`iso=${ISO_ROOT}  port=${PORT}`)
  say(`DSH_HOME=${process.env.DSH_HOME}（本进程）`)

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
    const installLog = installPlugin()
    say(`  装插件：${PLUGIN_DIR}`)
    say(`  ${installLog.split('\n').join('\n  ')}`)

    // 装的是哪一个：profile 的 package.json 里只能有 dsh-harness（不能有旧 dsh-leftpanel）。
    const profilePkg = JSON.parse(await readFile(path.join(ISO_DSH_HOME, 'profiles/web/package.json'), 'utf8'))
    await check('0a', 'profile 里只装了 dsh-harness，没有旧 dsh-leftpanel（同名路由/存储键会冲突）', () => {
      const deps = JSON.stringify(profilePkg.dependencies ?? {})
      expect(deps.includes('dsh-harness'), `profile dependencies=${deps}`)
      expect(!deps.includes('dsh-leftpanel'), `profile 里出现了旧包：${deps}`)
      return deps
    })

    state = await startDsh()
    say(`  DSH pid=${String(state.child.pid)} 入口 ${state.tokenUrl.replace(/token=[^&]+/u, 'token=<redacted>')}`)
    const procHome = await readFile(`/proc/${String(state.child.pid)}/environ`, 'utf8')
      .then((environ) => environ.split('\0').find((entry) => entry.startsWith('DSH_HOME='))?.slice('DSH_HOME='.length) ?? null)
    await check('0b', 'DSH 进程自己的 DSH_HOME 是隔离目录（读 /proc/<pid>/environ）', () => {
      expect(procHome === ISO_DSH_HOME, `实际 [${String(procHome)}]`)
      return procHome
    })

    const cookie = await login(state.tokenUrl)
    say('  登录：拿到 cookie')

    say('\n===== 1. 装配与路由 =====')
    const registry = await api('/api/harness/registry')
    await check('1a', 'harness-leftpanel 行装上了且在注册表里 ACTIVE', () => {
      const row = (registry.body?.rows ?? []).find((entry) => entry.id === 'harness-leftpanel')
      expect(row !== undefined, `注册表里没有 harness-leftpanel：${registry.text.slice(0, 300)}`)
      expect(row.name === 'dsh-harness/leftpanel', `行名=${String(row.name)}`)
      expect(row.active === true, `active=${String(row.active)} fiber=${String(row.fiberState)} disabled=${String(row.disabled)}`)
      expect((registry.body?.activeModules ?? []).includes('shell'), 'activeModules 里没有 shell')
      return `${row.id} ${row.name} fiber=${String(row.fiberState)} active=${String(row.active)}`
    })

    const anonymous = await api('/api/left-panel/state')
    await check('1b', '路由在认证栅栏里：无 cookie → 401', () => {
      expect(anonymous.status === 401, `状态码 ${String(anonymous.status)} body=${anonymous.text.slice(0, 120)}`)
      return `401`
    })
    const fresh = await api('/api/left-panel/state', { cookie })
    await check('1c', '带 cookie 的 GET 回默认文档，且不建文件', async () => {
      expect(fresh.status === 200, `状态码 ${String(fresh.status)}`)
      expect(JSON.stringify(fresh.body) === JSON.stringify({ version: 1, hidden: [], collection: { enabled: true, selectedId: null } }), `body=${fresh.text}`)
      expect(!existsSync(STATE_FILE), `读就建了文件：${STATE_FILE}`)
      return fresh.text
    })

    say('\n===== 2. 数据落在隔离 $DSH_HOME =====')
    const posted = await api('/api/left-panel/state', {
      cookie,
      init: { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hidden: ['cockpit'], collection: { enabled: true, selectedId: '插件' } }) },
    })
    await check('2a', 'POST 写进 $DSH_HOME/left-panel.json，响应就是存下来的文档', async () => {
      expect(posted.status === 200, `状态码 ${String(posted.status)}`)
      const raw = await readFile(STATE_FILE, 'utf8')
      expect(raw.endsWith('\n'), '文件没有末尾换行')
      expect(JSON.stringify(JSON.parse(raw)) === JSON.stringify(posted.body), `文件与响应不一致：file=${raw} body=${posted.text}`)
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
      expect(JSON.stringify(afterRestart.body) === JSON.stringify(posted.body), `重启后=${afterRestart.text} 期望=${posted.text}`)
      return afterRestart.text
    })

    // ── 4. 浏览器半边：真 Chrome + 真侧栏 DOM ─────────────────────────────
    say('\n===== 4. 浏览器半边（真 Chrome + 真 DSH 页面）=====')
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
      // 关掉 DSH 的开屏弹窗（与 K13 页面测试同一条路），让侧栏可交互。
      for (const label of ['继续', '关闭', 'Continue', 'Close']) {
        const button = page.getByRole('button', { name: label }).first()
        if (await button.count() > 0 && (await button.isVisible().catch(() => false))) {
          await button.click().catch(() => {})
          await page.waitForTimeout(300)
        }
      }

      const probe = await page.evaluate(async (code) => {
        // 在页面里跑打包好的浏览器半边（普通脚本，React 内联）。
        // eslint-disable-next-line no-new-func
        new Function(code)()
        const rows = []
        for (const nav of [...document.querySelectorAll('nav')]) {
          const entries = [...nav.children]
            .map((node) => {
              const button = node.tagName === 'BUTTON' ? node : node.firstElementChild
              if (button === null || button === undefined || button.tagName !== 'BUTTON') return null
              return { label: button.getAttribute('aria-label') ?? '', launcher: button.getAttribute('aria-haspopup') === 'menu' }
            })
            .filter((entry) => entry !== null)
          if (entries.length > 0) rows.push({ count: entries.length, entries })
        }
        return { rows, hasNav: rows.length > 0, title: document.title }
      }, bundle)
      if (PROBE) {
        say(`  probe: ${JSON.stringify(probe, null, 2)}`)
        return 0
      }
      await check('4a', '真页面里有侧栏行列表（nav 下的具名行）', () => {
        expect(probe.rows.length > 0, `页面里找不到行列表：${JSON.stringify(probe)}`)
        return JSON.stringify(probe.rows.map((row) => row.entries.map((entry) => entry.label)))
      })

      // 用真侧栏的标签造条目投影（真实 entriesOfSlot 的 id 由各插件定，这里只测 DOM 通道）。
      const labels = probe.rows.find((row) => row.entries.every((entry) => entry.label !== ''))?.entries
        .filter((entry) => !entry.launcher)
        .map((entry) => entry.label) ?? []
      const entries = labels.map((label, order) => ({ id: label, label, order }))
      const mounted = await page.evaluate(({ entries, bundle: code }) => {
        new Function(code)()
        const slotApi = {
          entriesOfSlot: () => entries.map((entry) => ({ options: entry })),
          inject: (_owner, callback) => callback(),
          register: (options, component) => {
            globalThis.__sh3Section = { options, component }
            return () => {}
          },
          subscribe: () => () => {},
        }
        const effects = []
        const handle = globalThis.__sh3Leftpanel.mount({
          slots: slotApi,
          effect(factory, label) {
            effects.push(label)
            const dispose = factory()
            return typeof dispose === 'function' ? dispose : () => {}
          },
        })
        globalThis.__sh3Handle = handle
        globalThis.__sh3Effects = effects
        return { effects, row: Boolean(handle.element.row()), section: globalThis.__sh3Section?.options?.id ?? null }
      }, { entries, bundle })
      await page.waitForTimeout(600)

      await check('4b', '挂载后：集合行注入、面板行全折起、行列表钉住、卡片在 body 上', async () => {
        const dom = await page.evaluate(() => {
          const nav = [...document.querySelectorAll('nav')].find((candidate) => candidate.querySelector('[data-dsh-leftpanel-collection]') !== null)
          if (nav === undefined) return { error: 'no nav with collection row' }
          const rows = [...nav.children]
            .filter((node) => node.getAttribute('data-dsh-leftpanel-collection') === null)
            .map((node) => {
              const button = node.tagName === 'BUTTON' ? node : node.firstElementChild
              return { label: button?.getAttribute('aria-label') ?? '', launcher: button?.getAttribute('aria-haspopup') === 'menu', hidden: node.hasAttribute('data-dsh-leftpanel-hidden') }
            })
          return {
            pinned: nav.hasAttribute('data-dsh-leftpanel-pinned'),
            first: nav.firstElementChild?.getAttribute('data-dsh-leftpanel-collection') !== null,
            rows,
            card: document.querySelector('[data-dsh-leftpanel-card]') !== null,
            cardHidden: document.querySelector('[data-dsh-leftpanel-card]')?.hidden ?? null,
            // 阅读序（逐行、先左后右），不是 DOM 序（那样左列会整段排在右列前面）。
            cardItems: (() => {
              const card = document.querySelector('[data-dsh-leftpanel-card]')
              const cols = card.firstElementChild.children
              const nameOf = (item) => item.querySelector('.lp-fly-item-name')?.textContent ?? ''
              const left = [...cols[0].children].map(nameOf)
              const right = [...cols[1].children].map(nameOf)
              const out = []
              for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
                if (left[index] !== undefined) out.push(left[index])
                if (right[index] !== undefined) out.push(right[index])
              }
              return out
            })(),
            selected: [...document.querySelectorAll('[data-dsh-leftpanel-card] .lp-fly-item[data-selected="true"]')].map((item) => item.querySelector('.lp-fly-item-name')?.textContent ?? ''),
            rowLabel: document.querySelector('[data-dsh-leftpanel-collection]')?.getAttribute('aria-label') ?? null,
            moreHidden: document.querySelector('[data-dsh-leftpanel-more-hidden]') !== null,
          }
        })
        expect(dom.error === undefined, JSON.stringify(dom))
        expect(dom.pinned === true, '行列表没钉住')
        expect(dom.first === true, '集合行不在最上面')
        expect(dom.card === true, '卡片没挂到 body')
        expect(dom.cardHidden === true, '卡片一开始应当关着')
        expect(dom.rows.filter((row) => !row.launcher).every((row) => row.hidden === true), `有面板行没折起：${JSON.stringify(dom.rows)}`)
        expect(dom.cardItems.length >= labels.length, `卡片条目 ${dom.cardItems.length} 个，面板 ${labels.length} 个`)
        expect(
          JSON.stringify(dom.cardItems.slice(0, labels.length)) === JSON.stringify(labels),
          `卡片前 ${labels.length} 项=${JSON.stringify(dom.cardItems.slice(0, labels.length))}，期望面板投影 ${JSON.stringify(labels)}`,
        )
        expect(dom.moreHidden === true, '外壳的「更多」启动器没折进卡片（[data-dsh-leftpanel-more-hidden] 不在）')
        expect(JSON.stringify(dom.selected) === JSON.stringify([labels[0]]), `选中项=${JSON.stringify(dom.selected)}，期望 [${labels[0]}]（宿主的 selectedId 跨重启读回来）`)
        expect(dom.rowLabel === `集合 / ${labels[0]}`, `集合行 aria-label=${String(dom.rowLabel)}`)
        return `折叠 ${dom.rows.length} 行；卡片条目 ${JSON.stringify(dom.cardItems)}（面板 ${labels.length} + 溢出 ${dom.cardItems.length - labels.length}）；选中 ${JSON.stringify(dom.selected)}`
      })

      await check('4c', '排序：卡片按投影顺序逐行摊两列（左列偶数位、右列奇数位）', async () => {
        const columns = await page.evaluate(() => {
          const card = document.querySelector('[data-dsh-leftpanel-card]')
          const cols = card.firstElementChild.children
          return {
            left: [...cols[0].children].map((item) => item.querySelector('.lp-fly-item-name')?.textContent ?? ''),
            right: [...cols[1].children].map((item) => item.querySelector('.lp-fly-item-name')?.textContent ?? ''),
          }
        })
        const reading = []
        for (let index = 0; index < Math.max(columns.left.length, columns.right.length); index += 1) {
          if (columns.left[index] !== undefined) reading.push(columns.left[index])
          if (columns.right[index] !== undefined) reading.push(columns.right[index])
        }
        expect(JSON.stringify(reading.slice(0, labels.length)) === JSON.stringify(labels), `阅读序=${JSON.stringify(reading)}，前 ${labels.length} 项应是面板投影 ${JSON.stringify(labels)}`)
        expect(reading.length > labels.length, `卡片里没有溢出条目：${JSON.stringify(reading)}`)
        // 逐行铺：左列是偶数位、右列是奇数位（同一份阅读序切开）。
        const expectedLeft = reading.filter((_, index) => index % 2 === 0)
        const expectedRight = reading.filter((_, index) => index % 2 === 1)
        expect(JSON.stringify(columns.left) === JSON.stringify(expectedLeft), `左列=${JSON.stringify(columns.left)} 期望=${JSON.stringify(expectedLeft)}`)
        expect(JSON.stringify(columns.right) === JSON.stringify(expectedRight), `右列=${JSON.stringify(columns.right)} 期望=${JSON.stringify(expectedRight)}`)
        return `阅读序 ${JSON.stringify(reading)}（面板 ${labels.length} + 溢出 ${reading.length - labels.length}）`
      })

      await check('4d', '悬浮集合行展开卡片（卡片在第一项上落键盘高亮），Esc 关掉', async () => {
        const row = page.locator('[data-dsh-leftpanel-collection]').first()
        await row.hover()
        await page.waitForTimeout(300)
        const opened = await page.evaluate(() => ({
          hidden: document.querySelector('[data-dsh-leftpanel-card]').hidden,
          expanded: document.querySelector('[data-dsh-leftpanel-collection]').getAttribute('aria-expanded'),
          focus: document.querySelector('[data-dsh-leftpanel-card] .lp-fly-item[data-focus="true"]')?.querySelector('.lp-fly-item-name')?.textContent ?? null,
        }))
        expect(opened.hidden === false, '悬浮集合行没打开卡片')
        expect(opened.expanded === 'true', 'aria-expanded 没变 true')
        expect(opened.focus === labels[0], `键盘高亮=${String(opened.focus)}，期望第一项 ${labels[0]}`)
        await page.locator('[data-dsh-leftpanel-card] .lp-fly-item').first().focus()
        await page.keyboard.press('Escape')
        await page.waitForTimeout(300)
        const closed = await page.evaluate(() => document.querySelector('[data-dsh-leftpanel-card]').hidden)
        expect(closed === true, 'Esc 没关掉卡片')
        return `悬浮展开/高亮 ${String(opened.focus)}/Esc 关闭`
      })

      await check('4e', '隐藏：设置页的开关改状态 → 写宿主 + 写首屏镜像（键名与格式不变）', async () => {
        const result = await page.evaluate(async (firstLabel) => {
          const handle = globalThis.__sh3Handle
          handle.actions.toggle(firstLabel)
          await new Promise((resolve) => setTimeout(resolve, 300))
          return {
            snapshotHidden: [...handle.view.getSnapshot().hidden],
            mirror: localStorage.getItem('dsh-leftpanel:hidden'),
            collectionMirror: localStorage.getItem('dsh-leftpanel:collection'),
            sectionId: globalThis.__sh3Section?.options?.id ?? null,
            sectionLabel: typeof globalThis.__sh3Section?.options?.label === 'function' ? globalThis.__sh3Section.options.label() : null,
          }
        }, labels[0])
        expect(JSON.stringify(result.snapshotHidden) === JSON.stringify(['cockpit', labels[0]]), `snapshot.hidden=${JSON.stringify(result.snapshotHidden)}`)
        expect(result.mirror === JSON.stringify(['cockpit', labels[0]]), `mirror=${String(result.mirror)}`)
        expect(result.sectionId === 'left-panel', `settings section id=${String(result.sectionId)}`)
        expect(typeof result.collectionMirror === 'string', `collection mirror=${String(result.collectionMirror)}`)
        const host = await api('/api/left-panel/state', { cookie: cookie2 })
        expect(host.body?.hidden?.includes(labels[0]), `宿主文件里没有刚隐藏的项：${host.text}`)
        return `hidden=${JSON.stringify(host.body.hidden)} mirror=${String(result.mirror)}`
      })

      await check('4f', '收纳：关掉集合模式 → 注入的行/卡片/钉标记清掉、面板行按隐藏集显示（bug ① 在真页面不复现）', async () => {
        const dom = await page.evaluate(async () => {
          globalThis.__sh3Handle.actions.toggleCollection()
          await new Promise((resolve) => setTimeout(resolve, 400))
          const nav = [...document.querySelectorAll('nav')].find((candidate) => candidate.querySelector('[data-dsh-leftpanel-collection]') !== null)
            ?? [...document.querySelectorAll('nav')].find((candidate) => candidate.querySelector('[aria-label]') !== null)
          const rows = nav === undefined ? [] : [...nav.children]
            .filter((node) => node.tagName === 'BUTTON' || node.firstElementChild?.tagName === 'BUTTON')
            .map((node) => {
              const button = node.tagName === 'BUTTON' ? node : node.firstElementChild
              return { label: button?.getAttribute('aria-label') ?? '', hidden: node.hasAttribute('data-dsh-leftpanel-hidden'), launcher: button?.getAttribute('aria-haspopup') === 'menu' }
            })
          return {
            collectionRow: document.querySelector('[data-dsh-leftpanel-collection]') !== null,
            card: document.querySelector('[data-dsh-leftpanel-card]') !== null,
            pinned: [...document.querySelectorAll('nav')].some((candidate) => candidate.hasAttribute('data-dsh-leftpanel-pinned')),
            rows,
          }
        })
        expect(dom.collectionRow === false, '关掉集合模式后注入的行还在（bug ①）')
        expect(dom.card === false, '关掉集合模式后卡片还在（bug ①）')
        expect(dom.pinned === false, '关掉集合模式后行列表还钉着（bug ①）')
        const hiddenLabels = dom.rows.filter((row) => !row.launcher && row.hidden).map((row) => row.label)
        expect(JSON.stringify(hiddenLabels) === JSON.stringify([labels[0]]), `隐藏行=${JSON.stringify(hiddenLabels)}，期望只有 ${labels[0]}`)
        return `行=${JSON.stringify(dom.rows.map((row) => `${row.label}:${row.hidden ? 'hidden' : 'shown'}`))}`
      })

      await check('4i', '有选中项时点集合行直达该面板（没有 layout 服务 → 退回点真实行）', async () => {
        // 4f 把集合模式关了；先打开回来，再点行。
        await page.evaluate(async () => {
          globalThis.__sh3Handle.actions.toggleCollection()
          await new Promise((resolve) => setTimeout(resolve, 400))
        })
        await page.locator('[data-dsh-leftpanel-collection]').first().click()
        await page.waitForTimeout(800)
        const state = await page.evaluate(() => ({
          hidden: document.querySelector('[data-dsh-leftpanel-card]')?.hidden ?? null,
          expanded: document.querySelector('[data-dsh-leftpanel-collection]')?.getAttribute('aria-expanded') ?? null,
          rowCount: document.querySelectorAll('[data-dsh-leftpanel-collection]').length,
        }))
        expect(state.hidden === true, `卡片没关：hidden=${String(state.hidden)}`)
        expect(state.expanded === 'false', `aria-expanded=${String(state.expanded)}`)
        return `卡片关、aria-expanded=false、集合行 ${String(state.rowCount)} 个`
      })

      await check('4g', '控制台 0 error', () => {
        expect(consoleErrors.length === 0, `控制台错误：\n${consoleErrors.slice(0, 8).join('\n')}`)
        return '0 error'
      })

      // 持久化再验一次：清掉镜像、重挂（模拟重启后浏览器先读宿主）。
      await check('4h', '重启后再挂：宿主状态是权威（清掉镜像仍按宿主文件隐藏）', async () => {
        const result = await page.evaluate(async ({ entries, bundle: code }) => {
          globalThis.__sh3Handle.dispose()
          localStorage.removeItem('dsh-leftpanel:hidden')
          localStorage.removeItem('dsh-leftpanel:collection')
          new Function(code)()
          const slotApi = {
            entriesOfSlot: () => entries.map((entry) => ({ options: entry })),
            inject: (_owner, callback) => callback(),
            register: () => () => {},
            subscribe: () => () => {},
          }
          const handle = globalThis.__sh3Leftpanel.mount({ slots: slotApi, effect: (factory) => factory() })
          globalThis.__sh3Handle = handle
          await new Promise((resolve) => setTimeout(resolve, 500))
          const nav = [...document.querySelectorAll('nav')].find((candidate) => candidate.querySelector('[aria-label]') !== null)
          const rows = nav === undefined ? [] : [...nav.children]
            .map((node) => {
              const button = node.tagName === 'BUTTON' ? node : node.firstElementChild
              if (button === null || button === undefined || button.tagName !== 'BUTTON') return null
              return { label: button.getAttribute('aria-label') ?? '', hidden: node.hasAttribute('data-dsh-leftpanel-hidden'), launcher: button.getAttribute('aria-haspopup') === 'menu' }
            })
            .filter((row) => row !== null)
          return {
            hidden: [...handle.view.getSnapshot().hidden],
            collection: { ...handle.view.getSnapshot().collection },
            mirror: localStorage.getItem('dsh-leftpanel:hidden'),
            hiddenRows: rows.filter((row) => !row.launcher && row.hidden).map((row) => row.label),
          }
        }, { entries, bundle })
        expect(JSON.stringify(result.hidden) === JSON.stringify(['cockpit', labels[0]]), `宿主读回来的 hidden=${JSON.stringify(result.hidden)}`)
        expect(
          JSON.stringify(result.hiddenRows) === JSON.stringify(labels),
          `隐藏行=${JSON.stringify(result.hiddenRows)}；宿主的集合模式是开的 → 所有面板行都该折起`,
        )
        expect(result.mirror === JSON.stringify(['cockpit', labels[0]]), `镜像=${String(result.mirror)}`)
        return `hidden=${JSON.stringify(result.hidden)} collection=${JSON.stringify(result.collection)}`
      })
    } finally {
      await browser.close()
    }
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
