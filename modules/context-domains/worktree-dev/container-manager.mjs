#!/usr/bin/env node
// worktree 独立 DSH 开发容器管理器（随 context-domains 模块资产分发，也可 `pnpm worktree:dev` 直接跑）。
//
// 子命令：
//   up <worktree>               幂等拉起（缺容器就 docker run；装依赖/构建/link harness；重启；健康检查）
//   down <worktree> [--force]   删除容器与该 worktree 的独立 DSH_HOME（目录还在时除非 --force 一律拒删，退出码 2）
//   stop <worktree>             只停容器，保留容器与数据
//   create <branch> [--path <dir>]  git worktree add + up（手动 worktree 的一体命令）
//   remove <worktree>           git worktree remove --force + down --force
//   list [--json]               列出所有由本工具管理的 worktree 容器
//   reconcile [--idle-minutes 60]  闲置超时自动 stop；worktree 已不在磁盘则 rm 并清掉对应 stateDir
//
// 安全边界：
//   - 只管理带 label `dsh.worktree=1` 且 `dsh.worktree.path` 与目标完全一致的容器，绝不碰 3080 或其它容器；
//   - 删除容器前要求 worktree 目录已不存在（或显式 --force），状态目录删除前校验必须在 stateRoot 内；
//   - up/down 通过 `<stateRoot>/locks/<key>.lock` 互斥，防止并发重复构建或边建边删。
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  decideContainerAction,
  isEligibleWorktree,
  isSafeStateDir,
  lastActivityMs,
  parseDotEnv,
  worktreePaths,
} from './container-lib.mjs'

const DEFAULT_IMAGE = process.env.DSH_WT_IMAGE || 'dsh-dev:0.4.0-rc.2'
const DEFAULT_STATE_ROOT = path.join(os.homedir(), '.dsh', 'context-domains', 'worktree-dev')
const SHARED_PNPM_STORE = path.join(os.homedir(), '.cache', 'dsh-worktree-dev', 'pnpm-store')

function cleanEnv() {
  const env = { ...process.env }
  for (const k of ['http_proxy', 'https_proxy', 'HTTP_PROXY', 'HTTPS_PROXY', 'all_proxy', 'ALL_PROXY', 'NODE_USE_ENV_PROXY']) delete env[k]
  env.PATH = `${path.dirname(process.execPath)}:${env.PATH ?? ''}`
  return env
}

function run(command, args, options = {}) {
  const res = spawnSync(command, args, { encoding: 'utf8', env: cleanEnv(), timeout: 60_000, ...options })
  return { code: res.status ?? 1, stdout: res.stdout ?? '', stderr: res.stderr ?? '', error: res.error }
}

const progress = (msg) => process.stderr.write(`[worktree-dev] ${msg}\n`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function httpCode(url, timeoutMs = 5_000) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      res.resume()
      res.on('end', () => resolve(res.statusCode ?? 0))
    })
    req.setTimeout(timeoutMs, () => { req.destroy(); resolve(0) })
    req.on('error', () => resolve(0))
  })
}

function allocatePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      server.close(() => (port ? resolve(port) : reject(new Error('分配不到空闲端口'))))
    })
  })
}

function resolveStateRoot(opts) {
  return path.resolve(opts.stateRoot || process.env.DSH_WT_STATE_ROOT || DEFAULT_STATE_ROOT)
}

async function acquireLock(worktreePath, stateRoot, waitMs = 180_000) {
  const lockDir = path.join(stateRoot, 'locks', `${worktreePaths(worktreePath, stateRoot).key}.lock`)
  fs.mkdirSync(path.dirname(lockDir), { recursive: true })
  const deadline = Date.now() + waitMs
  for (;;) {
    try {
      fs.mkdirSync(lockDir)
      fs.writeFileSync(path.join(lockDir, 'pid'), String(process.pid))
      return () => { try { fs.rmSync(lockDir, { recursive: true, force: true }) } catch { /* ignore */ } }
    } catch {
      // 锁超过 15 分钟视为上一次进程被杀留下的死锁，强制接管
      try {
        if (Date.now() - fs.statSync(lockDir).mtimeMs > 15 * 60_000) {
          fs.rmSync(lockDir, { recursive: true, force: true })
          continue
        }
      } catch { /* 竞争中被释放 */ }
      if (Date.now() >= deadline) throw new Error(`等待 worktree 操作锁超时：${worktreePath}`)
      await sleep(800)
    }
  }
}

function inspectContainer(name) {
  const res = run('docker', ['inspect', name])
  if (res.code !== 0) return null
  try { return JSON.parse(res.stdout)[0] } catch { return null }
}

function assertContainerOwner(inspect, worktreePath) {
  if (!inspect) return
  const labels = inspect.Config?.Labels ?? {}
  if (labels['dsh.worktree'] !== '1' || labels['dsh.worktree.path'] !== path.resolve(worktreePath)) {
    throw new Error(`容器名与现有非本工具管理的容器冲突，拒绝操作：${String(inspect.Name)}`)
  }
}

function touchStamp(info) {
  fs.mkdirSync(path.dirname(info.stamp), { recursive: true })
  fs.writeFileSync(info.stamp, `${new Date().toISOString()}\n`)
}

function containerPortFromLabels(inspect) {
  const p = Number(inspect?.Config?.Labels?.['dsh.worktree.port'] ?? 0)
  return p > 0 ? p : 0
}

async function dockerUp(worktreePath, opts) {
  const wt = path.resolve(worktreePath)
  if (!isEligibleWorktree(wt)) {
    throw new Error(`不是带 packages/dsh-harness 的链接 worktree（或目录不存在）：${wt}`)
  }
  const stateRoot = resolveStateRoot(opts)
  const info = worktreePaths(wt, stateRoot)
  const release = await acquireLock(wt, stateRoot)
  try {
    fs.mkdirSync(info.dshHome, { recursive: true })
    fs.mkdirSync(SHARED_PNPM_STORE, { recursive: true })
    let existing = inspectContainer(info.container)
    assertContainerOwner(existing, wt)

    let port = containerPortFromLabels(existing)
    if (!existing) {
      port = await allocatePort()
      const envFile = opts.envFile ?? path.join(os.homedir(), 'Projects/dsh-docker/.env')
      const secrets = fs.existsSync(envFile) ? parseDotEnv(fs.readFileSync(envFile, 'utf8')) : {}
      const args = [
        'run', '-d', '--name', info.container,
        '--label', 'dsh.worktree=1',
        '--label', `dsh.worktree.path=${wt}`,
        '--label', `dsh.worktree.port=${String(port)}`,
        '--label', `dsh.worktree.state-dir=${info.dir}`,
        '--restart', 'unless-stopped',
        '-p', `127.0.0.1:${String(port)}:${String(port)}`,
        '-v', `${info.dshHome}:/data/dsh`,
        '-v', `${wt}:/workspace/dsh-plugins`,
        '-v', `${SHARED_PNPM_STORE}:/data/pnpm-store`,
      ]
      const gitconfig = path.join(os.homedir(), '.gitconfig')
      if (fs.existsSync(gitconfig)) args.push('-v', `${gitconfig}:/home/dev/.gitconfig:ro`)
      args.push(
        '-e', `DSH_PORT=${String(port)}`,
        '-e', 'DSH_PERMISSION_MODE=danger-full-access',
        '-e', `npm_config_registry=${opts.registry || process.env.npm_config_registry || 'https://registry.npmmirror.com'}`,
      )
      for (const key of ['SELF_API_KEY', 'ZIFEI_API_KEY']) {
        if (secrets[key]) args.push('-e', `${key}=${secrets[key]}`)
      }
      args.push('--add-host', 'host.docker.internal:host-gateway', opts.image || DEFAULT_IMAGE)
      progress(`创建容器 ${info.container}（127.0.0.1:${String(port)} → 容器 :${String(port)}）`)
      const created = run('docker', args, { timeout: 60_000 })
      if (created.code !== 0) throw new Error(`docker run 失败：${created.stderr.trim()}`)
      existing = inspectContainer(info.container)
    } else if (!existing.State?.Running) {
      progress(`容器已停止，启动 ${info.container}`)
      const started = run('docker', ['start', info.container], { timeout: 60_000 })
      if (started.code !== 0) throw new Error(`docker start 失败：${started.stderr.trim()}`)
    }

    if (!port) throw new Error(`读不到容器 ${info.container} 的端口标签`)

    // 依赖与构建在容器内完成（与容器 Node/pnpm 版本一致），只在缺 node_modules 时跑 pnpm install
    if (!fs.existsSync(path.join(wt, 'node_modules', '.modules.yaml')) || opts.install) {
      progress('容器内安装 worktree 依赖（pnpm install，共享 store）…')
      const install = run('docker', ['exec', '-w', '/workspace/dsh-plugins', info.container, 'pnpm', 'install', '--frozen-lockfile', '--store-dir', '/data/pnpm-store'], { timeout: 600_000 })
      if (install.code !== 0) throw new Error(`容器内 pnpm install 失败：${install.stderr.slice(-1200) || install.stdout.slice(-1200)}`)
    }
    if (!opts.skipBuild) {
      progress('容器内构建 dsh-harness（nx build）…')
      const build = run('docker', ['exec', '-w', '/workspace/dsh-plugins', info.container, 'pnpm', '-s', 'nx', 'run', 'dsh-harness:build'], { timeout: 600_000 })
      if (build.code !== 0) throw new Error(`容器内构建失败：${build.stderr.slice(-1200) || build.stdout.slice(-1200)}`)
    }

    progress('把 worktree 的 dsh-harness 以 link 装进容器 profile…')
    const link = run('docker', ['exec', info.container, 'dsh', 'plugin', '--profile', 'web', 'add', 'link:/workspace/dsh-plugins/packages/dsh-harness'], { timeout: 180_000 })
    if (link.code !== 0) throw new Error(`容器内 link 安装失败：${link.stderr.slice(-1200) || link.stdout.slice(-1200)}`)

    const restarted = run('docker', ['restart', info.container], { timeout: 120_000 })
    if (restarted.code !== 0) throw new Error(`docker restart 失败：${restarted.stderr.trim()}`)

    const base = `http://127.0.0.1:${String(port)}`
    let ready = false
    const deadline = Date.now() + (opts.timeoutSec ?? 120) * 1000
    while (Date.now() < deadline) {
      await sleep(1500)
      if ((await httpCode(`${base}/api/harness/registry`)) === 200) { ready = true; break }
    }
    if (!ready) throw new Error(`容器在超时内未通过健康检查：${base}`)

    const logs = run('docker', ['logs', '--tail', '200', info.container])
    const tokenMatch = [...(logs.stdout + logs.stderr).matchAll(/dsh web: https?:\/\/\S+?(\?token=[A-Za-z0-9._~-]+)/g)].pop()
    const publicUrl = `http://localhost:${String(port)}/`
    const payload = {
      ok: true,
      container: info.container,
      worktree: wt,
      port,
      url: publicUrl,
      loginUrl: tokenMatch ? `http://localhost:${String(port)}/${tokenMatch[1]}` : publicUrl,
      infoFile: info.infoFile,
    }
    fs.writeFileSync(info.infoFile, `${JSON.stringify(payload, null, 2)}\n`)
    touchStamp(info)
    progress(`就绪：${publicUrl}`)
    return payload
  } finally {
    release()
  }
}

async function dockerDown(worktreePath, opts = {}) {
  const wt = path.resolve(worktreePath)
  if (fs.existsSync(wt) && !opts.force) {
    const err = new Error(`worktree 目录仍存在，拒绝删除容器与数据（只停容器请用 stop）：${wt}`)
    err.exitCode = 2
    err.refused = true
    throw err
  }
  const stateRoot = resolveStateRoot(opts)
  const info = worktreePaths(wt, stateRoot)
  const release = await acquireLock(wt, stateRoot)
  try {
    if (fs.existsSync(wt) && !opts.force) {
      const err = new Error(`等待锁期间 worktree 目录重新出现，取消删除：${wt}`)
      err.exitCode = 2
      throw err
    }
    const existing = inspectContainer(info.container)
    assertContainerOwner(existing, wt)
    let removedContainer = false
    if (existing) {
      const rm = run('docker', ['rm', '-f', info.container], { timeout: 60_000 })
      if (rm.code !== 0) throw new Error(`docker rm -f 失败：${rm.stderr.trim()}`)
      removedContainer = true
    }
    let removedState = false
    if (isSafeStateDir(info.dir, stateRoot)) {
      fs.rmSync(info.dir, { recursive: true, force: true })
      removedState = true
    }
    return { ok: true, removedContainer, removedState, container: info.container, worktree: wt }
  } finally {
    release()
  }
}

async function reconcile(opts) {
  const stateRoot = resolveStateRoot(opts)
  const idleLimitMs = (opts.idleMinutes ?? 60) * 60_000
  const ps = run('docker', ['ps', '-a', '--filter', 'label=dsh.worktree=1', '--format', '{{.Names}}'])
  const names = ps.stdout.split('\n').map((l) => l.trim()).filter(Boolean)
  const summary = { removed: [], stopped: [], kept: 0 }
  for (const name of names) {
    const inspect = inspectContainer(name)
    if (!inspect) continue
    const labels = inspect.Config?.Labels ?? {}
    const wt = String(labels['dsh.worktree.path'] ?? '')
    if (!wt) continue
    const fallback = worktreePaths(wt, stateRoot)
    const labeledDir = String(labels['dsh.worktree.state-dir'] ?? '')
    // 只接受末段等于本 key 的状态目录标签，防误指其它目录
    const dir = labeledDir !== '' && path.basename(labeledDir) === fallback.key ? labeledDir : fallback.dir
    const info = { ...fallback, dir, dshHome: path.join(dir, 'dsh-home'), stamp: path.join(dir, 'last-active'), infoFile: path.join(dir, 'info.json') }
    const worktreeExists = fs.existsSync(wt)
    const action = decideContainerAction({
      worktreeExists,
      containerRunning: inspect.State?.Running === true,
      idleMs: Date.now() - lastActivityMs(info, inspect.State),
      idleLimitMs,
    })
    try {
      if (action === 'remove') {
        // worktree 已不在磁盘（dockerDown 只会在 !force 且目录不存在时删）；同时清理该容器的独立状态目录
        const result = await dockerDown(wt, { stateRoot, force: false })
        if (result.ok) {
          const safeRoot = path.dirname(dir)
          if (isSafeStateDir(dir, safeRoot)) fs.rmSync(dir, { recursive: true, force: true })
          summary.removed.push(wt)
        }
      } else if (action === 'stop') {
        if (run('docker', ['stop', name], { timeout: 60_000 }).code === 0) summary.stopped.push(wt)
      } else {
        summary.kept += 1
      }
    } catch (error) {
      summary[`error:${wt}`] = String(error instanceof Error ? error.message : error)
    }
  }
  return { ok: true, ...summary }
}

async function listContainers() {
  const ps = run('docker', ['ps', '-a', '--filter', 'label=dsh.worktree=1', '--format', '{{.Names}}'])
  const names = ps.stdout.split('\n').map((l) => l.trim()).filter(Boolean)
  return names.map((name) => {
    const inspect = inspectContainer(name)
    const wt = String(inspect?.Config?.Labels?.['dsh.worktree.path'] ?? '')
    return {
      container: name,
      running: inspect?.State?.Running === true,
      status: inspect?.State?.Status ?? 'unknown',
      port: containerPortFromLabels(inspect),
      url: `http://localhost:${String(containerPortFromLabels(inspect))}/`,
      worktree: wt,
      worktreeExists: fs.existsSync(wt),
    }
  })
}

async function main(argv) {
  const cmd = argv[0]
  const rest = argv.slice(1)
  const opts = {}
  const positional = []
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i]
    if (a === '--force') opts.force = true
    else if (a === '--install') opts.install = true
    else if (a === '--skip-build') opts.skipBuild = true
    else if (a === '--json') opts.json = true
    else if (a === '--state-root') opts.stateRoot = rest[++i]
    else if (a === '--image') opts.image = rest[++i]
    else if (a === '--env-file') opts.envFile = rest[++i]
    else if (a === '--idle-minutes') opts.idleMinutes = Number(rest[++i])
    else if (a === '--timeout') opts.timeoutSec = Number(rest[++i])
    else if (a === '--path') opts.path = rest[++i]
    else if (a === '--from') opts.from = rest[++i]
    else if (a === '--help' || a === '-h') { console.log('子命令：up / down / stop / create / remove / list / reconcile'); process.exit(0) }
    else positional.push(a)
  }

  if (cmd === 'up' && positional[0]) return dockerUp(positional[0], opts)
  if (cmd === 'down' && positional[0]) return dockerDown(positional[0], opts)
  if (cmd === 'stop' && positional[0]) {
    const info = worktreePaths(positional[0], resolveStateRoot(opts))
    const inspect = inspectContainer(info.container)
    assertContainerOwner(inspect, positional[0])
    const res = inspect ? run('docker', ['stop', info.container], { timeout: 60_000 }) : { code: 0 }
    if (res.code !== 0) throw new Error(`docker stop 失败：${res.stderr}`)
    return { ok: true, stopped: info.container }
  }
  if (cmd === 'create' && positional[0]) {
    const branch = positional[0]
    const repoRoot = process.cwd()
    const target = path.resolve(opts.path || path.join(repoRoot, '.agents', 'worktrees', branch.replaceAll('/', '-')))
    const add = run('git', ['worktree', 'add', target, '-b', branch, opts.from || 'HEAD'], { cwd: repoRoot })
    if (add.code !== 0) {
      const existingBranch = run('git', ['worktree', 'add', target, branch], { cwd: repoRoot })
      if (existingBranch.code !== 0) throw new Error(`git worktree add 失败：${(add.stderr || existingBranch.stderr).trim()}`)
    }
    return { ...(await dockerUp(target, opts)), branch }
  }
  if (cmd === 'remove' && positional[0]) {
    const wt = path.resolve(positional[0])
    if (fs.existsSync(wt)) {
      const rm = run('git', ['worktree', 'remove', '--force', wt], { cwd: process.cwd(), timeout: 120_000 })
      if (rm.code !== 0) throw new Error(`git worktree remove 失败：${rm.stderr.trim()}`)
    }
    return dockerDown(wt, { ...opts, force: true })
  }
  if (cmd === 'list') return listContainers()
  if (cmd === 'reconcile') return reconcile(opts)
  throw new Error('用法：container-manager.mjs <up|down|stop|create|remove|list|reconcile> [参数]（--help 看子命令）')
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2))
    .then((result) => { process.stdout.write(`${JSON.stringify(result, null, 2)}\n`) })
    .catch((error) => {
      const code = error.exitCode ?? 1
      process.stdout.write(`${JSON.stringify({ ok: false, refused: error.refused === true, error: String(error.message || error) })}\n`)
      process.exit(code)
    })
}
