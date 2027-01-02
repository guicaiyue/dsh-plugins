import { setTimeout as delay } from 'node:timers/promises'

export const REPO = 'guicaiyue/dsh-plugins'

// Do not accidentally monitor the most recent release of a different commit/tag.
export async function waitForRelease(job, gh, update, { pause = delay, timeout = 35 * 60_000 } = {}) {
  const deadline = Date.now() + timeout
  let lastError = ''
  while (Date.now() < deadline) {
    let runs
    try {
      runs = JSON.parse(gh('run', 'list', '--repo', REPO, '--workflow', 'release.yml', '--event', 'push',
        '--commit', job.commit, '--json', 'headSha,headBranch,status,conclusion,databaseId,url'))
      lastError = ''
    } catch (error) { lastError = error.message }
    const run = runs?.find(r => r.headSha === job.commit && r.headBranch === job.tag)
    if (run && job.runId !== run.databaseId) update({ runId: run.databaseId, runUrl: run.url })
    if (run?.status === 'completed') {
      if (run.conclusion !== 'success') throw new Error(`Release CI ${run.conclusion}：${run.url}`)
      const release = JSON.parse(gh('release', 'view', job.tag, '--repo', REPO, '--json', 'isDraft,tagName,assets,url'))
      if (release.isDraft || release.tagName !== job.tag) throw new Error('Release 未正式发布或标签不符')
      for (const name of [`dsh-harness-${job.version}.tgz`, 'dsh-harness.tgz', 'SHA256SUMS.txt']) {
        const asset = release.assets.find(a => a.name === name)
        if (!asset || !(asset.size > 0)) throw new Error(`缺少有效发布资产：${name}`)
        if (name.endsWith('.tgz') && asset.digest && asset.digest !== `sha256:${job.sha256}`) {
          throw new Error(`${name} 与本地安装包摘要不符`)
        }
      }
      return release.url
    }
    await pause(10_000)
  }
  throw new Error(`等待 ${job.tag} 超时，未确认正式发布。${lastError}`)
}
