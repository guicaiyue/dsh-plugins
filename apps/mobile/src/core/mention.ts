import type {
  FileReferenceItem,
  SessionReferenceItem,
} from '../types/api';

/** 与宿主一致的 query 长度上限。 */
export const MENTION_QUERY_MAX_CHARS = 200;

/**
 * 把引用 token 追加到输入末尾：
 *  - 空输入 → `${token} `；末尾已有空白 → `${input}${token} `；否则 `${input} ${token} `；
 *  - token 为空/纯空白时原样返回 input；
 *  - 不 trim 原有内容（保留草稿原样）。
 */
export function appendReferenceToken(input: string, token: string): string {
  if (!token || !token.trim()) {
    return input;
  }
  if (input.length === 0) {
    return `${token} `;
  }
  if (/\s$/.test(input)) {
    return `${input}${token} `;
  }
  return `${input} ${token} `;
}

/** 文件/目录引用的 token 形态：`@<path>`。 */
export function fileReferenceToken(item: FileReferenceItem): string {
  return `@${item.path}`;
}

/** 会话引用必须使用宿主返回的 mention 原样，不能拿 label 重建。 */
export function sessionReferenceToken(item: SessionReferenceItem): string {
  return item.mention;
}

/** 搜索串规范化：trim 空白并截断到 200 字符。 */
export function normalizeMentionQuery(raw: string): string {
  return raw.trim().slice(0, MENTION_QUERY_MAX_CHARS);
}
