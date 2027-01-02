#!/usr/bin/env node
// 从链接工作树验证固定的提交，只在本仓主检出上快进 main。合入回执随仓库共享，不依赖源工作树存活。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { shipDir, withShipLock } from '../release/lib/ship-lock.mjs'
import { checkCandidate, requiresBrowserSmoke, runCandidate, spawnCmd } from './candidate.mjs'

const MAIN = 'refs/heads/main'
const USAGE = '用法：在干净的链接 worktree 执行 pnpm integrate [--dry-run] [--skip-dev]'

function git(cwd, ...args) {
  const text = execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe', maxBuffer: 16 * 1024 * 1024 })
  return args.includes('-z') ? text : text.replace(/\n$/, '')
}

const evidencePath = (dir) => path.join(dir, 'integrated.json')

function assertGitEnv() {
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE']) {
    if (process.env[name]) throw new Error(`请先清除 ${name}，以免操作错误的工作树`)
  }
}

function assertClean(root) {
  if (git(root, 'status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none')) {
    throw new Error(`工作树不干净，请先处理未提交的修改：${root}`)
  }
}

function assertMain(root, common, sha) {
  if (fs.realpathSync(git(root, 'rev-parse', '--absolute-git-dir')) !== common || git(root, 'symbolic-ref', 'HEAD') !== MAIN) {
    throw new Error('本仓主检出必须位于 main 分支')
  }
  assertClean(root)
  if (git(root, 'rev-parse', 'HEAD') !== sha) throw new Error('主检出 main 已移动，请重新验证')
}

function passed(layer) {
  return layer.status === 'pass' && layer.exitCode === 0 && layer.timedOut === false && layer.aborted === false
}

// checkCandidate 要求 target 仍在 base、源工作树仍存在。FF 后改为在 main 上核实原回执与提交本身。
export function hasIntegratedEvidence(root) {
  try {
    assertGitEnv()
    const dir = shipDir(root)
    const r = JSON.parse(fs.readFileSync(evidencePath(dir), 'utf8'))
    if (r.version !== 1 || r.ok !== true || r.complete !== true || !r.runId || !r.startedAt || !r.finishedAt
      || r.targetRef !== MAIN || r.isolation?.verified !== true || !isDeepStrictEqual(r.errors, [])
      || !Array.isArray(r.layers) || r.layers.length !== 2) return false

    const { sha, tree, changedFiles, requiresSmoke } = r.candidate
    if (sha !== git(root, 'rev-parse', '--verify', MAIN) || tree !== git(root, 'rev-parse', `${sha}^{tree}`)
      || typeof r.baseSha !== 'string' || !/^[0-9a-f]+$/.test(r.baseSha) || r.baseSha.length !== sha.length || r.baseSha === sha) return false
    assertMain(root, fs.realpathSync(path.dirname(dir)), sha)
    git(root, 'merge-base', '--is-ancestor', r.baseSha, sha)
    const files = git(root, 'diff', '--no-renames', '--name-only', '-z', r.baseSha, sha, '--').split('\0').filter(Boolean)
    if (!isDeepStrictEqual(changedFiles, files) || requiresSmoke !== requiresBrowserSmoke(files)) return false

    const [agent, smoke] = r.layers
    if (agent.name !== 'agent:verify' || !passed(agent) || agent.processExitCode !== 0 || !isDeepStrictEqual(agent.problems, [])
      || agent.metaGitHead !== sha || agent.metaGitTree !== tree || !Number.isSafeInteger(agent.nxVerifyScopeCount)
      || agent.nxVerifyScopeCount < 1 || smoke.name !== 'verify:smoke') return false
    return requiresSmoke ? passed(smoke) && smoke.skipReason === null
      : smoke.status === 'skip' && smoke.skipReason === 'pure-docs-only' && smoke.exitCode === null
        && smoke.timedOut === false && smoke.aborted === undefined
  } catch {
    return false // 缺失、损坏或与仓库不再匹配：不能免验。
  }
}

async function run(executor, cwd, command, args, signal) {
  const result = await executor(command, args, { cwd, signal })
  if (result.stdout) process.stdout.write(result.stdout)
  if (result.stderr) process.stderr.write(result.stderr)
  if (result.code !== 0 || result.aborted || result.timedOut) {
    throw new Error(`${[command, ...args].join(' ')} 失败：${result.error ?? result.signal ?? result.code}`)
  }
}

export async function integrate({ root, dryRun = false, skipDev = false, executor = spawnCmd, signal }) {
  assertGitEnv()
  root = fs.realpathSync(root)
  return withShipLock(root, async (dir) => {
    const common = fs.realpathSync(path.dirname(dir))
    const first = git(root, 'worktree', 'list', '--porcelain', '-z').split('\0', 1)[0]
    const primary = fs.realpathSync(first.slice('worktree '.length))
    if (root === primary || root !== fs.realpathSync(git(root, 'rev-parse', '--show-toplevel'))
      || fs.realpathSync(git(root, 'rev-parse', '--absolute-git-dir')) === common
      || git(root, 'rev-parse', '--symbolic-full-name', 'HEAD') === MAIN) throw new Error(USAGE)

    const base = git(root, 'rev-parse', '--verify', MAIN)
    const sha = git(root, 'rev-parse', 'HEAD')
    const tree = git(root, 'rev-parse', 'HEAD^{tree}')
    assertMain(primary, common, base)
    assertClean(root)
    if (base === sha) throw new Error('候选与 main 相同，无需合入')
    try { git(root, 'merge-base', '--is-ancestor', base, sha) }
    catch { throw new Error('无法快进：请先在候选工作树上整合最新 main') }

    console.log(`[integrate] ${primary} main: ${base} → ${sha}`)
    if (dryRun) {
      console.log(`[dry-run] 仅预览：生成物检查 → 验证并复核候选 → merge --ff-only → 保存回执${skipDev ? '' : ' → pnpm dev:3080'}`)
      return
    }

    await run(executor, root, process.execPath, ['tools/verification/generated.mjs'], signal)
    const dest = evidencePath(dir)
    const tmp = fs.mkdtempSync(path.join(dir, 'candidate-'))
    const out = path.join(tmp, 'receipt.json')
    try {
      console.log('[integrate] 正在隔离验证候选（agent:verify、按需 verify:smoke）…')
      // 候选执行器会隔离 HOME。先解析启动器目录，避免烟测去临时 HOME 里找 DSH。
      const baseEnv = { ...process.env }
      if (!baseEnv.DSH_BIN && !baseEnv.K13_DSH_BIN && baseEnv.DSH_INSTALL_DIR) {
        const bin = path.join(baseEnv.DSH_INSTALL_DIR, 'lib/bin.js')
        if (fs.existsSync(bin)) baseEnv.DSH_BIN = bin
      }
      const { receipt } = await runCandidate({ cwd: root, base, target: MAIN, out }, { executor, signal, baseEnv })
      if (!receipt.ok) {
        const details = receipt.layers.flatMap((l) => [...(l.problems ?? []), l.tail]).filter(Boolean)
        throw new Error(`候选验证失败：${[...receipt.errors, ...details].join('\n')}`)
      }
      const checked = await checkCandidate(out)
      if (!checked.ok || receipt.repo !== root || receipt.targetRef !== MAIN || receipt.baseSha !== base
        || receipt.candidate.sha !== sha || receipt.candidate.tree !== tree
        || !isDeepStrictEqual(receipt, JSON.parse(fs.readFileSync(out, 'utf8')))) {
        throw new Error(`候选复核失败：${checked.errors.join(', ') || '候选提交或回执变化'}`)
      }
      assertClean(root)
      if (git(root, 'rev-parse', 'HEAD') !== sha) throw new Error('候选已移动，请重新验证')
      assertMain(primary, common, base)
      signal?.throwIfAborted()
      git(primary, 'merge', '--ff-only', '--no-autostash', '--no-overwrite-ignore', sha)
      assertMain(primary, common, sha)
      fs.renameSync(out, dest) // 同一文件系统原子替换；验证或合入失败不覆盖上一份成功回执。
      console.log(`[integrate] 已快进 main，回执：${dest}`)
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
    if (!skipDev) {
      try { await run(executor, primary, 'pnpm', ['dev:3080'], signal) }
      catch (error) { throw new Error(`main 已合入，3080 同步失败，请在主检出重试 pnpm dev:3080。${error.message}`) }
    }
  })
}

if (import.meta.main) {
  const args = process.argv.slice(2).filter((arg) => arg !== '--')
  if (args.includes('--help') || args.includes('-h')) console.log(USAGE)
  else if (args.some((arg) => !['--dry-run', '--skip-dev'].includes(arg))) {
    console.error(USAGE)
    process.exitCode = 2
  } else {
    const ac = new AbortController()
    const stop = () => ac.abort()
    process.on('SIGINT', stop)
    process.on('SIGTERM', stop)
    try {
      await integrate({ root: process.cwd(), dryRun: args.includes('--dry-run'), skipDev: args.includes('--skip-dev'), signal: ac.signal })
    } catch (error) {
      console.error(`[integrate] ${error.message}`)
      process.exitCode = 1
    } finally {
      process.off('SIGINT', stop)
      process.off('SIGTERM', stop)
    }
  }
}
