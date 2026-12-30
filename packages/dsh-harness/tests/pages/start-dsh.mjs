#!/usr/bin/env node
/**
 * K13 · 启动脚本：用隔离的 DSH_HOME 起一个 DSH，并把外壳的现役装配装进这个隔离 profile：
 * **只装装配包 `dsh-harness`**——驾驶舱、左侧面板、设计系统页，以及随模块清单装配的
 * 架构建模、Memory 四页、凭证库页（`modules/credentials`）、技能 / 技能预设、插件更新。
 * CR2 起旧包 `dsh-credentials-vaultwarden` 已删，`packages/` 下没有别的插件包要装。
 *
 * 流程（全部在 /home/xirizhi/work/tmp/2026-12-23/iso-k13/ 下）：
 *   1. 无条件把 DSH_HOME 钉到隔离目录，并用子进程证明它真的到了子进程；
 *   2. 清空隔离工作目录（home / home-user / stage / certs / artifacts），确认端口 13187 空闲；
 *   3. 在隔离目录里构建一份 dsh-harness 副本（dist/ 与 lib/ 是 .gitignore 产物）；
 *      模块的页面与宿主都在 harness 构建里，profile 只 link 这一份，没有单独构建副本；
 *   4. `node <dsh>/lib/bin.js plugin --profile web add <包目录>` 装 `dsh-harness`（link 进 profile）。
 *      装配包自带的 bundle 补丁 `cordis.patch.yml` 先停用内置 `credentials` 行（`disableRows`），
 *      再插入根行与七个模块行（含凭证门面行 `harness-credentials`）；
 *   5. 起本地假 Vaultwarden（mock-vaultwarden.mjs，mock 模块是 `modules/credentials/test/mock-vault.mjs`），
 *      把 `backend: vaultwarden` + serverUrl/account/password 写进 profile 用户层 cordis.patch.yml，
 *      配给门面行 `harness-credentials`（默认后端是 `local`，不显式选就不会切后端）；
 *   6. 起 DSH：`web --no-open --host 127.0.0.1 --port 13187 --trusted-host 127.0.0.1:13187`，
 *      等它打印带 `?token=` 的地址，再核对 DSH 进程自己的 /proc/<pid>/environ 里 DSH_HOME。
 *
 * 既被 pages.spec.mjs import，也能单独跑：
 *   node packages/dsh-harness/tests/pages/start-dsh.mjs            # 起好等着，Ctrl+C 清理
 *   node packages/dsh-harness/tests/pages/start-dsh.mjs --keep     # Ctrl+C 时保留隔离目录
 *
 * 反向验证用的包覆盖：K13_PACKAGE_OVERRIDE="dsh-harness=/abs/copy"
 * （key 是 PACKAGES 里的名字；绝对路径；只影响这一次运行）。
 *
 * 发布演练用的装包来源覆盖：K13_PACKAGE_SOURCE=<绝对路径 tarball | http(s) URL>
 * （只影响这一次运行；设了就不现构建、不 link，改成 `plugin add <来源>` 装发布态。
 * 默认空 = 原来的行为：在隔离目录构建副本再 link 安装。）
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { cp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { authenticate, prepareHoronRuntime, runtimeEnv, seedDatabase } from './horon-runtime.mjs'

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
export function dshVersion() {
  return JSON.parse(readFileSync(path.join(DSH_BIN, '../../package.json'), 'utf8')).version
}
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
 * 现役装配：**只有装配包 `dsh-harness`**（key 是 packages/ 下的目录名）。
 * CR2 删掉最后一个旧包 `dsh-credentials-vaultwarden`、ME4 删掉 `dsh-horon` 后，12 个页面
 * （设计系统、架构建模、Memory 六页、凭证库、技能 / 技能预设、插件更新）全是随 `dsh-harness`
 * 模块清单装配的模块页面；`packages/` 下没有别的插件包要装，也不再有旧插件槽页面。
 */
export const PACKAGES = ['dsh-harness']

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

/**
 * 发布演练用的装包来源（`K13_PACKAGE_SOURCE`）。
 *
 * - 空（默认）：返回 null → 原来的行为（隔离目录构建副本 + `plugin add <包目录>` link）；
 * - `http(s)://…`：原样作为 `plugin add` 的 spec（按 Release 地址装）；
 * - 绝对路径：必须是已存在的 tarball（`plugin add <tgz>`）。
 */
export function packageSource(env = process.env) {
  const raw = (env.K13_PACKAGE_SOURCE ?? '').trim()
  if (raw === '') return null
  if (/^https?:\/\//i.test(raw)) return raw
  if (!path.isAbsolute(raw)) {
    throw new Error(`K13_PACKAGE_SOURCE 必须是绝对路径或 http(s) URL，实际 [${raw}]`)
  }
  if (!existsSync(raw)) throw new Error(`K13_PACKAGE_SOURCE 指向的 tarball 不存在：[${raw}]`)
  return raw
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
  // 运行时准备要真跑 uv + Python 3.12：把本机 uv（HORON_UV）、已有的 uv Python 与缓存传给子进程，
  // 默认行为不变（都没给时宿主仍走「运行时 bin → PATH → 下载 pinned uv」）。
  return { ...process.env, ...runtimeEnv(), DSH_HOME: ISO_DSH_HOME, HOME: ISO_USER_HOME, ...extra }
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
  const source = packageSource()
  if (source !== null && Object.keys(overrides).length > 0) {
    throw new Error('K13_PACKAGE_SOURCE 与 K13_PACKAGE_OVERRIDE 不能同时用（一个装发布态，一个换源码副本）')
  }
  const dirs = new Map()
  if (source === null) {
    for (const name of PACKAGES) {
      if (name === 'dsh-harness') {
        dirs.set(name, overrides['dsh-harness'] ?? path.join(ISO_STAGE, 'harness-root', 'packages', 'dsh-harness'))
      } else {
        dirs.set(name, packageDir(name, overrides))
      }
    }
  }
  const env = childEnv()
  for (const name of PACKAGES) {
    const spec = source ?? dirs.get(name)
    run(process.execPath, [DSH_BIN, 'plugin', '--profile', PROFILE, 'add', spec], {
      env,
      label: source === null ? `安装 ${name}` : `安装 ${name}（${source}）`,
      timeout: 240_000,
    })
  }

  const profileDir = path.join(ISO_DSH_HOME, 'profiles', PROFILE)
  const profile = JSON.parse(await readFile(path.join(profileDir, 'package.json'), 'utf8'))
  const bundles = profile?.dsh?.profile?.bundles ?? []
  const installed = []
  for (const name of PACKAGES) {
    // 发布态安装（tarball / URL）没有源码目录：manifest 从 profile 里装好的包读。
    const manifestDir =
      source === null ? dirs.get(name) : path.join(profileDir, 'node_modules', name === 'dsh-harness' ? 'dsh-harness' : name)
    const manifest = JSON.parse(await readFile(path.join(manifestDir, 'package.json'), 'utf8'))
    if (!bundles.includes(manifest.name)) throw new Error(`profile bundles 里没有 ${manifest.name}（装了但没启用）`)
    const link = profile?.dependencies?.[manifest.name]
    if (typeof link !== 'string') throw new Error(`profile dependencies 里没有 ${manifest.name}`)
    if (source !== null) {
      // 发布态：依赖 spec 就是安装来源（URL 或 tarball 路径），不是 link 目录。
      if (link !== source && !/\.tgz(?:$|[?#])/.test(link)) {
        throw new Error(`${manifest.name} 的 profile 依赖不是发布态来源：[${link}]（期望 [${source}]）`)
      }
    } else {
      const target = link.startsWith('link:') ? link.slice('link:'.length) : null
      if (target !== null && !existsSync(target)) throw new Error(`${manifest.name} 的 link 目标不存在：${target}`)
    }
    const installedEntry = {
      dir: name,
      packageName: manifest.name,
      linkTarget: source === null && link.startsWith('link:') ? link.slice('link:'.length) : null,
      version: manifest.version,
    }
    if (source !== null) installedEntry.source = source
    installed.push(installedEntry)
  }
  return { profileDir, profile, installed }
}

/** 起本地假 Vaultwarden（HTTPS 包装），返回 { url, account, password, certPath, child }。 */
export async function startMockVault() {
  // 假 Vaultwarden 的 mock 模块随凭证模块走（旧包删掉后不再有 packages/ 下的实现）。
  const mockModule = path.join(WORKTREE_ROOT, 'modules', 'credentials', 'test', 'mock-vault.mjs')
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
 * 把假 Vaultwarden 的配置写进隔离 profile 的用户层补丁（配给凭证门面行 `harness-credentials`）。
 *
 * 装配口径（CR2 起）：12 个页面**全部是模块页面**（`dsh-harness` 的注册表驱动：design-system、
 * archify-projects、horon 六页、credentials-vaultwarden、context-domains 两页、plugin-updater），
 * 所以现役装配只装 `dsh-harness`。旧插件包都已删掉、不再装（否则同前缀路由会让 DSH webserver
 * 报 `duplicate prefix route` 直接起不来，CT2 检查在基线提交上复现过）。
 *
 * 为什么仍然写一份 Vaultwarden 用户层补丁（K13 的口径；默认 local 由 check-isolated 覆盖）：
 *   - 凭证库页要看「已连接」（`state: ready`）与连接设置里的账号/地址，而不是默认的
 *     「未配置 / Vaultwarden 后端未启用」——后者（默认装配、无用户层补丁）由
 *     `tools/harness-manifest/check-isolated.mjs` 端到端覆盖；
 *   - 注意：**不配**这份补丁 DSH 也能启动并打印带 `?token=` 的地址（默认 local 后端同样提供
 *     `credentials` 服务，`authentication-token` 行照常工作）——之前注释里「不配就不会打印 token」
 *     的说法是错的，已删。
 *
 * 为什么要写 `backend: vaultwarden`：门面行 `harness-credentials` 的默认后端是 `local`
 * （DSH 内置文件凭证）——只配 serverUrl/account/password 三项**不会**自动切到 Vaultwarden，
 * 必须显式选 `vaultwarden`，这就是「Vaultwarden 默认关」的落地口径。
 *
 * 补丁里不写任何 `disabled: true`：内置 `credentials` 行（`@deepseek-ai/dsh-credentials-local`）
 * 由装配包的 bundle 补丁 `disableRows` 停用（`packages/dsh-harness/cordis.patch.yml` 顶层
 * `- id: credentials / disabled: true`），否则它会和门面行抢同一个 `credentials` 服务名；
 * 门面行本身是常开行，不能关。
 */
export async function writeProfileConfig(profileDir, mock) {
  const patch = [
    '# K13 页面测试：给凭证门面行 harness-credentials 配本地假 Vaultwarden（隔离 profile，假账号）。',
    '# 门面行的默认后端是 local；只配三个连接字段不会切后端，必须显式写 backend: vaultwarden。',
    '# 不配这些（默认装配）时 DSH 也能启动并打印带 ?token= 的地址（走内置 local 后端）；',
    '- id: harness-credentials',
    '  name: dsh-harness/credentials',
    '  config:',
    '    backend: vaultwarden',
    `    serverUrl: ${mock.url}`,
    `    account: ${mock.account}`,
    `    password: ${mock.password}`,
    '',
    '# 内置 credentials 行（@deepseek-ai/dsh-credentials-local）由装配包 bundle 补丁的 disableRows 停用',
    '# （顶层 - id: credentials / disabled: true）；这里不再关任何行，门面行 harness-credentials 常开。',
    '',
    '# 测试装配：把 updater 的 apiBase 钉到本地关闭端口，页面打开时不查真 GitHub（与 check-isolated 同口径）。',
    '# 产品默认是 https://api.github.com；这条只是 K13 隔离环境的用户层补丁。',
    '- id: harness-distribution',
    '  name: dsh-harness/distribution',
    '  config:',
    '    apiBase: http://127.0.0.1:9',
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
 * 完整启动：隔离检查 → 工作区 → harness 构建副本（含模块页面）→ 装现役装配 →
 * 假 Vaultwarden → profile 配置 → 起 DSH。返回 { tokenUrl, dsh, mock, installed, stop }。
 */
/**
 * @param options.prepareRuntime 起来后是否真的准备 Horon 本地运行时（uv + Python 3.12 + 依赖）。
 *   默认 true：K13 要验发布态的真实行为（页面请求 200，白名单 0 条），所以必须真准备好；
 *   传 false 只给「只想起个 DSH 看看」的调试用。
 * @param options.beforeStartDsh 可选异步钩子：在隔离目录清理、包装好、profile 用户层补丁写完后，
 *   在 DSH web 进程启动前调用（供隔离浏览器冒烟往隔离 DSH_HOME 落盘合成会话种子等用）。
 *   默认 undefined，K13 默认完整验证行为完全不变。
 */
export async function startDshEnvironment({ overrides = parseOverrides(), cleanArtifacts = true, prepareRuntime = true, beforeStartDsh } = {}) {
  assertIsolatedHome()
  // 干净 checkout 的预检：horon-src 是 .gitignore 的发布生成物，缺了它六页 Horon 只会降级、
  // 运行时准备会失败。在起 DSH（约 10 秒）之前就给精确命令，别等 beforeAll 报错。
  if (prepareRuntime && packageSource() === null && !existsSync(path.join(WORKTREE_ROOT, 'modules', 'memory', 'horon-src', 'frontend', 'cli.py'))) {
    throw new Error(
      '[k13] 干净 checkout 没有 modules/memory/horon-src（发布生成物）：先跑\n' +
        '  node tools/harness-manifest/assemble-horon.mjs --repo <Horon clone>\n' +
        '（或设 K13_PACKAGE_SOURCE=<带 horon-src 的发布 tarball/URL> 走发布态安装）',
    )
  }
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
    // 发布态安装（K13_PACKAGE_SOURCE）不现构建：要验的就是发布包里的产物。
    const source = packageSource()
    const builtStage = source === null ? await buildHarnessStage(overrides) : null
    const { profileDir, installed } = await installPackages(overrides)
    // pages.spec 读装配包的 cordis.patch.yml：发布态下读 profile 里装好的那一份。
    const harnessStage = builtStage ?? path.join(profileDir, 'node_modules', 'dsh-harness')
    mock = await startMockVault()
    await writeProfileConfig(profileDir, mock)
    if (typeof beforeStartDsh === 'function') {
      await beforeStartDsh({ profileDir, isoDshHome: ISO_DSH_HOME, isoRoot: ISO_ROOT, port: PORT, harnessStage })
    }
    dsh = await startDsh({ certPath: mock.certPath })
    let runtime = null
    if (prepareRuntime) {
      const cookie = await authenticate(dsh.tokenUrl)
      const base = `http://127.0.0.1:${PORT}`
      runtime = await prepareHoronRuntime(base, cookie, { log: (line) => console.log(`[k13] ${line.trim()}`) })
      if (runtime.ready) {
        // 全新 profile 还没有 horon.db：没有 agent 会话时 hook_gateway 不会建库，图谱 / 会话 / 审核接口
        // 就会报「database not found」。验收脚本按它的建库入口建一个空库，让六页拿到真数据（空图谱）。
        seedDatabase(runtime.status, { log: (line) => console.log(`[k13] ${line.trim()}`) })
      }
      console.log(
        `[k13] Horon 本地运行时准备${runtime.ready ? '完成' : '失败'}（${runtime.seconds}s）` +
          (runtime.ready ? '' : `：${runtime.error ?? 'unknown'}`),
      )
    }
    return { tokenUrl: dsh.tokenUrl, dsh, mock, installed, harnessStage, profileDir, overrides, runtime, stop }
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
