import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { ship } from '../../release/ship.mjs'
import { parseArgs } from '../../release/ship-host.mjs'
import { waitForRelease } from '../../release/lib/publication.mjs'

const tag = 'dsh-harness-v1.0.1'
const sha256 = createHash('sha256').update('tgz').digest('hex')
const assets = ['dsh-harness-1.0.1.tgz', 'dsh-harness.tgz', 'SHA256SUMS.txt'].map(name => ({ name, size: 3, digest: `sha256:${sha256}` }))

// 真实临时 main 和本地 bare 接收端。测试中不调用网络、安装器、systemd 或真实 profile。
function fixture(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ship-test-'))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  const root = path.join(tmp, 'main')
  const remote = path.join(tmp, 'remote.git')
  const file = path.join(root, 'packages/dsh-harness/package.json')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe',
    env: { PATH: process.env.PATH, HOME: tmp, GIT_CONFIG_NOSYSTEM: '1' } }).trim()
  git('init', '--bare', remote)
  git('init', '-b', 'main')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.invalid')
  git('remote', 'add', 'origin', remote)
  fs.writeFileSync(file, '{"name":"dsh-harness", "version": "1.0.0"}\n')
  fs.writeFileSync(path.join(root, '.gitignore'), '/build/\n')
  git('add', '.')
  git('commit', '-m', 'initial')
  const calls = []
  const plan = { conclusion: 'success', assets }
  const execute = (cwd, command, args, opts) => {
    assert.equal(cwd, root)
    if (command === 'git' && args[0] === 'remote') return 'git@github.com:guicaiyue/dsh-plugins.git'
    if (command === 'git') {
      if (args[0] === 'push') {
        assert.equal(args[1], '--atomic')
        calls.push('push')
      }
      const out = git(...args)
      if (plan.disconnect && args[0] === 'push') throw new Error('disconnected')
      return out
    }
    if (command === 'gh') {
      if (args[0] === 'repo') return '{}'
      if (args[0] === 'release') return JSON.stringify({ isDraft: false, tagName: tag, assets: plan.assets, url: 'test:release' })
      assert.ok(args.includes(git('rev-parse', 'HEAD')))
      return JSON.stringify([{ headSha: 'wrong', headBranch: tag, status: 'completed', conclusion: 'failure' },
        { headSha: git('rev-parse', 'HEAD'), headBranch: tag, databaseId: 42, status: 'completed', conclusion: plan.conclusion, url: 'test:ci' }])
    }
    if (command === 'pnpm') {
      assert.deepEqual(args, ['agent:verify', '--all-projects', `--head=${git('rev-parse', 'HEAD')}`])
      assert.ok(opts.env.DSH_HOME.startsWith(root))
      calls.push('verify')
    } else if (args[0] === 'tools/verification/generated.mjs') calls.push('generated')
    else if (args[0] === 'tools/release/preflight.mjs') {
      calls.push('pack')
      fs.mkdirSync(path.join(root, 'build/release'), { recursive: true })
      fs.writeFileSync(path.join(root, 'build/release/dsh-harness-1.0.1.tgz'), 'tgz')
    } else if (args[0] === 'tools/release/ship-host.mjs') {
      if (args.includes('--dry-run')) {
        assert.ok(args.includes('--no-restart'))
        throw new Error('需要重启')
      }
      if (args.includes('--defer-restart') && plan.requiresRestart) {
        calls.push('defer')
        fs.writeFileSync(args[args.indexOf('--result-file') + 1], JSON.stringify({ ok: false, version: '1.0.1', restarted: false, deferred: true, reason: '宿主变化' }))
        return ''
      }
      calls.push('host')
      if (plan.failHost) throw new Error('host offline')
      fs.writeFileSync(args[args.indexOf('--result-file') + 1], JSON.stringify({ ok: true, version: '1.0.1', restarted: args.includes('--restart') }))
    } else assert.fail(`未预期的命令 ${command} ${args}`)
    if (plan.fail && calls.at(-1) === plan.fail) throw new Error('gate failed')
    return ''
  }
  return { run: (opts = {}) => ship(root, opts, execute), git, calls, plan, status: () => JSON.parse(fs.readFileSync(path.join(root, '.git/dsh-ship/latest.json'))) }
}

test('干净 main 预演不改动；无合入证据补验证；推送版本和标签，复核指定 CI 与三份资产', async t => {
  const { run, git, calls } = fixture(t)
  const initial = git('rev-parse', 'HEAD')
  await run({ dryRun: true })
  assert.equal(git('rev-parse', 'HEAD'), initial)
  assert.deepEqual(calls, ['generated'])
  const job = await run()
  assert.equal(job.phase, 'published')
  assert.equal(job.restarted, false)
  assert.equal(job.sha256, sha256)
  assert.equal(job.commit, git('rev-parse', tag))
  assert.equal(git('ls-remote', 'origin', `refs/tags/${tag}`).split('\t')[0], job.commit)
  assert.equal(git('ls-remote', 'origin', 'main').split('\t')[0], job.commit)
  await run({ resume: true })
  assert.deepEqual(calls, ['generated', 'generated', 'verify', 'pack', 'push', 'host'])
})

test('门禁失败不提交、不打标、不推送；已有标签不复用', async t => {
  const { run, git, plan, calls } = fixture(t)
  plan.fail = 'generated'
  await assert.rejects(run(), /gate failed/)
  assert.equal(git('tag'), '')
  assert.equal(git('rev-list', '--count', 'HEAD'), '1')
  git('tag', tag)
  await assert.rejects(run({ resume: true }), /标签已存在/)
  assert.deepEqual(calls, ['generated'])
})

test('CI 失败保留宿主成功回执；续办只查发布，不重复安装或打标', async t => {
  const { run, calls, status, plan } = fixture(t)
  plan.conclusion = 'failure'
  await assert.rejects(run(), /Release CI failure/)
  assert.equal(status().host, 'live')
  assert.equal(status().phase, 'release-failed')
  plan.conclusion = 'success'
  plan.assets = assets.slice(1)
  await assert.rejects(run({ resume: true }), /缺少有效发布资产/)
  plan.assets = assets
  assert.equal((await run({ resume: true })).phase, 'published')
  assert.deepEqual(calls, ['generated', 'verify', 'pack', 'push', 'host'])
})

test('拒绝重启在推送前停止；同一版本明确授权重启后恢复，宿主失败不丢 CI 结果', async t => {
  const { run, calls, status, plan } = fixture(t)
  await assert.rejects(run({ restart: 'no-restart' }), /需要重启/)
  assert.equal(calls.includes('push'), false)
  plan.failHost = true
  await assert.rejects(run({ resume: true, restart: 'restart' }), /宿主未确认/)
  assert.equal(status().release, 'published')
  plan.failHost = false
  const job = await run({ resume: true })
  assert.equal(job.restarted, true)
  assert.equal(calls.filter(c => c === 'push').length, 1)
})

test('原子推送断线从已存在的精确远端标签恢复，不重复 push', async t => {
  const { run, calls, plan } = fixture(t)
  plan.disconnect = true
  await assert.rejects(run(), /disconnected/)
  assert.equal((await run({ resume: true })).phase, 'published')
  assert.equal(calls.filter(c => c === 'push').length, 1)
})

test('延后重启：发布成功后保留旧宿主，普通续办不安装，确认一次只安装一次', async t => {
  const { run, calls, plan } = fixture(t)
  plan.requiresRestart = true
  const pending = await run({ restart: 'defer-restart' })
  assert.equal(pending.host, 'deferred')
  assert.equal(pending.phase, 'awaiting-restart')
  assert.equal(pending.release, 'published')
  assert.equal((await run({ resume: true })).phase, 'awaiting-restart')
  assert.deepEqual(calls, ['generated', 'verify', 'pack', 'push', 'defer'])
  const installed = await run({ resume: true, restart: 'restart' })
  assert.equal(installed.restarted, true)
  assert.equal(installed.phase, 'published')
  await run({ resume: true, restart: 'restart' })
  assert.deepEqual(calls, ['generated', 'verify', 'pack', 'push', 'defer', 'host'])
})

test('延后重启：CI 未通过禁止切换，重试 CI 不装宿主，安装失败后不沿用旧授权', async t => {
  const { run, calls, plan } = fixture(t)
  plan.requiresRestart = true
  plan.conclusion = 'failure'
  await assert.rejects(run({ restart: 'defer-restart' }), /Release CI failure/)
  await assert.rejects(run({ resume: true, restart: 'restart' }), /确认 GitHub/)
  plan.conclusion = 'success'
  assert.equal((await run({ resume: true })).host, 'deferred')
  assert.ok(!calls.includes('host'))
  plan.failHost = true
  await assert.rejects(run({ resume: true, restart: 'restart' }), /宿主未确认/)
  assert.equal((await run({ resume: true })).host, 'deferred')
  assert.equal(calls.filter(c => c === 'host').length, 1)
})

test('延后重启：纯前端不延后；策略互斥；版本包被替换不切换', async t => {
  const { run } = fixture(t)
  assert.equal((await run({ restart: 'defer-restart' })).restarted, false)
  assert.throws(() => parseArgs(['--defer-restart', '--restart']), /不能同时/)
  assert.throws(() => parseArgs(['--defer-restart', '--no-restart']), /不能同时/)
  const other = fixture(t)
  other.plan.requiresRestart = true
  await other.run({ restart: 'defer-restart' })
  fs.writeFileSync(path.join(other.git('rev-parse', '--show-toplevel'), 'build/release/dsh-harness-1.0.1.tgz'), 'changed')
  await assert.rejects(other.run({ resume: true, restart: 'restart' }), /宿主未确认/)
  assert.match(other.status().hostError, /已被替换/)
  assert.ok(!other.calls.includes('host'))
})

test('其它标签的成功 CI 不能冒充本次；pnpm 分隔符可选且重启策略互斥', async () => {
  const job = { commit: 'sha', tag }
  const gh = () => JSON.stringify([{ headSha: 'sha', headBranch: 'other', status: 'completed', conclusion: 'success' }])
  await assert.rejects(waitForRelease(job, gh, () => {}, { timeout: 1, pause: async () => {} }), /超时/)
  assert.equal(parseArgs(['--', '--version', '1.0.1']).version, '1.0.1')
  assert.equal(parseArgs(['--no-restart']).noRestart, true)
  assert.throws(() => parseArgs(['--version']), /缺少参数/)
  assert.throws(() => parseArgs(['--restart', '--no-restart']), /不能同时使用/)
})
