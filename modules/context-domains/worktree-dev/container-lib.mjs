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
