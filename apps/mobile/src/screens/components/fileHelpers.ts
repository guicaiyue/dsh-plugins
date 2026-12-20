import { ApiError } from '../../api/client';
import { utf8Decode } from '../../core/bytes';
import { errorText } from '../../core/errors';
import { looksBinary } from '../../core/preview';
import { defaultTranslate, type TranslateFn } from '../../i18n';
import type { DirectoryListingResponse } from '../../types/api';

/** 文本预览最长字符数：超过就截断，避免把整个大文件塞进 Text。 */
export const MAX_PREVIEW_CHARS = 20000;

const TEXT_EXTENSIONS = new Set([
  'md',
  'markdown',
  'txt',
  'text',
  'log',
  'json',
  'jsonl',
  'csv',
  'tsv',
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'css',
  'scss',
  'less',
  'html',
  'htm',
  'xml',
  'svg',
  'yml',
  'yaml',
  'toml',
  'ini',
  'env',
  'gitignore',
  'sh',
  'py',
  'go',
  'rs',
  'java',
  'kt',
  'swift',
  'c',
  'h',
  'cpp',
  'hpp',
]);

/** 这些扩展名在 contentType 缺失时按图片预览（svg 仍走文本预览）。 */
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp']);

const TEXT_CONTENT_TYPES = new Set([
  'application/json',
  'application/xml',
  'application/javascript',
  'application/x-javascript',
  'application/typescript',
  'application/x-yaml',
  'application/yaml',
  'application/toml',
  'application/x-sh',
  'application/sql',
  'image/svg+xml',
]);

const MIME_BY_EXTENSION: Record<string, string> = {
  txt: 'text/plain',
  text: 'text/plain',
  md: 'text/markdown',
  markdown: 'text/markdown',
  json: 'application/json',
  jsonl: 'application/json',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  html: 'text/html',
  htm: 'text/html',
  xml: 'application/xml',
  yml: 'application/x-yaml',
  yaml: 'application/yaml',
  js: 'application/javascript',
  mjs: 'application/javascript',
  cjs: 'application/javascript',
  ts: 'application/typescript',
  tsx: 'application/typescript',
  pdf: 'application/pdf',
  zip: 'application/zip',
  gz: 'application/gzip',
  tar: 'application/x-tar',
  '7z': 'application/x-7z-compressed',
  rar: 'application/vnd.rar',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  heic: 'image/heic',
  svg: 'image/svg+xml',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  aac: 'audio/aac',
  opus: 'audio/opus',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  '3gp': 'video/3gpp',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  rtf: 'application/rtf',
};

const AUDIO_EXTENSIONS = new Set([
  'mp3',
  'm4a',
  'wav',
  'ogg',
  'flac',
  'aac',
  'opus',
]);

const VIDEO_EXTENSIONS = new Set(['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', '3gp']);

const OFFICE_EXTENSIONS = new Set([
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'odt',
  'ods',
  'odp',
  'rtf',
]);

const ARCHIVE_EXTENSIONS = new Set(['zip', 'gz', 'tar', '7z', 'rar', 'tgz', 'bz2', 'xz']);

/** 文件查看/预览分流用的媒体类型。 */
export type FileMediaKind =
  | 'image'
  | 'text'
  | 'pdf'
  | 'audio'
  | 'video'
  | 'spreadsheet'
  | 'office'
  | 'archive'
  | 'binary';

export type DecodedKind = 'empty' | 'image' | 'text' | 'binary';

export interface DecodedPreview {
  kind: DecodedKind;
  text: string;
  truncated: boolean;
}

/** 把 ApiError code 映射成提示并保留原始 code，其它错误原样显示。 */
export function describeError(
  error: unknown,
  t: TranslateFn = defaultTranslate,
): string {
  if (error instanceof ApiError) {
    const keys: Record<
      string,
      | 'file.error.exists'
      | 'file.error.invalidName'
      | 'file.error.parentMissing'
      | 'file.error.missing'
      | 'file.error.notAFile'
      | 'file.error.notDirectory'
      | 'file.error.dirNotFound'
      | 'file.error.outsideAllowed'
      | 'file.error.badRequest'
      | 'file.error.badRange'
    > = {
      'file-exists': 'file.error.exists',
      'invalid-name': 'file.error.invalidName',
      'parent-missing': 'file.error.parentMissing',
      missing: 'file.error.missing',
      'not-a-file': 'file.error.notAFile',
      'not-directory': 'file.error.notDirectory',
      'not-found': 'file.error.dirNotFound',
      'outside-allowed': 'file.error.outsideAllowed',
      'bad-request': 'file.error.badRequest',
      'bad-range': 'file.error.badRange',
    };
    const labelKey = keys[error.code];
    return labelKey
      ? t('file.error.withCode', {
          label: t(labelKey),
          code: error.code,
        })
      : errorText(error);
  }
  return errorText(error);
}

export function baseName(filePath: string): string {
  const parts = filePath.split('/').filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : filePath;
}

export function joinName(dir: string, name: string): string {
  return dir.endsWith('/') ? `${dir}${name}` : `${dir}/${name}`;
}

export function extensionOf(name: string): string {
  const lower = name.toLowerCase();
  const dot = lower.lastIndexOf('.');
  return dot >= 0 ? lower.slice(dot + 1) : '';
}

export function normalizeContentType(
  contentType: string | undefined,
): string {
  return String(contentType ?? '')
    .toLowerCase()
    .split(';')[0]
    .trim();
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

export function formatTime(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) {
    return '';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const pad = (n: number) => (n < 10 ? `0${n}` : String(n));
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 保存时的 MIME：优先用服务端 contentType（去掉参数），否则按扩展名兜底。 */
export function mimeForSave(
  name: string,
  contentType: string | undefined,
): string {
  const base = normalizeContentType(contentType);
  if (base) {
    return base;
  }
  return MIME_BY_EXTENSION[extensionOf(name)] ?? 'application/octet-stream';
}

/** 图片预览判定：contentType 为 image/*（svg 除外），或扩展名命中图片。 */
export function isImagePreview(
  name: string,
  contentType: string | undefined,
): boolean {
  const type = normalizeContentType(contentType);
  if (type === 'image/svg+xml') {
    return false;
  }
  if (type.startsWith('image/')) {
    return true;
  }
  const ext = extensionOf(name);
  if (ext === 'svg') {
    return false;
  }
  return IMAGE_EXTENSIONS.has(ext);
}

/** 文本预览判定：text/*、json/markdown 相关类型，或常见文本扩展名。 */
export function isTextPreview(
  name: string,
  contentType: string | undefined,
): boolean {
  const type = normalizeContentType(contentType);
  if (type) {
    if (
      type.startsWith('text/') ||
      TEXT_CONTENT_TYPES.has(type) ||
      type.includes('json') ||
      type.includes('markdown')
    ) {
      return true;
    }
    if (
      type.startsWith('image/') ||
      type.startsWith('audio/') ||
      type.startsWith('video/') ||
      type === 'application/pdf' ||
      type === 'application/zip' ||
      type === 'application/octet-stream'
    ) {
      return false;
    }
  }
  return TEXT_EXTENSIONS.has(extensionOf(name));
}

/**
 * 把文件分流到查看器类型：PDF/音视频/Office/表格优先于文本扩展名判断，
 * 避免 csv/tsv 被当成普通文本、xlsx 被当成二进制。
 */
export function detectMediaKind(
  name: string,
  contentType: string | undefined,
): FileMediaKind {
  const type = normalizeContentType(contentType);
  const ext = extensionOf(name);
  if (type === 'application/pdf' || ext === 'pdf') {
    return 'pdf';
  }
  if (type.startsWith('audio/') || AUDIO_EXTENSIONS.has(ext)) {
    return 'audio';
  }
  if (type.startsWith('video/') || VIDEO_EXTENSIONS.has(ext)) {
    return 'video';
  }
  if (
    ext === 'csv' ||
    ext === 'tsv' ||
    type === 'text/csv' ||
    type === 'text/tab-separated-values'
  ) {
    return 'spreadsheet';
  }
  if (
    OFFICE_EXTENSIONS.has(ext) ||
    type.includes('word') ||
    type.includes('wordprocessingml') ||
    type.includes('presentationml') ||
    type.includes('spreadsheetml') ||
    type.includes('ms-excel') ||
    type.includes('ms-powerpoint') ||
    type.includes('opendocument')
  ) {
    return 'office';
  }
  if (isImagePreview(name, contentType)) {
    return 'image';
  }
  if (isTextPreview(name, contentType)) {
    return 'text';
  }
  if (
    type === 'application/zip' ||
    type.includes('gzip') ||
    type.includes('tar') ||
    ARCHIVE_EXTENSIONS.has(ext)
  ) {
    return 'archive';
  }
  return 'binary';
}

export type OpenFileErrorCategory = 'no-viewer' | 'unsupported' | 'failed';

/** 归类打开本地文件失败：区分「没有可用的系统查看器」与其他失败。 */
export function classifyOpenError(error: unknown): OpenFileErrorCategory {
  const record =
    error && typeof error === 'object'
      ? (error as { code?: unknown; message?: unknown })
      : null;
  const code = typeof record?.code === 'string' ? record.code : '';
  const message =
    typeof record?.message === 'string'
      ? record.message
      : error instanceof Error
        ? error.message
        : String(error ?? '');
  if (code === 'E_NO_VIEWER') {
    return 'no-viewer';
  }
  if (code === 'E_UNSUPPORTED') {
    return 'unsupported';
  }
  if (/no activity|activitynotfound|no app|enoapp|not found/i.test(message)) {
    return 'no-viewer';
  }
  return 'failed';
}

/** 打开失败提示：无查看器/不支持给明确说明，其他附原始错误。 */
export function openErrorMessage(
  error: unknown,
  t: TranslateFn = defaultTranslate,
): string {
  const category = classifyOpenError(error);
  if (category === 'no-viewer') {
    return t('files.open.noViewer');
  }
  if (category === 'unsupported') {
    return t('files.open.unsupported');
  }
  return t('files.open.failed', { error: errorText(error) });
}

export interface FilesRootLookupClient {
  sessionDetail(sessionId: string): Promise<{ session?: { cwd?: string | null } }>;
  workspaces(): Promise<{
    items?: Array<{ path?: string; sessionIds?: unknown; sessionId?: unknown }>;
  }>;
  directoryRoots(): Promise<{ roots?: Array<{ path?: string }> }>;
}

export type FilesRootSource =
  | 'requested'
  | 'session'
  | 'workspace-session'
  | 'workspace-first'
  | 'root-first';

export interface FilesRootResolution {
  path: string | null;
  source: FilesRootSource | null;
}

function usableRoot(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) {
    return '';
  }
  return /^([A-Za-z]:[\\/]|[\\/]{1,2})/.test(text) ? text : '';
}

/**
 * 解析无初始 path 时文件浏览器的落点：
 * 会话项目目录 cwd → 含该 sessionId 的工作区 path → 首个工作区 path → directoryRoots 首个根。
 * 全都没有时返回 null，由调用方给出明确错误。
 */
export async function resolveFilesRoot(
  client: FilesRootLookupClient,
  sessionId?: string,
): Promise<FilesRootResolution> {
  if (sessionId) {
    try {
      const detail = await client.sessionDetail(sessionId);
      const cwd = usableRoot(detail?.session?.cwd);
      if (cwd) {
        return { path: cwd, source: 'session' };
      }
    } catch {
      // 会话详情取不到时继续尝试工作区与目录根。
    }
  }
  let workspaceError: unknown = null;
  try {
    const body = await client.workspaces();
    const items = Array.isArray(body?.items) ? body.items : [];
    if (sessionId) {
      const matched = items.find(item => {
        if (!item || typeof item !== 'object') {
          return false;
        }
        if (
          Array.isArray(item.sessionIds) &&
          item.sessionIds.some(id => id === sessionId)
        ) {
          return true;
        }
        return item.sessionId === sessionId;
      });
      const matchedPath = usableRoot(matched?.path);
      if (matchedPath) {
        return { path: matchedPath, source: 'workspace-session' };
      }
    }
    for (const item of items) {
      const itemPath = usableRoot(item?.path);
      if (itemPath) {
        return { path: itemPath, source: 'workspace-first' };
      }
    }
  } catch (error) {
    workspaceError = error;
  }
  try {
    const body = await client.directoryRoots();
    const roots = Array.isArray(body?.roots) ? body.roots : [];
    for (const root of roots) {
      const rootPath = usableRoot(root?.path);
      if (rootPath) {
        return { path: rootPath, source: 'root-first' };
      }
    }
  } catch {
    // 目录根兜底失败不覆盖更早的工作区错误。
  }
  if (workspaceError) {
    throw workspaceError;
  }
  return { path: null, source: null };
}

export interface FilesListingClient extends FilesRootLookupClient {
  directoryListing(
    path?: string,
    sessionId?: string,
  ): Promise<DirectoryListingResponse>;
}

export interface FilesListingResult {
  resolution: FilesRootResolution;
  body: DirectoryListingResponse;
}

/**
 * 文件浏览器加载入口：请求带 path 时原样使用；没带时先解析会话/工作区根再列表。
 * 无任何可用根时抛出 code = 'files-root-unavailable' 供界面显示清晰提示。
 */
export async function loadFilesListing(
  client: FilesListingClient,
  options: { path?: string; sessionId?: string },
): Promise<FilesListingResult> {
  const requested = typeof options.path === 'string' ? options.path.trim() : '';
  let resolution: FilesRootResolution;
  let targetPath: string;
  if (requested) {
    resolution = { path: requested, source: 'requested' };
    targetPath = requested;
  } else {
    resolution = await resolveFilesRoot(client, options.sessionId);
    if (!resolution.path) {
      const error = new Error('no workspace root available') as Error & {
        code: string;
      };
      error.code = 'files-root-unavailable';
      throw error;
    }
    targetPath = resolution.path;
  }
  const body = await client.directoryListing(targetPath, options.sessionId);
  return { resolution, body };
}

export function decodePreview(
  bytes: Uint8Array,
  name: string,
  contentType: string | undefined,
): DecodedPreview {
  if (bytes.length === 0) {
    return { kind: 'empty', text: '', truncated: false };
  }
  if (isImagePreview(name, contentType)) {
    return { kind: 'image', text: '', truncated: false };
  }
  if (!isTextPreview(name, contentType)) {
    return { kind: 'binary', text: '', truncated: false };
  }
  let text: string;
  try {
    text = utf8Decode(bytes);
  } catch {
    return { kind: 'binary', text: '', truncated: false };
  }
  if (looksBinary(bytes, text)) {
    return { kind: 'binary', text: '', truncated: false };
  }
  const clean = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const truncated = clean.length > MAX_PREVIEW_CHARS;
  return {
    kind: 'text',
    text: truncated ? clean.slice(0, MAX_PREVIEW_CHARS) : clean,
    truncated,
  };
}

/** 单段文件名校验：非空、不含 / 或 \、不是 . 或 ..。 */
export function validateName(
  raw: string,
  t: TranslateFn = defaultTranslate,
): string | null {
  const name = raw.trim();
  if (!name) {
    return t('file.validate.empty');
  }
  if (name === '.' || name === '..' || /[\\/]/.test(name)) {
    return t('file.validate.invalidChars');
  }
  return null;
}
