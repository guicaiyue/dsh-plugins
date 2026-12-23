// 文档与 skill 发现：改这个文件前该读的 README / AGENTS / docs / SKILL.md。
//
// 口径（都按路径，不做语义判断）：
//   1. 同项目的说明文档（README.md / AGENTS.md / SPEC.md / DESIGN.md / docs 下的 md）
//   2. 同项目的 skill（skills/ 或 .dsh/skills/ 下的 SKILL.md）
//   3. 仓库 docs/ 与根 README/AGENTS 里提到这个文件路径的 md
import { existsSync } from 'node:fs'
import path from 'node:path'
import { ROOT } from './repo.mjs'
import { listFiles } from './files.mjs'
import { findMentioningMarkdown } from './search.mjs'

const DOC_NAMES = ['README.md', 'AGENTS.md', 'SPEC.md', 'DESIGN.md', 'CHANGELOG.md']

export function docsForFile(relativePath, project) {
  const docs = []
  const skills = []
  const seen = new Set()
  const push = (list, file, reason) => {
    if (seen.has(file)) return
    seen.add(file)
    list.push({ file, reason })
  }

  if (project) {
    for (const name of DOC_NAMES) {
      const candidate = `${project.root}/${name}`
      if (existsSync(path.join(ROOT, candidate))) push(docs, candidate, 'project-doc')
    }
    const projectMarkdown = listFiles([project.root], (file) => file.endsWith('.md'))
    for (const file of projectMarkdown) {
      if (file.endsWith('/SKILL.md')) push(skills, file, 'project-skill')
      else if (file.includes('/docs/')) push(docs, file, 'project-doc')
    }
  }

  // 仓库级文档里点到这个文件的（docs/ 与根 README/AGENTS）
  const repoMarkdown = [
    ...listFiles(['docs'], (file) => file.endsWith('.md')),
    ...['README.md', 'AGENTS.md'].filter((file) => existsSync(path.join(ROOT, file))),
  ]
  for (const file of findMentioningMarkdown(relativePath, repoMarkdown)) {
    push(docs, file, 'mentions-file')
  }

  return { docs, skills }
}

export function skillsForProject(project) {
  if (!project) return []
  return listFiles([project.root], (file) => file.endsWith('/SKILL.md')).map((file) => ({
    file,
    reason: 'project-skill',
  }))
}
