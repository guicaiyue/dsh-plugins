/**
 * 文件浏览器的纯视图逻辑：筛选、排序、文本查找与高亮分段。
 * 不依赖 React Native，可在 Node/jest 中直接测试。
 */

export type FileKindFilter = 'all' | 'dir' | 'file';
export type FileSortBy = 'name' | 'size' | 'modified';
export type FileSortDirection = 'asc' | 'desc';

export interface FileViewEntry {
  name: string;
  hidden: boolean;
  kind: 'folder' | 'file';
  size?: number;
  modified?: number;
}

export interface FileFilterOptions {
  query: string;
  kind: FileKindFilter;
  showHidden: boolean;
}

export interface TextMatchResult {
  count: number;
  /** 每个匹配在原文中的起始下标（非重叠、按出现顺序）。 */
  positions: number[];
}

export interface HighlightSegment {
  text: string;
  match: boolean;
}

function normalizedQuery(query: string): string {
  return query.trim();
}

function numericValue(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** 不区分大小写的名称比较；大小写完全等价时再按原始名称兜底。 */
function compareNames(a: string, b: string): number {
  const insensitive = a
    .toLocaleLowerCase()
    .localeCompare(b.toLocaleLowerCase());
  if (insensitive !== 0) {
    return insensitive;
  }
  return a.localeCompare(b);
}

/**
 * 过滤目录条目：先应用隐藏文件开关，再按 kind 与名称子串过滤。
 * 不修改入参。
 */
export function filterFileEntries<T extends FileViewEntry>(
  entries: readonly T[],
  options: FileFilterOptions,
): T[] {
  const needle = normalizedQuery(options.query).toLocaleLowerCase();
  return entries.filter(entry => {
    if (!options.showHidden && entry.hidden) {
      return false;
    }
    if (options.kind === 'dir' && entry.kind !== 'folder') {
      return false;
    }
    if (options.kind === 'file' && entry.kind !== 'file') {
      return false;
    }
    if (!needle) {
      return true;
    }
    return entry.name.toLocaleLowerCase().includes(needle);
  });
}

/**
 * 排序条目：目录始终在文件之前；字段比较按 direction，同值用名称升序兜底。
 * 返回新数组，不修改入参。
 */
export function sortFileEntries<T extends FileViewEntry>(
  entries: readonly T[],
  sortBy: FileSortBy,
  direction: FileSortDirection,
): T[] {
  const factor = direction === 'desc' ? -1 : 1;
  return [...entries].sort((a, b) => {
    const folderRankA = a.kind === 'folder' ? 0 : 1;
    const folderRankB = b.kind === 'folder' ? 0 : 1;
    if (folderRankA !== folderRankB) {
      return folderRankA - folderRankB;
    }

    let fieldDiff: number;
    if (sortBy === 'name') {
      fieldDiff = compareNames(a.name, b.name);
    } else if (sortBy === 'size') {
      fieldDiff = numericValue(a.size) - numericValue(b.size);
    } else {
      fieldDiff = numericValue(a.modified) - numericValue(b.modified);
    }

    if (fieldDiff !== 0) {
      return fieldDiff * factor;
    }
    return compareNames(a.name, b.name);
  });
}

/**
 * 查找文本中所有匹配：大小写不敏感、非重叠，使用 indexOf 避免正则特殊字符问题。
 */
export function findTextMatches(
  text: string,
  query: string,
): TextMatchResult {
  const needle = normalizedQuery(query);
  if (!needle || !text) {
    return { count: 0, positions: [] };
  }
  const haystack = text.toLocaleLowerCase();
  const lowerNeedle = needle.toLocaleLowerCase();
  const positions: number[] = [];
  let from = 0;
  while (from <= haystack.length - lowerNeedle.length) {
    const index = haystack.indexOf(lowerNeedle, from);
    if (index < 0) {
      break;
    }
    positions.push(index);
    from = index + lowerNeedle.length;
  }
  return { count: positions.length, positions };
}

/**
 * 把文本拆成高亮/非高亮分段；拼接所有分段的 text 可还原原文。
 * 空 query 返回单段不匹配。
 */
export function splitHighlightedText(
  text: string,
  query: string,
): HighlightSegment[] {
  const needle = normalizedQuery(query);
  if (!needle) {
    return [{ text, match: false }];
  }
  const { positions } = findTextMatches(text, query);
  if (positions.length === 0) {
    return [{ text, match: false }];
  }

  const segments: HighlightSegment[] = [];
  let cursor = 0;
  for (const position of positions) {
    if (position > cursor) {
      segments.push({ text: text.slice(cursor, position), match: false });
    }
    const end = position + needle.length;
    segments.push({ text: text.slice(position, end), match: true });
    cursor = end;
  }
  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), match: false });
  }
  return segments.length > 0 ? segments : [{ text: '', match: false }];
}
