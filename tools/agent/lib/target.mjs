// 目标解析：用户给的路径（可能是相对 cwd、相对仓库根、绝对路径）→ 仓库根相对 posix 路径。
import { existsSync, statSync } from 'node:fs'
import path from 'node:path'
import { ROOT, toPosix } from './repo.mjs'

/**
 * @returns {{ ok: true, path: string, absolute: string, isDirectory: boolean } | { ok: false, message: string }}
 */
export function normalizeTargetPath(input) {
  if (!input || typeof input !== 'string') {
    return { ok: false, message: '缺少目标路径（用法：pnpm agent:context <路径>）' }
  }
  const candidates = path.isAbsolute(input)
    ? [input]
    : [path.resolve(process.cwd(), input), path.resolve(ROOT, input)]
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue
    const relative = toPosix(path.relative(ROOT, candidate))
    if (relative.startsWith('..')) {
      return { ok: false, message: `${input} 在仓库根之外（${ROOT}），agent 命令只处理仓库内路径` }
    }
    let stat
    try {
      stat = statSync(candidate)
    } catch {
      continue
    }
    return {
      ok: true,
      path: relative === '' ? '.' : relative,
      absolute: candidate,
      isDirectory: stat.isDirectory(),
    }
  }
  return { ok: false, message: `找不到 ${input}` }
}

export function normalizeTarget(input) {
  if (!input || typeof input !== 'string') {
    return { ok: false, message: '缺少目标（用法：pnpm agent:impact <路径或符号>）' }
  }
  // 先当路径试；不像路径或找不到就交给符号查询
  if (input.includes('/') || /\.\w+$/.test(input)) {
    const asPath = normalizeTargetPath(input)
    if (asPath.ok) return { ...asPath, kind: 'path' }
  }
  return { ok: true, path: null, absolute: null, isDirectory: false, kind: 'symbol', symbol: input }
}
