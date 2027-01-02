import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'
import { mainVerification } from '../../release/verify-main.mjs'

const root = path.resolve(import.meta.dirname, '../../..')
const workflow = name => parse(fs.readFileSync(path.join(root, `.github/workflows/${name}.yml`), 'utf8'))
const repo = 'example/fixture'
const sha = 'a'.repeat(40)
const fullStep = 'Agent verify (merge group / main / manual)'
const run = { id: 48, run_attempt: 2, head_sha: sha, head_branch: 'main', event: 'push', status: 'completed',
  conclusion: 'success', path: '.github/workflows/verify.yml', repository: { full_name: repo }, head_repository: { full_name: repo } }
const job = { name: 'verify candidate', run_id: 48, head_sha: sha, status: 'completed', conclusion: 'success',
  steps: [{ name: fullStep, conclusion: 'success' }] }
const query = (override = {}, jobOverride = {}) => mainVerification({ repo, sha, attempts: 1, api: route => {
  if (route.includes('/workflows/verify.yml/runs?')) return { workflow_runs: [{ ...run, ...override }] }
  if (route !== `repos/${repo}/actions/runs/48/attempts/2/jobs`) throw new Error('非预期请求')
  return { jobs: [{ ...job, ...jobOverride }] }
} })

test('只复用本仓 main 同 SHA 的 push 且全量步骤完成，排除 PR、手动重跑来源和跳过步骤', async () => {
  assert.equal(await query(), true)
  for (const mismatch of [{ head_sha: 'b'.repeat(40) }, { head_branch: 'next' }, { event: 'pull_request' },
    { event: 'workflow_dispatch' }, { repository: { full_name: 'elsewhere/x' } }, { head_repository: null },
    { path: '.github/workflows/other.yml' }, { conclusion: 'cancelled' }, { status: 'in_progress' }]) {
    assert.equal(await query(mismatch), false)
  }
  for (const mismatch of [{ run_id: 12 }, { head_sha: 'other' }, { conclusion: 'skipped' }, { steps: [] },
    { steps: [{ name: fullStep, conclusion: 'skipped' }] }]) assert.equal(await query({}, mismatch), false)
})

test('同提交主线失败阻止发布；无记录、接口故障或等待超时则自行全量验证', async () => {
  await assert.rejects(query({ conclusion: 'failure' }), /拒绝发布/)
  const probes = [() => ({ workflow_runs: [] }), () => { throw new Error('unavailable') }]
  for (const api of probes) assert.equal(await mainVerification({ repo, sha, api }), false)
  let waits = 0
  const api = route => route.endsWith('/jobs') ? { jobs: [job] } : { workflow_runs: [waits ? run : { ...run, status: 'queued' }] }
  assert.equal(await mainVerification({ repo, sha, api, pause: async () => waits++ }), true)
  assert.equal(waits, 1)
})

test('发布必须独立验收实包，复用检查和全量兜底均排在创建 Release 之前', () => {
  const verify = workflow('verify').jobs.verify
  assert.equal(verify.name, job.name)
  assert.match(verify.steps.find(s => s.name === fullStep).run, /agent:verify --all-projects --base=/)
  const release = workflow('release')
  assert.equal(release.permissions.actions, 'read')
  const steps = release.jobs.release.steps
  const check = steps.find(s => s.id === 'main-verification')
  const fallback = steps.find(s => s.name === 'Verify')
  const publish = steps.findIndex(s => s.name === 'Create versioned GitHub Release')
  assert.equal(check.if, "github.event_name == 'push'")
  assert.equal(fallback.if, "steps.main-verification.outputs.reuse != 'true'")
  assert.match(fallback.run, /agent:verify --all-projects/)
  assert.ok(steps.indexOf(check) < steps.indexOf(fallback) && steps.indexOf(fallback) < publish)
  for (const name of ['Pack', 'Probe npm layout', 'Smoke test the exact release tarball', 'Verify Horon assets are packed']) {
    const step = steps.find(s => s.name === name)
    assert.ok(step && !step.if && steps.indexOf(step) < publish)
  }
})

test('联调同步即使继承 NX_DAEMON=true 也以非守护方式构建，不碰共享容器', () => {
  // Node 安装目录有时自带 pnpm；在子进程中替换 spawnSync，不依赖 PATH 抢占顺序。
  const stub = `import cp from 'node:child_process'; import { syncBuiltinESMExports } from 'node:module';
    cp.spawnSync = (cmd, args, opts) => {
      console.log(cmd, 'daemon='+opts.env.NX_DAEMON, 'args='+args.join(' ')); return {status:17}
    }; syncBuiltinESMExports()`
  const result = spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(stub), 'tools/dev/sync-3080.mjs', '--build-only'], {
    cwd: root, encoding: 'utf8', env: { NX_DAEMON: 'true' },
  })
  assert.equal(result.status, 1)
  assert.match(result.stdout, /pnpm daemon=false args=-s nx run dsh-harness:build/)
  assert.match(result.stderr, /exit=17/)
})
