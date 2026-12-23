/**
 * SKILL.md 的小解析器（搬自旧包 `client.js` 的「SKILL.md 小解析器」段）。
 *
 * 只做「结构性强的文件」需要的那几样：frontmatter、标题（h1-h4）、列表、代码块、引用、
 * 行内 code / 粗体 / 链接。不做通用 Markdown —— 旧包也是这么做的，行为逐字保持不变：
 * 标题层级 ≥5 当成段落，列表只认 `-` / `*` / `1.` 开头，代码块只认 ``` 围栏。
 *
 * 为什么拆成纯函数（不再在解析时直接造 React 节点）：旧包把解析和渲染混在
 * `inlineNodes` / `renderBlocks` 里，页面块要给「大纲」和「正文」两处用同一份解析结果，
 * 纯数据更好测、也好在 `SkillReaderModal` 里按 JSX 渲染。
 */

/** frontmatter 里的一行 `key: value`。 */
export interface FrontmatterEntry {
  readonly key: string
  readonly value: string
}

/** 行内片段（`code` / `strong` / `link` / 纯文本）。 */
export interface InlineToken {
  readonly kind: 'code' | 'strong' | 'link' | 'text'
  readonly text: string
  readonly href?: string
}

/** 一个渲染块。 */
export type MarkdownBlock =
  | { readonly type: 'heading'; readonly level: number; readonly id: string; readonly text: string; readonly key: string }
  | { readonly type: 'code'; readonly lang: string; readonly text: string; readonly key: string }
  | { readonly type: 'list'; readonly ordered: boolean; readonly items: readonly string[]; readonly key: string }
  | { readonly type: 'quote'; readonly text: string; readonly key: string }
  | { readonly type: 'p'; readonly text: string; readonly key: string }

/** 正文里的一个标题（目录用）。 */
export interface MarkdownOutlineItem {
  readonly id: string
  readonly level: number
  readonly text: string
}

/** 解析结果：块 + 大纲。 */
export interface MarkdownDocument {
  readonly blocks: readonly MarkdownBlock[]
  readonly outline: readonly MarkdownOutlineItem[]
}

const INLINE_RE = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/

const LINK_RE = /^\[([^\]]+)\]\(([^)]+)\)$/

/** 把一行文字切成行内片段（行内 code / 粗体 / 链接 / 纯文本）。 */
export function inlineTokens(text: string): InlineToken[] {
  const parts = String(text).split(INLINE_RE)
  const tokens: InlineToken[] = []
  for (const part of parts) {
    if (part === '') continue
    if (part.startsWith('`') && part.endsWith('`') && part.length > 1) {
      tokens.push({ kind: 'code', text: part.slice(1, -1) })
      continue
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      tokens.push({ kind: 'strong', text: part.slice(2, -2) })
      continue
    }
    const link = LINK_RE.exec(part)
    if (link !== null) {
      tokens.push({ kind: 'link', text: link[1] ?? '', href: link[2] ?? '' })
      continue
    }
    tokens.push({ kind: 'text', text: part })
  }
  return tokens
}

/** 拆出 YAML 头（只收 `key: value` 标量行），返回头与正文。 */
export function parseFrontmatter(text: string): {
  readonly meta: readonly FrontmatterEntry[]
  readonly body: string
} {
  const source = String(text ?? '')
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(source)
  if (match === null) return { meta: [], body: source }
  const meta: FrontmatterEntry[] = []
  for (const line of (match[1] ?? '').split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line)
    if (kv === null) continue
    const value = (kv[2] ?? '').replace(/^["']|["']$/g, '').trim()
    if (value !== '') meta.push({ key: kv[1] ?? '', value })
  }
  return { meta, body: source.slice(match[0].length) }
}

/** 逐行扫出块与大纲（标题的 `id` 是 `sec-<序号>`，页内锚点用）。 */
export function parseMarkdown(body: string): MarkdownDocument {
  const lines = String(body).split(/\r?\n/)
  const lineAt = (index: number): string => lines[index] ?? ''
  const blocks: MarkdownBlock[] = []
  const outline: MarkdownOutlineItem[] = []
  const isBlockStart = (line: string): boolean =>
    /^(#{1,4})\s/.test(line) ||
    /^```/.test(line) ||
    /^\s*[-*]\s+/.test(line) ||
    /^\s*\d+\.\s+/.test(line) ||
    /^>\s?/.test(line)
  let i = 0
  while (i < lines.length) {
    const line = lineAt(i)
    if (/^```/.test(line)) {
      const lang = line.slice(3).trim()
      const code: string[] = []
      i += 1
      while (i < lines.length && !/^```/.test(lineAt(i))) {
        code.push(lineAt(i))
        i += 1
      }
      i += 1
      blocks.push({ type: 'code', lang, text: code.join('\n'), key: `c${String(blocks.length)}` })
      continue
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line)
    if (heading !== null) {
      const level = (heading[1] ?? '#').length
      const id = `sec-${String(outline.length)}`
      const text = heading[2] ?? ''
      outline.push({ id, level, text })
      blocks.push({ type: 'heading', level, id, text, key: id })
      i += 1
      continue
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*[-*]\s+/.test(lineAt(i))) {
        items.push(lineAt(i).replace(/^\s*[-*]\s+/, ''))
        i += 1
      }
      blocks.push({ type: 'list', ordered: false, items, key: `u${String(blocks.length)}` })
      continue
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*\d+\.\s+/.test(lineAt(i))) {
        items.push(lineAt(i).replace(/^\s*\d+\.\s+/, ''))
        i += 1
      }
      blocks.push({ type: 'list', ordered: true, items, key: `o${String(blocks.length)}` })
      continue
    }
    if (/^>\s?/.test(line)) {
      const quote: string[] = []
      while (i < lines.length && /^>\s?/.test(lineAt(i))) {
        quote.push(lineAt(i).replace(/^>\s?/, ''))
        i += 1
      }
      blocks.push({ type: 'quote', text: quote.join(' '), key: `q${String(blocks.length)}` })
      continue
    }
    if (line.trim() === '') {
      i += 1
      continue
    }
    const para: string[] = []
    while (i < lines.length && lineAt(i).trim() !== '' && !isBlockStart(lineAt(i))) {
      para.push(lineAt(i))
      i += 1
    }
    blocks.push({ type: 'p', text: para.join('\n'), key: `p${String(blocks.length)}` })
  }
  return { blocks, outline }
}
