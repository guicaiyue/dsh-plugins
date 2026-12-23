// 生成器共用的落盘助手：所有写盘都走 Nx 的 tree，`--dry-run` 才真的不落盘。
import path from 'node:path'

const json = (value) => `${JSON.stringify(value, null, 2)}\n`

/** 写一份 JSON（仓库统一 2 空格 + 末尾换行）。 */
export function writeJson(tree, filePath, value) {
  tree.write(filePath, json(value))
}

/** 读 tree 里的 JSON；不存在或读不懂返回 null（不抛，交给调用方给可读报错）。 */
export function readJson(tree, filePath) {
  const text = tree.read(filePath, 'utf-8')
  if (text === null || text === undefined) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** 统一报错格式：`add-module: ...`。 */
export function fail(generator, message, hints = []) {
  const lines = [`${generator}: ${message}`]
  for (const hint of hints) lines.push(`  - ${hint}`)
  throw new Error(lines.join('\n'))
}

/** 仓库相对路径断言（生成器只写仓库内的相对路径）。 */
export function assertInsideRepo(relPath, generator) {
  if (path.isAbsolute(relPath) || relPath.split(/[\\/]/).includes('..')) {
    fail(generator, `只能写仓库内的相对路径：${relPath}`)
  }
  return relPath
}
