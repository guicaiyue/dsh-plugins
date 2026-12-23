/**
 * 安装来源归类（搬自旧包 `packages/dsh-plugin-updater/lib/updater.js` 的 `classifySource`）。
 *
 * 输入是 `pluginManager.listBundles` 给的一条 bundle 的 `source` 与 `availability`：
 * - 空 source + `availability === 'installation'` → 宿主内置；
 * - `link:` / `file:` → 本地路径（永不覆盖）；
 * - http(s) 且以 `.tgz` / `.tar.gz` 结尾 → Release tarball；
 * - 其它 http(s) → URL；
 * - git+ / github: 等 → git；
 * - 其余 → npm。
 */

import type { SourceKind } from './constants.ts'

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

export function classifySource(source: unknown, availability: unknown): SourceKind {
  if (typeof source !== 'string' || source.trim() === '') {
    return availability === 'installation' ? 'built-in' : 'unknown'
  }
  const value = source.trim()
  if (/^(?:link:|file:)/i.test(value)) return 'local'
  if (isHttpUrl(value)) {
    if (/\.(?:tgz|tar\.gz)(?:$|[?#])/i.test(value)) return 'release'
    return 'url'
  }
  if (/^(?:git\+|git:|github:|gitlab:|bitbucket:|git@)/i.test(value)) return 'git'
  return 'npm'
}
