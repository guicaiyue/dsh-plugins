/**
 * 包内文件定位：用调用方的 `import.meta.url` 找包内资源（skill 文件、静态
 * 资源），不依赖 cwd、不假设目录结构。
 *
 * - `packageRootOf(moduleUrl)`：从模块文件所在目录向上走到最近的
 *   `package.json` 所在目录，就是包根。
 * - `resolvePackageFile(relativePath, { moduleUrl })`：把相对路径解析到包根
 *   之下；绝对路径、`..` 越界、空路径一律拒绝。
 *
 * 宿主模块的典型用法：`resolvePackageFile('skills/demo.md', { moduleUrl: import.meta.url })`。
 */
import { existsSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

function moduleFilePath(moduleUrl: string): string {
  if (typeof moduleUrl !== 'string' || moduleUrl.trim() === '') {
    throw new TypeError('kernel: moduleUrl must be a non-empty file: URL string')
  }
  let url: URL
  try {
    url = new URL(moduleUrl)
  } catch {
    throw new TypeError(`kernel: moduleUrl is not a valid URL: ${moduleUrl}`)
  }
  if (url.protocol !== 'file:') {
    throw new TypeError(`kernel: moduleUrl must be a file: URL, got ${url.protocol}`)
  }
  return fileURLToPath(url)
}

/**
 * 从给定模块的 `import.meta.url` 向上找最近的 `package.json`，返回包根目录。
 * 找不到时抛明确错误（不会退回 cwd）。
 */
export function packageRootOf(moduleUrl: string): string {
  let current = dirname(moduleFilePath(moduleUrl))
  for (;;) {
    if (existsSync(join(current, 'package.json'))) return current
    const parent = dirname(current)
    if (parent === current) {
      throw new Error(`kernel: no package.json found above ${moduleFilePath(moduleUrl)}`)
    }
    current = parent
  }
}

export interface PackageFileOptions {
  /** 调用方的 `import.meta.url`；缺省用内核自己的（即 `libs/kernel` 包根）。 */
  readonly moduleUrl?: string | undefined
}

/**
 * 把相对路径解析成包内文件的绝对路径。路径必须指向包根之内的文件
 * （`/` 绝对路径、`..` 越界、空串、NUL 都拒绝）。
 */
export function resolvePackageFile(relativePath: string, options: PackageFileOptions = {}): string {
  if (typeof relativePath !== 'string' || relativePath.trim() === '') {
    throw new TypeError('kernel: relativePath must be a non-empty string')
  }
  if (relativePath.includes('\0')) throw new TypeError('kernel: relativePath must not contain NUL')
  if (isAbsolute(relativePath)) {
    throw new TypeError(`kernel: relativePath must be relative to the package root, got ${relativePath}`)
  }
  const root = packageRootOf(options.moduleUrl ?? import.meta.url)
  const target = resolve(root, relativePath)
  const rel = relative(root, target)
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    throw new TypeError(`kernel: relativePath escapes the package root: ${relativePath}`)
  }
  return target
}
