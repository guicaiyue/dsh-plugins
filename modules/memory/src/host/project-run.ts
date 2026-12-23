// `horon project` 子命令与 `horon-project` skill 渲染（旧包 project.js 的后半段）。
//
// 本地仓库知识库读写，不连网、不依赖服务；`runProject` 返回 `{code, out, err}` 供 `horon` 工具
// 转成文本或错误。所有路径先经 `project.ts` 的安全检查，越界与绝对路径一律当作文本错误返回。

import fs from 'node:fs'
import path from 'node:path'
import {
  DEFAULT_PROJECT_DIR,
  PROJECT_LEAF_LIMIT,
  PROJECT_INDEX_LIMIT,
  PROJECT_MAX_BATCH,
  cleanGitPaths,
  collectIndexFiles,
  countChars,
  formatLeafOutput,
  initHint,
  isSafeRelPath,
  isSafeSegment,
  isWithinDir,
  listLeafFiles,
  normalizePattern,
  normalizeQueryPath,
  parseFrontmatterPaths,
  readIndexAt,
  readWorkspaceIndex,
  rejectQueryPath,
  resolveWorkspace,
  usageText,
  validateProjectDir,
  type ProjectWorkspace,
} from './project.ts'

export interface ProjectResult {
  readonly code: number
  readonly out: string
  readonly err: string
}

export interface RunProjectOptions {
  readonly cwd?: string | undefined
  readonly projectDir?: unknown
  readonly missLog?: string | undefined
}

export function runProject(argv: readonly unknown[] | undefined, { cwd, projectDir, missLog }: RunProjectOptions = {}): ProjectResult {
  const args = Array.isArray(argv) ? argv : []
  const cmd = args[0]
  if (!cmd) return { code: 2, out: '', err: `${usageText()}\n` }
  if (cmd === '-h' || cmd === '--help') return { code: 0, out: `${usageText()}\n`, err: '' }
  if (!['root', 'open', 'read', 'miss', 'check'].includes(String(cmd))) {
    return { code: 2, out: '', err: `未知命令：${String(cmd)}\n${usageText()}\n` }
  }

  let ws: ProjectWorkspace
  try {
    ws = resolveWorkspace(cwd as string, typeof projectDir === 'string' ? projectDir : DEFAULT_PROJECT_DIR)
  } catch (error) {
    return { code: 2, out: '', err: `错误：${error instanceof Error ? error.message : String(error)}\n` }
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
      const blocks: string[] = []
      for (const raw of domains) {
        const rawText = String(raw)
        if (
          path.isAbsolute(rawText) ||
          /^[A-Za-z]:/.test(rawText) ||
          rawText.startsWith('/') ||
          rawText.startsWith('\\')
        ) {
          blocks.push(`非法领域名：${rawText}`)
          continue
        }
        const domain = rawText.replace(/\\/g, '/').replace(/\/+$/, '')
        if (!isSafeSegment(domain)) {
          blocks.push(`非法领域名：${rawText}`)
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
      const leaves: unknown[] = []
      for (let i = 0; i < rest.length; i++) {
        const a = rest[i]
        if (a === '--path') {
          if (rest[i + 1] === undefined) {
            return { code: 2, out: '', err: '请为 --path 提供文件路径。\n' }
          }
          pathRequested = true
          targetPath = String(rest[++i])
        } else if (typeof a === 'string' && a.startsWith('--path=')) {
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
        const matches: { rel: string; content: string; score: number }[] = []
        for (const leaf of allLeaves) {
          let content: string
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
      const blocks: string[] = []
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
      const walkedParts: string[] = []
      const foundParts: string[] = []
      let mode = ''
      for (let i = 0; i < rest.length; i++) {
        const a = rest[i]
        if (a === '--query') {
          mode = 'query'
        } else if (typeof a === 'string' && a.startsWith('--query=')) {
          query = a.slice('--query='.length)
          mode = ''
        } else if (a === '--walked') {
          mode = 'walked'
        } else if (typeof a === 'string' && a.startsWith('--walked=')) {
          walkedParts.push(a.slice('--walked='.length))
          mode = ''
        } else if (a === '--found') {
          mode = 'found'
        } else if (typeof a === 'string' && a.startsWith('--found=')) {
          foundParts.push(a.slice('--found='.length))
          mode = ''
        } else if (mode === 'query') {
          const value = String(a)
          query = query ? `${query} ${value}` : value
        } else if (mode === 'walked') {
          walkedParts.push(String(a))
        } else if (mode === 'found') {
          foundParts.push(String(a))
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
      const lines: string[] = []
      for (const f of indexFiles) {
        let text: string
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
        let text: string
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
    return { code: 1, out: '', err: `错误：${error instanceof Error ? error.message : String(error)}\n` }
  }

  return { code: 2, out: '', err: `${usageText()}\n` }
}

export interface RenderProjectSkillOptions {
  readonly cwd?: string | undefined
  readonly projectDir?: unknown
}

export function renderProjectSkill(content: string, { cwd, projectDir }: RenderProjectSkillOptions = {}): string {
  if (typeof content !== 'string') throw new Error('renderProjectSkill requires a string template')
  const dir = validateProjectDir(projectDir)
  let indexText: string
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
