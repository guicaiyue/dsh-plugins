/**
 * 运行时验收共用的「真跑 Horon 本地运行时」小工具（K13 / check-isolated / check-runtime 共用）。
 *
 * 三件事：
 *   1. `runtimeEnv()`：给 DSH 子进程的显式入口——本机 `uv`（`HORON_UV`）、本机已有的 uv 管理 Python
 *      （`UV_PYTHON_INSTALL_DIR`）与 uv 缓存（`UV_CACHE_DIR`）。默认行为不变：都没给时宿主仍按原路
 *      「运行时 bin → PATH → 下载 pinned uv」走。
 *   2. `authenticate()`：用 `?token=` 换浏览器会话 cookie（DSH 的 `/dsh-horon/_dsh/*` 在认证栅栏后面）。
 *   3. `prepareHoronRuntime()`：走真实 `POST /dsh-horon/_dsh/prepare` + 轮询 `_dsh/status`，直到
 *      `local.ready`（真实 uv + Python 3.12 + requirements.lock.txt 的依赖）。假 uv 只能做对照，
 *      这里不提供任何 fake 入口。
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** 本机 uv 可执行文件（`HORON_UV` 优先，其次 PATH）。找不到返回 undefined（宿主会去下载 pinned 版本）。 */
export function hostUv(env = process.env) {
  const explicit = (env.HORON_UV ?? '').trim()
  if (explicit !== '' && fs.existsSync(explicit)) return explicit
  for (const dir of (env.PATH ?? '').split(path.delimiter)) {
    if (dir === '') continue
    const candidate = path.join(dir, process.platform === 'win32' ? 'uv.exe' : 'uv')
    try {
      if (fs.statSync(candidate).isFile()) return candidate
    } catch {
      /* 不在这个目录 */
    }
  }
  return undefined
}

/** 本机 uv 的 Python 安装目录 / 缓存目录（存在才给，避免每次验收都重新下载 30 MB）。 */
function hostUvDirs() {
  const home = os.userInfo().homedir
  const python = path.join(home, '.local', 'share', 'uv', 'python')
  const cache = path.join(home, '.cache', 'uv')
  return {
    python: fs.existsSync(python) ? python : undefined,
    cache: fs.existsSync(cache) ? cache : undefined,
  }
}

/**
 * 给 DSH 子进程的显式运行时环境（只补没设的键，不覆盖调用方已经钉住的值）。
 * @returns {Record<string, string>}
 */
export function runtimeEnv(env = process.env) {
  const out = {}
  const uv = hostUv(env)
  if (uv !== undefined && (env.HORON_UV ?? '') === '') out.HORON_UV = uv
  const dirs = hostUvDirs()
  if (dirs.python !== undefined && (env.UV_PYTHON_INSTALL_DIR ?? '') === '') out.UV_PYTHON_INSTALL_DIR = dirs.python
  if (dirs.cache !== undefined && (env.UV_CACHE_DIR ?? '') === '') out.UV_CACHE_DIR = dirs.cache
  return out
}

/** 用 `?token=` 换会话 cookie（`fetch` 手动跟随并取 `set-cookie`）。 */
export async function authenticate(tokenUrl) {
  const response = await fetch(tokenUrl, { redirect: 'manual' })
  const list = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : []
  const cookie = list.map((item) => item.split(';')[0]).join('; ')
  if (cookie === '') throw new Error(`令牌没换到会话 cookie：${tokenUrl.replace(/token=[^\s]+/, 'token=<redacted>')}`)
  return cookie
}

async function request(baseUrl, cookie, pathname, { method = 'GET', body } = {}) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers: {
      cookie,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    /* 非 JSON */
  }
  return { status: response.status, text, json }
}

/**
 * 等本地运行时准备完（真实 uv + Python 3.12 + 依赖）。
 *
 * 先 `POST /dsh-horon/_dsh/prepare`（真的走宿主的准备流程），再轮询 `GET /dsh-horon/_dsh/status`：
 * `local.ready` 为真算成功，`local.state === 'failed'` 或超时算失败（带上 `local.error` 原文）。
 *
 * @returns {Promise<{ ready: boolean, seconds: number, status: object, error?: string }>}
 */
export async function prepareHoronRuntime(baseUrl, cookie, { timeoutMs = 900_000, pollMs = 2000, log = () => {} } = {}) {
  const started = Date.now()
  const kicked = await request(baseUrl, cookie, '/dsh-horon/_dsh/prepare', { method: 'POST', body: {} })
  if (kicked.status !== 200) {
    throw new Error(`POST /dsh-horon/_dsh/prepare ${kicked.status}：${kicked.text.slice(0, 300)}`)
  }
  let last = kicked.json ?? {}
  for (;;) {
    const res = await request(baseUrl, cookie, '/dsh-horon/_dsh/status')
    if (res.status !== 200) throw new Error(`GET /dsh-horon/_dsh/status ${res.status}：${res.text.slice(0, 300)}`)
    last = res.json ?? {}
    const local = last.local ?? {}
    if (local.ready === true) {
      return { ready: true, seconds: Math.round((Date.now() - started) / 1000), status: last }
    }
    if (local.state === 'failed') {
      return {
        ready: false,
        seconds: Math.round((Date.now() - started) / 1000),
        status: last,
        error: String(local.error ?? 'local runtime preparation failed'),
      }
    }
    if (Date.now() - started > timeoutMs) {
      return {
        ready: false,
        seconds: Math.round((Date.now() - started) / 1000),
        status: last,
        error: `timeout after ${Math.round(timeoutMs / 1000)}s (state=${String(local.state)}, step=${String(local.step)} ${String(local.label ?? '')})`,
      }
    }
    log(
      `   运行时准备中：第 ${String(local.step ?? 1)}/3 步 ${String(local.label ?? '')}（${Math.round((Date.now() - started) / 1000)}s）`,
    )
    await new Promise((resolve) => setTimeout(resolve, pollMs))
  }
}

/**
 * 在全新 profile 里建一个空 Horon 库（`backend.db.create_database`——`hook_gateway` 在第一次
 * 会话时调的就是它）。不带这一步时，没有任何 agent 会话的新装 profile 里没有 `horon.db`，
 * `graph.py` / `console_api.py` 会报「Horon database not found or empty」，页面拿不到数据。
 *
 * @param status `prepareHoronRuntime` 返回的 status（或 `_dsh/status` 的 JSON）
 * @returns {{ created: boolean, detail: string }}
 */
export function seedDatabase(status, { log = () => {} } = {}) {
  const { root, python, dbFile } = runtimePaths(status)
  if (typeof root !== 'string' || typeof python !== 'string' || typeof dbFile !== 'string') {
    return { created: false, detail: `status 缺 root/python/dbFile：${JSON.stringify({ root, python, dbFile })}` }
  }
  if (fs.existsSync(dbFile) && fs.statSync(dbFile).size > 0) return { created: false, detail: `已存在 ${dbFile}` }
  const script =
    'import os\nfrom backend.db import create_database, database_exists\npath = os.environ["HORON_DB"]\n' +
    'if not database_exists(path):\n    create_database(path)\nprint(path)'
  const result = spawnSync(python, ['-c', script], {
    cwd: root,
    env: { ...process.env, HORON_DB: dbFile },
    encoding: 'utf8',
    timeout: 120_000,
  })
  const detail = `${(result.stdout ?? '').trim()}${(result.stderr ?? '').trim() ? ` stderr=${(result.stderr ?? '').trim().slice(-300)}` : ''}`
  if (result.status !== 0) throw new Error(`建 Horon 库失败（${dbFile}）：${detail}`)
  log(`   建了空 Horon 库：${dbFile}`)
  return { created: true, detail }
}

/** 已准备好的运行时环境里能跑的东西的路径（给需要直接 spawn 的补充断言用）。 */
export function runtimePaths(status) {
  const local = status?.local ?? {}
  return { root: local.root, python: local.python, dataDir: local.dataDir, dbFile: local.dbFile }
}

/** 本机是否有 `bash`（组装脚本里的 `spawnSync` 在 Windows 上没有）。 */
export const hasBash = () => process.platform !== 'win32' && spawnSync('bash', ['-c', 'true']).status === 0
