// Horon project knowledge base host module: local repository knowledge under <projectDir>/.
// No network calls, no service dependency, no host-framework coupling.

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

export const PROJECT_INDEX_LIMIT = 300
export const PROJECT_LEAF_LIMIT = 1500
export const PROJECT_MAX_BATCH = 3
export const DEFAULT_PROJECT_DIR = 'docs/horon'

export function validateProjectDir(value: unknown): string {
  if (value === undefined || value === null) return DEFAULT_PROJECT_DIR
  if (typeof value !== 'string') throw new Error(`projectDir must be a relative path string: ${String(value)}`)
  let text = value.trim()
  if (!text) return DEFAULT_PROJECT_DIR
  text = text.replace(/\\/g, '/')
  while (text.startsWith('./')) text = text.slice(2)
  text = text.replace(/\/+/g, '/').replace(/\/+$/, '')
  if (
    !text ||
    text.startsWith('/') ||
    /^[A-Za-z]:/.test(text) ||
    path.isAbsolute(value) ||
    path.isAbsolute(text)
  ) {
    throw new Error(`projectDir must be a relative path inside the repository (no absolute path or ".."): ${value}`)
  }
  const parts = text.split('/')
  for (const part of parts) {
    if (!part || part === '.' || part === '..') {
      throw new Error(`projectDir must be a relative path inside the repository (no ".", empty segments or ".."): ${value}`)
    }
  }
  return text
}

function normalizeDir(p: string): string {
  let r = path.resolve(p)
  const root = path.parse(r).root
  if (r.length > root.length) r = r.replace(/[\\/]+$/, '')
  if (process.platform === 'win32' && /^[a-z]:/.test(r)) r = r[0]!.toUpperCase() + r.slice(1)
  return r
}

export function countChars(text: unknown): number {
  return [...String(text).replace(/\r\n/g, '\n')].length
}

function gitOut(args: string[], cwd: string): string | null {
  const r = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    timeout: 5000,
    windowsHide: true,
  })
  if (r.error || r.status === null || r.status !== 0) return null
  const out = (r.stdout || '').trim()
  return out || null
}

export interface ProjectWorkspace {
  readonly baseDir: string
  readonly repoRoot: string
  readonly mainRoot: string
  readonly docsRoot: string
  readonly projectDir: string
  readonly isGit: boolean
}

export function resolveWorkspace(cwd: string, projectDir: string = DEFAULT_PROJECT_DIR): ProjectWorkspace {
  if (typeof cwd !== 'string' || cwd.trim() === '') {
    throw new Error('resolveWorkspace requires cwd (session working directory)')
  }
  const dir = validateProjectDir(projectDir)
  const baseDir = path.resolve(cwd)
  const topLevel = gitOut(['rev-parse', '--show-toplevel'], baseDir)
  const isGit = topLevel !== null
  const repoRoot = normalizeDir(topLevel ?? baseDir)
  let mainRoot = repoRoot
  if (isGit) {
    const commonRaw =
      gitOut(['rev-parse', '--path-format=absolute', '--git-common-dir'], baseDir) ||
      gitOut(['rev-parse', '--git-common-dir'], baseDir)
    if (commonRaw) {
      mainRoot = normalizeDir(path.dirname(path.resolve(baseDir, commonRaw)))
    }
  }
  const docsRoot = path.join(repoRoot, ...dir.split('/'))
  return { baseDir, repoRoot, mainRoot, docsRoot, projectDir: dir, isGit }
}

export interface IndexRead {
  readonly exists: boolean
  readonly content: string
}

export function readIndexAt(workspace: ProjectWorkspace): IndexRead {
  const file = path.join(workspace.docsRoot, 'index.md')
  try {
    if (!fs.statSync(file).isFile()) return { exists: false, content: '' }
    const content = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
    return { exists: true, content }
  } catch {
    return { exists: false, content: '' }
  }
}

export function readWorkspaceIndex(cwd: string, projectDir: string = DEFAULT_PROJECT_DIR): { workspace: ProjectWorkspace; exists: boolean; content: string } {
  const workspace = resolveWorkspace(cwd, projectDir)
  const { exists, content } = readIndexAt(workspace)
  return { workspace, exists, content }
}

export function isSafeSegment(seg: unknown): boolean {
  return typeof seg === 'string' && Boolean(seg) && !seg.startsWith('.') && !/[\\/:]/.test(seg)
}

export function isSafeRelPath(rel: unknown): boolean {
  if (typeof rel !== 'string' || !rel || /[\\:]/.test(rel) || rel.startsWith('/')) return false
  const parts = rel.split('/')
  return parts.length >= 1 && parts.every((p) => p.length > 0 && !p.startsWith('.'))
}

export function isWithinDir(base: string, target: string): boolean {
  const rel = path.relative(path.resolve(base), path.resolve(target))
  return rel.length > 0 && !rel.startsWith('..') && !path.isAbsolute(rel)
}

function stripQuotes(s: string): string {
  const t = s.trim()
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1).trim()
  }
  return t
}

export function parseFrontmatterPaths(text: unknown): string[] {
  if (typeof text !== 'string') return []
  const norm = text.replace(/\r\n/g, '\n')
  if (!norm.startsWith('---\n')) return []
  const endIdx = norm.indexOf('\n---', 4)
  if (endIdx < 0) return []
  const fm = norm.slice(4, endIdx).split('\n')
  const paths: string[] = []
  for (let i = 0; i < fm.length; i++) {
    const line = fm[i]!
    const m = /^paths\s*:(.*)$/.exec(line)
    if (!m) continue
    const rest = (m[1] ?? '').trim()
    if (rest.startsWith('[') && rest.endsWith(']')) {
      const inner = rest.slice(1, -1)
      for (const part of inner.split(',')) {
        const val = stripQuotes(part)
        if (val) paths.push(val)
      }
      break
    }
    if (rest && !rest.startsWith('#')) {
      const val = stripQuotes(rest.replace(/\s+#.*$/, ''))
      if (val) paths.push(val)
      break
    }
    for (let j = i + 1; j < fm.length; j++) {
      const itemLine = fm[j]!
      if (!itemLine.trim() || itemLine.trim().startsWith('#')) continue
      const itemMatch = /^\s*-\s+(.+)$/.exec(itemLine)
      if (!itemMatch) break
      const val = stripQuotes((itemMatch[1] ?? '').replace(/\s+#.*$/, ''))
      if (val) paths.push(val)
    }
    break
  }
  return paths
}

export function normalizePattern(p: unknown): string {
  let s = String(p).replace(/\\/g, '/').trim()
  while (s.startsWith('./')) s = s.slice(2)
  s = s.replace(/^\/+/, '')
  s = s.replace(/\/+$/, '')
  s = s.replace(/\/\*\*$/, '').replace(/\/\*$/, '')
  s = s.replace(/\/+$/, '')
  return s
}

export interface LeafFile {
  readonly rel: string
  readonly abs: string
}

export function listLeafFiles(docsRoot: string): LeafFile[] {
  if (!fs.existsSync(docsRoot)) return []
  const out: LeafFile[] = []
  const walk = (cur: string, prefix: string): void => {
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (!e.name || e.name.startsWith('.')) continue
      const rel = prefix ? `${prefix}/${e.name}` : e.name
      const full = path.join(cur, e.name)
      if (e.isDirectory()) {
        walk(full, rel)
      } else if (e.isFile() && e.name.endsWith('.md') && e.name !== 'index.md') {
        out.push({ rel, abs: full })
      }
    }
  }
  walk(docsRoot, '')
  return out.sort((a, b) => a.rel.localeCompare(b.rel))
}

export function collectIndexFiles(docsRoot: string): LeafFile[] {
  if (!fs.existsSync(docsRoot)) return []
  const files: LeafFile[] = []
  const rootIdx = path.join(docsRoot, 'index.md')
  try {
    if (fs.statSync(rootIdx).isFile()) files.push({ rel: 'index.md', abs: rootIdx })
  } catch {
    // missing root index
  }
  let entries: fs.Dirent[] = []
  try {
    entries = fs.readdirSync(docsRoot, { withFileTypes: true })
  } catch {
    return files
  }
  const domains = entries
    .filter((e) => e.isDirectory() && e.name && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort()
  for (const d of domains) {
    const idx = path.join(docsRoot, d, 'index.md')
    try {
      if (fs.statSync(idx).isFile()) files.push({ rel: `${d}/index.md`, abs: idx })
    } catch {
      // missing domain index
    }
  }
  return files
}

export function initHint(projectDir: string): string {
  return `当前项目尚未初始化 ${projectDir}/index.md；可新建该文件，按「- 领域关键词：一句话」格式记录各领域入口（≤${PROJECT_INDEX_LIMIT} 字）。`
}

export function cleanGitPaths(rawPaths: readonly unknown[]): string[] {
  const out: string[] = []
  for (const raw of rawPaths) {
    if (typeof raw !== 'string') continue
    let p = raw.replace(/\\/g, '/').trim()
    while (p.startsWith('./')) p = p.slice(2)
    p = p.replace(/^\/+/, '')
    if (!p || p.startsWith('-') || p.includes(':')) continue
    if (p.split('/').some((seg) => !seg || seg === '.' || seg === '..')) continue
    if (!out.includes(p)) out.push(p)
  }
  return out
}

export function formatLeafOutput(ws: ProjectWorkspace, rel: string, content: string): string {
  const parts = [`=== ${rel} ===`, content.replace(/\r\n/g, '\n').trimEnd()]
  const paths = cleanGitPaths(parseFrontmatterPaths(content))
  if (ws.isGit && paths.length > 0) {
    const log = gitOut(['log', '-n', '5', '--no-color', '--oneline', '--', ...paths], ws.repoRoot)
    if (log) {
      parts.push('--- 最近提交（git log -n 5）---', log)
    }
  }
  return parts.join('\n')
}

export function usageText(): string {
  return [
    '用法: horon project <命令> [参数]',
    '  root                                      输出当前项目第一层索引（<projectDir>/index.md）',
    '  open <domain…>                            批量输出第二层领域索引（最多 3 个）',
    '  read <domain/leaf…>                       批量输出叶子及关联路径最近 5 条 git 记录（最多 3 个）',
    '  read --path <file>                        按叶子 paths 前缀直达匹配叶子（最长前缀优先）',
    '  miss --query <q> --walked <路径> --found <文件…>  本地记录未命中',
    '  check                                     检查索引与叶子字数（本地，不上报）',
  ].join('\n')
}

export function rejectQueryPath(raw: unknown): boolean {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (!text) return true
  if (
    path.isAbsolute(text) ||
    /^[A-Za-z]:/.test(text) ||
    text.startsWith('/') ||
    text.startsWith('\\')
  ) {
    return true
  }
  let s = text.replace(/\\/g, '/')
  while (s.startsWith('./')) s = s.slice(2)
  if (s.startsWith('/')) return true
  const parts = s.split('/')
  if (parts.some((part) => part === '..' || part === '.')) return true
  s = s.replace(/\/+/g, '/').replace(/\/+$/, '')
  if (!s || /^[A-Za-z]:/.test(s)) return true
  return false
}

export function normalizeQueryPath(raw: unknown): string {
  let s = String(raw).trim().replace(/\\/g, '/')
  while (s.startsWith('./')) s = s.slice(2)
  s = s.replace(/^\/+/, '').replace(/\/+$/, '')
  return s
}
