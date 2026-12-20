/** 文件查看器的纯函数：时间格式、CSV/TSV 解析与媒体错误提取。 */

export const MAX_TABLE_ROWS = 200;
export const MAX_TABLE_COLS = 50;
export const MAX_TABLE_TEXT_CHARS = 200000;

/** 秒 → mm:ss（超过 1 小时为 h:mm:ss）；非法值返回 --:--。 */
export function formatPlaybackTime(seconds: number | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
    return '--:--';
  }
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (value: number) => (value < 10 ? `0${value}` : String(value));
  if (hours > 0) {
    return `${hours}:${pad(minutes)}:${pad(secs)}`;
  }
  return `${pad(minutes)}:${pad(secs)}`;
}

export interface ParsedTable {
  rows: string[][];
  totalRows: number;
  truncatedRows: boolean;
  truncatedCols: boolean;
}

export interface ParseDelimitedOptions {
  maxRows?: number;
  maxCols?: number;
}

/**
 * 只读解析 CSV/TSV：支持双引号包裹与 `""` 转义、CRLF/LF，限制行列数避免大文件卡顿。
 */
export function parseDelimitedText(
  text: string,
  delimiter: string,
  options: ParseDelimitedOptions = {},
): ParsedTable {
  const maxRows = Math.max(1, options.maxRows ?? MAX_TABLE_ROWS);
  const maxCols = Math.max(1, options.maxCols ?? MAX_TABLE_COLS);
  const clean = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let totalRows = 0;
  let truncatedCols = false;
  const sep = delimiter || ',';

  const pushField = () => {
    if (row.length < maxCols) {
      row.push(field);
    } else {
      truncatedCols = true;
    }
    field = '';
  };
  const pushRow = () => {
    pushField();
    totalRows += 1;
    if (rows.length < maxRows) {
      rows.push(row);
    }
    row = [];
  };

  let index = 0;
  while (index < clean.length) {
    const ch = clean[index];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }
        inQuotes = false;
        index += 1;
        continue;
      }
      field += ch;
      index += 1;
      continue;
    }
    if (ch === '"' && field === '') {
      inQuotes = true;
      index += 1;
      continue;
    }
    if (ch === sep) {
      pushField();
      index += 1;
      continue;
    }
    if (ch === '\r') {
      if (clean[index + 1] === '\n') {
        index += 1;
      }
      pushRow();
      index += 1;
      continue;
    }
    if (ch === '\n') {
      pushRow();
      index += 1;
      continue;
    }
    field += ch;
    index += 1;
  }
  if (
    field.length > 0 ||
    row.length > 0 ||
    (clean.length > 0 && !clean.endsWith('\n') && !clean.endsWith('\r'))
  ) {
    pushRow();
  }
  return {
    rows,
    totalRows,
    truncatedRows: totalRows > rows.length,
    truncatedCols,
  };
}

export function delimiterForName(name: string): string {
  return name.toLowerCase().endsWith('.tsv') ? '\t' : ',';
}

/** 从 react-native-video 的 onError 载荷提取可读错误文本。 */
export function extractMediaError(error: unknown): string {
  if (error && typeof error === 'object') {
    const record = error as {
      error?: {
        errorString?: unknown;
        localizedDescription?: unknown;
        errorException?: unknown;
        error?: unknown;
        message?: unknown;
      };
      message?: unknown;
    };
    const inner = record.error;
    if (inner && typeof inner === 'object') {
      for (const value of [
        inner.errorString,
        inner.localizedDescription,
        inner.errorException,
        inner.error,
        inner.message,
      ]) {
        if (typeof value === 'string' && value.trim()) {
          return value;
        }
      }
    }
    if (typeof record.message === 'string' && record.message.trim()) {
      return record.message;
    }
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return typeof error === 'string' && error ? error : 'playback error';
}
