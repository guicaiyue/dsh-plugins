/**
 * 最小 SemVer 解析与比较（搬自旧包 `packages/dsh-plugin-updater/lib/versions.js`）。
 *
 * 只处理 GitHub Release 版本标签会出现的形态：`x.y.z`、可选的 `v` 前缀、
 * `-prerelease` 后缀与 `+build` 元数据。解析失败返回 `null`，比较函数对非法输入抛错。
 */

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/

export interface ParsedVersion {
  readonly major: number
  readonly minor: number
  readonly patch: number
  readonly prerelease: readonly string[]
  readonly raw: string
}

export function parseVersion(value: unknown): ParsedVersion | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  const match = SEMVER.exec(text)
  if (match === null) return null
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] === undefined ? [] : match[4].split('.'),
    raw: text,
  }
}

export function isPrerelease(value: unknown): boolean {
  return (parseVersion(value)?.prerelease.length ?? 0) > 0
}

function comparePrerelease(
  left: readonly string[],
  right: readonly string[],
): -1 | 0 | 1 {
  if (left.length === 0 && right.length === 0) return 0
  if (left.length === 0) return 1
  if (right.length === 0) return -1
  const length = Math.max(left.length, right.length)
  for (let index = 0; index < length; index += 1) {
    const a = left[index]
    const b = right[index]
    if (a === undefined) return -1
    if (b === undefined) return 1
    if (a === b) continue
    const aNumeric = /^\d+$/.test(a)
    const bNumeric = /^\d+$/.test(b)
    if (aNumeric && bNumeric) {
      const delta = Number(a) - Number(b)
      if (delta !== 0) return delta < 0 ? -1 : 1
      continue
    }
    if (aNumeric) return -1
    if (bNumeric) return 1
    return a < b ? -1 : 1
  }
  return 0
}

export function compareVersions(left: string, right: string): -1 | 0 | 1 {
  const a = parseVersion(left)
  const b = parseVersion(right)
  if (a === null || b === null) throw new Error(`invalid version: ${a === null ? left : right}`)
  if (a.major !== b.major) return a.major < b.major ? -1 : 1
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1
  return comparePrerelease(a.prerelease, b.prerelease)
}

export function isNewerVersion(target: string, current: string): boolean {
  try {
    return compareVersions(target, current) > 0
  } catch {
    return false
  }
}
