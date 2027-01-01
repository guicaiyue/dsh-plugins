/**
 * 隔离浏览器冒烟（`tests/smoke/`）共用小工具。
 *
 * 设计约束（与 K13 `start-dsh.mjs` 配合，不改 K13 默认完整验证口径）：
 * - 每轮独立随机临时目录与随机空闲端口（避开 3080 / 13080 / 13187），显式覆盖继承的 DSH_HOME；
 * - 支持 CI 的 `K13_DSH_BIN`（兼容 `DSH_BIN`）与 `K13_CHROME`（未设时用本机 chrome，再退回 Playwright Chromium）；
 * - 只有显式设置 `K13_PACKAGE_SOURCE` 才安装 tarball；绝不自动扫描 build/release 目录里的旧包。
 *   默认一律用 K13 原生 `buildHarnessStage` 隔离构建当前源码再 link 安装；同时拒绝 K13_PACKAGE_OVERRIDE。
 * - 令牌只在 Node 侧 `fetch` 兑换一次成会话 cookie，浏览器只访问无 `?token=` 的干净 URL，
 *   报错与诊断统一经 `createSecretRedactor` 脱敏；不记录含认证的 trace。
 * - 合成会话直接写进隔离 `DSH_HOME/sessions`（DSH 自己的 format catalog 编码 + 双帧 zstd），
 *   落盘前用 DSH 当前格式校验器全量校验，落盘后用 DSH JsonlSessionPersistence 实测能列出并读出。
 */
import { realpathSync, existsSync, mkdirSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { zstdCompressSync } from 'node:zlib'

/** 冒烟一律避开的端口（本机 dsh-dev / 现役 web 服务 / K13 默认端口）。 */
export const AVOID_PORTS = Object.freeze([3080, 13080, 13187])

/**
 * 脱敏器：替换 `token=...` 以及所有已登记的令牌/会话 cookie 原文。
 * 所有准备往控制台、断言消息、异常对象输出的文本都必须先过 `redact()`。
 */
export function createSecretRedactor() {
  const secrets = new Set()
  const addSecret = (value) => {
    if (typeof value === 'string' && value.length >= 6) secrets.add(value)
  }
  const redact = (input) => {
    let text = String(input ?? '')
    text = text.replace(/([?&]token=)[^\s&#"']+/gi, '$1<redacted>')
    for (const secret of secrets) {
      if (secret !== '') text = text.split(secret).join('<redacted>')
    }
    return text
  }
  return { addSecret, redact }
}

/** 在 127.0.0.1 上取一个空闲随机端口，避开本机固定服务端口。 */
export async function pickFreePort(avoid = AVOID_PORTS) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const port = await new Promise((resolve, reject) => {
      const server = net.createServer()
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        const address = server.address()
        const value = typeof address === 'object' && address !== null ? address.port : 0
        server.close(() => resolve(value))
      })
    })
    if (port > 0 && !avoid.includes(port)) return port
  }
  throw new Error('未能在 127.0.0.1 上取得避开保留端口的空闲端口')
}

/** 解析 DSH `lib/bin.js`：K13_DSH_BIN > DSH_BIN（可为包目录）> DSH_INSTALL_DIR > K13 本机默认。 */
export function resolveSmokeDshBin(env = process.env) {
  const rawK13 = (env.K13_DSH_BIN ?? '').trim()
  if (rawK13 !== '') return path.resolve(rawK13)
  const rawBin = (env.DSH_BIN ?? '').trim()
  if (rawBin !== '') {
    const resolved = path.resolve(rawBin)
    if (existsSync(resolved) && !resolved.endsWith('.js')) {
      const nested = path.join(resolved, 'lib', 'bin.js')
      if (existsSync(nested)) return nested
    }
    return resolved
  }
  const installDir = (env.DSH_INSTALL_DIR ?? '').trim()
  if (installDir !== '' && existsSync(path.join(installDir, 'lib', 'bin.js'))) {
    return path.join(installDir, 'lib', 'bin.js')
  }
  return '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
}

/** 解析浏览器可执行文件：K13_CHROME > SMOKE_CHROME > /usr/bin/google-chrome-stable > undefined（Playwright Chromium）。 */
export function resolveSmokeChrome(env = process.env) {
  const explicit = (env.K13_CHROME ?? env.SMOKE_CHROME ?? '').trim()
  if (explicit !== '') return path.resolve(explicit)
  if (existsSync('/usr/bin/google-chrome-stable')) return '/usr/bin/google-chrome-stable'
  return undefined
}

/**
 * 解析装包来源：**只认显式 `K13_PACKAGE_SOURCE`**（本地绝对 .tgz 路径或 http(s) URL）。
 * 未显式设置时返回 null → K13 默认在隔离目录现构建当前源码再 link；绝不自动拾取 build/release 旧包。
 */
export function resolveSmokePackageSource(env = process.env) {
  const fromEnv = (env.K13_PACKAGE_SOURCE ?? '').trim()
  if (fromEnv === '') return null
  if (/^https?:\/\//i.test(fromEnv)) return fromEnv
  if (!path.isAbsolute(fromEnv) || !fromEnv.endsWith('.tgz')) {
    throw new Error(`K13_PACKAGE_SOURCE 必须是本地绝对 .tgz 路径或 http(s) URL，实际 [${fromEnv}]`)
  }
  if (!existsSync(fromEnv)) throw new Error(`K13_PACKAGE_SOURCE 指向的 tarball 不存在：[${fromEnv}]`)
  return fromEnv
}

/**
 * 用 `?token=` 在 Node 侧兑换会话 cookie（不经过浏览器导航，URL 不进 trace/截图/报错栈）。
 * 只返回干净 origin 与 cookie 列表；token 与 cookie 原文登记进 redactor。
 */
export async function exchangeTokenCookies(tokenUrl, expectedPort, redactor) {
  let parsed
  try {
    parsed = new URL(tokenUrl)
  } catch {
    throw new Error('DSH 打印的登录地址不是合法 URL（已脱敏）')
  }
  if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1' || Number(parsed.port) !== expectedPort) {
    throw new Error(`DSH 登录地址端口/主机异常：期望 127.0.0.1:${expectedPort}，实际 ${parsed.hostname}:${parsed.port}`)
  }
  const token = parsed.searchParams.get('token')
  if (token === null || token === '') throw new Error('DSH 登录地址缺少 token 参数')
  redactor.addSecret(token)

  let response
  try {
    response = await fetch(parsed.href, { redirect: 'manual' })
  } catch {
    throw new Error(`DSH 令牌兑换网络失败（127.0.0.1:${expectedPort}，已脱敏）`)
  }
  if (response.status !== 303 && response.status !== 200) {
    throw new Error(`DSH 令牌兑换返回非预期状态 ${response.status}（期望 303/200）`)
  }
  const rawCookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : []
  const origin = parsed.origin
  const cookies = []
  const pairs = []
  for (const line of rawCookies) {
    const first = line.split(';', 1)[0] ?? ''
    const eq = first.indexOf('=')
    if (eq <= 0) continue
    const name = first.slice(0, eq).trim()
    const value = first.slice(eq + 1).trim()
    if (name === '') continue
    redactor.addSecret(value)
    redactor.addSecret(`${name}=${value}`)
    cookies.push({ name, value, url: origin })
    pairs.push(`${name}=${value}`)
  }
  if (cookies.length === 0) throw new Error('DSH 令牌兑换没有返回任何会话 cookie')
  const cookieHeader = pairs.join('; ')
  redactor.addSecret(cookieHeader)
  return { origin, cookies, cookieHeader }
}

/** 纯合成会话事件（无任何真实会话内容）。seq 从 0 连续编号，并通过 DSH 全量当前格式校验。 */
export function buildSyntheticEvents({ sessionTag = '甲', t0 = Date.UTC(2026, 11, 20, 4, 0, 0) } = {}) {
  const sysText1 = `合成系统段${sessionTag}：你是会话观测冒烟合成助手（代号 SMOKE-PERSONA-${sessionTag}）。`
  const sysText2 = `合成规则段${sessionTag}：只读展示来源插件，不触发任何模型调用（SMOKE-RULE-${sessionTag}）。`
  const sysText3 = `合成工作区段${sessionTag}：隔离目录内的合成正文（SMOKE-CTX-${sessionTag}）。`
  const toolDesc = `合成回显工具描述 ${sessionTag}：把输入文本原样返回，仅供浏览器冒烟断言抽屉内容。`
  const draft = [
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'step/start', data: { turn: 1, step: 1 } },
    {
      type: 'system/message',
      surfaceOp: 'append',
      data: {
        turn: 1,
        step: 1,
        message: {
          id: `msg-sys-${sessionTag}`,
          role: 'system',
          content: [{ type: 'text', text: sysText1 }, { type: 'text', text: sysText2 }, { type: 'text', text: sysText3 }],
          source: {
            kind: 'system-prompt',
            sections: [
              { name: 'persona:main', contentIndex: 0, order: 1, state: 'active' },
              { name: 'horon:policy', contentIndex: 1, order: 2, state: 'active' },
              { name: 'context:workspace', contentIndex: 2, order: 3, state: 'active' },
            ],
          },
        },
      },
    },
    {
      type: 'user/message',
      surfaceOp: 'append',
      data: {
        turn: 1,
        step: 1,
        id: `msg-user-${sessionTag}`,
        role: 'user',
        content: [{ type: 'text', text: `合成人类提问（${sessionTag}）：请列出当前会话生效内容。` }],
        source: { kind: 'user' },
      },
    },
    {
      type: 'user/message',
      surfaceOp: 'append',
      data: {
        turn: 1,
        step: 1,
        id: `msg-time-${sessionTag}`,
        role: 'user',
        content: [{ type: 'text', text: `合成时间上下文注入正文（${sessionTag}）` }],
        source: { kind: 'time-context', plugin: '@deepseek-ai/dsh-time-context' },
      },
    },
    {
      type: 'user/message',
      surfaceOp: 'append',
      data: {
        turn: 1,
        step: 1,
        id: `msg-skill-${sessionTag}`,
        role: 'user',
        content: [{ type: 'text', text: '合成技能目录注入' }],
        source: {
          kind: 'skill-catalog',
          entries: [{ name: 'smoke-synthetic-skill', description: `合成技能触发说明 ${sessionTag}` }],
        },
      },
    },
    {
      type: 'request/header',
      data: {
        turn: 1,
        step: 1,
        reason: 'initial',
        header: {
          config: { provider: 'smoke-synthetic', model: 'smoke-model-1' },
          tools: [
            {
              name: 'smoke_echo_tool',
              description: toolDesc,
              parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
            },
            {
              name: 'smoke_lookup_tool',
              description: `合成检索工具描述 ${sessionTag}`,
              parameters: { type: 'object', properties: { query: { type: 'string' } } },
            },
          ],
        },
      },
    },
    { type: 'step/end', data: { turn: 1, step: 1 } },
    { type: 'turn/end', data: { turn: 1 } },
    { type: 'session/title', data: { title: `合成冒烟会话 ${sessionTag}`, messageSeqs: [], source: { kind: 'user' } } },
  ]
  return draft.map((event, seq) => ({ ...event, seq, time: t0 + seq * 1000 }))
}

/**
 * 把合成会话写入隔离 DSH_HOME/sessions（DSH 原生 format catalog 编码 + 独立 header/event 两个 zstd 帧），
 * 并在 DSH 启动前用 JsonlSessionPersistence 实测 `list()` 与 `open().read()` 都能读到。
 */
export async function seedSyntheticSessions({ dshHome, dshBin, cwd, specs }) {
  const homeRoot = path.resolve(dshHome)
  if (homeRoot === path.resolve(os.homedir(), '.dsh')) {
    throw new Error('拒绝运行：合成会话种子目标 DSH_HOME 指向了真实 ~/.dsh')
  }
  mkdirSync(cwd, { recursive: true })
  const require = createRequire(realpathSync(dshBin))
  const catalogUrl = pathToFileURL(require.resolve('@deepseek-ai/dsh-session-format-catalog')).href
  const persistUrl = pathToFileURL(require.resolve('@deepseek-ai/dsh-session-persistence-jsonl')).href
  const { sessionFormatCatalog } = await import(catalogUrl)
  const { JsonlSessionPersistence } = await import(persistUrl)

  const root = path.join(homeRoot, 'sessions')
  await mkdir(root, { recursive: true })
  const ctxStub = {
    reflect: { provide() {}, get() {} },
    logger: () => ({ info() {}, warn() {}, error() {}, debug() {} }),
    on() {},
    once() {},
    effect(fn) { return typeof fn === 'function' ? fn() : undefined },
    emit() {},
  }
  const store = new JsonlSessionPersistence(ctxStub, { root, compression: 'zstd', listConcurrency: 4 })
  const seeded = []

  for (const spec of specs) {
    const events = buildSyntheticEvents({ sessionTag: spec.tag ?? spec.sessionId.slice(-4) })
    const header = {
      version: sessionFormatCatalog.currentVersion,
      id: spec.sessionId,
      createdAt: Date.now(),
      cwd,
      isSeeded: false,
      delegationDepth: spec.parentSession ? 1 : 0,
      ...(spec.parentSession ? { parentSession: spec.parentSession, origin: 'subagent' } : {}),
      ...(spec.agentPreset === null ? {} : { agentPreset: spec.agentPreset ?? 'standard' }),
    }
    const headerLine = sessionFormatCatalog.encodeCurrentHeader(header, 0)
    const eventLines = events.map((event) => sessionFormatCatalog.encodeCurrentEvent(event))
    // 落盘前过一遍 DSH 当前格式的全量关系与生命周期校验。
    const restore = sessionFormatCatalog.createRestore(headerLine, { validation: 'current' })
    for (const line of eventLines) restore.decodeRow(line)
    restore.finish()

    const location = store.locate({ id: spec.sessionId, cwd })
    const filePath = path.resolve(location.path)
    if (!filePath.startsWith(`${root}${path.sep}`)) {
      throw new Error(`合成会话路径越出隔离 sessions 目录：${filePath}`)
    }
    const headerText = `${JSON.stringify(headerLine)}\n`
    const bodyText = `${eventLines.map((line) => JSON.stringify(line)).join('\n')}\n`
    const bytes = Buffer.concat([
      zstdCompressSync(Buffer.from(headerText, 'utf8')),
      zstdCompressSync(Buffer.from(bodyText, 'utf8')),
    ])
    await mkdir(path.dirname(filePath), { recursive: true })
    await writeFile(filePath, bytes, { mode: 0o600 })
    seeded.push({ sessionId: spec.sessionId, cwd, filePath, eventCount: events.length })
  }

  const listed = await store.list()
  const listedIds = new Set(listed.map((entry) => entry.header?.id))
  for (const item of seeded) {
    if (!listedIds.has(item.sessionId)) {
      throw new Error(`合成会话已写盘但 DSH JsonlSessionPersistence.list() 未列出：${item.sessionId}`)
    }
    const handle = await store.open(item.sessionId, 'read')
    try {
      const result = await handle.read(0)
      const count = Array.isArray(result?.events) ? result.events.length : 0
      if (count !== item.eventCount) {
        throw new Error(`合成会话读回事件数不符：${item.sessionId} 期望 ${item.eventCount}，实得 ${count}`)
      }
    } finally {
      await handle.close?.()
    }
  }
  return seeded
}
