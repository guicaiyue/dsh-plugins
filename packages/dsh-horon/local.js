// Service-less Horon runtime for dsh-horon: a bundled Horon tree plus a uv-managed Python.
//
// The `horon` tool and the lifecycle hooks spawn `frontend/cli.py` / `run_gateway.py` directly
// from the prepared tree; no HTTP service, console, container or system Python is required. A
// published package carries the pinned Horon source under `horon-src/` (scripts/assemble.mjs
// --source); the first run copies it under <dataDir>/runtime/local/src, downloads uv + Python
// 3.12 into the venv there and syncs requirements.lock.txt. Everything after that is a direct
// spawn, matching the upstream `horon-harness` shape while keeping this plugin's model settings,
// project subcommand and write-time tag plugin.

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { modelEnv } from './model-env.js'
import { writeRuntimeEnv } from './env.js'
import {
  dbFileFor,
  envFileFor,
  expandHome,
  localDirFor,
  proxyOf,
  proxied,
  resolveDataDir,
  runtimeDirFor,
  tagPluginsDirFor,
} from './paths.js'
import { seedTagPlugins } from './seed.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const BUNDLED_SOURCE = path.join(HERE, 'horon-src')
const ENV_EXAMPLE = path.join(HERE, 'env.example')
const LOCK_JSON = path.join(HERE, 'horon.lock.json')
const PACKAGE_JSON = path.join(HERE, 'package.json')
const UV_VERSION = '0.13.8'
const PYTHON_VERSION = '3.12'
const LOCK_FILE = 'requirements.lock.txt'
const HASH_FILE = '.horon-lock-hash'
const STAMP_FILE = '.dsh-horon-source.json'
const STALE_LOCK_MS = 30 * 60_000
const IS_WIN = process.platform === 'win32'
const UTF8_ENV = { PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }
const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : undefined)
const sha256 = (data) => createHash('sha256').update(data).digest('hex')

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return undefined
  }
}

function hasCli(root) {
  return Boolean(root) && existsSync(path.join(root, 'frontend', 'cli.py'))
}

function generatedSource() {
  return hasCli(BUNDLED_SOURCE) ? BUNDLED_SOURCE : undefined
}

function sourceFor(config) {
  const explicit = text(config?.root) ? path.resolve(expandHome(text(config.root))) : undefined
  if (explicit && hasCli(explicit)) return { dir: explicit, bundled: false, available: true }
  const bundled = generatedSource()
  if (bundled) return { dir: bundled, bundled: true, available: true }
  const home = path.join(os.homedir(), 'horon')
  if (hasCli(home)) return { dir: home, bundled: false, available: true }
  return { dir: explicit ?? BUNDLED_SOURCE, bundled: false, available: false }
}

export function bundledSourceAvailable() {
  return Boolean(generatedSource())
}

export function localSettings(config) {
  const c = config ?? {}
  const dataDir = resolveDataDir(c)
  const runtimeDir = path.join(runtimeDirFor(dataDir), 'local')
  const source = sourceFor(c)
  const srcDir = source.bundled ? path.join(runtimeDir, 'src') : source.dir
  const venvDir = path.join(runtimeDir, 'venv')
  const venvPython = IS_WIN
    ? path.join(venvDir, 'Scripts', 'python.exe')
    : path.join(venvDir, 'bin', 'python')
  const configuredPython = text(c.python)
  const lockFile = path.join(source.dir, LOCK_FILE)
  const lockPath = existsSync(lockFile) ? lockFile : path.join(HERE, 'requirements.lock.txt')
  const lock = readJson(LOCK_JSON) ?? {}
  const pkg = readJson(PACKAGE_JSON) ?? {}
  return {
    dataDir,
    runtimeDir,
    venvDir,
    venvPython,
    managed: !configuredPython,
    python: configuredPython ?? venvPython,
    sourceDir: source.dir,
    sourceBundled: source.bundled,
    sourceAvailable: source.available,
    // The tree the tool and hooks actually run: a writable copy for the bundled source, or the
    // user's own checkout when `root` is set.
    root: srcDir,
    srcDir,
    dbFile: text(c.dbFile) ? path.resolve(expandHome(text(c.dbFile))) : dbFileFor(dataDir),
    envFile: text(c.envFile) ? path.resolve(expandHome(text(c.envFile))) : envFileFor(dataDir),
    localDir: localDirFor(dataDir),
    tagPluginsDir: tagPluginsDirFor(dataDir),
    lockPath,
    proxy: proxyOf(c),
    commit: lock?.horon?.commit ?? '',
    version: pkg?.version ?? '',
  }
}

function runtimeKey(s) {
  return [s.dataDir, s.sourceDir, s.managed ? s.venvDir : s.python].join('|')
}

const init = {
  key: '',
  state: 'idle',
  step: 0,
  label: '',
  startedAt: 0,
  error: '',
  promise: null,
  root: '',
  python: '',
}

function setStep(step, label, log) {
  init.step = step
  init.label = label
  if (log) log(label)
}

function lockHash(s) {
  return sha256(readFileSync(s.lockPath))
}

function managedReady(s) {
  try {
    return (
      existsSync(s.venvPython) &&
      readFileSync(path.join(s.venvDir, HASH_FILE), 'utf8').trim() === lockHash(s)
    )
  } catch {
    return false
  }
}

function sourceStamp(s) {
  return `${sha256(JSON.stringify({ commit: s.commit, version: s.version, dir: s.sourceDir }))}`
}

function sourceReady(s) {
  if (!s.sourceBundled) return hasCli(s.srcDir)
  try {
    const stamp = JSON.parse(readFileSync(path.join(s.srcDir, STAMP_FILE), 'utf8'))
    return hasCli(s.srcDir) && stamp.hash === sourceStamp(s)
  } catch {
    return false
  }
}

function skipSource(source) {
  const base = path.basename(source)
  if (['__pycache__', 'node_modules', '.git', '.env', '.horon-local', '.venv', 'vendor', 'dist', 'web'].includes(base))
    return false
  if (/^\.env\.(?:bak|tmp|migrating)(?:\.|$)/.test(base)) return false
  if (/\.(?:pyc|pyo|db|db-wal|db-shm|db-journal)$/.test(base)) return false
  return true
}

async function copySource(s, log) {
  if (!s.sourceAvailable) {
    throw new Error(
      `Horon runtime source is not available (looked for ${s.sourceDir}); ` +
        'install the published dsh-horon package or set `root` to a Horon checkout',
    )
  }
  if (!s.sourceBundled || sourceReady(s)) return
  log(`copying Horon runtime source to ${s.srcDir}`)
  await fs.rm(s.srcDir, { recursive: true, force: true })
  await fs.mkdir(s.srcDir, { recursive: true })
  await fs.cp(s.sourceDir, s.srcDir, { recursive: true, filter: skipSource })
  if (!hasCli(s.srcDir)) throw new Error(`${s.srcDir} has no frontend/cli.py after copying`)
  await fs.writeFile(
    path.join(s.srcDir, STAMP_FILE),
    `${JSON.stringify({ hash: sourceStamp(s), commit: s.commit, version: s.version }, null, 2)}\n`,
    'utf8',
  )
}

function uvName() {
  return IS_WIN ? 'uv.exe' : 'uv'
}

function uvAsset() {
  const arch = process.arch === 'x64' ? 'x86_64' : process.arch === 'arm64' ? 'aarch64' : null
  const target = {
    win32: arch && `${arch}-pc-windows-msvc`,
    linux: arch && `${arch}-unknown-linux-gnu`,
    darwin: arch && `${arch}-apple-darwin`,
  }[process.platform]
  if (!target)
    throw new Error(
      `no uv build for ${process.platform}/${process.arch}; set \`python\` (or HORON_PYTHON) instead`,
    )
  return `uv-${target}.${IS_WIN ? 'zip' : 'tar.gz'}`
}

function findUv(s) {
  const own = path.join(s.runtimeDir, 'bin', uvName())
  if (existsSync(own)) return own
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue
    const candidate = path.join(dir, uvName())
    try {
      if (statSync(candidate).isFile()) return candidate
    } catch {}
  }
  return undefined
}

function runTool(cmd, args, { env, cwd, log } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, shell: false, windowsHide: true })
    const chunks = []
    child.stdout.on('data', (chunk) => chunks.push(chunk))
    child.stderr.on('data', (chunk) => chunks.push(chunk))
    child.on('error', (error) => reject(new Error(`${cmd}: ${error.message}`)))
    child.on('close', (code) => {
      const out = Buffer.concat(chunks).toString('utf8').trim()
      if (log && out) log(out.split('\n').slice(-3).join('\n'))
      if (code === 0) resolve(out)
      else reject(new Error(`${path.basename(cmd)} ${args.slice(0, 2).join(' ')} exited with code ${code}\n${out.slice(-1500)}`))
    })
  })
}

function findFile(dir, name, depth) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isFile() && entry.name === name) return full
    if (entry.isDirectory() && depth > 0) {
      const hit = findFile(full, name, depth - 1)
      if (hit) return hit
    }
  }
  return undefined
}

async function downloadUv(s, log) {
  const asset = uvAsset()
  const direct = `https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/${asset}`
  const tmp = path.join(s.runtimeDir, 'tmp')
  await fs.rm(tmp, { recursive: true, force: true })
  await fs.mkdir(tmp, { recursive: true })
  log(`downloading uv ${UV_VERSION}`)
  const fetchOk = async (url) => {
    const candidates = s.proxy ? [proxied(url, s.proxy), url] : [url]
    let lastError
    for (const candidate of candidates) {
      try {
        const res = await fetch(candidate, { redirect: 'follow' })
        if (res.ok) return res
        lastError = new Error(`HTTP ${res.status}`)
      } catch (error) {
        lastError = error
      }
    }
    throw lastError ?? new Error(`request failed: ${url}`)
  }
  const res = await fetchOk(direct).catch((error) => {
    throw new Error(`downloading ${direct} failed: ${error?.message ?? error}`)
  })
  const archive = path.join(tmp, asset)
  await fs.writeFile(archive, Buffer.from(await res.arrayBuffer()))
  let sumRes
  try {
    sumRes = await fetchOk(`${direct}.sha256`)
  } catch (error) {
    await fs.rm(tmp, { recursive: true, force: true })
    throw new Error(`uv checksum failed: cannot fetch ${direct}.sha256 (${error?.message ?? error})`)
  }
  const expected = ((await sumRes.text()).trim().split(/\s+/)[0] ?? '').toLowerCase()
  const actual = sha256(await fs.readFile(archive))
  if (actual !== expected) {
    await fs.rm(tmp, { recursive: true, force: true })
    throw new Error(`uv checksum mismatch for ${asset}\nexpected ${expected}\nactual   ${actual}`)
  }
  const out = path.join(tmp, 'x')
  await fs.mkdir(out, { recursive: true })
  const tar = IS_WIN ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar'
  await runTool(tar, ['-xf', archive, '-C', out], { log })
  const found = findFile(out, uvName(), 2)
  if (!found) throw new Error(`${uvName()} not found in ${asset}`)
  const bin = path.join(s.runtimeDir, 'bin')
  await fs.mkdir(bin, { recursive: true })
  const dest = path.join(bin, uvName())
  await fs.rm(dest, { force: true })
  await fs.rename(found, dest)
  try {
    await fs.chmod(dest, 0o755)
  } catch {}
  await fs.rm(tmp, { recursive: true, force: true })
  return dest
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function pidAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

async function acquireLock(s, log) {
  const file = path.join(s.runtimeDir, 'init.lock')
  await fs.mkdir(s.runtimeDir, { recursive: true })
  for (;;) {
    try {
      const fh = await fs.open(file, 'wx')
      await fh.writeFile(String(process.pid))
      await fh.close()
      return () => fs.rm(file, { force: true })
    } catch (error) {
      if (error?.code !== 'EEXIST' && error?.code !== 'EPERM' && error?.code !== 'EBUSY') throw error
    }
    try {
      const holder = Number.parseInt(await fs.readFile(file, 'utf8'), 10)
      const age = Date.now() - statSync(file).mtimeMs
      if (age > STALE_LOCK_MS || (Number.isInteger(holder) && !pidAlive(holder))) {
        await fs.rm(file, { force: true })
        continue
      }
    } catch {}
    setStep(init.step || 2, '等待另一个 dsh 进程完成 Horon 运行时初始化', log)
    await sleep(2000)
  }
}

async function prepareManagedPython(s, log) {
  if (managedReady(s)) return
  const release = await acquireLock(s, log)
  try {
    if (managedReady(s)) return
    const uvEnv = {
      UV_CACHE_DIR: path.join(s.runtimeDir, 'uv-cache'),
      UV_NO_CONFIG: '1',
    }
    // Reuse uv's own managed-Python directory (~/.local/share/uv/python by default) when 3.12 is
    // already installed there; forcing a fresh download under the data directory would repeat a
    // 30 MB fetch for every dataDir and fails on hosts where GitHub is unreachable.
    if (process.env.UV_PYTHON_INSTALL_DIR) uvEnv.UV_PYTHON_INSTALL_DIR = process.env.UV_PYTHON_INSTALL_DIR
    if (s.proxy) {
      // uv replaces this base with the gh-proxy prefix, so the Python download takes the same
      // path as the uv download instead of hitting GitHub directly.
      uvEnv.UV_PYTHON_INSTALL_MIRROR = proxied(
        'https://github.com/astral-sh/python-build-standalone/releases/download',
        s.proxy,
      )
    }
    let uv = findUv(s)
    if (!uv) {
      setStep(1, `准备 uv ${UV_VERSION}`, log)
      uv = await downloadUv(s, log)
    }
    if (!existsSync(s.venvPython)) {
      setStep(2, `下载 Python ${PYTHON_VERSION} 并创建环境`, log)
      const venvArgs = ['venv', s.venvDir, '--python', PYTHON_VERSION, '--managed-python', '--clear']
      try {
        await runTool(uv, venvArgs, { env: uvEnv, log })
      } catch (error) {
        if (!uvEnv.UV_PYTHON_INSTALL_MIRROR) throw error
        log('Python download through the mirror failed; retrying directly')
        delete uvEnv.UV_PYTHON_INSTALL_MIRROR
        await runTool(uv, venvArgs, { env: uvEnv, log })
      }
    }
    setStep(3, '安装 Horon Python 依赖', log)
    await runTool(uv, ['pip', 'sync', s.lockPath, '--python', s.venvPython], { env: uvEnv, log })
    await fs.writeFile(path.join(s.venvDir, HASH_FILE), lockHash(s), 'utf8')
  } finally {
    await release()
  }
}

async function ensureEnvFile(s, log) {
  if (!existsSync(s.envFile) && existsSync(ENV_EXAMPLE)) {
    await fs.mkdir(path.dirname(s.envFile), { recursive: true })
    await fs.copyFile(ENV_EXAMPLE, s.envFile)
    log(`created ${s.envFile} from env.example`)
  }
  if (s.sourceBundled) {
    await writeRuntimeEnv({ appDir: s.srcDir, envFile: s.envFile, dbFile: s.dbFile, log })
  } else if (!existsSync(path.join(s.srcDir, '.env')) && existsSync(s.envFile)) {
    await writeRuntimeEnv({ appDir: s.srcDir, envFile: s.envFile, dbFile: s.dbFile, log })
  }
}

async function syncTagPlugins(s, log) {
  const target = path.join(s.srcDir, 'backend', 'tag_plugins')
  let names
  try {
    names = await fs.readdir(s.tagPluginsDir)
  } catch {
    return
  }
  const files = names.filter((name) => name.endsWith('.py'))
  if (files.length === 0) return
  await fs.mkdir(target, { recursive: true })
  for (const name of files) {
    await fs.copyFile(path.join(s.tagPluginsDir, name), path.join(target, name)).catch(() => {})
  }
  log(`tag plugins: mirrored ${files.length} file(s)`)
}

export function localEnv(s, models) {
  const root = s.root
  return {
    HORON_DB: s.dbFile,
    HORON_LOCAL_DIR: s.localDir,
    HORON_ROOT: root,
    PYTHONPATH: [root, path.join(root, 'vendor'), process.env.PYTHONPATH].filter(Boolean).join(path.delimiter),
    ...modelEnv(models ?? {}),
  }
}

export function runLocalCli(s, models, args, { stdin, signal, timeoutMs, env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(s.python, [path.join(s.srcDir, 'frontend', 'cli.py'), ...args], {
      cwd: s.srcDir,
      env: { ...process.env, ...UTF8_ENV, ...localEnv(s, models), ...(env ?? {}) },
      shell: false,
      windowsHide: true,
      signal,
    })
    const out = []
    const err = []
    let timedOut = false
    const timer = timeoutMs
      ? setTimeout(() => {
          timedOut = true
          child.kill()
        }, timeoutMs)
      : undefined
    child.stdout.on('data', (chunk) => out.push(chunk))
    child.stderr.on('data', (chunk) => err.push(chunk))
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({
        code,
        out: Buffer.concat(out).toString('utf8'),
        err: Buffer.concat(err).toString('utf8'),
        ...(timedOut ? { timedOut: true } : {}),
      })
    })
    child.stdin.on('error', () => {})
    child.stdin.end(stdin ?? '')
  })
}

// Run a standalone Python script (for example the cockpit graph helper) from the local runtime
// tree with the same interpreter, environment and argument-array spawn as runLocalCli.
export function runLocalScript(s, models, scriptPath, args, { stdin, signal, timeoutMs, env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(s.python, [scriptPath, ...(args ?? [])], {
      cwd: s.srcDir,
      env: { ...process.env, ...UTF8_ENV, ...localEnv(s, models), ...(env ?? {}) },
      shell: false,
      windowsHide: true,
      signal,
    })
    const out = []
    const err = []
    let timedOut = false
    const timer = timeoutMs
      ? setTimeout(() => {
          timedOut = true
          child.kill()
        }, timeoutMs)
      : undefined
    child.stdout.on('data', (chunk) => out.push(chunk))
    child.stderr.on('data', (chunk) => err.push(chunk))
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({
        code,
        out: Buffer.concat(out).toString('utf8'),
        err: Buffer.concat(err).toString('utf8'),
        ...(timedOut ? { timedOut: true } : {}),
      })
    })
    child.stdin.on('error', () => {})
    child.stdin.end(stdin ?? '')
  })
}

async function prepareLocalRuntime(s, models, log) {
  await copySource(s, log)
  if (s.managed) await prepareManagedPython(s, log)
  setStep(3, '同步 Horon 环境', log)
  await ensureEnvFile(s, log)
  const seeded = await seedTagPlugins({
    tagPluginsDir: s.tagPluginsDir,
    runCli: (args) => runLocalCli(s, models, args, { timeoutMs: 30_000 }),
  })
  for (const note of seeded.copied) log(`tag plugin installed: ${note}`)
  for (const note of seeded.registered) log(`tag registered: ${note}`)
  if (seeded.failed.length) log(`tag plugin: ${seeded.failed.join('; ')}`)
  await syncTagPlugins(s, log)
}

function currentState(s) {
  if (init.key !== runtimeKey(s)) {
    init.key = runtimeKey(s)
    init.state = 'idle'
    init.step = 0
    init.label = ''
    init.startedAt = 0
    init.error = ''
    init.promise = null
  }
  const sourceOk = sourceReady(s)
  const pythonOk = s.managed ? managedReady(s) : true
  // "ready" means prepared in this process: on every start we still run the idempotent patch,
  // env write and tag seed, which are cheap once the source and venv exist.
  const ready = sourceOk && pythonOk && init.state === 'ready'
  return { ready, sourceOk, pythonOk }
}

export function localStatus(s) {
  const { ready, sourceOk, pythonOk } = currentState(s)
  return {
    mode: 'local',
    available: s.sourceAvailable,
    ready,
    sourceReady: sourceOk,
    pythonReady: pythonOk,
    state: init.state,
    step: init.step,
    label: init.label,
    startedAt: init.startedAt || undefined,
    error: init.error || undefined,
    managed: s.managed,
    python: s.python,
    root: s.srcDir,
    dataDir: s.dataDir,
    dbFile: s.dbFile,
    envFile: s.envFile,
    sourceDir: s.sourceDir,
    commit: s.commit,
  }
}

function notReadyMessage(s) {
  if (!s.sourceAvailable)
    return `Horon 运行时源码不存在（${s.sourceDir}）；请安装带 horon-src 的发布包，或在配置里把 root 指向 Horon 仓库。`
  if (init.state === 'failed') return `Horon 运行时初始化失败：${init.error}\n修复后可在设置页点「准备运行时」重试。`
  const seconds = Math.round((Date.now() - (init.startedAt || Date.now())) / 1000)
  return `Horon 正在初始化（第 ${init.step || 1}/3 步：${init.label || '准备'}，已用 ${seconds} 秒），请稍后再试。`
}

// Start (once per process / settings key) the background preparation. Never rejects: callers get
// the current state and a `notReady` sentence while it runs.
export function ensureLocalRuntime(s, models, log = () => {}, { retry = false, wait = false } = {}) {
  const { ready } = currentState(s)
  if (ready) {
    return Promise.resolve({
      ready: true,
      root: s.srcDir,
      python: s.python,
      env: localEnv(s, models),
      status: localStatus(s),
    })
  }
  if (init.state === 'failed' && retry) {
    init.state = 'idle'
    init.error = ''
    init.promise = null
  }
  if (init.promise) {
    if (wait) {
      return init.promise.then((state) => {
        if (state?.ready) return state
        return {
          ready: false,
          notReady: state?.notReady ?? notReadyMessage(s),
          status: localStatus(s),
        }
      })
    }
    return Promise.resolve({
      ready: false,
      notReady: notReadyMessage(s),
      status: localStatus(s),
    })
  }
  if (!init.promise) {
    if (!s.sourceAvailable) {
      init.state = 'failed'
      init.error = `Horon runtime source not found: ${s.sourceDir}`
      return Promise.resolve({
        ready: false,
        notReady: notReadyMessage(s),
        status: localStatus(s),
      })
    }
    init.state = 'running'
    init.step = 1
    init.label = s.sourceBundled ? '复制 Horon 运行时源码' : '检查 Horon 源码'
    init.startedAt = Date.now()
    init.error = ''
    init.root = s.srcDir
    init.python = s.python
    init.promise = prepareLocalRuntime(s, models, log)
      .then(() => {
        init.state = 'ready'
        init.step = 3
        init.label = '就绪'
        init.root = s.srcDir
        init.python = s.python
        return {
          ready: true,
          root: s.srcDir,
          python: s.python,
          env: localEnv(s, models),
          status: localStatus(s),
        }
      })
      .catch((error) => {
        init.state = 'failed'
        init.error = String(error?.message ?? error)
        log(`local runtime preparation failed: ${init.error}`)
        return {
          ready: false,
          notReady: notReadyMessage(s),
          status: localStatus(s),
        }
      })
  }
  return init.promise
}
