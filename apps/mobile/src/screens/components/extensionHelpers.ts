import { b64Decode, utf8Decode } from '../../core/bytes';
import { defaultTranslate } from '../../i18n';
import { looksBinary, safeJson } from '../../core/preview';

/** 文件预览最长字符数：超过就截断，避免把整个大文件塞进 Text。 */
export const MAX_PREVIEW_CHARS = 20000;

export interface DecodedPreview {
  binary: boolean;
  text: string;
  truncated: boolean;
}

/** 这些扩展名按二进制处理，不做文本预览（即便内容碰巧能解成 UTF-8）。 */
const BINARY_EXTENSIONS = new Set([
  'bin',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'ico',
  'bmp',
  'zip',
  'gz',
  'tar',
  '7z',
  'rar',
  'pdf',
  'woff',
  'woff2',
  'ttf',
  'otf',
  'mp3',
  'mp4',
  'mov',
  'wav',
  'wasm',
  'sqlite',
]);

export function hasBinaryExtension(filePath: string): boolean {
  const base = filePath.split(/[\\/]/).pop() || '';
  const dot = base.lastIndexOf('.');
  if (dot < 0) {
    return false;
  }
  return BINARY_EXTENSIONS.has(base.slice(dot + 1).toLowerCase());
}

export function formatBytes(value: number | undefined): string {
  const bytes = Math.max(0, Number(value) || 0);
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** 能力声明可能是字符串、数组或对象：都压成一行可读摘要，卡片里不会崩。 */
export function summarizeValue(value: unknown): string {
  if (value === null || value === undefined) {
    return '—';
  }
  if (typeof value === 'string') {
    return value.trim() ? value : '—';
  }
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return defaultTranslate('common.none');
    }
    return value
      .map(item => (typeof item === 'string' ? item : safeJson(item)))
      .join(defaultTranslate('common.listSeparator'));
  }
  if (typeof value === 'object') {
    return safeJson(value);
  }
  return String(value);
}

export function formatCapabilities(value: unknown): string {
  const text = summarizeValue(value);
  return text.length > 160 ? `${text.slice(0, 160)}…` : text;
}

export function formatDetailValue(value: unknown): string {
  if (value === null || value === undefined) {
    return '—';
  }
  if (typeof value === 'string') {
    return value.trim() ? value : '—';
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return '—';
    }
    if (value.every(item => typeof item === 'string')) {
      return value.join('、');
    }
  }
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

export function decodePreview(content: string): DecodedPreview {
  let bytes: Uint8Array;
  try {
    bytes = b64Decode(content);
  } catch {
    return { binary: true, text: '', truncated: false };
  }
  if (bytes.length === 0) {
    return { binary: false, text: '', truncated: false };
  }
  let text: string;
  try {
    text = utf8Decode(bytes);
  } catch {
    return { binary: true, text: '', truncated: false };
  }
  if (looksBinary(bytes, text)) {
    return { binary: true, text: '', truncated: false };
  }
  const truncated = text.length > MAX_PREVIEW_CHARS;
  return {
    binary: false,
    text: truncated ? text.slice(0, MAX_PREVIEW_CHARS) : text,
    truncated,
  };
}

export function decodeDevPreview(
  filePath: string,
  content: string,
): DecodedPreview {
  if (hasBinaryExtension(filePath)) {
    return { binary: true, text: '', truncated: false };
  }
  return decodePreview(content);
}
