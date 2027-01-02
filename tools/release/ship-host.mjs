#!/usr/bin/env node
// 宿主机快速上线（`pnpm ship:host`）：本地 tarball 离线秒装 + 保持 Release URL 身份 + 安全重启验证。
//
// 解决的三个老问题：
//   1. 宿主机 `dsh plugin add <github-url>` 经常卡在 github.com 网络（pnpm 下不动 tgz）；
//      而本地 `release:pack` 产出的 tarball 与 Release 包字节一致（同 commit、可重现打包）。
//   2. 直接用本地路径安装会把 profile 依赖写成 `file:...`，导致 Updater 判为 `local` 并拒绝自更新。
//      本脚本先用本地 tarball 安装，再把 package.json 与 lockfile 改回版本化 Release URL，并给 pnpm
//      store 补一条 URL 索引行，用 `pnpm install --offline --frozen-lockfile` 证明完全自洽。
//   3. 在 dsh 会话里直接 `systemctl restart dsh.service` 会连同 supervisor 一起被 cgroup 杀掉。
//      重启与验证交给 `systemd-run --user` 的独立 unit 执行：等 13080 起来并验证运行版本，
//      超时/失败自动恢复备份并回滚重启。
//
// 用法：
//   pnpm ship:host                              # 比较实际安装内容，默认仅宿主变更时重启
//   pnpm ship:host -- --no-restart              # 若需要重启则在安装前拒绝；--restart 强制重启
//   pnpm ship:host -- --tgz <path> [--url <url>] [--version <v>]
//   pnpm ship:host -- --no-wait                 # 只发起重启监督，不等待结果（结果写 --result-file 或日志）
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { assertReleaseUrl, releaseUrlForVersion, rewriteProfileSpecToUrl } from './lib/profile-install.mjs'
import { fileHashes, readTarballManifest } from './lib/tarball.mjs'
import { restartPolicy } from './lib/restart-policy.mjs'
import { clientStamp, publishClient } from './lib/client-stamp.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const PKG_NAME = 'dsh-harness'

export function parseArgs(argv) {
  const opts = {
    tgz: null,
    url: null,
    version: null,
    profile: 'web',
    dshHome: process.env.DSH_HOME && process.env.DSH_HOME.trim() !== '' ? process.env.DSH_HOME : path.join(os.homedir(), '.dsh'),
    service: 'dsh.service',
    dshBin: process.env.DSH_BIN || null,
    timeoutSec: 150,
    noRestart: false, restart: false, deferRestart: false, dryRun: false, resultFile: null,
    noWait: false,
    noBuild: false,
    superviseFile: null,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '--' && i === 0) continue
    if (['--tgz', '--url', '--version', '--profile', '--dsh-home', '--service', '--dsh-bin', '--timeout', '--supervise-file', '--result-file'].includes(a) && (!argv[i + 1] || argv[i + 1].startsWith('-'))) throw new Error(`${a} 缺少参数`)
    if (a === '--tgz') opts.tgz = argv[++i]
    else if (a === '--url') opts.url = argv[++i]
    else if (a === '--version') opts.version = argv[++i]
    else if (a === '--profile') opts.profile = argv[++i]
    else if (a === '--dsh-home') opts.dshHome = argv[++i]
    else if (a === '--service') opts.service = argv[++i]
    else if (a === '--dsh-bin') opts.dshBin = argv[++i]
    else if (a === '--timeout') opts.timeoutSec = Number(argv[++i])
    else if (a === '--no-restart') opts.noRestart = true
    else if (a === '--defer-restart') opts.deferRestart = true
    else if (a === '--restart') opts.restart = true
    else if (a === '--dry-run') opts.dryRun = true
    else if (a === '--result-file') opts.resultFile = path.resolve(argv[++i])
    else if (a === '--no-wait') opts.noWait = true
    else if (a === '--no-build') opts.noBuild = true
    else if (a === '--supervise-file') opts.superviseFile = argv[++i]
    else if (a === '--help' || a === '-h') opts.help = true
    else throw new Error(`未知参数：${a}`)
  }
  if ([opts.restart, opts.noRestart, opts.deferRestart].filter(Boolean).length > 1) throw new Error('重启策略不能同时使用')
  if (opts.deferRestart && !opts.resultFile) throw new Error('请通过 pnpm ship --defer-restart 延后重启')
  if (!Number.isSafeInteger(opts.timeoutSec) || opts.timeoutSec <= 0) throw new Error('--timeout 应为正整数')
  return opts
}

function cleanChildEnv(dshHome) {
  const env = { ...process.env, CI: '1' }
  for (const key of ['http_proxy', 'https_proxy', 'HTTP_PROXY', 'HTTPS_PROXY', 'all_proxy', 'ALL_PROXY', 'NODE_USE_ENV_PROXY']) {
    delete env[key]
  }
  env.PATH = `${path.dirname(process.execPath)}:${env.PATH ?? ''}`
  if (dshHome) env.DSH_HOME = dshHome
  return env
}

function runCmd(command, args, options = {}) {
  const { dshHome, ...rest } = options
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    timeout: 180_000,
    env: cleanChildEnv(dshHome),
    ...rest,
  })
  return result
}

function findPnpmStorePath(profileDir, dshHome) {
  const result = runCmd('pnpm', ['store', 'path'], { cwd: profileDir, dshHome, timeout: 30_000 })
  if (result.status !== 0) {
    throw new Error(`pnpm store path 失败：${(result.stderr || result.stdout || '').trim()}`)
  }
  const lines = result.stdout.trim().split('\n').map((l) => l.trim()).filter(Boolean)
  return lines[lines.length - 1]
}

/** 给 pnpm store 的 index.db 增加 `<integrity>\t<url>` 索引（内容与已解包的本地 tarball 完全一致）。 */
export function seedStoreIndexForUrl(storePath, integrity, url) {
  const dbPath = path.join(storePath, 'index.db')
  if (!fs.existsSync(dbPath)) throw new Error(`找不到 pnpm store 索引 ${dbPath}`)
  // 同步 require ESM 环境下用 createRequire
  return import('node:sqlite').then(({ DatabaseSync }) => {
    const db = new DatabaseSync(dbPath)
    try {
      const prefix = `${integrity}\t`
      const row = db
        .prepare('SELECT key, data FROM package_index WHERE substr(key, 1, ?) = ? LIMIT 1')
        .get(prefix.length, prefix)
      if (!row) throw new Error(`store index.db 里没有 integrity=${integrity} 的已解包记录`)
      db.prepare('INSERT OR REPLACE INTO package_index(key, data) VALUES(?, ?)').run(`${integrity}\t${url}`, row.data)
    } finally {
      db.close()
    }
  })
}

function atomicWrite(filePath, content) {
  const tmp = `${filePath}.ship-tmp-${process.pid}`
  fs.writeFileSync(tmp, content)
  fs.renameSync(tmp, filePath)
}

function resolveDshBin(opts) {
  if (opts.dshBin && fs.existsSync(opts.dshBin)) return opts.dshBin
  const unit = runCmd('systemctl', ['--user', 'cat', opts.service], { timeout: 15_000 })
  const match = /ExecStart=\S+\s+(\/\S*bin\.js)/.exec(unit.stdout || '')
  if (match && fs.existsSync(match[1])) return match[1]
  const fallback = '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
  if (fs.existsSync(fallback)) return fallback
  const which = runCmd('which', ['dsh'], { timeout: 5_000 })
  if (which.status === 0 && which.stdout.trim()) return which.stdout.trim()
  throw new Error('找不到 DSH CLI bin.js（用 --dsh-bin 指定）')
}

/** 离线安装本地 tarball 并把依赖身份恢复成 Release URL；失败自动恢复备份。 */
export async function installOfflineWithReleaseSpec({ profileDir, tarballPath, url, profile = 'web', dshHome, dshBin: dshBinOpt, service = 'dsh.service' }) {
  const manifest = readTarballManifest(tarballPath)
  if (manifest.name !== PKG_NAME) throw new Error(`tarball name 是 ${manifest.name}，应为 ${PKG_NAME}`)
  const version = manifest.version
  assertReleaseUrl(url, version)
  const { integrity, sha256 } = fileHashes(tarballPath)

  const pkgFile = path.join(profileDir, 'package.json')
  const lockFile = path.join(profileDir, 'pnpm-lock.yaml')
  const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ship-host-backup-'))
  fs.copyFileSync(pkgFile, path.join(backupDir, 'package.json'))
  fs.copyFileSync(lockFile, path.join(backupDir, 'pnpm-lock.yaml'))

  const storePath = findPnpmStorePath(profileDir, dshHome)
  const dshBin = resolveDshBin({ service, dshBin: dshBinOpt })
  const restoreBackup = () => {
    fs.copyFileSync(path.join(backupDir, 'package.json'), pkgFile)
    fs.copyFileSync(path.join(backupDir, 'pnpm-lock.yaml'), lockFile)
    runCmd('pnpm', ['install', '--offline', '--frozen-lockfile', '--ignore-scripts', '--store-dir', storePath], {
      cwd: profileDir,
      dshHome,
      timeout: 120_000,
    })
  }

  // 1) 本地 tarball 安装（不访问外网）
  const addResult = runCmd(process.execPath, [dshBin, 'plugin', '--profile', profile, 'add', tarballPath], {
    cwd: profileDir,
    dshHome,
    timeout: 180_000,
  })
  if (addResult.status !== 0) {
    restoreBackup()
    throw new Error(`本地 tarball 安装失败：\n${(addResult.stderr || addResult.stdout || '').slice(-1500)}`)
  }

  try {
    // 2) 改写 manifest / lockfile 为 Release URL
    const rewritten = rewriteProfileSpecToUrl({
      packageJsonText: fs.readFileSync(pkgFile, 'utf8'),
      lockfileText: fs.readFileSync(lockFile, 'utf8'),
      pkgName: PKG_NAME,
      url,
    })
    atomicWrite(pkgFile, rewritten.packageJsonText)
    atomicWrite(lockFile, rewritten.lockfileText)

    // 3) 补 store URL 索引并用 frozen-lockfile 离线验证
    await seedStoreIndexForUrl(storePath, integrity, url)
    const verify = runCmd(
      'pnpm',
      ['install', '--offline', '--frozen-lockfile', '--ignore-scripts', '--store-dir', storePath],
      { cwd: profileDir, dshHome, timeout: 120_000 },
    )
    if (verify.status !== 0) {
      throw new Error(`离线 frozen-lockfile 校验失败：\n${(verify.stderr || verify.stdout || '').slice(-1500)}`)
    }

    // 4) 终态断言
    const installedPkg = JSON.parse(fs.readFileSync(path.join(profileDir, 'node_modules', PKG_NAME, 'package.json'), 'utf8'))
    const finalManifest = JSON.parse(fs.readFileSync(pkgFile, 'utf8'))
    if (installedPkg.version !== version) throw new Error(`装完版本是 ${installedPkg.version}，预期 ${version}`)
    if (finalManifest.dependencies[PKG_NAME] !== url) throw new Error(`依赖声明不是 Release URL：${finalManifest.dependencies[PKG_NAME]}`)

    return { ok: true, version, url, sha256, integrity, storePath, backupDir, previousSpec: rewritten.oldSpec }
  } catch (error) {
    restoreBackup()
    throw error
  }
}

function httpRequest(url, { cookie, timeoutMs = 10_000 } = {}) {
  return new Promise((resolve) => {
    let req
    try {
      req = http.get(url, { headers: cookie ? { cookie } : {} }, (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          let json = null
          try { json = JSON.parse(text) } catch { /* 非 JSON */ }
          resolve({ status: res.statusCode ?? 0, json, text, headers: res.headers })
        })
      })
    } catch (error) {
      resolve({ status: 0, error: String(error), json: null, text: '' })
      return
    }
    req.setTimeout(timeoutMs, () => {
      req.destroy()
      resolve({ status: 0, error: 'timeout', json: null, text: '' })
    })
    req.on('error', (error) => resolve({ status: 0, error: String(error), json: null, text: '' }))
  })
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function runSupervisor(spec) {
  const log = (msg) => {
    const line = `[${new Date().toISOString()}] ${msg}`
    console.log(line)
    if (spec.logPath) fs.appendFileSync(spec.logPath, `${line}\n`)
  }
  const writeResult = (obj) => {
    if (spec.resultPath) atomicWrite(spec.resultPath, `${JSON.stringify(obj, null, 2)}\n`)
  }
  const origin = `http://127.0.0.1:${spec.port}`
  const startedAt = Date.now()
  log(`计划重启 ${spec.service}（目标版本 ${spec.expectedVersion}，超时 ${String(spec.timeoutSec)}s）；先等 3 秒让调用方收到响应`)
  // 给调用方留 3 秒收尾输出：在 DSH 会话里调 ship:host 时，重启会断开宿主进程连接
  await sleep(3000)

  const restart = runCmd('systemctl', ['--user', 'restart', spec.service], { timeout: 60_000 })
  if (restart.status !== 0) {
    log(`systemctl restart 返回非零：${restart.stderr || restart.stdout}`)
  }

  let lastNote = ''
  while (restart.status === 0 && (Date.now() - startedAt) / 1000 < spec.timeoutSec) {
    await sleep(1500)
    const active = runCmd('systemctl', ['--user', 'is-active', '--quiet', spec.service], { timeout: 10_000 })
    if (active.status !== 0) {
      lastNote = 'service 尚未 active'
      continue
    }
    // 匿名存活探针：根行注册表
    const registry = await httpRequest(`${origin}/api/harness/registry`, { timeoutMs: 5_000 })
    if (registry.status !== 200) {
      lastNote = `/api/harness/registry status=${String(registry.status)}`
      continue
    }

    // 拿本次启动 token 换 cookie（验证受保护接口用）
    let cookie = ''
    const journal = runCmd(
      'journalctl',
      ['--user', '-u', spec.service, '--since', `@${String(Math.floor(startedAt / 1000) - 5)}`, '--no-pager', '-o', 'cat'],
      { timeout: 10_000 },
    )
    const tokens = [...(journal.stdout || '').matchAll(/\?token=([A-Za-z0-9_-]+)/g)].map((m) => m[1])
    if (tokens.length > 0) {
      const auth = await httpRequest(`${origin}/?token=${tokens[tokens.length - 1]}`, { timeoutMs: 8_000 })
      const setCookies = typeof auth.headers?.['set-cookie'] === 'object' ? auth.headers['set-cookie'] : []
      if (auth.status >= 300 && auth.status < 400 && setCookies.length > 0) {
        cookie = setCookies.map((c) => c.split(';')[0]).join('; ')
      }
    }

    let versionOk = false
    let detail = ''
    if (cookie !== '') {
      const state = await httpRequest(`${origin}/api/plugin-updater/state`, { cookie, timeoutMs: 20_000 })
      if (state.status === 200 && state.json) {
        const body = state.json.value ?? state.json
        const pkg = (body.packages ?? [])[0]
        if (pkg) {
          detail = `installedVersion=${String(pkg.installedVersion)} sourceKind=${String(pkg.sourceKind)} status=${String(pkg.status)}`
          versionOk = pkg.installedVersion === spec.expectedVersion && pkg.sourceKind === 'release'
        }
      }
      if (!versionOk) {
        const health = await httpRequest(`${origin}/dsh-archify-projects/health`, { cookie, timeoutMs: 8_000 })
        if (health.status === 200 && health.json?.ok) {
          detail += `；archify /health 200`
        }
      }
    } else {
      detail = '已拿到匿名 registry 200，等待启动 token/cookie 以核验 Updater installedVersion'
    }

    if (versionOk) {
      const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1)
      log(`上线成功：${spec.service} active，${detail}（${elapsed}s）`)
      if (spec.pendingPath) fs.rmSync(path.join(spec.profileDir, '.dsh-harness-restart-pending'), { force: true })
      writeResult({ ok: true, version: spec.expectedVersion, restarted: true, reason: spec.reason, detail, elapsedSec: Number(elapsed) })
      return 0
    }
    lastNote = detail || lastNote
    log(`等待运行版本就绪：${lastNote}`)
  }

  log(`超时未达到预期状态（最后状态：${lastNote}），开始自动回滚到备份`)
  try {
    fs.copyFileSync(path.join(spec.backupDir, 'package.json'), path.join(spec.profileDir, 'package.json'))
    fs.copyFileSync(path.join(spec.backupDir, 'pnpm-lock.yaml'), path.join(spec.profileDir, 'pnpm-lock.yaml'))
    const rollbackInstall = runCmd(
      'pnpm',
      ['install', '--offline', '--frozen-lockfile', '--ignore-scripts', '--store-dir', spec.storePath],
      { cwd: spec.profileDir, dshHome: path.dirname(path.dirname(spec.profileDir)), timeout: 120_000 },
    )
    log(`回滚 pnpm install exit=${String(rollbackInstall.status)}`)
    if (rollbackInstall.status !== 0) throw new Error('回滚安装失败')
    const rollback = runCmd('systemctl', ['--user', 'restart', spec.service], { timeout: 60_000 })
    if (rollback.status !== 0) throw new Error('回滚重启失败')
    log('回滚重启已发起')
    writeResult({ ok: false, rolledBack: true, error: `上线超时：${lastNote}` })
  } catch (error) {
    log(`回滚过程出错：${String(error)}`)
    writeResult({ ok: false, rolledBack: false, error: String(error) })
  }
  return 1
}

function servicePort(service) {
  const unit = runCmd('systemctl', ['--user', 'cat', service], { timeout: 10_000 })
  return Number(/--port[ =](\d+)/.exec(unit.stdout || '')?.[1] ?? 13080)
}

async function live(service, port) {
  const active = runCmd('systemctl', ['--user', 'is-active', '--quiet', service], { timeout: 10_000 })
  if (active.status !== 0) return false
  const registry = await httpRequest(`http://127.0.0.1:${port}/api/harness/registry`, { timeoutMs: 5000 })
  return registry.status === 200 && (registry.json?.value ?? registry.json)?.package === PKG_NAME
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) {
    console.log('用法：pnpm ship:host [--tgz <path>] [--dry-run] [--restart | --no-restart] [--no-wait] [--url <url>] [--timeout <秒>]')
    return
  }
  if (opts.superviseFile) {
    const spec = JSON.parse(fs.readFileSync(opts.superviseFile, 'utf8'))
    process.exit(await runSupervisor(spec))
  }

  const profileDir = path.join(opts.dshHome, 'profiles', opts.profile)
  if (!fs.existsSync(path.join(profileDir, 'package.json'))) {
    throw new Error(`找不到 profile 目录 ${profileDir}`)
  }
  const repoPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'packages/dsh-harness/package.json'), 'utf8'))
  let version = opts.version ?? repoPkg.version
  let tgz = opts.tgz
  if (tgz === null) {
    tgz = path.join(ROOT, 'build', 'release', `dsh-harness-${version}.tgz`)
    if (!fs.existsSync(tgz)) {
      if (opts.noBuild || opts.dryRun) throw new Error(`找不到 ${tgz}，请先运行 pnpm release:pack`)
      process.stdout.write(`本地还没有 ${version} 的 tarball，先跑 release:pack …\n`)
      const pack = runCmd(process.execPath, [path.join(ROOT, 'tools/release/pack.mjs')], { cwd: ROOT, stdio: 'inherit', timeout: 600_000 })
      if (pack.status !== 0) throw new Error('release:pack 失败')
    }
  }
  tgz = path.resolve(tgz)
  const pkg = readTarballManifest(tgz)
  if (pkg.name !== PKG_NAME || (opts.version && pkg.version !== opts.version)) throw new Error('安装包名称或版本不符')
  version = pkg.version
  const url = opts.url ?? releaseUrlForVersion(version)
  assertReleaseUrl(url, version)
  const installedDir = path.join(profileDir, 'node_modules', PKG_NAME)
  // 中途退出或监督失败后，磁盘可能已更新而内存仍是旧代码，不能按“同包”跳过重启。
  const pendingPath = path.join(profileDir, '.dsh-harness-restart-pending')
  const port = servicePort(opts.service)
  let policy = opts.restart ? { restart: true, reason: '显式要求重启' }
    : fs.existsSync(pendingPath) ? { restart: true, reason: '上次安装尚无运行核验回执' }
    : restartPolicy(installedDir, tgz)
  if (!policy.restart && fs.lstatSync(installedDir).isSymbolicLink()) policy = { restart: true, reason: '安装目录为软链，换版后运行时路径可能变化' }
  if (!policy.restart && !await live(opts.service, port)) policy = { restart: true, reason: '无法确认原服务就绪' }
  console.log(`[ship:host] ${policy.restart ? '需要重启' : '无需重启'}：${policy.reason}`)
  if (policy.restart && opts.noRestart) throw new Error(`--no-restart：${policy.reason}，未安装`)
  if (opts.dryRun) return
  if (opts.resultFile && fs.existsSync(opts.resultFile)) throw new Error('结果文件已存在，拒绝覆盖')
  // 必须早于 pending 标记和离线安装：等待授权时，运行实例与磁盘都保持原版本。
  if (policy.restart && opts.deferRestart) {
    atomicWrite(opts.resultFile, `${JSON.stringify({ ok: false, deferred: true, restarted: false, version, reason: policy.reason })}\n`)
    console.log('[ship:host] 宿主切换已延后，未安装、未重启')
    return
  }
  const prior = policy.clientChanged ? clientStamp(installedDir) : null
  atomicWrite(pendingPath, `${version}\n`)

  process.stdout.write(`[ship:host] 安装 ${tgz}（v${version}）到 profile=${opts.profile}，Release URL=${url}\n`)
  const installed = await installOfflineWithReleaseSpec({
    profileDir,
    tarballPath: tgz,
    url,
    profile: opts.profile,
    dshHome: opts.dshHome,
    dshBin: opts.dshBin,
    service: opts.service,
  })
  process.stdout.write(
    `[ship:host] 离线安装完成（v${installed.version}，URL 身份已保留，Updater 不会判为 local；备份在 ${installed.backupDir}）\n`,
  )

  if (!policy.restart) {
    if (prior) publishClient(installedDir, prior)
    if (!await live(opts.service, port)) throw new Error('安装后宿主健康检查失败，未重启；请核对服务后使用 --restart')
    fs.rmSync(pendingPath, { force: true })
    const result = { ok: true, version, restarted: false, reason: policy.reason, detail: '安装与注册表已核验；请刷新浏览器' }
    if (opts.resultFile) atomicWrite(opts.resultFile, `${JSON.stringify(result, null, 2)}\n`)
    console.log(`[ship:host] v${version} 未重启服务，${result.detail}`)
    return
  }

  const stamp = `${Date.now()}`
  const logPath = path.join(os.tmpdir(), `dsh-ship-${stamp}.log`)
  const resultPath = opts.resultFile ?? path.join(os.tmpdir(), `dsh-ship-${stamp}.json`)
  const specPath = path.join(os.tmpdir(), `dsh-ship-${stamp}.spec.json`)
  atomicWrite(
    specPath,
    `${JSON.stringify({
      service: opts.service,
      expectedVersion: version,
      releaseUrl: url,
      profile: opts.profile,
      profileDir,
      storePath: installed.storePath,
      port,
      timeoutSec: opts.timeoutSec,
      backupDir: installed.backupDir,
      pendingPath, reason: policy.reason,
      logPath,
      resultPath,
    }, null, 2)}\n`,
  )

  const unitName = `dsh-ship-${stamp}`
  const run = runCmd(
    'systemd-run',
    [
      '--user',
      `--unit=${unitName}`,
      '--collect',
      '--quiet',
      process.execPath,
      fileURLToPath(import.meta.url),
      '--supervise-file',
      specPath,
    ],
    { timeout: 15_000 },
  )
  if (run.status !== 0) {
    throw new Error(`systemd-run 启动失败：${run.stderr || run.stdout}（安装已完成但未重启；可手动重启 ${opts.service}）`)
  }
  process.stdout.write(
    [
      `[ship:host] 已通过独立 systemd unit ${unitName} 发起重启（不受 dsh.service cgroup 连带退出影响）。`,
      `  结果文件 : ${resultPath}`,
      `  日志     : ${logPath}`,
      '',
    ].join('\n'),
  )
  if (opts.noWait) return

  const waitDeadline = Date.now() + (opts.timeoutSec + 90) * 1000
  while (Date.now() < waitDeadline) {
    if (fs.existsSync(resultPath)) {
      const result = JSON.parse(fs.readFileSync(resultPath, 'utf8'))
      if (result.ok) {
        process.stdout.write(`[ship:host] 上线成功：v${result.version} 已运行并通过健康/版本检查（${String(result.elapsedSec)}s）。\n`)
        return
      }
      throw new Error(`上线失败并已${result.rolledBack ? '自动回滚' : '尝试回滚失败'}：${result.error}`)
    }
    await sleep(2000)
  }
  throw new Error(`等待上线结果超时；监督 unit ${unitName} 可能仍在运行，请查看 ${logPath}`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`ship:host failed: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
