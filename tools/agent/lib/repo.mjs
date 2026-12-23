// 仓库路径工具：所有命令都以工作树根为基准，输出统一用 posix 相对路径。
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// tools/agent/lib/repo.mjs → 上三级就是仓库根（lib → agent → tools → root）
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')

export function toPosix(value) {
  return value.split(path.sep).join('/')
}

/** 绝对路径 → 仓库根相对 posix 路径（越界时返回带 .. 的路径，调用方自己判） */
export function relOf(absolutePath) {
  return toPosix(path.relative(ROOT, absolutePath))
}

/** 仓库根相对路径 → 绝对路径 */
export function absOf(relativePath) {
  return path.resolve(ROOT, relativePath)
}

/** child 是否等于 parent 或在 parent 之下（都传仓库根相对 posix 路径） */
export function isInside(parent, child) {
  if (parent === '') return true
  if (child === parent) return true
  return child.startsWith(`${parent}/`)
}

export function isTestPath(relativePath) {
  return /(?:^|\/)(?:test|tests|__tests__)\//.test(relativePath) || /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(relativePath)
}

export function dirnameOf(relativePath) {
  const dir = path.posix.dirname(relativePath)
  return dir === '.' ? '' : dir
}

export function basenameOf(relativePath) {
  return path.posix.basename(relativePath)
}

export function stripExtension(relativePath) {
  return relativePath.replace(/\.[cm]?[jt]sx?$/, '')
}
