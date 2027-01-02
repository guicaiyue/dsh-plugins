#!/usr/bin/env node
// worktree 独立 DSH 开发容器管理器 CLI（随 context-domains 资产分发，也可 `pnpm worktree:dev` 直接调用）。
// 容器操作实现在 ./ops.mjs，纯函数与常量数据在 ./container-lib.mjs；本文件只做参数解析与 git worktree 子命令。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { MANAGER_HELP, blockingDirtyPaths, safeError } from './container-lib.mjs'
import { openWorktreeBrowser } from './browser.mjs'
import { dockerDown, dockerUp, listContainers, reconcile, resolveStateRoot, run, stopContainer } from './ops.mjs'

function parseArgs(rest) {
  const opts = {}
  const positional = []
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i]
    if (a === '--force') opts.force = true
    else if (a === '--check') opts.check = true
    else if (a === '--install') opts.install = true
    else if (a === '--no-restart') opts.noRestart = true
    else if (a === '--skip-build') opts.skipBuild = true
    else if (a === '--json') opts.json = true
    else if (a === '--help' || a === '-h') opts.help = true
    else if (['--state-root', '--image', '--env-file', '--registry', '--idle-minutes', '--timeout', '--path', '--from'].includes(a)) {
      const keys = {
        '--state-root': 'stateRoot', '--image': 'image', '--env-file': 'envFile', '--registry': 'registry',
        '--idle-minutes': 'idleMinutes', '--timeout': 'timeoutSec', '--path': 'path', '--from': 'from',
      }
      opts[keys[a]] = a === '--idle-minutes' || a === '--timeout' ? Number(rest[++i]) : rest[++i]
    } else positional.push(a)
  }
  return { opts, positional }
}

function requireArg(positional, label) {
  if (!positional[0]) throw new Error(`需要 <${label}> 参数`)
  return positional[0]
}

export async function dispatch(argv) {
  const [cmd, ...rest] = argv
  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') return { help: MANAGER_HELP }
  const { opts, positional } = parseArgs(rest)
  if (opts.help) return { help: MANAGER_HELP }

  switch (cmd) {
    case 'open': {
      if (positional.length > 1 || positional[0]?.startsWith('-')) throw new Error('用法：open [worktree] [--check]')
      const session = await openWorktreeBrowser({ worktree: positional[0], headless: opts.check === true, stateRoot: opts.stateRoot, timeoutSec: opts.timeoutSec })
      if (opts.check) await session.close()
      else session.page.once('close', () => { void session.close().catch(() => {}) })
      return { ...session.info, browser: opts.check ? 'checked' : 'opened' }
    }
    case 'up':
      return dockerUp(requireArg(positional, 'worktree'), opts)
    case 'down':
      return dockerDown(requireArg(positional, 'worktree'), opts)
    case 'stop':
      return stopContainer(requireArg(positional, 'worktree'), opts)
    case 'create': {
      const branch = requireArg(positional, 'branch')
      const repoRoot = process.cwd()
      const target = path.resolve(opts.path || path.join(repoRoot, '.agents', 'worktrees', branch.replaceAll('/', '-')))
      const add = run('git', ['worktree', 'add', target, '-b', branch, opts.from || 'HEAD'], { cwd: repoRoot })
      if (add.code !== 0) {
        const existingBranch = run('git', ['worktree', 'add', target, branch], { cwd: repoRoot })
        if (existingBranch.code !== 0) throw new Error(`git worktree add 失败：${(add.stderr || existingBranch.stderr).trim()}`)
      }
      return { ...(await dockerUp(target, opts)), branch }
    }
    case 'remove': {
      const wt = path.resolve(requireArg(positional, 'worktree'))
      if (fs.existsSync(wt)) {
        const dirty = blockingDirtyPaths(run('git', ['status', '--porcelain'], { cwd: wt }).stdout)
        if (dirty.length > 0 && !opts.force) {
          const err = new Error(`worktree 有未提交修改（${dirty.slice(0, 3).join(', ')}${dirty.length > 3 ? ' 等' : ''}），拒绝强删；确认丢弃请加 --force：${wt}`)
          err.exitCode = 2
          throw err
        }
        const rm = run('git', ['worktree', 'remove', '--force', wt], { cwd: process.cwd(), timeout: 120_000 })
        if (rm.code !== 0) throw new Error(`git worktree remove 失败：${rm.stderr.trim()}`)
      }
      return dockerDown(wt, { ...opts, force: true })
    }
    case 'list':
      return listContainers()
    case 'reconcile':
      return reconcile(opts)
    default:
      throw new Error(`未知子命令 ${String(cmd)}；${MANAGER_HELP}`)
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  dispatch(process.argv.slice(2))
    .then((result) => {
      if (result.help) { process.stdout.write(`${result.help}\n`); return }
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
    })
    .catch((error) => {
      const code = error.exitCode ?? 1
      process.stdout.write(`${JSON.stringify({ ok: false, refused: error.refused === true || code === 2, error: safeError(error.message || error) })}\n`)
      process.exit(code)
    })
}
