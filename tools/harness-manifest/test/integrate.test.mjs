import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { withShipLock } from '../../release/lib/ship-lock.mjs'
import { spawnCmd } from '../../verification/candidate.mjs'
import { hasIntegratedEvidence, integrate } from '../../verification/integrate.mjs'

const CLI = path.resolve(import.meta.dirname, '../../verification/integrate.mjs')

function git(cwd, ...args) {
  return execFileSync('git', args, {
    cwd, stdio: 'pipe', encoding: 'utf8', env: { HOME: cwd, PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1' },
  }).trim()
}

function fixture(t, file = 'src.js') {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'integrate-test-')))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const primary = path.join(dir, 'primary checkout')
  const root = path.join(dir, 'linked')
  const dest = path.join(primary, '.git/dsh-ship/integrated.json')
  fs.mkdirSync(primary)
  git(primary, 'init', '-b', 'main')
  git(primary, 'config', 'user.name', 'Tester')
  git(primary, 'config', 'user.email', 'tester@example.invalid')
  git(primary, 'config', 'core.hooksPath', path.join(dir, 'no-hooks'))
  git(primary, 'config', 'commit.gpgsign', 'false')
  git(primary, 'commit', '--allow-empty', '-m', 'base')
  const base = git(primary, 'rev-parse', 'HEAD')
  git(primary, 'worktree', 'add', '-b', 'candidate', root)
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  fs.writeFileSync(path.join(root, file), 'candidate\n')
  git(root, 'add', '.')
  git(root, 'commit', '-m', 'candidate')
  const sha = git(root, 'rev-parse', 'HEAD')
  const tree = git(root, 'rev-parse', 'HEAD^{tree}')

  // 真实 Git、隔离探针和 runCandidate/checkCandidate；只替换仓库检查、pnpm 子进程，不启动真实服务。
  const calls = []
  const run = (options = {}, onCall) => integrate({
    root, ...options,
    executor: async (command, args, opts) => {
      if (command === 'git' || (command === process.execPath && args[0] === '-e')) return spawnCmd(command, args, opts)
      const action = command === 'pnpm' && args[0] === '-s' ? args[1] : args[0]
      calls.push([action, opts.cwd])
      if (action === 'agent:verify') {
        assert.ok(args.includes(`--head=${sha}`))
        assert.ok(args.includes('--all-projects'))
        fs.writeFileSync(args[args.indexOf('--out') + 1], JSON.stringify({
          ok: true, meta: { gitHead: sha, gitTree: tree },
          items: [{ kind: 'gate', name: 'nx-verify', status: 'ok', data: { scope: ['fixture'] } }],
        }))
      }
      return { code: onCall?.(action) ?? 0 }
    },
  })
  return { primary, root, base, sha, tree, dest, run, calls }
}

test('仅快进已验证提交；主检出同步 3080；删除源 worktree 后仍能从原回执核验 main', async (t) => {
  const { root, primary, base, sha, tree, dest, run, calls } = fixture(t)
  assert.equal(hasIntegratedEvidence(primary), false)
  await run({}, (step) => {
    if (step === 'dev:3080') {
      assert.equal(git(primary, 'rev-parse', 'HEAD'), sha)
      assert.equal(hasIntegratedEvidence(primary), true)
    }
  })
  assert.deepEqual(calls, [['tools/verification/generated.mjs', root], ['agent:verify', root], ['verify:smoke', root], ['dev:3080', primary]])
  assert.equal(fs.readFileSync(path.join(primary, 'src.js'), 'utf8'), 'candidate\n')
  assert.equal(git(primary, 'status', '--porcelain'), '')
  assert.equal(fs.statSync(dest).mode & 0o777, 0o600)
  const r = JSON.parse(fs.readFileSync(dest, 'utf8'))
  assert.equal(r.repo, root)
  assert.equal(r.baseSha, base)
  assert.deepEqual(r.candidate, { sha, tree, changedFiles: ['src.js'], requiresSmoke: true })
  git(primary, 'worktree', 'remove', root)
  assert.equal(hasIntegratedEvidence(primary), true)

  for (const mutate of [
    (v) => { v.complete = false }, (v) => { v.isolation.verified = false }, (v) => { v.targetRef = 'refs/heads/other' },
    (v) => { v.baseSha = sha }, (v) => { v.candidate.tree = base }, (v) => { v.candidate.changedFiles = ['other.js'] },
    (v) => { v.layers = [] }, (v) => { v.layers[0].metaGitHead = base }, (v) => { v.layers[0].metaGitTree = base },
    (v) => { v.layers[0].nxVerifyScopeCount = 0 }, (v) => { v.layers[0].processExitCode = 1 },
    (v) => { v.layers[1].timedOut = true }, (v) => { v.layers[1].exitCode = 1 },
    (v) => {
      v.candidate.changedFiles = ['docs/only.md']
      v.candidate.requiresSmoke = false
      v.layers[1] = { name: 'verify:smoke', status: 'skip', skipReason: 'pure-docs-only', exitCode: null, timedOut: false }
    },
  ]) {
    const forged = structuredClone(r)
    mutate(forged)
    fs.writeFileSync(dest, JSON.stringify(forged))
    assert.equal(hasIntegratedEvidence(primary), false, String(mutate))
  }
  fs.writeFileSync(dest, '{')
  assert.equal(hasIntegratedEvidence(primary), false)
  fs.writeFileSync(dest, JSON.stringify(r))
  git(primary, 'commit', '--allow-empty', '-m', 'same tree, new sha')
  assert.equal(hasIntegratedEvidence(primary), false)
})

test('纯项目文档保留合法的 smoke skip；--skip-dev 不同步共享环境', async (t) => {
  const { root, primary, run, calls } = fixture(t, 'docs/guide.md')
  await run({ skipDev: true })
  assert.deepEqual(calls, [['tools/verification/generated.mjs', root], ['agent:verify', root]])
  assert.equal(hasIntegratedEvidence(primary), true)
})

test('CLI dry-run 不验证、不合入、不留回执；与主检出的上线操作互斥', async (t) => {
  const { root, primary, base, dest, run, calls } = fixture(t)
  const result = spawnSync(process.execPath, [CLI, '--', '--dry-run'], { cwd: root, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /dry-run.*--ff-only.*dev:3080/)
  await withShipLock(primary, () => assert.rejects(run(), /锁/))
  await assert.rejects(run({ root: primary }), /链接 worktree/)
  assert.deepEqual(calls, [])
  assert.equal(git(primary, 'rev-parse', 'HEAD'), base)
  assert.equal(fs.existsSync(dest), false)
})

test('候选或主检出脏、分叉、主检出不是 main 时拒绝验证和合入', async (t) => {
  for (const mode of ['source', 'target', 'diverged', 'branch']) {
    const { primary, root, run, calls } = fixture(t)
    if (mode === 'branch') git(primary, 'switch', '-c', 'elsewhere')
    else if (mode === 'diverged') git(primary, 'commit', '--allow-empty', '-m', 'diverged')
    else fs.writeFileSync(path.join(mode === 'source' ? root : primary, 'dirty'), 'new')
    const head = git(primary, 'rev-parse', 'HEAD')
    await assert.rejects(run(), /不干净|无法快进|main 分支/)
    assert.deepEqual(calls, [])
    assert.equal(git(primary, 'rev-parse', 'HEAD'), head)
  }
})

test('生成物/agent/冒烟失败或验证中两端发生变化时不合入、不覆盖旧回执、不刷 3080', async (t) => {
  for (const mode of ['tools/verification/generated.mjs', 'agent:verify', 'verify:smoke', 'dirty', 'source', 'target', 'branch']) {
    const { primary, root, dest, base, run, calls } = fixture(t)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(dest, 'old')
    let expected = base
    await assert.rejects(run({}, (step) => {
      if (step === mode) return 1
      if (step !== 'verify:smoke') return
      if (mode === 'dirty') fs.writeFileSync(path.join(primary, 'dirty'), 'new')
      if (mode === 'branch') git(primary, 'switch', '-c', 'other')
      if (mode === 'source') git(root, 'commit', '--allow-empty', '-m', 'changed')
      if (mode === 'target') {
        git(primary, 'commit', '--allow-empty', '-m', 'changed')
        expected = git(primary, 'rev-parse', 'HEAD')
      }
    }), /失败|不干净|main 分支/)
    assert.equal(git(primary, 'rev-parse', 'HEAD'), expected)
    assert.equal(fs.readFileSync(dest, 'utf8'), 'old')
    assert.ok(!calls.some(([step]) => step === 'dev:3080'))
  }
})

test('3080 失败明确提示 main 已合入，保留回执供重试', async (t) => {
  const { primary, sha, run } = fixture(t)
  await assert.rejects(run({}, (step) => step === 'dev:3080' ? 1 : 0), /main 已合入.*重试 pnpm dev:3080/)
  assert.equal(git(primary, 'rev-parse', 'HEAD'), sha)
  assert.equal(hasIntegratedEvidence(primary), true)
})
