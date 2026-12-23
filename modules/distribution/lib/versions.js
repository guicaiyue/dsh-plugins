/** Minimal SemVer parsing and comparison for GitHub Release versions. */

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/

/**
 * @param {string} value
 * @returns {{ major: number, minor: number, patch: number, prerelease: string[], raw: string } | null}
 */
export function parseVersion(value) {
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

/** @param {string} value */
export function isPrerelease(value) {
  return (parseVersion(value)?.prerelease.length ?? 0) > 0
}

/**
 * @param {{ prerelease: string[] }} left
 * @param {{ prerelease: string[] }} right
 */
function comparePrerelease(left, right) {
  if (left.prerelease.length === 0 && right.prerelease.length === 0) return 0
  if (left.prerelease.length === 0) return 1
  if (right.prerelease.length === 0) return -1
  const length = Math.max(left.prerelease.length, right.prerelease.length)
  for (let index = 0; index < length; index += 1) {
    const a = left.prerelease[index]
    const b = right.prerelease[index]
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

/**
 * @param {string} left
 * @param {string} right
 * @returns {-1 | 0 | 1}
 */
export function compareVersions(left, right) {
  const a = parseVersion(left)
  const b = parseVersion(right)
  if (a === null || b === null) throw new Error(`invalid version: ${a === null ? left : right}`)
  if (a.major !== b.major) return a.major < b.major ? -1 : 1
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1
  return comparePrerelease(a, b)
}

/**
 * @param {string} target
 * @param {string} current
 */
export function isNewerVersion(target, current) {
  try {
    return compareVersions(target, current) > 0
  } catch {
    return false
  }
}
