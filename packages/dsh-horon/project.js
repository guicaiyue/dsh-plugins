// Horon project knowledge base host module: local repository knowledge under <projectDir>/.
// No network calls, no service dependency, no host-framework coupling.

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

export const PROJECT_INDEX_LIMIT = 300
export const PROJECT_LEAF_LIMIT = 1500
export const PROJECT_MAX_BATCH = 3
export const DEFAULT_PROJECT_DIR = 'docs/horon'

export function validateProjectDir(value) {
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

function normalizeDir(p) {
  let r = path.resolve(p)
  const root = path.parse(r).root
  if (r.length > root.length) r = r.replace(/[\\/]+$/, '')
  if (process.platform === 'win32' && /^[a-z]:/.test(r)) r = r[0].toUpperCase() + r.slice(1)
  return r
}

export function countChars(text) {
  return [...String(text).replace(/\r\n/g, '\n')].length
}

function gitOut(args, cwd) {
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

export function resolveWorkspace(cwd, projectDir = DEFAULT_PROJECT_DIR) {
  if (typeof cwd !== 'string' || cwd.trim() === '') {
    throw new Error('resolveWorkspace requires cwd (session working directory)')
  }
  const dir = validateProjectDir(projectDir)
  const baseDir = path.resolve(cwd)
  const topLevel = gitOut(['rev-parse', '--show-toplevel'], baseDir)
  const isGit = topLevel !== null
  const repoRoot = normalizeDir(topLevel || baseDir)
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

function readIndexAt(workspace) {
  const file = path.join(workspace.docsRoot, 'index.md')
  try {
    if (!fs.statSync(file).isFile()) return { exists: false, content: '' }
    const content = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
    return { exists: true, content }
  } catch {
    return { exists: false, content: '' }
  }
}

export function readWorkspaceIndex(cwd, projectDir = DEFAULT_PROJECT_DIR) {
  const workspace = resolveWorkspace(cwd, projectDir)
  const { exists, content } = readIndexAt(workspace)
  return { workspace, exists, content }
}

export function isSafeSegment(seg) {
  return typeof seg === 'string' && Boolean(seg) && !seg.startsWith('.') && !/[\\/:]/.test(seg)
}

export function isSafeRelPath(rel) {
  if (typeof rel !== 'string' || !rel || /[\\:]/.test(rel) || rel.startsWith('/')) return false
  const parts = rel.split('/')
  return parts.length >= 1 && parts.every((p) => p.length > 0 && !p.startsWith('.'))
}

export function isWithinDir(base, target) {
  const rel = path.relative(path.resolve(base), path.resolve(target))
  return rel.length > 0 && !rel.startsWith('..') && !path.isAbsolute(rel)
}

function stripQuotes(s) {
  const t = s.trim()
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1).trim()
  }
  return t
}

export function parseFrontmatterPaths(text) {
  if (typeof text !== 'string') return []
  const norm = text.replace(/\r\n/g, '\n')
  if (!norm.startsWith('---\n')) return []
  const endIdx = norm.indexOf('\n---', 4)
  if (endIdx < 0) return []
  const fm = norm.slice(4, endIdx).split('\n')
  const paths = []
  for (let i = 0; i < fm.length; i++) {
    const line = fm[i]
    const m = /^paths\s*:(.*)$/.exec(line)
    if (!m) continue
    const rest = m[1].trim()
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
      const itemLine = fm[j]
      if (!itemLine.trim() || itemLine.trim().startsWith('#')) continue
      const itemMatch = /^\s*-\s+(.+)$/.exec(itemLine)
      if (!itemMatch) break
      const val = stripQuotes(itemMatch[1].replace(/\s+#.*$/, ''))
      if (val) paths.push(val)
    }
    break
  }
  return paths
}

export function normalizePattern(p) {
  let s = String(p).replace(/\\/g, '/').trim()
  while (s.startsWith('./')) s = s.slice(2)
  s = s.replace(/^\/+/, '')
  s = s.replace(/\/+$/, '')
  s = s.replace(/\/\*\*$/, '').replace(/\/\*$/, '')
  s = s.replace(/\/+$/, '')
  return s
}

function listLeafFiles(docsRoot) {
  if (!fs.existsSync(docsRoot)) return []
  const out = []
  const walk = (cur, prefix) => {
    let entries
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

function collectIndexFiles(docsRoot) {
  if (!fs.existsSync(docsRoot)) return []
  const files = []
  const rootIdx = path.join(docsRoot, 'index.md')
  try {
    if (fs.statSync(rootIdx).isFile()) files.push({ rel: 'index.md', abs: rootIdx })
  } catch {
    // missing root index
  }
  let entries = []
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

function initHint(projectDir) {
  return `当前项目尚未初始化 ${projectDir}/index.md；可新建该文件，按「- 领域关键词：一句话」格式记录各领域入口（≤${PROJECT_INDEX_LIMIT} 字）。`
}

function cleanGitPaths(rawPaths) {
  const out = []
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

function formatLeafOutput(ws, rel, content) {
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

function usageText() {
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

function rejectQueryPath(raw) {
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

function normalizeQueryPath(raw) {
  let s = String(raw).trim().replace(/\\/g, '/')
  while (s.startsWith('./')) s = s.slice(2)
  s = s.replace(/^\/+/, '').replace(/\/+$/, '')
  return s
}

export function runProject(argv, { cwd, projectDir, missLog } = {}) {
  const args = Array.isArray(argv) ? argv : []
  const cmd = args[0]
  if (!cmd) return { code: 2, out: '', err: `${usageText()}\n` }
  if (cmd === '-h' || cmd === '--help') return { code: 0, out: `${usageText()}\n`, err: '' }
  if (!['root', 'open', 'read', 'miss', 'check'].includes(cmd)) {
    return { code: 2, out: '', err: `未知命令：${cmd}\n${usageText()}\n` }
  }

  let ws
  try {
    ws = resolveWorkspace(cwd, projectDir)
  } catch (error) {
    return { code: 2, out: '', err: `错误：${error?.message ?? error}\n` }
  }

  try {
    if (cmd === 'root') {
      const { exists, content } = readIndexAt(ws)
      if (!exists) return { code: 0, out: `${initHint(ws.projectDir)}\n`, err: '' }
      const text = content.replace(/\r\n/g, '\n')
      return { code: 0, out: text.endsWith('\n') ? text : `${text}\n`, err: '' }
    }

    if (cmd === 'open') {
      const domains = args.slice(1).filter(Boolean)
      if (domains.length === 0) {
        return { code: 2, out: '', err: '请提供至少 1 个领域名，例如：horon project open auth\n' }
      }
      if (domains.length > PROJECT_MAX_BATCH) {
        return { code: 2, out: '', err: `每次最多打开 ${PROJECT_MAX_BATCH} 个领域，请缩小范围后重试。\n` }
      }
      const blocks = []
      for (const raw of domains) {
        const rawText = String(raw)
        if (
          path.isAbsolute(rawText) ||
          /^[A-Za-z]:/.test(rawText) ||
          rawText.startsWith('/') ||
          rawText.startsWith('\\')
        ) {
          blocks.push(`非法领域名：${raw}`)
          continue
        }
        const domain = rawText.replace(/\\/g, '/').replace(/\/+$/, '')
        if (!isSafeSegment(domain)) {
          blocks.push(`非法领域名：${raw}`)
          continue
        }
        const idxPath = path.join(ws.docsRoot, domain, 'index.md')
        let isFile = false
        try {
          isFile = fs.statSync(idxPath).isFile()
        } catch {
          isFile = false
        }
        if (!isFile) {
          blocks.push(`未找到领域索引：${domain}/index.md`)
          continue
        }
        let content = ''
        try {
          content = fs.readFileSync(idxPath, 'utf8').replace(/\r\n/g, '\n').trimEnd()
        } catch {
          blocks.push(`未找到领域索引：${domain}/index.md`)
          continue
        }
        blocks.push(`=== ${domain}/index.md ===\n${content}`)
      }
      return { code: 0, out: `${blocks.join('\n\n')}\n`, err: '' }
    }

    if (cmd === 'read') {
      const rest = args.slice(1)
      let pathRequested = false
      let targetPath = ''
      const leaves = []
      for (let i = 0; i < rest.length; i++) {
        const a = rest[i]
        if (a === '--path') {
          if (rest[i + 1] === undefined) {
            return { code: 2, out: '', err: '请为 --path 提供文件路径。\n' }
          }
          pathRequested = true
          targetPath = rest[++i]
        } else if (a.startsWith('--path=')) {
          pathRequested = true
          targetPath = a.slice('--path='.length)
        } else {
          leaves.push(a)
        }
      }

      if (pathRequested) {
        if (rejectQueryPath(targetPath)) {
          return {
            code: 2,
            out: '',
            err: `非法路径：${targetPath}（--path 只接受相对仓库根的路径，禁止绝对路径与 ..）\n`,
          }
        }
        const normFile = normalizeQueryPath(targetPath)
        const allLeaves = listLeafFiles(ws.docsRoot)
        const matches = []
        for (const leaf of allLeaves) {
          let content
          try {
            content = fs.readFileSync(leaf.abs, 'utf8')
          } catch {
            continue
          }
          const patterns = parseFrontmatterPaths(content).map(normalizePattern).filter(Boolean)
          let bestLen = -1
          for (const pat of patterns) {
            if (normFile === pat || normFile.startsWith(`${pat}/`)) {
              if (pat.length > bestLen) bestLen = pat.length
            }
          }
          if (bestLen >= 0) matches.push({ rel: leaf.rel, content, score: bestLen })
        }
        if (matches.length === 0) {
          return {
            code: 0,
            out: `未找到与路径「${normFile}」匹配的叶子；可先用 root / open 按领域查找，完成后用 miss 记录。\n`,
            err: '',
          }
        }
        matches.sort((a, b) => b.score - a.score || a.rel.localeCompare(b.rel))
        const selected = matches.slice(0, PROJECT_MAX_BATCH)
        return {
          code: 0,
          out: `${selected.map((m) => formatLeafOutput(ws, m.rel, m.content)).join('\n\n')}\n`,
          err: '',
        }
      }

      if (leaves.length === 0) {
        return {
          code: 2,
          out: '',
          err: '请提供至少 1 个叶子路径（如 domain/leaf）或使用 --path <文件>。\n',
        }
      }
      if (leaves.length > PROJECT_MAX_BATCH) {
        return {
          code: 2,
          out: '',
          err: `每次最多读取 ${PROJECT_MAX_BATCH} 个叶子，请缩小范围后重试。\n`,
        }
      }
      const blocks = []
      for (const raw of leaves) {
        const rawText = String(raw)
        const trimmed = rawText.trim()
        if (
          !trimmed ||
          path.isAbsolute(trimmed) ||
          /^[A-Za-z]:/.test(trimmed) ||
          trimmed.startsWith('/') ||
          trimmed.startsWith('\\')
        ) {
          blocks.push(`非法叶子路径：${rawText}`)
          continue
        }
        let rel = trimmed.replace(/\\/g, '/')
        while (rel.startsWith('./')) rel = rel.slice(2)
        const prefix = `${ws.projectDir}/`
        if (rel.startsWith(prefix)) rel = rel.slice(prefix.length)
        if (!rel.endsWith('.md')) rel += '.md'
        if (!isSafeRelPath(rel)) {
          blocks.push(`非法叶子路径：${rawText}`)
          continue
        }
        const abs = path.join(ws.docsRoot, ...rel.split('/'))
        if (!isWithinDir(ws.docsRoot, abs)) {
          blocks.push(`非法叶子路径：${rawText}`)
          continue
        }
        let isFile = false
        try {
          isFile = fs.statSync(abs).isFile()
        } catch {
          isFile = false
        }
        if (!isFile) {
          blocks.push(`未找到叶子：${rel}`)
          continue
        }
        let content = ''
        try {
          content = fs.readFileSync(abs, 'utf8')
        } catch {
          blocks.push(`未找到叶子：${rel}`)
          continue
        }
        blocks.push(formatLeafOutput(ws, rel, content))
      }
      return { code: 0, out: `${blocks.join('\n\n')}\n`, err: '' }
    }

    if (cmd === 'miss') {
      const rest = args.slice(1)
      let query = ''
      const walkedParts = []
      const foundParts = []
      let mode = ''
      for (let i = 0; i < rest.length; i++) {
        const a = rest[i]
        if (a === '--query') {
          mode = 'query'
        } else if (a.startsWith('--query=')) {
          query = a.slice('--query='.length)
          mode = ''
        } else if (a === '--walked') {
          mode = 'walked'
        } else if (a.startsWith('--walked=')) {
          walkedParts.push(a.slice('--walked='.length))
          mode = ''
        } else if (a === '--found') {
          mode = 'found'
        } else if (a.startsWith('--found=')) {
          foundParts.push(a.slice('--found='.length))
          mode = ''
        } else if (mode === 'query') {
          query = query ? `${query} ${a}` : a
        } else if (mode === 'walked') {
          walkedParts.push(a)
        } else if (mode === 'found') {
          foundParts.push(a)
        }
      }
      query = query.trim()
      if (!query) {
        return { code: 2, out: '', err: '请提供 --query <问题描述>。\n' }
      }
      const walked = walkedParts.join(' ').trim()
      const found = foundParts
        .flatMap((p) => p.split(','))
        .map((p) => p.trim())
        .filter(Boolean)
      if (typeof missLog === 'string' && missLog.trim()) {
        try {
          const file = path.resolve(missLog)
          fs.mkdirSync(path.dirname(file), { recursive: true })
          const record = {
            time: new Date().toISOString(),
            cwd: ws.baseDir,
            repoRoot: ws.repoRoot,
            mainRoot: ws.mainRoot,
            projectDir: ws.projectDir,
            query,
            walked,
            found,
          }
          fs.appendFileSync(file, `${JSON.stringify(record)}\n`, 'utf8')
        } catch {
          // local miss logging is best effort only
        }
      }
      return { code: 0, out: `已本地记录未命中：${query}\n`, err: '' }
    }

    if (cmd === 'check') {
      const indexFiles = collectIndexFiles(ws.docsRoot)
      const leafFiles = listLeafFiles(ws.docsRoot)
      if (indexFiles.length === 0 && leafFiles.length === 0) {
        return { code: 0, out: `未找到 ${ws.projectDir} 索引文件。\n`, err: '' }
      }
      const lines = []
      for (const f of indexFiles) {
        let text
        try {
          text = fs.readFileSync(f.abs, 'utf8')
        } catch {
          continue
        }
        const chars = countChars(text)
        const over = chars > PROJECT_INDEX_LIMIT
        lines.push(`- ${f.rel}：${chars} / ${PROJECT_INDEX_LIMIT} 字（${over ? '超限' : '正常'}）`)
      }
      for (const f of leafFiles) {
        let text
        try {
          text = fs.readFileSync(f.abs, 'utf8')
        } catch {
          continue
        }
        const chars = countChars(text)
        const over = chars > PROJECT_LEAF_LIMIT
        lines.push(`- ${f.rel}：${chars} / ${PROJECT_LEAF_LIMIT} 字（${over ? '超限（偏长，建议压缩）' : '正常'}）`)
      }
      return { code: 0, out: `${lines.join('\n')}\n`, err: '' }
    }
  } catch (error) {
    return { code: 1, out: '', err: `错误：${error?.message ?? error}\n` }
  }

  return { code: 2, out: '', err: `${usageText()}\n` }
}

export function renderProjectSkill(content, { cwd, projectDir } = {}) {
  if (typeof content !== 'string') throw new Error('renderProjectSkill requires a string template')
  const dir = validateProjectDir(projectDir)
  let indexText
  if (typeof cwd !== 'string' || cwd.trim() === '') {
    indexText = '（本会话没有工作目录，`horon project` 不可用；需要项目知识时先确认会话 cwd。）'
  } else {
    const { exists, content: raw } = readWorkspaceIndex(cwd, dir)
    indexText = exists ? raw.replace(/\r\n/g, '\n').trimEnd() : initHint(dir)
  }
  // Sentinels first, so an index that happens to mention the placeholder text is never mistaken
  // for an unresolved template.
  const indexToken = '\u0000HORON_INDEX\u0000'
  const dirToken = '\u0000HORON_PROJECT_DIR\u0000'
  let rendered = content
    .replace(/\r\n/g, '\n')
    .split('{{HORON_PROJECT_DIR}}')
    .join(dirToken)
    .split('{{HORON_INDEX}}')
    .join(indexToken)
  if (rendered.includes('{{HORON_INDEX}}') || rendered.includes('{{HORON_PROJECT_DIR}}')) {
    throw new Error('renderProjectSkill left unresolved placeholders')
  }
  return rendered.split(dirToken).join(dir).split(indexToken).join(indexText)
}
