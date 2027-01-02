// worktree 独立 DSH 开发容器的纯函数与底层工具（无外部依赖，随模块资产分发）。
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

/** 用绝对路径哈希得到稳定的短 key（worktree 目录被删后仍能算出同一个 key）。 */
export function worktreeKey(worktreePath) {
  return crypto.createHash('sha256').update(path.resolve(worktreePath)).digest('hex').slice(0, 12)
}

export function worktreePaths(worktreePath, stateRoot) {
  const abs = path.resolve(worktreePath)
  const key = worktreeKey(abs)
  const dir = path.join(path.resolve(stateRoot), key)
  return {
    key,
    worktree: abs,
    container: `dsh-wt-${key}`,
    dir,
    dshHome: path.join(dir, 'dsh-home'),
    stamp: path.join(dir, 'last-active'),
    infoFile: path.join(dir, 'info.json'),
    statusFile: path.join(dir, 'status.json'),
  }
}

/** 防止误删：只有 stateRoot 的子目录才允许 rmSync。 */
export function isSafeStateDir(dir, stateRoot) {
  if (typeof dir !== 'string' || dir === '') return false
  const root = path.resolve(stateRoot)
  const target = path.resolve(dir)
  return target.startsWith(`${root}${path.sep}`) && path.basename(target) !== 'locks'
}

/** 只给「dsh-plugins 的链接 worktree」配容器：排除主检出（.git 是目录）与非本仓库目录。 */
export function isEligibleWorktree(worktreePath, existsSync = fs.existsSync, statSync = fs.statSync) {
  if (typeof worktreePath !== 'string' || !path.isAbsolute(worktreePath)) return false
  try {
    if (!existsSync(worktreePath)) return false
    if (!existsSync(path.join(worktreePath, 'packages/dsh-harness/package.json'))) return false
    return statSync(path.join(worktreePath, '.git')).isFile()
  } catch {
    return false
  }
}

/** 解析简单的 KEY=VALUE .env（去注释与引号），不打印值。 */
export function parseDotEnv(text) {
  const out = {}
  for (const rawLine of String(text).split('\n')) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) continue
    const body = line.startsWith('export ') ? line.slice(7).trim() : line
    const eq = body.indexOf('=')
    if (eq <= 0) continue
    const key = body.slice(0, eq).trim()
    let value = body.slice(eq + 1).trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    if (/^[A-Z_][A-Z0-9_]*$/.test(key)) out[key] = value
  }
  return out
}

/** reconcile 单个容器的决策：worktree 已不在磁盘 → remove；闲置超时且运行中 → stop；否则 keep。 */
export function decideContainerAction({ worktreeExists, containerRunning, idleMs, idleLimitMs }) {
  if (!worktreeExists) return 'remove'
  if (containerRunning && idleMs >= idleLimitMs) return 'stop'
  return 'keep'
}

/** 估算容器最后活跃时间：stamp、容器启动时间、DSH_HOME 里非 store 文件 mtime 的最大值。 */
export function lastActivityMs(info, state) {
  let latest = 0
  const push = (p) => {
    try { latest = Math.max(latest, fs.statSync(p).mtimeMs) } catch { /* 不存在 */ }
  }
  push(info.stamp)
  push(info.infoFile)
  const startedMs = state?.StartedAt ? Date.parse(state.StartedAt) : NaN
  if (!Number.isNaN(startedMs)) latest = Math.max(latest, startedMs)

  // 有界扫描 dsh-home（跳过 pnpm store，避免把装依赖当成用户活跃）
  const root = info.dshHome
  let visited = 0
  const walk = (dir, depth) => {
    if (depth > 3 || visited > 400) return
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (visited > 400) break
      if (entry.name === '.pnpm-store' || entry.name === '.npm' || entry.name === 'cache') continue
      const full = path.join(dir, entry.name)
      visited += 1
      try { latest = Math.max(latest, fs.statSync(full).mtimeMs) } catch { /* ignore */ }
      if (entry.isDirectory()) walk(full, depth + 1)
    }
  }
  if (fs.existsSync(root)) walk(root, 0)
  return latest
}

export function writeStateStatus(info, state, extra = {}) {
  try {
    fs.mkdirSync(info.dir, { recursive: true })
    const prev = readStateStatus(info)
    // 明确白名单；旧记录中的登录入口、凭据和裸地址不再继承。
    const doc = { state, worktree: info.worktree, container: info.container, updatedAt: new Date().toISOString() }
    const port = extra.port ?? prev.port
    if (Number.isInteger(port)) doc.port = port
    if (extra.error) doc.error = safeError(extra.error)
    writePrivateJson(info.statusFile, doc)
    if (state !== 'ready' && fs.existsSync(info.infoFile)) writePrivateJson(info.infoFile, doc)
  } catch { /* 状态落盘失败不影响主流程 */ }
}

export function writePrivateJson(file, doc) {
  const tmp = `${file}.${crypto.randomUUID()}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`, { flag: 'wx', mode: 0o600 })
  fs.renameSync(tmp, file)
}

export function safeError(message) {
  const text = String(message)
  return /token=|cookie:|authorization:|api_key=/i.test(text) ? '操作失败（敏感输出已隐藏）' : text.slice(0, 1200)
}

export function resolveWorktree(start = process.cwd()) {
  let dir = fs.realpathSync(start)
  while (!isEligibleWorktree(dir)) {
    const parent = path.dirname(dir)
    if (parent === dir || fs.existsSync(path.join(dir, '.git'))) throw new Error('请在 dsh-plugins 的链接 worktree 内运行，或显式指定对应目录')
    dir = parent
  }
  return dir
}

export function readStateStatus(info) {
  try {
    const parsed = JSON.parse(fs.readFileSync(info.statusFile, 'utf8'))
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch { return {} }
}

/** 解析 `git status --porcelain -u`（含 untracked 开关），排除常见构建产物目录，只返回真实脏路径。 */
export function dirtyPathsFromPorcelain(stdout, includeUntracked = true) {
  const paths = []
  for (const raw of String(stdout).split('\n')) {
    if (raw.trim() === '') continue
    const p = raw.slice(3).trim().replace(/^"|"$/g, '')
    const rel = p.includes(' -> ') ? p.split(' -> ')[1] : p
    if (!includeUntracked && raw.slice(0, 2) === '??') continue
    paths.push(rel)
  }
  return paths
}

export const MANAGER_HELP = `用法：container-manager.mjs <子命令> [参数]
子命令：
  open [worktree] [--check]
      自动唤醒并在独立浏览器中登录；--check 无头验收后关闭，不打印登录链接。
  up <worktree> [--no-restart] [--install] [--skip-build]
      拉起/更新 worktree 独立 DSH 容器；改完代码再跑即重建并重启加载新代码。
      --no-restart  纯前端改动：只构建不重启容器（已就绪时约 3s），刷新页面生效。
  down <worktree> [--force]
      删除容器与该 worktree 的状态目录。目录仍存在时除非 --force 否则拒删（退出码 2）。
  stop <worktree>
      只停止容器，保留容器、依赖与状态目录。
  create <branch> [--path <dir>] [--from <ref>]
      git worktree add + up（默认目录 .agents/worktrees/<branch>）。
  remove <worktree> [--force]
      先检查未提交修改（无 --force 时有未提交修改拒删），再 git worktree remove --force + down --force。
  list [--json]
      列出所有由本工具管理的 worktree 容器（label dsh.worktree=1）。
  reconcile [--idle-minutes 60]
      闲置超时自动 stop；worktree 已不在磁盘则 docker rm 并清理状态目录。
公共参数：--state-root <dir>（默认 $DSH_HOME/context-domains/worktree-dev） --image <镜像>`

/** 会阻止 remove（无 --force）的脏路径：忽略构建产物与依赖目录，但未跟踪源码也算脏。 */
export function blockingDirtyPaths(stdout) {
  const ignoreRe = /^(?:node_modules\/|\.nx\/|build\/|packages\/[^/]+\/(?:lib|dist)\/|\.dsh[^/]*\/|[^/]+\/node_modules\/)/
  return dirtyPathsFromPorcelain(stdout, true).filter((rel) => !ignoreRe.test(rel))
}
