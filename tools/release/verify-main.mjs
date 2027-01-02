// release 的唯一复用来源：同仓 verify.yml 在 main push 上的完整成功运行。
// 只读取 Actions 元数据，不下载、不执行其他任务中的代码或产物。
import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

const workflow = '.github/workflows/verify.yml'
const fullStep = 'Agent verify (merge group / main / manual)'

export async function mainVerification({ repo, sha, api, pause = delay, attempts = 25 }) {
  if (!/^[a-f0-9]{40}$/.test(sha) || !/^[\w.-]+\/[\w.-]+$/.test(repo)) return false
  const base = `repos/${repo}/actions`
  const query = `${base}/workflows/verify.yml/runs?event=push&branch=main&head_sha=${sha}&per_page=10`
  for (let n = 0; n < attempts; n++) {
    let runs
    try { runs = api(query).workflow_runs } catch { return false }
    if (!Array.isArray(runs)) return false
    const run = runs.find(r => r.event === 'push' && r.head_branch === 'main' && r.head_sha === sha &&
      r.path === workflow && r.repository?.full_name === repo && r.head_repository?.full_name === repo)
    if (!Number.isSafeInteger(run?.id)) return false
    if (run.status === 'completed') {
      if (['failure', 'timed_out', 'action_required'].includes(run.conclusion)) {
        throw new Error(`同提交 main 验证未通过：${run.id} (${run.conclusion})，拒绝发布`)
      }
      if (run.conclusion !== 'success' || !Number.isSafeInteger(run.run_attempt)) return false
      let jobs
      try { jobs = api(`${base}/runs/${run.id}/attempts/${run.run_attempt}/jobs`).jobs } catch { return false }
      const job = Array.isArray(jobs) && jobs.find(j => j.name === 'verify candidate' && j.run_id === run.id &&
        j.head_sha === sha && j.status === 'completed' && j.conclusion === 'success')
      if (!Array.isArray(job?.steps) || !job.steps.some(s => s.name === fullStep && s.conclusion === 'success')) return false
      console.log(`复用 main 全量验证：${sha}，run=${run.id}，attempt=${run.run_attempt}`)
      return true
    }
    if (n + 1 < attempts) await pause(10_000)
  }
  return false
}

if (import.meta.main) {
  const { GITHUB_REPOSITORY: repo, GITHUB_SHA: sha, GITHUB_EVENT_NAME, GITHUB_REF, GITHUB_OUTPUT } = process.env
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  const reuse = GITHUB_EVENT_NAME === 'push' && GITHUB_REF?.startsWith('refs/tags/dsh-harness-v') && head === sha &&
    await mainVerification({ repo, sha, api: route => JSON.parse(execFileSync('gh', ['api', route], {
      encoding: 'utf8', stdio: 'pipe', timeout: 10_000,
    })) })
  if (!reuse) console.log('无可复用的 main 全量验证，发布任务自行验证')
  appendFileSync(GITHUB_OUTPUT, `reuse=${Boolean(reuse)}\n`)
}
