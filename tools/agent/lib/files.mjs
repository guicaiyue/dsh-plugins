// 源码文件清单：import 图、引用搜索、文档发现都从这里取同一份文件列表，避免各命令口径不一致。
import { readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { ROOT, toPosix } from './repo.mjs'

export const SOURCE_EXTENSIONS = ['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx']

// 遍历起点：仓库里可能放业务代码的顶层目录（与 contract-guard 的 scan.roots 对齐，外加 tools）
export const SCAN_ROOTS = ['packages', 'apps', 'modules', 'libs', 'tools']

// 目录名即跳过：依赖、构建产物、缓存、原生工程、skills（只有 md）
const SKIP_DIR_NAMES = new Set([
  'node_modules',
  'dist',
  'coverage',
  '.git',
  '.nx',
  '.open-design',
  '.market',
  '.verify',
  '.tmp',
  'build',
  '.output',
  'android',
  'ios',
  '.dsh',
])

// 路径前缀即跳过：构建产物目录（与 eslint 的 ignores 保持一致）
const SKIP_PREFIXES = [
  'packages/dsh-harness/lib',
  'packages/dsh-harness/dist',
  'packages/dsh-mobile-plugin/lib/panel',
  'packages/dsh-mobile-plugin/native',
  'apps/mobile/android',
  'apps/mobile/ios',
  'apps/mobile/runtime',
  'tailcat-host',
  'design',
  'docs',
]

const MAX_FILE_BYTES = 1024 * 1024

function isSkipped(relativePath) {
  return SKIP_PREFIXES.some((prefix) => relativePath === prefix || relativePath.startsWith(`${prefix}/`))
}

function walk(dirRelative, out, options) {
  let entries
  try {
    entries = readdirSync(path.join(ROOT, dirRelative), { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    const childRelative = dirRelative ? `${dirRelative}/${entry.name}` : entry.name
    if (isSkipped(childRelative)) continue
    if (entry.isDirectory()) {
      if (SKIP_DIR_NAMES.has(entry.name)) continue
      walk(childRelative, out, options)
      continue
    }
    if (!entry.isFile()) continue
    if (!options.extensions.some((ext) => entry.name.endsWith(ext) && !entry.name.endsWith(`.d${ext}`))) continue
    out.push(childRelative)
  }
}

/**
 * 枚举仓库源码文件（仓库根相对 posix 路径，已排序）。
 * @param {{ roots?: string[], extensions?: string[] }} [options]
 */
export function listSourceFiles(options = {}) {
  const roots = options.roots ?? SCAN_ROOTS
  const extensions = options.extensions ?? SOURCE_EXTENSIONS
  const out = []
  for (const root of roots) {
    walk(root, out, { extensions })
  }
  out.sort()
  return out
}

export function isReadableTextFile(relativePath) {
  try {
    return statSync(path.join(ROOT, relativePath)).size <= MAX_FILE_BYTES
  } catch {
    return false
  }
}

/** 任意扩展名的文件枚举（文档发现用；不做源码扩展名过滤） */
export function listFiles(roots, predicate) {
  const out = []
  const visit = (dirRelative) => {
    let entries
    try {
      entries = readdirSync(path.join(ROOT, dirRelative), { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const childRelative = dirRelative ? `${dirRelative}/${entry.name}` : entry.name
      if (isSkipped(childRelative)) continue
      if (entry.isDirectory()) {
        if (SKIP_DIR_NAMES.has(entry.name)) continue
        visit(childRelative)
      } else if (entry.isFile() && predicate(childRelative)) {
        out.push(childRelative)
      }
    }
  }
  for (const root of roots) visit(toPosix(root))
  out.sort()
  return out
}
