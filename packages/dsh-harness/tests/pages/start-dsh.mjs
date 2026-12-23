#!/usr/bin/env node
/**
 * K13 · 启动脚本：用隔离的 DSH_HOME 起一个 DSH，并把外壳的现役装配装进这个隔离 profile：
 * 装配包 `dsh-harness`（驾驶舱、左侧面板、设计系统页与 memory 页）+ 五个旧插件
 * （horon、context-domains、plugin-updater、credentials-vaultwarden、archify）。
 *
 * 流程（全部在 /home/xirizhi/work/tmp/2026-12-23/iso-k13/ 下）：
 *   1. 无条件把 DSH_HOME 钉到隔离目录，并用子进程证明它真的到了子进程；
 *   2. 清空隔离工作目录（home / home-user / stage / certs / artifacts），确认端口 13187 空闲；
 *   3. 给 dsh-archify-projects 在隔离目录里准备一份**构建副本**（工作树里没有 dist/ 与 lib/，
 *      它们是 .gitignore 的产物；这里把副本构建出来再 link 进 profile，工作树本身不写一个字节）；
 *   4. 在隔离目录里构建一份 dsh-harness 副本（dist/ 与 lib/ 是 .gitignore 产物），
 *      再逐个 `node <dsh>/lib/bin.js plugin --profile web add <包目录>` 装六个包（link 进 profile）；
 *   5. 起本地假 Vaultwarden（mock-vaultwarden.mjs），把它的 serverUrl/account/password 写进
 *      profile 用户层 cordis.patch.yml（否则 credentials-vaultwarden 未配置，DSH 不会发令牌）；
 *   6. 起 DSH：`web --no-open --host 127.0.0.1 --port 13187 --trusted-host 127.0.0.1:13187`，
 *      等它打印带 `?token=` 的地址，再核对 DSH 进程自己的 /proc/<pid>/environ 里 DSH_HOME。
 *
 * 既被 pages.spec.mjs import，也能单独跑：
 *   node packages/dsh-harness/tests/pages/start-dsh.mjs            # 起好等着，Ctrl+C 清理
 *   node packages/dsh-harness/tests/pages/start-dsh.mjs --keep     # Ctrl+C 时保留隔离目录
 *
 * 反向验证用的包覆盖：K13_PACKAGE_OVERRIDE="dsh-harness=/abs/copy,dsh-plugin-updater=/abs/copy2"
 * （key 是 packages/ 下的目录名；绝对路径；只影响这一次运行）。
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { cp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const HERE = path.dirname(fileURLToPath(import.meta.url))
/** 工作树根：packages/dsh-harness/tests/pages → 上四级。 */
export const WORKTREE_ROOT = path.resolve(HERE, '../../../..')

/**
 * 本机坐标都可被环境变量覆盖，默认值就是 K13 任务书给的那套（下面这些常量只是默认值）：
 *   K13_ISO_ROOT  隔离工作目录（默认 /home/xirizhi/work/tmp/2026-12-23/iso-k13）
 *   K13_DSH_BIN   DSH 的 bin.js（默认 ~/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js）
 *   K13_PORT      web 端口（默认 13187）
 *   K13_CHROME    Chrome 可执行文件（在 pages.spec.mjs 里读，默认 /usr/bin/google-chrome-stable）
 * 换机器/换日期目录时只设环境变量，不用改文件。
 */
function envPath(name, fallback) {
  const raw = process.env[name]
  if (raw === undefined || raw.trim() === '') return fallback
  return path.resolve(raw.trim())
}

export const ISO_ROOT = envPath('K13_ISO_ROOT', '/home/xirizhi/work/tmp/2026-12-23/iso-k13')
export const ISO_DSH_HOME = path.join(ISO_ROOT, 'home')
export const ISO_USER_HOME = path.join(ISO_ROOT, 'home-user')
export const ISO_STAGE = path.join(ISO_ROOT, 'stage')
export const ISO_CERTS = path.join(ISO_ROOT, 'certs')
export const ISO_ARTIFACTS = path.join(ISO_ROOT, 'artifacts')

export const DSH_BIN = envPath(
  'K13_DSH_BIN',
  '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js',
)
export const DSH_VERSION = '0.3.0-rc.1'
export const HOST = '127.0.0.1'
export const PORT = (() => {
  const raw = process.env.K13_PORT
  if (raw === undefined || raw.trim() === '') return 13187
  const value = Number(raw)
  if (!Number.isInteger(value) || value <= 0 || value > 65535) {
    throw new Error(`K13_PORT 必须是 1..65535 的整数，实际 [${raw}]`)
  }
  return value
})()
export const PROFILE = 'web'

/**
 * 现役装配：装配包 `dsh-harness` + 五个旧插件（key 是 packages/ 下的目录名）。
 * 顺序即安装顺序——harness 先装，五个旧插件的页面随后通过 `cockpit.page` 槽登记。
 */
export const PACKAGES = [
  'dsh-harness',
  'dsh-context-domains',
  'dsh-horon',
  'dsh-plugin-updater',
  'dsh-credentials-vaultwarden',
  'dsh-archify-projects',
]

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const tail = (text, lines = 20) => String(text ?? '').trimEnd().split('\n').slice(-lines).join('\n')

/**
 * 无条件把 DSH_HOME 钉到隔离目录，并让一个**子进程**回报它实际拿到的值。
 * 值不等于隔离目录（或不是导出给子进程的）就拒绝运行 —— 绝不静默落到 ~/.dsh。
 */
export function assertIsolatedHome() {
  process.env.DSH_HOME = ISO_DSH_HOME
  const probe = spawnSync(process.execPath, ['-e', 'process.stdout.write(process.env.DSH_HOME ?? "")'], {
    env: { ...process.env, DSH_HOME: ISO_DSH_HOME },
    encoding: 'utf8',
  })
  const seen = probe.stdout ?? ''
  const resolved = seen === '' ? '' : path.resolve(seen)
  if (seen !== ISO_DSH_HOME || resolved !== ISO_DSH_HOME) {
    throw new Error(
      `拒绝运行：子进程拿到的 DSH_HOME=[${seen}]（解析为 [${resolved}]），不是隔离目录 ${ISO_DSH_HOME}`,
    )
  }
  return ISO_DSH_HOME
}

/** 解析 K13_PACKAGE_OVERRIDE（反向验证用）。 */
export function parseOverrides(env = process.env) {
  const raw = env.K13_PACKAGE_OVERRIDE ?? ''
  const overrides = {}
  for (const part of raw.split(',').map((s) => s.trim()).filter(Boolean)) {
    const index = part.indexOf('=')
    if (index <= 0) throw new Error(`K13_PACKAGE_OVERRIDE 格式应为 <包目录名>=<绝对路径>，实际 [${part}]`)
    const name = part.slice(0, index)
    const dir = part.slice(index + 1)
    if (!PACKAGES.includes(name)) throw new Error(`K13_PACKAGE_OVERRIDE 里的包目录名不在现役装配里：[${name}]`)
    if (!path.isAbsolute(dir)) throw new Error(`K13_PACKAGE_OVERRIDE 的路径必须是绝对路径：[${dir}]`)
    if (!existsSync(path.join(dir, 'package.json'))) throw new Error(`K13_PACKAGE_OVERRIDE 指向的目录没有 package.json：[${dir}]`)
    overrides[name] = dir
  }
  return overrides
}

export function packageDir(name, overrides = {}) {
  return overrides[name] ?? path.join(WORKTREE_ROOT, 'packages', name)
}

/** 端口是否有人监听。 */
export function portInUse(port = PORT, host = HOST) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host })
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

function run(cmd, args, { env, cwd, timeout = 180_000, label } = {}) {
  const result = spawnSync(cmd, args, { env, cwd, encoding: 'utf8', timeout, maxBuffer: 32 * 1024 * 1024 })
  if (result.error) throw new Error(`${label ?? cmd} 失败：${result.error.message}`)
  if (result.status !== 0) {
    throw new Error(
      `${label ?? cmd} 退出码 ${result.status}\n--- stdout（末尾）---\n${tail(result.stdout)}\n--- stderr（末尾）---\n${tail(result.stderr)}`,
    )
  }
  return result
}

function childEnv(extra = {}) {
  return { ...process.env, DSH_HOME: ISO_DSH_HOME, HOME: ISO_USER_HOME, ...extra }
}

async function prepareWorkspace({ cleanArtifacts = true } = {}) {
  assertIsolatedHome()
  if (await portInUse()) {
    throw new Error(`端口 ${PORT} 已被占用，拒绝运行；先清掉占用进程（ss -ltnp | grep ${PORT}）`)
  }
  if (!existsSync(DSH_BIN)) throw new Error(`找不到 DSH 二进制：${DSH_BIN}`)
  await mkdir(ISO_ROOT, { recursive: true })
  // artifacts 可能装着同一轮里上一个 worker 的失败证据（Playwright 失败后会重启 worker），
  // 只有本轮第一个 worker 才清它。
  const scratch = [ISO_DSH_HOME, ISO_USER_HOME, ISO_STAGE, ISO_CERTS]
  for (const dir of cleanArtifacts ? [...scratch, ISO_ARTIFACTS] : scratch) {
    await rm(dir, { recursive: true, force: true })
  }
  await mkdir(ISO_DSH_HOME, { recursive: true })
  await mkdir(ISO_USER_HOME, { recursive: true })
  if (cleanArtifacts) await mkdir(ISO_ARTIFACTS, { recursive: true })
}

/**
 * 在隔离目录里构建一份 dsh-archify-projects 副本。
 * 工作树里的 dist/ 与 lib/ 是 .gitignore 的构建产物，checkout 里没有；这里不写工作树，
 * 把包目录拷到 iso-k13/stage 下，借工作树根 node_modules 构建（tsdown + tsc）。
 */
export async function buildArchifyStage(overrides = {}) {
  const source = packageDir('dsh-archify-projects', overrides)
  const target = path.join(ISO_STAGE, 'dsh-archify-projects')
  await rm(target, { recursive: true, force: true })
  await cp(source, target, { recursive: true })
  await rm(path.join(target, 'node_modules'), { recursive: true, force: true })
  await symlink(path.join(WORKTREE_ROOT, 'node_modules'), path.join(target, 'node_modules'), 'dir')

  const env = childEnv()
  const tsdown = path.join(WORKTREE_ROOT, 'node_modules', '.bin', 'tsdown')
  const tsc = path.join(WORKTREE_ROOT, 'node_modules', '.bin', 'tsc')
  run(tsdown, [], { cwd: target, env, label: '构建 archify 客户端（tsdown）' })
  run(tsc, ['-p', 'tsconfig.host.json'], { cwd: target, env, label: '构建 archify 宿主（tsc）' })

  for (const file of ['dist/client.js', 'lib/host/index.js']) {
    if (!existsSync(path.join(target, file))) throw new Error(`archify 构建副本缺少 ${file}：${path.join(target, file)}`)
  }
  return target
}

/**
 * 在隔离目录里构建一份 dsh-harness 副本。
 *
 * `lib/` 与 `dist/` 是 `.gitignore` 的构建产物，checkout 里没有；这里不写工作树：
 * 把构建需要的树（`packages/dsh-harness` + `modules/` + `libs/` + `tools/harness-manifest/`
 * + 根 `tsconfig*.json`）拷到 `iso-k13/stage/harness-root/`，`node_modules` 链回工作树，
 * 再在那个副本里跑 `tools/harness-manifest/build.mjs`（tsdown 两份配置 + 产物检查）。
 */
export async function buildHarnessStage(overrides = {}) {
  if (overrides['dsh-harness'] !== undefined) {
    // 覆盖（反向验证/调试用）：调用方给的目录必须已经自己构建好。
    const dir = packageDir('dsh-harness', overrides)
    for (const file of ['lib/index.js', 'dist/client.js']) {
      if (!existsSync(path.join(dir, file))) throw new Error(`K13_PACKAGE_OVERRIDE 的 dsh-harness 副本缺少 ${file}：${dir}`)
    }
    return dir
  }

  const root = path.join(ISO_STAGE, 'harness-root')
  await rm(root, { recursive: true, force: true })
  await mkdir(root, { recursive: true })
  for (const dir of ['modules', 'libs', path.join('tools', 'harness-manifest')]) {
    await cp(path.join(WORKTREE_ROOT, dir), path.join(root, dir), { recursive: true })
  }
  for (const file of ['tsconfig.base.json', 'tsconfig.harness.json']) {
    await cp(path.join(WORKTREE_ROOT, file), path.join(root, file))
  }
  const pkgTarget = path.join(root, 'packages', 'dsh-harness')
  await cp(path.join(WORKTREE_ROOT, 'packages', 'dsh-harness'), pkgTarget, { recursive: true })
  for (const dir of ['node_modules', 'lib', 'dist', 'test-results']) {
    await rm(path.join(pkgTarget, dir), { recursive: true, force: true })
  }
  await symlink(path.join(WORKTREE_ROOT, 'node_modules'), path.join(root, 'node_modules'), 'dir')

  run(process.execPath, [path.join(root, 'tools', 'harness-manifest', 'build.mjs')], {
    cwd: root,
    env: childEnv(),
    label: '构建 dsh-harness 副本（tsdown 宿主 + 浏览器）',
    timeout: 300_000,
  })
  for (const file of ['lib/index.js', 'dist/client.js']) {
    if (!existsSync(path.join(pkgTarget, file))) throw new Error(`dsh-harness 构建副本缺少 ${file}：${pkgTarget}`)
  }
  return pkgTarget
}

/** 把现役装配逐个装进隔离 profile（dsh plugin --profile web add <包目录>）。 */
export async function installPackages(overrides = {}) {
  const dirs = new Map()
  for (const name of PACKAGES) {
    if (name === 'dsh-archify-projects') dirs.set(name, path.join(ISO_STAGE, 'dsh-archify-projects'))
    else if (name === 'dsh-harness') {
      dirs.set(name, overrides['dsh-harness'] ?? path.join(ISO_STAGE, 'harness-root', 'packages', 'dsh-harness'))
    }
    else dirs.set(name, packageDir(name, overrides))
  }
  const env = childEnv()
  for (const name of PACKAGES) {
    const dir = dirs.get(name)
    run(process.execPath, [DSH_BIN, 'plugin', '--profile', PROFILE, 'add', dir], {
      env,
      label: `安装 ${name}`,
      timeout: 240_000,
    })
  }

  const profileDir = path.join(ISO_DSH_HOME, 'profiles', PROFILE)
  const profile = JSON.parse(await readFile(path.join(profileDir, 'package.json'), 'utf8'))
  const bundles = profile?.dsh?.profile?.bundles ?? []
  const installed = []
  for (const name of PACKAGES) {
    const dir = dirs.get(name)
    const manifest = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'))
    if (!bundles.includes(manifest.name)) throw new Error(`profile bundles 里没有 ${manifest.name}（装了但没启用）`)
    const link = profile?.dependencies?.[manifest.name]
    if (typeof link !== 'string') throw new Error(`profile dependencies 里没有 ${manifest.name}`)
    const target = link.startsWith('link:') ? link.slice('link:'.length) : null
    if (target !== null && !existsSync(target)) throw new Error(`${manifest.name} 的 link 目标不存在：${target}`)
    installed.push({ dir: name, packageName: manifest.name, linkTarget: target, version: manifest.version })
  }
  return { profileDir, profile, installed }
}

/** 起本地假 Vaultwarden（HTTPS 包装），返回 { url, account, password, certPath, child }。 */
export async function startMockVault(overrides = {}) {
  const mockModule = path.join(packageDir('dsh-credentials-vaultwarden', overrides), 'test', 'mock-vault.mjs')
  if (!existsSync(mockModule)) throw new Error(`找不到 Vaultwarden mock：${mockModule}`)
  const child = spawn(
    process.execPath,
    [path.join(HERE, 'mock-vaultwarden.mjs'), '--mock-module', mockModule, '--cert-dir', ISO_CERTS],
    { env: childEnv(), stdio: ['ignore', 'pipe', 'pipe'], detached: true },
  )
  let stdout = ''
  let stderr = ''
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk) => { stderr += chunk })
  const ready = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`假 Vaultwarden 60 秒内没有就绪\n${tail(stderr)}`)), 60_000)
    child.stdout.on('data', (chunk) => {
      stdout += chunk
      const line = stdout.split('\n').find((candidate) => candidate.startsWith('MOCK_READY '))
      if (line !== undefined) {
        clearTimeout(timer)
        resolve(JSON.parse(line.slice('MOCK_READY '.length)))
      }
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`假 Vaultwarden 提前退出（${code}）\n${tail(stderr)}`))
    })
  })
  return { ...ready, child }
}

/**
 * 把假 Vaultwarden 的配置写进隔离 profile 的用户层补丁，并关掉**已在模块里重做、但旧包仍装着**的行。
 *
 * 为什么关这些行（`harness-archify` / `harness-context` / `harness-distribution` / `harness-memory`）：
 * M2 把分发、环境调控、记忆、架构建模的宿主逐个搬进了 `modules/*`，这些行与旧包注册的是**同一套
 * 路由前缀**（`/dsh-archify-projects`、`/context-domains/api`、`/api/plugin-updater/*`、`/dsh-horon`），
 * 两套同时装会让 DSH webserver 报 `duplicate prefix route` 直接起不来（CT2 的检查在基线提交上复现过）。
 * K13 的 10 页基线仍由**旧包**提供，所以这里用用户层配置（与 SH4 的 `harness-shell: disabled` 同法，
 * 不改代码、不改模块清单）把这些「已搬家但还没删旧包」的行关掉；对应的模块页面/路由由旧包顶上。
 * `harness-shell` 与 `harness-leftpanel` 不关：驾驶舱与左侧面板只有新实现（旧包已删）。
 * CT3/ME4/AR2 等删旧包的那一轮要做的是：删旧包 → 重录基线 → 从这里删掉对应的一条。
 */
export async function writeProfileConfig(profileDir, mock) {
  const patch = [
    '# K13 页面测试：给 credentials-vaultwarden 配上本地假 Vaultwarden（隔离 profile，假账号）。',
    '# 不配这三项时 DSH 的 authentication-token 行拿不到 credentials，不会打印带 ?token= 的地址。',
    '- id: credentials-vaultwarden',
    "  name: '@xirizhi/dsh-credentials-vaultwarden'",
    '  config:',
    `    serverUrl: ${mock.url}`,
    `    account: ${mock.account}`,
    `    password: ${mock.password}`,
    '',
    '# 四个模块行已搬家但旧包仍在（同前缀路由会 duplicate prefix route，见函数头注释）。',
    '- id: harness-memory',
    '  disabled: true',
    '- id: harness-archify',
    '  disabled: true',
    '- id: harness-context',
    '  disabled: true',
    '- id: harness-distribution',
    '  disabled: true',
    '',
  ].join('\n')
  await writeFile(path.join(profileDir, 'cordis.patch.yml'), patch, 'utf8')
  return patch
}

/** 起 DSH 并等它打印带令牌的地址。 */
export async function startDsh({ certPath }) {
  const logPath = path.join(ISO_ARTIFACTS, 'dsh-web.log')
  const child = spawn(
    process.execPath,
    [DSH_BIN, 'web', '--no-open', '--host', HOST, '--port', String(PORT), '--trusted-host', `${HOST}:${PORT}`],
    { env: childEnv({ NODE_EXTRA_CA_CERTS: certPath }), stdio: ['ignore', 'pipe', 'pipe'], detached: true },
  )
  let log = ''
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  const collect = (chunk) => { log += chunk }
  child.stdout.on('data', collect)
  child.stderr.on('data', collect)

  let tokenUrl = null
  const deadline = Date.now() + 90_000
  while (Date.now() < deadline) {
    const match = /dsh web: (http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_-]+)/.exec(log)
    if (match !== null) {
      tokenUrl = match[1]
      break
    }
    if (child.exitCode !== null) {
      await writeFile(logPath, log, 'utf8').catch(() => {})
      throw new Error(`DSH 提前退出（退出码 ${child.exitCode}），日志：\n${tail(log, 40)}`)
    }
    await sleep(100)
  }
  await writeFile(logPath, log, 'utf8').catch(() => {})
  if (tokenUrl === null) throw new Error(`DSH 90 秒内没有打印带令牌的地址，日志：\n${tail(log, 40)}`)

  // 证明 DSH 进程自己拿到的 DSH_HOME 是隔离目录（不看命令行、不靠推断）。
  let procHome = null
  try {
    const environ = readFileSync(`/proc/${child.pid}/environ`, 'utf8')
    procHome = environ.split('\0').find((entry) => entry.startsWith('DSH_HOME='))?.slice('DSH_HOME='.length) ?? null
  } catch (error) {
    throw new Error(`读不到 DSH 进程的 /proc/${child.pid}/environ：${error.message}`)
  }
  if (procHome !== ISO_DSH_HOME) {
    throw new Error(`DSH 进程自己的 DSH_HOME 不是隔离目录：[${procHome}]，期望 [${ISO_DSH_HOME}]`)
  }

  // 等 webServer 真正能应答（带令牌应 303；无令牌 401）。
  let status = null
  for (let i = 0; i < 100; i += 1) {
    try {
      const response = await fetch(tokenUrl, { redirect: 'manual' })
      status = response.status
      if (status === 303 || status === 200) break
    } catch {
      // 端口还没绑好
    }
    await sleep(100)
  }
  if (status !== 303 && status !== 200) {
    throw new Error(`DSH 已打印地址但 HTTP 未就绪（最后状态 ${status}），日志：\n${tail(log, 40)}`)
  }
  return { child, tokenUrl, logPath, log: () => log, procHome, status }
}

async function waitExit(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode !== null) return true
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs)
    child.once('exit', () => {
      clearTimeout(timer)
      resolve(true)
    })
  })
}

async function stopGroup(child, label) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {
    try { child.kill('SIGTERM') } catch { /* already gone */ }
  }
  if (await waitExit(child, 5_000)) return
  try {
    process.kill(-child.pid, 'SIGKILL')
  } catch {
    try { child.kill('SIGKILL') } catch { /* already gone */ }
  }
  if (!(await waitExit(child, 3_000))) throw new Error(`${label}（pid ${child.pid}）没有退出`)
}

/**
 * 完整启动：隔离检查 → 工作区 → harness 构建副本 → archify 构建副本 → 装现役装配 →
 * 假 Vaultwarden → profile 配置 → 起 DSH。返回 { tokenUrl, dsh, mock, installed, stop }。
 */
export async function startDshEnvironment({ overrides = parseOverrides(), cleanArtifacts = true } = {}) {
  assertIsolatedHome()
  await prepareWorkspace({ cleanArtifacts })
  let mock = null
  let dsh = null
  const stop = async ({ keepArtifacts = false } = {}) => {
    const errors = []
    if (dsh) await stopGroup(dsh.child, 'DSH').catch((error) => errors.push(error.message))
    if (mock) await stopGroup(mock.child, '假 Vaultwarden').catch((error) => errors.push(error.message))
    // 端口必须释放（给调用方一个可验证的结论）。
    let busy = true
    for (let i = 0; i < 50; i += 1) {
      busy = await portInUse()
      if (!busy) break
      await sleep(100)
    }
    if (busy) errors.push(`停止后端口 ${PORT} 仍被占用`)
    for (const dir of [ISO_DSH_HOME, ISO_USER_HOME, ISO_STAGE, ISO_CERTS]) {
      await rm(dir, { recursive: true, force: true }).catch((error) => errors.push(`删除 ${dir} 失败：${error.message}`))
    }
    if (!keepArtifacts) {
      await rm(ISO_ARTIFACTS, { recursive: true, force: true }).catch((error) => errors.push(`删除 ${ISO_ARTIFACTS} 失败：${error.message}`))
    }
    return { errors, portFree: !busy }
  }

  try {
    const harnessStage = await buildHarnessStage(overrides)
    const archifyStage = await buildArchifyStage(overrides)
    const { profileDir, installed } = await installPackages(overrides)
    mock = await startMockVault(overrides)
    await writeProfileConfig(profileDir, mock)
    dsh = await startDsh({ certPath: mock.certPath })
    return { tokenUrl: dsh.tokenUrl, dsh, mock, installed, harnessStage, archifyStage, profileDir, overrides, stop }
  } catch (error) {
    // 启动失败也要把已经起的进程清掉。
    if (dsh) await stopGroup(dsh.child, 'DSH').catch(() => {})
    if (mock) await stopGroup(mock.child, '假 Vaultwarden').catch(() => {})
    throw error
  }
}

// ── 直接运行时：起好、打印地址、等 Ctrl+C 清理 ──────────────────────────────
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const keep = process.argv.includes('--keep')
  const environment = await startDshEnvironment()
  process.stdout.write(`[k13] 隔离 DSH 已启动：${environment.tokenUrl}\n`)
  process.stdout.write(`[k13] DSH_HOME=${ISO_DSH_HOME}（DSH 进程 /proc environ 已核对：${environment.dsh.procHome}）\n`)
  process.stdout.write(`[k13] 装好的包：${environment.installed.map((entry) => entry.packageName).join(', ')}\n`)
  process.stdout.write('[k13] Ctrl+C 结束并清理\n')
  const shutdown = async () => {
    const result = await environment.stop({ keepArtifacts: keep })
    process.stdout.write(`[k13] 已清理：端口 ${PORT} ${result.portFree ? '空闲' : '仍被占用'}${result.errors.length ? `；错误：${result.errors.join('；')}` : ''}\n`)
    process.exit(result.errors.length ? 1 : 0)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
  await new Promise(() => {})
}
