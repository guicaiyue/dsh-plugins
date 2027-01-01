// profile 离线安装与 Release URL 身份保持的纯函数工具（供 ship:host 与单测使用）。
import path from 'node:path'

const OFFICIAL_REPO = 'guicaiyue/dsh-plugins'

/** 官方 GitHub Release 版本化 tarball URL（Updater 按这个 URL 识别 release 来源）。 */
export function releaseUrlForVersion(version, repo = OFFICIAL_REPO) {
  return `https://github.com/${repo}/releases/download/dsh-harness-v${version}/dsh-harness-${version}.tgz`
}

/**
 * 校验 Release URL：必须是 http(s) 且以 `.tgz` 结尾（Updater `classifySource` 据此判为 `release`，
 * `link:`/`file:` 会被判为 `local` 并拒绝自更新）；给了 expectedVersion 时 URL 里必须含该版本号。
 */
export function assertReleaseUrl(url, expectedVersion) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    throw new Error(`不是合法 URL：${url}`)
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Release URL 必须是 http(s)：${url}`)
  }
  if (!/\.(?:tgz|tar\.gz)$/i.test(parsed.pathname)) {
    throw new Error(`Release URL 必须以 .tgz 结尾（否则 Updater 不识别为 release）：${url}`)
  }
  if (expectedVersion !== undefined && !url.includes(expectedVersion)) {
    throw new Error(`Release URL 里不含目标版本 ${expectedVersion}：${url}`)
  }
  return true
}

/** 规范化 pnpm lock 的 YAML 标量（URL 一般无需引号；含特殊字符时用单引号兜底）。 */
function yamlScalar(value) {
  return /^[A-Za-z0-9._~:/+@-]+$/.test(value) ? value : `'${value.replaceAll("'", "''")}'`
}

/**
 * 把 pnpm 刚用本地 `file:` tarball 安装好的 profile manifest + lockfile 改写成 Release URL 依赖。
 *
 * 前提：`file:` 安装的 tarball 与 URL 对应的 Release tarball 字节内容一致（本地构建 / sha256 已核），
 * 因此 lockfile 里的 sha512 integrity 不变；本函数只改 importer 的 specifier/version、包与快照键名、
 * resolution.tarball。改完用 `pnpm install --offline --frozen-lockfile` 验证自洽。
 */
export function rewriteProfileSpecToUrl({ packageJsonText, lockfileText, pkgName, url }) {
  const pkg = JSON.parse(packageJsonText)
  if (!pkg.dependencies || !(pkgName in pkg.dependencies)) {
    throw new Error(`profile package.json 的 dependencies 里没有 ${pkgName}`)
  }
  const oldSpec = String(pkg.dependencies[pkgName])
  pkg.dependencies[pkgName] = url
  const nextPackageJson = `${JSON.stringify(pkg, null, 2)}\n`

  const lines = lockfileText.split('\n')
  // 1) importers 段里的 `${pkgName}:` 条目（缩进 6 空格，子行 8 空格）
  const importersStart = lines.findIndex((l) => l === 'importers:')
  const packagesStart = lines.findIndex((l) => l === 'packages:')
  if (importersStart === -1 || packagesStart === -1 || packagesStart < importersStart) {
    throw new Error('pnpm-lock.yaml 缺 importers/packages 段（pnpm lockfile 版本不受支持）')
  }
  const pkgLineRe = new RegExp(`^ {6}${pkgName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:$`)
  let importerIdx = -1
  let oldLockVersion = ''
  for (let i = importersStart + 1; i < packagesStart; i += 1) {
    if (!pkgLineRe.test(lines[i])) continue
    importerIdx = i
    const specMatch = /^ {8}specifier: (.+)$/.exec(lines[i + 1] ?? '')
    const verMatch = /^ {8}version: (.+)$/.exec(lines[i + 2] ?? '')
    if (!specMatch || !verMatch) {
      throw new Error(`lockfile 里 ${pkgName} 的 importer 结构不符合预期：${lines[i + 1]} / ${lines[i + 2]}`)
    }
    oldLockVersion = verMatch[1]
    lines[i + 1] = `        specifier: ${yamlScalar(url)}`
    lines[i + 2] = `        version: ${yamlScalar(url)}`
    break
  }
  if (importerIdx === -1) {
    throw new Error(`lockfile importers 里找不到 ${pkgName}`)
  }

  // 2) packages / snapshots 键名：`dsh-harness@file:../../...` → `dsh-harness@<url>`
  const oldLockRef = String(oldLockVersion) // 例如 file:../../releases/dsh-harness-0.1.6.tgz
  let nextText = lines.join('\n')
  const oldKeyPrefix = `  ${pkgName}@${oldLockRef}:`
  if (!nextText.includes(oldKeyPrefix)) {
    throw new Error(`lockfile packages/snapshots 找不到键 ${oldKeyPrefix.trim()}`)
  }
  nextText = nextText.split(oldKeyPrefix).join(`  ${pkgName}@${url}:`)

  // 3) resolution 里的 tarball: file:... → tarball: <url>（按空行定位刚换名的那个包块）
  const newKey = `  ${pkgName}@${url}:`
  const newKeyIdx = nextText.indexOf(newKey)
  if (newKeyIdx !== -1) {
    const blankEnd = nextText.indexOf('\n\n', newKeyIdx + newKey.length)
    const windowEnd = blankEnd === -1 ? nextText.length : blankEnd
    const headBlock = nextText.slice(newKeyIdx, windowEnd)
    const updatedHead = headBlock.replace(`tarball: ${oldLockRef}`, `tarball: ${url}`)
    nextText = nextText.slice(0, newKeyIdx) + updatedHead + nextText.slice(windowEnd)
  }

  // 自检：importer 三行必须是目标 URL
  const block = nextText.split('\n').slice(importerIdx, importerIdx + 3).join('\n')
  if (!block.includes(`specifier: ${url}`) || !block.includes(`version: ${url}`)) {
    throw new Error(`改写后 importer 自检失败：\n${block}`)
  }

  return { packageJsonText: nextPackageJson, lockfileText: nextText, oldSpec, oldLockRef }
}
