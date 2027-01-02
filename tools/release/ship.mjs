#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import semver from 'semver'
import { hasIntegratedEvidence } from '../verification/integrate.mjs'
import { shipDir, withShipLock } from './lib/ship-lock.mjs'
import { fileHashes } from './lib/tarball.mjs'
import { REPO, waitForRelease } from './lib/publication.mjs'

const PKG = 'packages/dsh-harness/package.json'
const CLI = path.resolve(import.meta.dirname, 'ship.mjs')
const USAGE = `pnpm ship [--dry-run] [--no-restart | --defer-restart | --restart] [--foreground]
主检出 main：核验 → patch 版本提交 → 预检 → 原子推送 main 和标签 → 按需重启宿主，后台核对 CI 和资产。
--defer-restart：无需重启则正常安装，否则仅发布，留待 pnpm ship:resume --restart 确认后安装。
pnpm ship:status [--json] 查看最近任务；pnpm ship:resume 续办原任务，不重发旧标签。`

function read(file) { return JSON.parse(fs.readFileSync(file, 'utf8')) }
function save(file, data) {
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
  fs.renameSync(tmp, file)
}

function exec(cwd, command, args, { stream = false, timeout = 60_000, env = {} } = {}) {
  const r = spawnSync(command, args, {
    cwd, timeout, encoding: 'utf8', stdio: stream ? 'inherit' : 'pipe',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1', ...env, NX_DAEMON: 'false' },
  })
  if (r.error) throw r.error
  if (r.status !== 0) throw new Error(`${path.basename(command)} ${args[0]} 失败 (${r.status ?? r.signal}) ${(r.stderr || '').trim().slice(-700)}`)
  return (r.stdout ?? '').trim()
}

function checkout(root, git) {
  if (git('symbolic-ref', 'HEAD') !== 'refs/heads/main' ||
      git('rev-parse', '--absolute-git-dir') !== git('rev-parse', '--path-format=absolute', '--git-common-dir') ||
      fs.realpathSync(git('rev-parse', '--show-toplevel')) !== fs.realpathSync(root)) throw new Error('只允许在主检出的 main 根目录上线')
  if (git('status', '--porcelain', '--untracked-files=all')) throw new Error('工作区未提交或有未跟踪文件，拒绝上线')
  const remote = git('remote', 'get-url', '--push', '--all', 'origin')
  if (![`git@github.com:${REPO}`, `https://github.com/${REPO}`, `ssh://git@github.com/${REPO}`].includes(remote.replace(/\.git$/, '')) || git('remote', 'get-url', 'origin') !== remote) {
    throw new Error(`origin 必须唯一且指向 ${REPO}`)
  }
  return git('rev-parse', 'HEAD')
}

function describe(job) {
  if (!job) return '尚无上线任务'
  const host = job.host === 'deferred' ? '待切换（未安装、未重启）'
    : job.host === 'live' ? `已上线（${job.restarted ? '已重启' : '未重启，请刷新页面'}）` : job.host
  return [`${job.tag}  ${job.phase}  ${job.updatedAt}`, `宿主：${host}  GitHub：${job.release}`,
    job.phase === 'awaiting-restart' && '确认允许打断宿主会话后运行 pnpm ship:resume --restart',
    job.reason, job.hostError, job.error, job.releaseUrl ?? job.runUrl, `任务：${job.id}`].filter(Boolean).join('\n')
}

export async function ship(root, options = {}, execute = exec) {
  const cmd = (bin, args, opts) => execute(root, bin, args, opts)
  const git = (...args) => cmd('git', args)
  const gh = (...args) => cmd('gh', args)
  const script = (file, ...args) => cmd(process.execPath, [file, ...args], { stream: true, timeout: 50 * 60_000 })
  const pkgPath = path.join(root, PKG)
  const dir = shipDir(root)
  const file = path.join(dir, 'latest.json')
  const previous = () => fs.existsSync(file) ? read(file) : null
  if (options.status) {
    const job = previous()
    console.log(options.json ? JSON.stringify(job, null, 2) : describe(job))
    return job
  }
  const head = checkout(root, git)
  const pkg = read(pkgPath)
  if (pkg.name !== 'dsh-harness' || !semver.valid(pkg.version)) throw new Error('装配包名称或版本无效')
  const version = semver.inc(pkg.version, 'patch')
  const evidence = hasIntegratedEvidence(root)
  if (options.dryRun) {
    script('tools/verification/generated.mjs')
    console.log(`预演：${head} → dsh-harness-v${version}，${evidence ? '复用合入验证' : '需全项目验证'}，未写版本、推送或安装。`)
    return
  }
  return withShipLock(root, async () => {
    const last = previous()
    if (checkout(root, git) !== head || (options.expected && options.expected !== head)) throw new Error('启动期间 main 已变化')
    if (options.resume && !last) throw new Error('没有可恢复的上线任务')
    if (options.resume && last.phase === 'published') { console.log(describe(last)); return last }
    if (last && !options.resume && last.phase === 'published' && last.commit === head) {
      console.log(`当前 main 已发布 ${last.tag}，不重复发版`)
      return last
    }
    if (last && !options.resume && last.phase !== 'published' && [last.base, last.commit].includes(head)) {
      throw new Error('已有未完成任务，请使用 pnpm ship:resume，修复代码后再发新版')
    }
    const job = options.resume ? last : {
      id: randomUUID(), base: head, version, tag: `dsh-harness-v${version}`,
      host: 'pending', release: 'pending', restart: options.restart ?? 'auto',
    }
    if ((job.commit ?? job.base) !== head || job.tag !== `dsh-harness-v${job.version}` || !semver.valid(job.version)) {
      throw new Error('任务版本或提交不再匹配，不能续办')
    }
    const approve = options.resume && options.restart === 'restart' && job.host !== 'live'
    if (approve && job.restart === 'defer-restart' && job.release !== 'published') {
      throw new Error('请先用 pnpm ship:resume 确认 GitHub 发布成功，再授权重启')
    }
    if (job.host === 'deferred' && job.release === 'published' && !approve) {
      console.log(describe(job))
      return job
    }
    // 延后模式下只在本次显式确认时重启。不能将一次授权写回，导致下次普通续办也会重启。
    if (approve && job.restart !== 'defer-restart') job.restart = 'restart'
    const mode = approve ? 'restart' : job.restart
    const update = patch => {
      Object.assign(job, patch, { updatedAt: new Date().toISOString() })
      save(file, job)
      console.log(`[ship] ${job.tag} ${job.phase} | host=${job.host} release=${job.release}`)
    }
    const assertHead = expected => { if (checkout(root, git) !== expected) throw new Error('main 已变化，停止上线') }
    const ref = `refs/tags/${job.tag}`
    const remoteTag = () => git('ls-remote', '--refs', 'origin', ref).split(/\s/)[0]
    const tgz = path.join(root, 'build/release', `dsh-harness-${job.version}.tgz`)
    const hostArgs = ['--tgz', tgz, '--version', job.version, ...(mode === 'auto' ? [] : [`--${mode}`])]
    if (approve && job.restart === 'defer-restart' && remoteTag() !== job.commit) throw new Error('远端发布标签与待切换版本不符，拒绝安装')
    try {
      if (job.host === 'installing' && !fs.existsSync(path.join(dir, `${job.id}-host-${job.attempt ?? 0}.json`))) {
        throw new Error('上次安装结果不明，请核对独立监督任务，不自动重装')
      }
      update({ error: null, phase: 'checking' })
      if (!job.commit) {
        if (git('tag', '--list', job.tag) || remoteTag()) throw new Error(`标签已存在：${job.tag}，禁止复用`)
        gh('repo', 'view', REPO, '--json', 'nameWithOwner')
        script('tools/verification/generated.mjs')
        if (!evidence) {
          update({ phase: 'verifying' })
          cmd('pnpm', ['agent:verify', '--all-projects', `--head=${head}`], {
            stream: true, timeout: 45 * 60_000,
            env: { NODE_ENV: 'test', NX_DAEMON: 'false', DSH_HOME: path.join(dir, `verify-${job.id}`) },
          })
        }
        assertHead(job.base)
        const before = fs.readFileSync(pkgPath, 'utf8')
        const bumped = before.replace(`"version": "${pkg.version}"`, `"version": "${job.version}"`)
        if (bumped === before || JSON.parse(bumped).version !== job.version) throw new Error('无法仅更新 version 字段')
        update({ phase: 'versioning', validation: evidence ? 'integrated' : 'all-projects' })
        fs.writeFileSync(pkgPath, bumped)
        try {
          git('commit', '--only', '-m', `release: dsh-harness ${job.version}`, '--', PKG)
        } catch (error) {
          // 不碰并发写入或 hook 改过的内容。
          if (git('rev-parse', 'HEAD') === job.base && fs.readFileSync(pkgPath, 'utf8') === bumped) fs.writeFileSync(pkgPath, before)
          throw error
        }
        const commit = checkout(root, git)
        if (git('rev-parse', 'HEAD^') !== job.base || git('diff', '--name-only', job.base, commit) !== PKG || fs.readFileSync(pkgPath, 'utf8') !== bumped) throw new Error('版本提交包含预期外的变化')
        update({ commit, phase: 'preflight' })
      }
      if (!job.pushed) {
        script('tools/release/preflight.mjs')
        const hash = fileHashes(tgz).sha256
        if (job.sha256 && hash !== job.sha256) throw new Error('重建包与原任务摘要不一致')
        update({ sha256: hash, phase: 'prepared' })
        if (job.restart === 'no-restart') script('tools/release/ship-host.mjs', ...hostArgs, '--dry-run')
        assertHead(job.commit)
        const local = git('tag', '--list', job.tag)
        if (!local) git('tag', job.tag, job.commit)
        if (git('rev-parse', ref) !== job.commit) throw new Error('本地标签指向错误，拒绝操作')
        const remote = remoteTag()
        if (remote && (!job.pushStarted || remote !== job.commit)) throw new Error('远端标签已存在，禁止复用')
        if (!remote) {
          update({ phase: 'pushing', pushStarted: true })
          git('push', '--atomic', 'origin', `${job.commit}:refs/heads/main`, `${job.commit}:${ref}`)
        }
        update({ pushed: true, phase: 'publishing', release: 'publishing' })
      }
      // CI 从推送起独立运行；即便宿主失败也继续记录发布结论，反之亦然。
      if (job.host !== 'live' && (job.host !== 'deferred' || approve)) {
        try {
          const receipt = path.join(dir, `${job.id}-host-${job.attempt ?? 0}.json`)
          if (!fs.existsSync(receipt)) {
            assertHead(job.commit)
            if (fileHashes(tgz).sha256 !== job.sha256) throw new Error('安装包已被替换')
            update({ host: 'installing', hostError: null })
            script('tools/release/ship-host.mjs', ...hostArgs, '--result-file', receipt)
          }
          const result = read(receipt)
          if (result.version !== job.version || typeof result.restarted !== 'boolean') throw new Error('宿主回执与任务不符')
          if (mode === 'defer-restart' && result.deferred === true && result.ok === false && !result.restarted) {
            update({ phase: 'host-deferred', host: 'deferred', attempt: (job.attempt ?? 0) + 1, reason: result.reason })
          } else {
            if (!result.ok) throw new Error(result.error ?? '宿主未通过验收')
            update({ phase: 'host-live', host: 'live', hostError: null, restarted: result.restarted, reason: result.reason })
          }
        } catch (error) {
          update({ host: 'failed', attempt: (job.attempt ?? 0) + 1, hostError: error.message })
        }
      }
      if (job.release !== 'published') {
        update({ phase: 'publishing', release: 'publishing' })
        const releaseUrl = await waitForRelease(job, gh, update)
        update({ release: 'published', releaseUrl })
      }
      if (job.host === 'deferred') {
        update({ phase: 'awaiting-restart' })
        console.log(describe(job))
        return job
      }
      if (job.host !== 'live') throw new Error('正式发布已完成，宿主未确认上线，请查看 hostError')
      update({ phase: 'published' })
      console.log(describe(job))
      return job
    } catch (error) {
      const failed = job.phase === 'publishing' && job.release !== 'published'
      update({ phase: failed ? 'release-failed' : `${job.host === 'failed' ? 'host' : job.phase}-failed`,
        ...(failed ? { release: 'failed' } : {}), error: error.message })
      throw error
    }
  })
}

async function main(args) {
  const root = path.resolve(import.meta.dirname, '../..')
  if (args[0] === '--') args.shift()
  if (args.includes('--help') || args.includes('-h')) return console.log(USAGE)
  const flags = new Set(['--status', '--json', '--dry-run', '--resume', '--foreground', '--restart', '--no-restart', '--defer-restart'])
  const worker = args.find(arg => /^--worker=[a-f0-9]{40,64}$/.test(arg))
  const has = f => args.includes(`--${f}`)
  const modes = ['restart', 'no-restart', 'defer-restart'].filter(has)
  if (args.some(a => a !== worker && !flags.has(a)) || modes.length > 1 || (has('json') && !has('status')) ||
      (has('resume') && (has('no-restart') || has('defer-restart') || has('dry-run')))) throw new Error(USAGE)
  if (['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE'].some(name => process.env[name])) throw new Error('请清除 Git 工作树覆盖变量')
  if (worker || has('status') || has('dry-run') || has('foreground')) {
    return ship(root, { status: has('status'), json: has('json'), dryRun: has('dry-run'), resume: has('resume'),
      restart: modes[0] ?? 'auto', expected: worker?.split('=')[1] })
  }
  const sha = checkout(root, (...a) => exec(root, 'git', a))
  if (!process.env.DSH_BIN && process.env.DSH_INSTALL_DIR) {
    const bin = path.join(process.env.DSH_INSTALL_DIR, 'lib/bin.js')
    if (fs.existsSync(bin)) process.env.DSH_BIN = bin
  }
  const env = ['PATH', 'DSH_HOME', 'DSH_BIN', 'SSH_AUTH_SOCK'].filter(k => process.env[k]).map(k => `--setenv=${k}=${process.env[k]}`)
  exec(root, 'systemd-run', ['--user', '--collect', '--unit=dsh-harness-ship', '--property=Type=exec',
    `--working-directory=${root}`, ...env, process.execPath, CLI, `--worker=${sha}`, ...args])
  console.log('已提交独立上线任务（尚未确认成功）。pnpm ship:status 查看进度；日志：journalctl --user -u dsh-harness-ship')
}

if (import.meta.main) {
  try { await main(process.argv.slice(2)) }
  catch (error) { console.error(`[ship] ${error.message}`); process.exitCode = 1 }
}
