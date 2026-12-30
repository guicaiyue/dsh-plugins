#!/usr/bin/env node
// 本地候选合入证据：干净候选提交 + base 祖先/目标未动 → 隔离环境跑 agent:verify 与按需 verify:smoke → 写一份 wx JSON。
// --check <receipt> 只读复查证据字段与当前实时 git 前置。本文件 import 无副作用，绝不修改任何 ref。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { requiresBrowserSmoke } from './smoke-policy.mjs'

export { requiresBrowserSmoke }

const TIMEOUTS = { agent: 45 * 60_000, smoke: 30 * 60_000 }
const HEX_FULL = /^[0-9a-f]{40}$|^[0-9a-f]{64}$/i
const PASS_ENV = ['LANG', 'LC_ALL', 'LC_CTYPE', 'TZ', 'DSH_BIN', 'K13_DSH_BIN', 'K13_CHROME']
const STRIPPED = ['K13_PACKAGE_SOURCE', 'K13_PACKAGE_OVERRIDE', 'K13_UPDATE_BASELINE', 'K13_PORT', 'K13_RUN_ID', 'DSH_MODULE_ROOT']

/** 简单子进程执行：无 shell、独立进程组、超时/Abort 杀整个进程组，stdout/stderr 各截断保留尾部。 */
export function spawnCmd(command, args, { cwd, env, timeoutMs = 0, signal, maxBytes = 16 * 1024 * 1024 } = {}) {
  const start = Date.now()
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve({ code: null, signal: null, timedOut: false, aborted: true, stdout: '', stderr: '', durationMs: 0 })
    const child = spawn(command, args, { cwd, env, shell: false, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = '', stderr = '', timedOut = false, aborted = false, settled = false, errMsg = null
    const killGroup = (sig) => { try { process.kill(-child.pid, sig) } catch { try { child.kill(sig) } catch {} } }
    const timer = timeoutMs > 0 ? setTimeout(() => { timedOut = true; killGroup('SIGKILL') }, timeoutMs) : null
    const onAbort = () => { aborted = true; killGroup('SIGKILL') }
    if (signal) signal.addEventListener('abort', onAbort, { once: true })
    const push = (which, chunk) => {
      const text = (which === 'out' ? stdout : stderr) + chunk.toString('utf8')
      if (which === 'out') stdout = text.length > maxBytes ? text.slice(-maxBytes) : text
      else stderr = text.length > maxBytes ? text.slice(-maxBytes) : text
    }
    child.stdout.on('data', (c) => push('out', c))
    child.stderr.on('data', (c) => push('err', c))
    child.on('error', (e) => { errMsg = e.message })
    child.on('close', (code, sig) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      if (signal) signal.removeEventListener('abort', onAbort)
      resolve({ code: typeof code === 'number' ? code : null, signal: sig ?? null, timedOut, aborted, error: errMsg, stdout, stderr, durationMs: Date.now() - start })
    })
  })
}

function makeRedactor(env) {
  const home = env.HOME || os.homedir()
  const dsh = env.DSH_HOME || path.join(home, '.dsh')
  return (text) => String(text ?? '')
    .split(dsh).join('<DSH_HOME>')
    .split(home).join('<HOME>')
    .replace(/([?&](?:token|access_token|api_key)=)[^\s&"')]+/gi, '$1<redacted>')
    .replace(/(authorization\s*[:=]\s*(?:bearer\s+)?)[^\s"',;]+/gi, '$1<redacted>')
    .replace(/\b(?:ghp|gho|ghs)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, '<redacted>')
}

const tail = (text, n = 15) => String(text ?? '').trimEnd().split(/\r?\n/).slice(-n).join('\n')
const isInside = (child, parent) => { const r = path.relative(parent, child); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)) }

async function git(ex, root, args, env) {
  const clean = { ...env, GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', PAGER: 'cat' }
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete clean[k]
  const r = await ex('git', args, { cwd: root, env: clean, timeoutMs: 60_000 })
  const stdout = r.stdout ?? ''
  return { code: r.code ?? -1, stdout: args.includes('-z') ? stdout : stdout.trim(), stderr: (r.stderr ?? '').trim() }
}

async function snapshot(ex, root, fullRef, env) {
  const h = await git(ex, root, ['rev-parse', '--verify', '--end-of-options', 'HEAD^{commit}'], env)
  const t = await git(ex, root, ['rev-parse', '--verify', '--end-of-options', 'HEAD^{tree}'], env)
  const ref = await git(ex, root, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${fullRef}^{commit}`], env)
  const st = await git(ex, root, ['status', '--porcelain=v1', '--untracked-files=all'], env)
  const sym = await git(ex, root, ['symbolic-ref', '-q', 'HEAD'], env)
  const sha = h.code === 0 ? h.stdout.toLowerCase() : null
  const tree = t.code === 0 ? t.stdout.toLowerCase() : null
  return {
    sha, tree,
    targetSha: ref.code === 0 && HEX_FULL.test(ref.stdout) ? ref.stdout.toLowerCase() : null,
    clean: st.code === 0 && st.stdout === '',
    dirty: st.stdout.split('\n').filter(Boolean).slice(0, 20),
    symbolicHead: sym.code === 0 ? sym.stdout : null,
  }
}

async function resolveRepo(ex, cwd, env) {
  const top = await git(ex, cwd, ['rev-parse', '--show-toplevel'], env)
  if (top.code !== 0 || !top.stdout) throw new Error(`不在 git 仓库内：${cwd}`)
  const fmt = await git(ex, top.stdout, ['rev-parse', '--show-object-format'], env)
  return { root: fs.realpathSync(top.stdout), format: fmt.code === 0 ? fmt.stdout : 'sha1' }
}

async function normalizeTarget(ex, root, target, env) {
  const input = String(target ?? '').trim()
  if (!input || input.startsWith('-') || input.includes('\0') || /[\s~^:?*\[\]\\]/.test(input) || input.includes('..') || input.includes('@{')) return null
  if (input.startsWith('refs/') && !input.startsWith('refs/heads/')) return null
  const check = await git(ex, root, input.startsWith('refs/heads/') ? ['check-ref-format', input] : ['check-ref-format', '--branch', input], env)
  if (check.code !== 0) return null
  return { input, ref: input.startsWith('refs/heads/') ? input : `refs/heads/${input}` }
}

function isolatedEnv(base, dirs) {
  const env = {
    PATH: [path.dirname(process.execPath), base.PATH ?? ''].filter(Boolean).join(path.delimiter),
    HOME: dirs.home, USERPROFILE: dirs.home, DSH_HOME: dirs.dshHome, TMPDIR: dirs.tmp,
    XDG_CONFIG_HOME: dirs.cfg, XDG_CACHE_HOME: dirs.cache, XDG_DATA_HOME: dirs.data, XDG_STATE_HOME: dirs.state,
    NX_CACHE_DIRECTORY: dirs.nx, NX_DAEMON: 'false', NX_SKIP_NX_CACHE: 'true',
    NODE_ENV: 'test', CI: 'true', NO_COLOR: '1', FORCE_COLOR: '0', GIT_TERMINAL_PROMPT: '0',
    npm_config_cache: dirs.npm, npm_config_verify_deps_before_run: 'false', npm_config_audit: 'false', npm_config_fund: 'false',
    SMOKE_OUTPUT_DIR: dirs.k13ev,
  }
  for (const k of PASS_ENV) if (base[k]) env[k] = base[k]
  for (const k of STRIPPED) delete env[k]
  return env
}

function makeTempRoot() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-candidate-')))
  const dirs = {
    root, dshHome: path.join(root, 'dsh'), home: path.join(root, 'home'), tmp: path.join(root, 'tmp'),
    cfg: path.join(root, 'cfg'), cache: path.join(root, 'cache'), data: path.join(root, 'data'), state: path.join(root, 'state'),
    nx: path.join(root, 'nx'), npm: path.join(root, 'npm'), k13ev: path.join(root, 'k13ev'),
  }
  for (const [k, d] of Object.entries(dirs)) if (k !== 'root') fs.mkdirSync(d, { recursive: true, mode: 0o700 })
  return { root, dirs }
}

async function runAgent(ex, root, env, timeoutMs, signal, tmpJson, head, tree) {
  const command = ['pnpm', 'agent:verify', '--all-projects', `--head=${head}`, '--json', '--out', tmpJson]
  const r = await ex(command[0], command.slice(1), { cwd: root, env, timeoutMs, signal })
  const problems = []
  let j = null
  try { j = JSON.parse(fs.readFileSync(tmpJson, 'utf8')) } catch { problems.push('agent:verify 结构化 JSON 缺失或不可解析') }
  const metaHead = j?.meta?.gitHead?.toLowerCase() ?? null
  const metaTree = j?.meta?.gitTree?.toLowerCase() ?? null
  const nx = Array.isArray(j?.items) ? j.items.find((i) => i?.kind === 'gate' && i?.name === 'nx-verify') : null
  const scope = Array.isArray(nx?.data?.scope) ? nx.data.scope.length : null
  if (j) {
    if (j.ok !== true || !Array.isArray(j.items) || j.items.length === 0) problems.push('agent:verify JSON ok 非 true 或 items 为空')
    if (!nx || nx.status !== 'ok' || !(scope > 0)) problems.push(`nx-verify 未真跑或未通过（status=${nx?.status ?? 'missing'} scope=${scope}）`)
    if (metaHead !== head || metaTree !== tree) problems.push(`meta.gitHead/gitTree 与候选不符（${metaHead}/${metaTree} != ${head}/${tree}）`)
  }
  const passed = r.code === 0 && !r.timedOut && !r.aborted && problems.length === 0
  return {
    name: 'agent:verify', status: passed ? 'pass' : 'fail', exitCode: passed ? 0 : (r.code || 1), processExitCode: r.code ?? null,
    timedOut: Boolean(r.timedOut), aborted: Boolean(r.aborted), durationMs: r.durationMs ?? 0,
    metaGitHead: metaHead, metaGitTree: metaTree, nxVerifyScopeCount: scope,
    summary: typeof j?.summary === 'string' ? j.summary.slice(0, 300) : null,
    problems, tail: problems.length || !passed ? tail(`${r.stdout ?? ''}\n${r.stderr ?? ''}`) : '',
  }
}

/** 在候选工作树执行验证并写唯一一份 wx JSON。deps: { executor, baseEnv, signal, timeouts, now }（测试注入用）。 */
export async function runCandidate(options, deps = {}) {
  const ex = deps.executor ?? spawnCmd
  const baseEnv = { ...(deps.baseEnv ?? process.env) }
  const timeouts = { ...TIMEOUTS, ...(deps.timeouts ?? {}) }
  const signal = deps.signal
  const redact = makeRedactor(baseEnv)
  const now = () => new Date().toISOString()
  const startedAt = now()

  const out = path.resolve(String(options.out ?? ''))
  if (!path.isAbsolute(String(options.out ?? ''))) throw Object.assign(new Error('--out 必须是绝对路径'), { exitCode: 2 })
  if (fs.existsSync(out)) throw Object.assign(new Error(`拒绝覆盖已存在的回执：${out}`), { exitCode: 2 })

  const repo = await resolveRepo(ex, path.resolve(options.cwd ?? process.cwd()), baseEnv)
  if (isInside(out, repo.root)) {
    const ig = await git(ex, repo.root, ['check-ignore', '-q', '--', path.relative(repo.root, out)], baseEnv)
    if (ig.code !== 0) throw Object.assign(new Error(`--out 在仓库内但未被 gitignore，会污染干净工作树：${out}`), { exitCode: 2 })
  }
  fs.mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 })

  const baseSha = String(options.base ?? '').trim().toLowerCase()
  const temp = makeTempRoot()
  const env = isolatedEnv(baseEnv, temp.dirs)
  const layers = []
  const errors = []
  const r = {
    version: 1, runId: crypto.randomUUID(), ok: false, complete: false, startedAt, finishedAt: null,
    repo: repo.root, targetRef: null, baseSha, candidate: null, isolation: null, layers, errors,
  }

  try {
    const norm = await normalizeTarget(ex, repo.root, options.target, env)
    r.targetRef = norm?.ref ?? null
    const fullRef = norm?.ref ?? 'refs/heads/__invalid__'
    const before = await snapshot(ex, repo.root, fullRef, env)
    const baseFmt = (repo.format === 'sha256' ? /^[0-9a-f]{64}$/i : /^[0-9a-f]{40}$/i).test(baseSha)
    const baseExists = baseFmt && (await git(ex, repo.root, ['cat-file', '-e', `${baseSha}^{commit}`], env)).code === 0
    const anc = baseExists && before.sha && (await git(ex, repo.root, ['merge-base', '--is-ancestor', baseSha, before.sha], env)).code === 0

    const probeR = await ex(process.execPath, ['-e', 'process.stdout.write(JSON.stringify({home:process.env.HOME,dsh:process.env.DSH_HOME,osHome:require("node:os").homedir()}))'], { cwd: repo.root, env, timeoutMs: 30_000, signal })
    let probeOk = false
    try {
      const p = JSON.parse(probeR.stdout.trim())
      probeOk = probeR.code === 0 && path.resolve(p.dsh) === temp.dirs.dshHome && path.resolve(p.home) === temp.dirs.home
        && path.resolve(p.osHome) === temp.dirs.home && path.resolve(p.dsh) !== path.resolve(baseEnv.DSH_HOME || path.join(baseEnv.HOME || os.homedir(), '.dsh'))
    } catch {}
    r.isolation = { verified: probeOk }

    const pre = [
      ['target-local-branch', Boolean(norm)], ['base-full-sha-exists', baseExists], ['candidate-clean-before', before.clean],
      ['target-equals-base', before.targetSha !== null && before.targetSha === baseSha],
      ['candidate-descends-base', Boolean(anc)], ['candidate-not-target-branch', before.symbolicHead !== fullRef],
      ['isolation-verified', probeOk],
    ]
    const preFailed = pre.filter(([, ok]) => !ok).map(([name]) => name)
    for (const name of preFailed) errors.push(`precondition:${name}`)
    r.candidate = { sha: before.sha, tree: before.tree }

    if (preFailed.length === 0 && !signal?.aborted) {
      const d = await git(ex, repo.root, ['diff', '--no-renames', '--name-only', '-z', baseSha, before.sha, '--'], env)
      const changedFiles = d.code === 0 ? d.stdout.split('\0').filter(Boolean) : []
      const mustSmoke = d.code !== 0 || requiresBrowserSmoke(changedFiles)
      r.candidate.changedFiles = changedFiles
      r.candidate.requiresSmoke = mustSmoke

      const agent = await runAgent(ex, repo.root, env, timeouts.agent, signal, path.join(temp.root, 'agent.json'), before.sha, before.tree)
      agent.tail = redact(agent.tail)
      layers.push(agent)

      if (agent.status !== 'pass' || agent.aborted || signal?.aborted) {
        layers.push({ name: 'verify:smoke', status: 'skip', exitCode: null, timedOut: false, durationMs: 0, skipReason: agent.aborted || signal?.aborted ? 'interrupted-before-smoke' : 'agent-verify-failed' })
      } else if (!mustSmoke) {
        layers.push({ name: 'verify:smoke', status: 'skip', exitCode: null, timedOut: false, durationMs: 0, skipReason: 'pure-docs-only' })
      } else {
        const cmd = ['pnpm', '-s', 'verify:smoke']
        const sr = await ex(cmd[0], cmd.slice(1), { cwd: repo.root, env, timeoutMs: timeouts.smoke, signal })
        const pass = sr.code === 0 && !sr.timedOut && !sr.aborted
        layers.push({
          name: 'verify:smoke', status: pass ? 'pass' : 'fail', exitCode: pass ? 0 : (sr.code || 1), timedOut: Boolean(sr.timedOut),
          aborted: Boolean(sr.aborted), durationMs: sr.durationMs ?? 0, skipReason: null, tail: pass ? '' : redact(tail(sr.stderr || sr.stdout)),
        })
      }
    }

    const after = await snapshot(ex, repo.root, fullRef, env)
    const postOk = after.sha !== null && after.sha === before.sha && after.tree === before.tree && after.clean && after.targetSha === before.targetSha
    if (!postOk) errors.push('postcondition:HEAD/tree/worktree/target-ref 在运行期间发生变化')
    const agentLayer = layers.find((l) => l.name === 'agent:verify')
    const smokeLayer = layers.find((l) => l.name === 'verify:smoke')
    const interrupted = Boolean(signal?.aborted || layers.some((l) => l.aborted))
    const smokeOk = smokeLayer && (smokeLayer.status === 'pass' || (smokeLayer.status === 'skip' && smokeLayer.skipReason === 'pure-docs-only'))
    r.complete = !interrupted
    r.ok = r.complete && preFailed.length === 0 && postOk && agentLayer?.status === 'pass' && smokeOk && errors.length === 0
    for (const l of layers) if (l.status === 'fail' && !errors.some((e) => e.startsWith(`layer:${l.name}`))) errors.push(`layer:${l.name}:fail`)
  } catch (e) {
    errors.push(`error:${redact(e?.message ?? e)}`)
    r.complete = false
    r.ok = false
  } finally {
    try { fs.rmSync(temp.root, { recursive: true, force: true }) } catch {}
  }

  r.finishedAt = now()
  // 全程唯一一次写回执：wx 独占、0600；中途崩溃不留任何 ok:true 文件。
  fs.writeFileSync(out, `${JSON.stringify(r, null, 2)}\n`, { flag: 'wx', mode: 0o600 })
  return { ok: r.ok, exitCode: r.ok ? 0 : 1, receipt: r, path: out }
}

/** --check：只读复查回执结论/各层状态/policy 一致性，并在当前仓库实时核对 HEAD/tree/干净度/target ref/FF 祖先。 */
export async function checkCandidate(receiptPath, deps = {}) {
  const ex = deps.executor ?? spawnCmd
  const baseEnv = deps.baseEnv ?? process.env
  const out = path.resolve(String(receiptPath ?? ''))
  let r
  try { r = JSON.parse(fs.readFileSync(out, 'utf8')) } catch { return { ok: false, errors: ['回执不存在或不是有效 JSON'], checks: {} } }
  const checks = {}
  checks.verdict = r?.version === 1 && r.complete === true && r.ok === true && r.finishedAt != null
    && Array.isArray(r.errors) && r.errors.length === 0
  if (!checks.verdict) return { ok: false, errors: ['回执不是完整成功结果'], checks }
  const agent = Array.isArray(r.layers) ? r.layers.find((l) => l.name === 'agent:verify') : null
  const smoke = Array.isArray(r.layers) ? r.layers.find((l) => l.name === 'verify:smoke') : null
  checks.agent = agent?.status === 'pass' && agent.exitCode === 0 && agent.metaGitHead === r.candidate?.sha
    && agent.metaGitTree === r.candidate?.tree && agent.nxVerifyScopeCount > 0
  checks.smoke = (smoke?.status === 'pass' && smoke.exitCode === 0)
    || (smoke?.status === 'skip' && smoke.skipReason === 'pure-docs-only' && Array.isArray(r.candidate?.changedFiles) && !requiresBrowserSmoke(r.candidate.changedFiles))
  checks.isolation = r.isolation?.verified === true

  try {
    const repo = await resolveRepo(ex, r.repo, baseEnv)
    checks.repo = fs.realpathSync(repo.root) === fs.realpathSync(r.repo)
    const s = await snapshot(ex, repo.root, r.targetRef, baseEnv)
    checks.headAndTree = s.sha === r.candidate?.sha && s.tree === r.candidate?.tree
    checks.clean = s.clean === true
    checks.targetAtBase = s.targetSha !== null && s.targetSha === r.baseSha
    checks.ancestor = (await git(ex, repo.root, ['merge-base', '--is-ancestor', r.baseSha, r.candidate?.sha ?? ''], baseEnv)).code === 0
    const d = await git(ex, repo.root, ['diff', '--no-renames', '--name-only', '-z', r.baseSha, r.candidate?.sha ?? '', '--'], baseEnv)
    checks.diffFiles = d.code === 0 && JSON.stringify([...(r.candidate?.changedFiles ?? [])].sort()) === JSON.stringify(d.stdout.split('\0').filter(Boolean).sort())
  } catch (e) {
    return { ok: false, errors: [String(e.message ?? e)], checks }
  }
  const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([name]) => name)
  return { ok: failed.length === 0, errors: failed, checks, runId: r.runId }
}

const USAGE = `用法：
  node tools/verification/candidate.mjs --target <本地目标ref> --base <完整SHA> --out <绝对路径.json>
  node tools/verification/candidate.mjs --check <receipt.json>
`

function parseFlags(argv) {
  const f = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '-h' || a === '--help') { f.help = true; continue }
    if (!a.startsWith('--')) return null
    const eq = a.indexOf('=')
    const k = eq === -1 ? a.slice(2) : a.slice(2, eq)
    if (!['target', 'base', 'out', 'check'].includes(k) || k in f) return null
    const v = eq !== -1 ? a.slice(eq + 1) : argv[++i]
    if (v === undefined || (eq === -1 && v.startsWith('--'))) return null
    f[k] = v
  }
  return f
}

export async function main(argv = process.argv.slice(2)) {
  const f = parseFlags(argv)
  if (!f) { process.stderr.write(USAGE); return 2 }
  if (f.help) { process.stdout.write(USAGE); return 0 }
  if (f.check) {
    if (f.target || f.base || f.out) { process.stderr.write('--check 不可与运行参数混用\n'); return 2 }
    const res = await checkCandidate(f.check)
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`)
    return res.ok ? 0 : 1
  }
  if (!f.target || !f.base || !f.out) { process.stderr.write(USAGE); return 2 }
  const ac = new AbortController()
  const stop = () => ac.abort()
  process.on('SIGINT', stop); process.on('SIGTERM', stop)
  try {
    const res = await runCandidate({ target: f.target, base: f.base, out: f.out }, { signal: ac.signal })
    process.stdout.write(`ok=${res.ok} runId=${res.receipt.runId} candidate=${res.receipt.candidate?.sha} out=${res.path}\n`)
    if (res.ok) process.stdout.write(`放行前复查：node tools/verification/candidate.mjs --check ${res.path}\n`)
    return res.exitCode
  } catch (e) {
    process.stderr.write(`${e?.message ?? e}\n`)
    return e?.exitCode ?? 1
  } finally {
    process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop)
  }
}

if (process.argv[1]) {
  let direct = false
  try { direct = import.meta.url === pathToFileURL(fs.realpathSync(path.resolve(process.argv[1]))).href } catch {}
  if (direct) main().then((c) => { process.exitCode = c }, (e) => { process.stderr.write(`${e}\n`); process.exitCode = 1 })
}
