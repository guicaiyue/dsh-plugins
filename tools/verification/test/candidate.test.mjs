// 聚焦验收：正例、目标移位、HEAD/工作树变化、浏览器按需/不该跑、假绿拒绝。全部用临时 git 仓库与注入执行器。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { main, runCandidate, checkCandidate, spawnCmd, requiresBrowserSmoke } from '../candidate.mjs'
import { fileURLToPath } from 'node:url'

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../candidate.mjs')
const POLICY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../smoke-policy.mjs')

function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME } })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout.trim()
}

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cand-t-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const repo = path.join(dir, 'repo')
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true })
  fs.mkdirSync(path.join(repo, 'docs'), { recursive: true })
  git(repo, 'init', '-b', 'main')
  git(repo, 'config', 'user.email', 't@e'); git(repo, 'config', 'user.name', 't')
  git(repo, 'config', 'commit.gpgsign', 'false'); git(repo, 'config', 'core.hooksPath', path.join(dir, 'hooks'))
  fs.writeFileSync(path.join(repo, '.gitignore'), '.verify/\n')
  fs.writeFileSync(path.join(repo, 'src/a.js'), 'export const a = 1\n')
  fs.writeFileSync(path.join(repo, 'docs/a.md'), '# a\n')
  git(repo, 'add', '.'); git(repo, 'commit', '-m', 'init')
  git(repo, 'checkout', '-b', 'feat/cand')
  fs.writeFileSync(path.join(repo, 'src/a.js'), 'export const a = 2\n')
  git(repo, 'add', '.'); git(repo, 'commit', '-m', 'cand')
  return { dir, repo, base: git(repo, 'rev-parse', 'main'), head: git(repo, 'rev-parse', 'HEAD') }
}

const ENV = {
  PATH: process.env.PATH, HOME: '/home/fake', DSH_HOME: '/home/fake/.dsh',
  K13_PACKAGE_SOURCE: '/tmp/evil.tgz', K13_PACKAGE_OVERRIDE: '{}', K13_UPDATE_BASELINE: '1',
}

function fakeExec(behavior) {
  const calls = []
  const ex = async (command, args, opts) => {
    if (command !== 'pnpm') return spawnCmd(command, args, opts)
    calls.push({ command, args, cwd: opts.cwd, env: { ...opts.env } })
    const b = (await behavior?.(args, opts)) ?? {}
    if (b.mutate) await b.mutate()
    if (args[0] === 'agent:verify') {
      const code = b.code ?? 0
      const payload = b.json ?? {
        ok: code === 0, summary: 'fake gates ok', meta: { gitHead: git(opts.cwd, 'rev-parse', 'HEAD'), gitTree: git(opts.cwd, 'rev-parse', 'HEAD^{tree}') },
        items: [{ kind: 'gate', name: 'nx-verify', status: code === 0 ? 'ok' : 'fail', data: { scope: b.scope ?? ['p1'] } }], errors: [],
      }
      fs.writeFileSync(args[args.indexOf('--out') + 1], JSON.stringify(payload))
      return { code, signal: null, timedOut: Boolean(b.timedOut), aborted: Boolean(b.aborted), stdout: 'agent out', stderr: '', durationMs: 5 }
    }
    return { code: b.code ?? 0, signal: null, timedOut: Boolean(b.timedOut), aborted: false, stdout: 'smoke out', stderr: '', durationMs: 3 }
  }
  return { ex, calls }
}

const run = (fx, ex, extra = {}, base = fx.base) =>
  runCandidate({ cwd: fx.repo, target: 'main', base, out: path.join(fx.dir, `r-${crypto.randomUUID()}.json`) }, { executor: ex, baseEnv: ENV, ...extra })

test('smoke-policy：仅 docs 下 md 跳过，其余保守跑；CLI --stdin 与 import 一致', () => {
  assert.equal(requiresBrowserSmoke(['docs/a.md', 'docs/b/c.mdx']), false)
  assert.equal(requiresBrowserSmoke(['README.md', 'docs/a.md']), true)
  assert.equal(requiresBrowserSmoke([' docs/a.md']), true)
  assert.equal(requiresBrowserSmoke(['docs\\a.md']), true)
  assert.equal(requiresBrowserSmoke(['modules/x/skills/s/SKILL.md']), true)
  assert.equal(requiresBrowserSmoke([]), true)
  assert.equal(spawnSync(process.execPath, [POLICY, '--stdin'], { input: 'docs/a.md\0' }).status, 1)
  assert.equal(spawnSync(process.execPath, [POLICY, '--stdin'], { input: 'docs/a.md\0src/a.ts\0' }).status, 0)
  const imp = spawnSync(process.execPath, ['-e', `import(${JSON.stringify(CLI)}).then(m=>process.stdout.write(typeof m.runCandidate))`], { encoding: 'utf8' })
  assert.equal(imp.stdout, 'function') // import candidate.mjs 不执行 main
})

test('正例：隔离 env/剥离变量/HEAD 绑定、单份 wx JSON、--check 实时通过且不推进目标 ref', async (t) => {
  const fx = fixture(t)
  const f = fakeExec()
  const out = path.join(fx.dir, 'evidence.json')
  const r = await runCandidate({ cwd: fx.repo, target: 'main', base: fx.base, out }, { executor: f.ex, baseEnv: ENV })
  assert.equal(r.ok, true, JSON.stringify(r.receipt.errors))
  const onDisk = JSON.parse(fs.readFileSync(out, 'utf8'))
  assert.equal(onDisk.ok && onDisk.complete, true)
  assert.deepEqual(onDisk.layers.map((l) => [l.name, l.status, l.exitCode]), [['agent:verify', 'pass', 0], ['verify:smoke', 'pass', 0]])
  assert.ok(f.calls[0].args.includes(`--head=${fx.head}`) && f.calls[1].args.join(' ') === '-s verify:smoke')
  for (const c of f.calls) {
    assert.equal(c.cwd, fx.repo)
    assert.notEqual(c.env.DSH_HOME, ENV.DSH_HOME)
    assert.equal(path.dirname(c.env.SMOKE_OUTPUT_DIR), path.dirname(c.env.DSH_HOME))
    assert.equal(c.env.K13_PACKAGE_SOURCE ?? c.env.K13_PACKAGE_OVERRIDE ?? c.env.K13_UPDATE_BASELINE, undefined)
  }
  assert.equal(git(fx.repo, 'rev-parse', 'main'), fx.base)
  assert.equal((await checkCandidate(out)).ok, true)
  await assert.rejects(() => runCandidate({ cwd: fx.repo, target: 'main', base: fx.base, out }, { executor: f.ex, baseEnv: ENV }), (e) => e.exitCode === 2)
  assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).runId, onDisk.runId)
})

test('浏览器按需：纯文档跳过浏览器；代码改名成 docs/a.md 因 --no-renames 仍跑浏览器', async (t) => {
  for (const mode of ['docs', 'rename']) {
    const fx = fixture(t)
    git(fx.repo, 'checkout', '-B', 'feat/cand', fx.base)
    if (mode === 'docs') { fs.writeFileSync(path.join(fx.repo, 'docs/a.md'), '# new\n'); git(fx.repo, 'add', '.') }
    else git(fx.repo, 'mv', 'src/a.js', 'docs/moved.md')
    git(fx.repo, 'commit', '-m', mode)
    const f = fakeExec()
    const r = await run(fx, f.ex)
    assert.equal(r.ok, true, JSON.stringify(r.receipt.errors))
    assert.equal(f.calls.length, mode === 'docs' ? 1 : 2)
    assert.equal(r.receipt.layers[1].status, mode === 'docs' ? 'skip' : 'pass')
    assert.equal((await checkCandidate(r.path)).ok, true)
  }
})

test('目标移位：开跑前 target != base 拒绝且不跑层；运行途中 target 前移则后置拒绝', async (t) => {
  const fx1 = fixture(t)
  const moved = git(fx1.repo, 'commit-tree', `${fx1.base}^{tree}`, '-p', fx1.base, '-m', 'other')
  git(fx1.repo, 'update-ref', 'refs/heads/main', moved)
  const f1 = fakeExec()
  const r1 = await run(fx1, f1.ex)
  assert.equal(r1.ok, false)
  assert.equal(f1.calls.length, 0)
  assert.equal(git(fx1.repo, 'rev-parse', 'main'), moved)

  const fx2 = fixture(t)
  let movedOnce = false
  const f2 = fakeExec((args) => args[0] === 'agent:verify' && !movedOnce
    ? { mutate: () => { movedOnce = true; git(fx2.repo, 'update-ref', 'refs/heads/main', fx2.head, fx2.base) } } : {})
  const r2 = await run(fx2, f2.ex)
  assert.equal(r2.ok, false)
  assert.ok(r2.receipt.errors.some((e) => e.startsWith('postcondition:')))
  assert.equal((await checkCandidate(r2.path)).ok, false)
})

test('HEAD / 工作树变化：运行中改脏已跟踪文件或新增提交 → 整次失败且 --check 拒绝', async (t) => {
  for (const kind of ['dirty', 'commit']) {
    const fx = fixture(t)
    const f = fakeExec((args) => args[1] === 'verify:smoke' ? {
      mutate: () => {
        fs.writeFileSync(path.join(fx.repo, 'src/a.js'), `// ${kind}\n`)
        if (kind === 'commit') { git(fx.repo, 'add', 'src/a.js'); git(fx.repo, 'commit', '-m', 'race') }
      },
    } : {})
    const r = await run(fx, f.ex)
    assert.equal(r.ok, false)
    assert.ok(r.receipt.errors.some((e) => e.startsWith('postcondition:')))
    assert.equal((await checkCandidate(r.path)).ok, false)
  }
})

test('假绿拒绝：agent 非0/超时/meta不符均不启动浏览器；伪造纯文档 skip 过不了 --check；CLI 入口可用', async (t) => {
  for (const b of [
    { code: 1 },
    { timedOut: true },
    { json: { ok: true, items: [{ kind: 'gate', name: 'nx-verify', status: 'ok', data: { scope: ['p1'] } }], meta: { gitHead: 'bad', gitTree: 'bad' } } },
    { scope: [] },
  ]) {
    const fx = fixture(t)
    const f = fakeExec(() => b)
    const r = await run(fx, f.ex)
    assert.equal(r.ok, false)
    assert.equal(r.receipt.layers[1].skipReason, 'agent-verify-failed')
    assert.equal(r.receipt.layers[1].exitCode, null)
    assert.equal(JSON.parse(fs.readFileSync(r.path, 'utf8')).ok, false) // 失败也归档一份 ok:false JSON
    assert.equal(f.calls.length, 1, 'agent 失败绝不调 smoke')
  }
  // 伪造纯文档 skip：即便改后自洽，--check 仍用实时 git diff + policy 拆穿
  const fx = fixture(t)
  const f = fakeExec()
  const r = await run(fx, f.ex)
  assert.equal((await checkCandidate(r.path)).ok, true)
  const forged = JSON.parse(fs.readFileSync(r.path, 'utf8'))
  forged.layers[1] = { name: 'verify:smoke', status: 'skip', exitCode: null, skipReason: 'pure-docs-only' }
  forged.candidate.changedFiles = ['docs/a.md']
  fs.writeFileSync(r.path, JSON.stringify(forged))
  const chk = await checkCandidate(r.path)
  assert.equal(chk.ok, false)
  assert.equal(chk.checks.diffFiles, false)
  assert.equal(await main(['--check', r.path]), 1)
  assert.equal(await main(['--check', '/tmp/nonexistent-cand-receipt.json']), 1)
  assert.equal(await main(['--bogus']), 2)
  // 真实子进程超时：进程组被杀且 timedOut=true
  const t0 = await spawnCmd(process.execPath, ['-e', 'setTimeout(()=>{}, 10000)'], { timeoutMs: 150 })
  assert.equal(t0.timedOut, true)
  assert.notEqual(t0.code, 0)
})
