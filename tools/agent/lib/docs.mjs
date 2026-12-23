// 文档与 skill 发现：改这个文件前该读的 README / AGENTS / docs / SKILL.md。
//
// 口径（都按路径，不做语义判断）：
//   1. 同项目的说明文档（README.md / AGENTS.md / SPEC.md / DESIGN.md / docs 下的 md）
//   2. 同项目的 skill：`skills/<名字>/SKILL.md` 与 `.dsh/skills/<名字>/SKILL.md`
//      —— `.dsh` 下只进 `skills`，其它子目录（用户自己的数据）不扫
//   3. 仓库 docs/ 与根 README/AGENTS 里提到这个文件路径的 md
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { ROOT } from './repo.mjs'
import { listFiles } from './files.mjs'
import { findMentioningMarkdown } from './search.mjs'

const DOC_NAMES = ['README.md', 'AGENTS.md', 'SPEC.md', 'DESIGN.md', 'CHANGELOG.md']

// 找 skill 时的目录跳过表：和 files.mjs 一样的基础排除，但**不跳 `.dsh`**（只进它的 skills 子目录）
const SKILL_WALK_SKIP = new Set([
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
])

/** 项目里的 skill 文件（skills/<名字>/SKILL.md、.dsh/skills/<名字>/SKILL.md） */
export function findSkillFiles(projectRoot) {
  const out = []
  const visit = (dirRelative) => {
    let entries
    try {
      entries = readdirSync(path.join(ROOT, dirRelative), { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const child = `${dirRelative}/${entry.name}`
      if (entry.isDirectory()) {
        if (SKILL_WALK_SKIP.has(entry.name)) continue
        if (entry.name === '.dsh') {
          // `.dsh` 里只认 skills（例：packages/dsh-context-domains/.dsh/skills/cdx-check/SKILL.md）
          if (existsSync(path.join(ROOT, `${child}/skills`))) visit(`${child}/skills`)
          continue
        }
        visit(child)
        continue
      }
      if (entry.isFile() && entry.name === 'SKILL.md') out.push(child)
    }
  }
  visit(projectRoot)
  out.sort()
  return out
}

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
    for (const file of findSkillFiles(project.root)) push(skills, file, 'project-skill')
    for (const file of listFiles([project.root], (candidate) => candidate.endsWith('.md'))) {
      if (file.endsWith('/SKILL.md')) continue
      if (file.includes('/docs/')) push(docs, file, 'project-doc')
    }
  }

  // 仓库级 skill（仓库根 `skills/<名字>/SKILL.md`，不隶属任何 Nx 项目，例如 skills/harness）
  for (const file of listFiles(['skills'], (candidate) => candidate.endsWith('/SKILL.md'))) {
    push(skills, file, 'repo-skill')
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
  return findSkillFiles(project.root).map((file) => ({ file, reason: 'project-skill' }))
}
