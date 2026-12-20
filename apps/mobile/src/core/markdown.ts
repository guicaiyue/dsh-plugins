/**
 * 轻量 Markdown 解析（纯函数，无第三方依赖）。
 * 目标是聊天消息里常见的 Markdown 子集：标题、段落、围栏代码块、行内代码、
 * 引用、无序/有序列表、分隔线、粗体/斜体/删除线、链接。
 * 复杂结构（表格、嵌套列表、HTML）按普通段落处理，避免引入重量级渲染依赖。
 */

export type InlineToken =
  | { type: 'text'; text: string }
  | { type: 'code'; text: string }
  | { type: 'bold'; children: InlineToken[] }
  | { type: 'italic'; children: InlineToken[] }
  | { type: 'strike'; children: InlineToken[] }
  | { type: 'link'; text: string; url: string }
  | { type: 'image'; alt: string; url: string };

export type MarkdownBlock =
  | { type: 'paragraph'; text: string }
  | { type: 'heading'; level: number; text: string }
  | { type: 'code'; language: string; text: string }
  | { type: 'quote'; text: string }
  | { type: 'list'; ordered: boolean; start: number; items: string[] }
  | { type: 'hr' };

const INLINE_PATTERNS: Array<{
  type: 'code' | 'image' | 'link' | 'bold' | 'italic' | 'strike';
  regex: RegExp;
}> = [
  // 图片必须先于链接尝试：`![alt](url)` 里的 `[alt](url)` 也是一个合法链接，
  // 但图片匹配的起点早一位（`!`），按最左优先自然胜出；放在最前更明确。
  // URL 兼容宿主 `local-images.js` 的两种写法：裸串与 `<>` 包裹（可含空格）。
  { type: 'image', regex: /!\[([^\]]*)\]\(\s*(<[^>\n]*>|[^)\s]+)\s*\)/ },
  { type: 'code', regex: /`([^`\n]+)`/ },
  { type: 'link', regex: /\[([^\]]+)\]\(([^)\s]+)\)/ },
  { type: 'bold', regex: /\*\*([\s\S]+?)\*\*/ },
  { type: 'bold', regex: /__([\s\S]+?)__/ },
  { type: 'strike', regex: /~~([\s\S]+?)~~/ },
  { type: 'italic', regex: /\*([^*\n]+)\*/ },
  { type: 'italic', regex: /(^|[^\w])_([^_\n]+)_(?=$|[^\w])/ },
];

function parseInlineInner(text: string, depth: number): InlineToken[] {
  if (!text) {
    return [];
  }
  if (depth > 4) {
    return [{ type: 'text', text }];
  }
  let best: {
    type: 'code' | 'image' | 'link' | 'bold' | 'italic' | 'strike';
    match: RegExpExecArray;
  } | null = null;
  for (const pattern of INLINE_PATTERNS) {
    pattern.regex.lastIndex = 0;
    const match = pattern.regex.exec(text);
    if (!match) {
      continue;
    }
    if (!best || match.index < best.match.index) {
      best = { type: pattern.type, match };
    }
  }
  if (!best || best.match.index < 0) {
    return [{ type: 'text', text }];
  }
  const tokens: InlineToken[] = [];
  const { match, type } = best;
  if (match.index > 0) {
    tokens.push(...parseInlineInner(text.slice(0, match.index), depth + 1));
  }
  if (type === 'code') {
    tokens.push({ type: 'code', text: match[1] });
  } else if (type === 'image') {
    const rawUrl = match[2];
    const url =
      rawUrl.startsWith('<') && rawUrl.endsWith('>')
        ? rawUrl.slice(1, -1).trim()
        : rawUrl;
    tokens.push({ type: 'image', alt: match[1], url });
  } else if (type === 'link') {
    tokens.push({ type: 'link', text: match[1], url: match[2] });
  } else if (type === 'bold') {
    tokens.push({
      type: 'bold',
      children: parseInlineInner(match[1], depth + 1),
    });
  } else if (type === 'strike') {
    tokens.push({
      type: 'strike',
      children: parseInlineInner(match[1], depth + 1),
    });
  } else {
    // `_italic_` 的正则把前导边界字符放在 group 1，强调文本在 group 2。
    const content = match.length > 2 && match[2] !== undefined ? match[2] : match[1];
    const prefix =
      match.length > 2 && match[2] !== undefined ? match[1] : '';
    if (prefix) {
      tokens.push({ type: 'text', text: prefix });
    }
    tokens.push({
      type: 'italic',
      children: parseInlineInner(content, depth + 1),
    });
  }
  const consumed = match.index + match[0].length;
  if (consumed < text.length) {
    tokens.push(...parseInlineInner(text.slice(consumed), depth + 1));
  }
  return tokens;
}

export function parseInline(text: string): InlineToken[] {
  return parseInlineInner(text, 0);
}

const HEADING_RE = /^(#{1,6})\s+(.*)$/;
const UL_RE = /^\s*[-*+]\s+(.*)$/;
const OL_RE = /^\s*(\d+)[.)]\s+(.*)$/;
const HR_RE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const QUOTE_RE = /^\s*>\s?(.*)$/;
const FENCE_RE = /^\s*```(.*)$/;

export function parseMarkdown(source: string): MarkdownBlock[] {
  const lines = String(source || '').replace(/\r\n?/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];

    const fence = FENCE_RE.exec(line);
    if (fence) {
      const language = fence[1].trim();
      index += 1;
      const codeLines: string[] = [];
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) {
        codeLines.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) {
        index += 1;
      }
      blocks.push({ type: 'code', language, text: codeLines.join('\n') });
      continue;
    }

    if (!line.trim()) {
      index += 1;
      continue;
    }

    const heading = HEADING_RE.exec(line);
    if (heading) {
      blocks.push({
        type: 'heading',
        level: heading[1].length,
        text: heading[2].trim(),
      });
      index += 1;
      continue;
    }

    if (HR_RE.test(line)) {
      blocks.push({ type: 'hr' });
      index += 1;
      continue;
    }

    if (QUOTE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (index < lines.length && QUOTE_RE.test(lines[index])) {
        const match = QUOTE_RE.exec(lines[index]);
        quoteLines.push(match ? match[1] : '');
        index += 1;
      }
      blocks.push({ type: 'quote', text: quoteLines.join('\n') });
      continue;
    }

    const ul = UL_RE.exec(line);
    const ol = !ul ? OL_RE.exec(line) : null;
    if (ul || ol) {
      const ordered = Boolean(ol);
      const start = ol ? Number(ol[1]) : 1;
      const items: string[] = [];
      while (index < lines.length) {
        const current = lines[index];
        const itemMatch = ordered ? OL_RE.exec(current) : UL_RE.exec(current);
        if (!itemMatch) {
          break;
        }
        items.push(ordered ? itemMatch[2] : itemMatch[1]);
        index += 1;
        // 列表项的续行（非空且不是新的块）并入当前项。
        while (
          index < lines.length &&
          lines[index].trim() &&
          !UL_RE.test(lines[index]) &&
          !OL_RE.test(lines[index]) &&
          !HEADING_RE.test(lines[index]) &&
          !QUOTE_RE.test(lines[index]) &&
          !FENCE_RE.test(lines[index]) &&
          !HR_RE.test(lines[index])
        ) {
          items[items.length - 1] += `\n${lines[index].trim()}`;
          index += 1;
        }
      }
      blocks.push({ type: 'list', ordered, start, items });
      continue;
    }

    const paragraphLines: string[] = [line];
    index += 1;
    while (index < lines.length) {
      const current = lines[index];
      if (
        !current.trim() ||
        FENCE_RE.test(current) ||
        HEADING_RE.test(current) ||
        HR_RE.test(current) ||
        QUOTE_RE.test(current) ||
        UL_RE.test(current) ||
        OL_RE.test(current)
      ) {
        break;
      }
      paragraphLines.push(current);
      index += 1;
    }
    blocks.push({ type: 'paragraph', text: paragraphLines.join('\n') });
  }
  return blocks;
}
