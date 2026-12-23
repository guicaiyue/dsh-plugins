// 文本引用搜索：优先用 ripgrep（快），没有 rg 时退回 Node 扫同一份文件清单（结果口径一致）。
//
// 「引用」与「import」是两件事：
//   - import：能解析成仓库内文件的静态/动态 import / require 边（见 imports.mjs）。
//   - reference：文件正文里出现该文件的仓库相对路径或文件名（rg 口径），
//     比如测试里 path.join(HERE, '..', '<文件名>') 读源码——没有 import 边，但改了确实会受影响。
//
// 匹配强度分三档（matchedOn），避免「同名文件」噪声：
//   path     —— 正文含仓库相对路径（最硬，跨项目也认）
//   relative —— 正文含能解析到它的相对路径（如 '../lib/paths.js'、'./paths.js'）
//   basename —— 只提到文件名：只在**同一 Nx 项目**内采信，跨项目丢弃（计入 droppedBasenameMentions）
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { ROOT } from './repo.mjs'
import { findProjectForPath } from './projects.mjs'

const RG_GLOB = '*.{js,mjs,cjs,jsx,ts,tsx}'
const RG_ROOTS = ['packages', 'apps', 'modules', 'libs', 'tools']

let cachedRgPath

export function rgPath() {
  if (cachedRgPath !== undefined) return cachedRgPath
  const probe = spawnSync('rg', ['--version'], { encoding: 'utf8' })
  cachedRgPath = probe.status === 0 ? 'rg' : null
  return cachedRgPath
}

function runRg(args) {
  const result = spawnSync('rg', args, {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  if (result.error) return null
  // rg：0 = 有命中，1 = 无命中，2 = 出错
  if (result.status === 2) return null
  return result.stdout.split(/\r?\n/).filter((line) => line.length > 0)
}

function readFileText(relativePath) {
  try {
    return readFileSync(path.join(ROOT, relativePath), 'utf8')
  } catch {
    return null
  }
}

function classifyMention(content, targetPath, file) {
  if (content.includes(targetPath)) return 'path'
  const relative = path.posix.relative(path.posix.dirname(file), targetPath)
  const variants = [relative, `./${relative}`, `/${relative}`]
  for (const variant of variants) {
    if (variant.length > 0 && content.includes(variant)) return 'relative'
  }
  return 'basename'
}

/**
 * 找「正文里提到该文件」的仓库源码文件。
 * @param {{ files: string[], fileSet: Set<string> }} graph
 * @param {string} relativePath 目标文件（仓库根相对 posix）
 * @returns {{ references: { file: string, matchedOn: 'path'|'relative'|'basename' }[], droppedBasenameMentions: string[] }}
 */
export function findTextReferences(graph, relativePath) {
  const basename = path.posix.basename(relativePath)
  const candidates = new Set()
  const rg = rgPath()

  if (rg) {
    const hits = runRg([
      '--files-with-matches',
      '--no-messages',
      '--color',
      'never',
      '-F',
      '-e',
      relativePath,
      '-e',
      basename,
      '-g',
      RG_GLOB,
      ...RG_ROOTS,
    ])
    if (hits !== null) {
      for (const hit of hits) {
        const normalized = hit.split(path.sep).join('/')
        if (graph.fileSet.has(normalized)) candidates.add(normalized)
      }
    }
  }

  if (rg === null) {
    // 没有 rg：退回 Node 扫同一份源码清单
    for (const file of graph.files) {
      if (file === relativePath) continue
      const content = readFileText(file)
      if (content !== null && (content.includes(relativePath) || content.includes(basename))) {
        candidates.add(file)
      }
    }
  }

  candidates.delete(relativePath)
  const targetProject = findProjectForPath(relativePath)
  const references = []
  const dropped = []
  for (const file of [...candidates].sort()) {
    const content = readFileText(file)
    if (content === null) continue
    const matchedOn = classifyMention(content, relativePath, file)
    if (matchedOn === 'basename') {
      const fileProject = findProjectForPath(file)
      const sameProject = targetProject && fileProject && targetProject.name === fileProject.name
      if (!sameProject) {
        dropped.push(file)
        continue
      }
    }
    references.push({ file, matchedOn })
  }
  return { references, droppedBasenameMentions: dropped }
}

/** md 里提到该文件的（文档发现用） */
export function findMentioningMarkdown(relativePath, markdownFiles) {
  const basename = path.posix.basename(relativePath)
  const hits = []
  for (const file of markdownFiles) {
    const content = readFileText(file)
    if (content === null) continue
    if (content.includes(relativePath) || content.includes(basename)) hits.push(file)
  }
  return hits
}
