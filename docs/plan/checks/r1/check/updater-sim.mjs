// 对照 release.yml 的资产形状，模拟 distribution 更新器解析（不联网）。
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const WT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..')
const { latestFromRelease, collectLatestReleases } = await import(
  pathToFileURL(path.join(WT, 'modules/distribution/src/shared/releases.ts')).href
)
const { normalizeConfig, SELF_ENTRY } = await import(
  pathToFileURL(path.join(WT, 'modules/distribution/src/host/config.ts')).href
)

const repo = 'guicaiyue/dsh-plugins'
const base = `https://github.com/${repo}/releases/download/dsh-harness-v0.1.0/`
const release = {
  tag_name: 'dsh-harness-v0.1.0',
  draft: false,
  prerelease: false,
  html_url: 'https://github.com/guicaiyue/dsh-plugins/releases/tag/dsh-harness-v0.1.0',
  assets: [
    { name: 'dsh-harness-0.1.0.tgz', browser_download_url: `${base}dsh-harness-0.1.0.tgz`, size: 3020022 },
    { name: 'dsh-harness.tgz', browser_download_url: `${base}dsh-harness.tgz`, size: 3020022 },
    { name: 'SHA256SUMS.txt', browser_download_url: `${base}SHA256SUMS.txt`, size: 200 },
  ],
}
const cfg = normalizeConfig(undefined)
const candidate = latestFromRelease(release, SELF_ENTRY, { repo })
const all = collectLatestReleases([release], cfg.managed, { repo })
const problems = []
if (candidate?.version !== '0.1.0') problems.push(`version=${candidate?.version}`)
if (candidate?.assetName !== 'dsh-harness-0.1.0.tgz') problems.push(`assetName=${candidate?.assetName}`)
if (candidate?.versionedTag !== true) problems.push(`versionedTag=${candidate?.versionedTag}`)
if (candidate?.assetUrl !== `${base}dsh-harness-0.1.0.tgz`) problems.push(`assetUrl=${candidate?.assetUrl}`)
if (JSON.stringify(cfg.managed) !== JSON.stringify([SELF_ENTRY])) problems.push(`managed=${JSON.stringify(cfg.managed)}`)
if (cfg.repo !== repo) problems.push(`repo=${cfg.repo}`)
if (all.get('dsh-harness')?.version !== '0.1.0') problems.push(`collect=${all.get('dsh-harness')?.version}`)
console.log(
  `release 形状 → version=${candidate?.version} asset=${candidate?.assetName} versionedTag=${candidate?.versionedTag}\n` +
    `config → repo=${cfg.repo} managed=${JSON.stringify(cfg.managed)}`,
)
if (problems.length > 0) {
  console.error(`FAIL: ${problems.join('; ')}`)
  process.exit(1)
}
console.log('PASS: release.yml 的标签/资产名与 distribution 更新器解析一致（installedVersion 由 pluginManager bundle 行给出，隔离 DSH 实测 0.1.0）')
