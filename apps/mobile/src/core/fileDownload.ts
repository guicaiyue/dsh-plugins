import ReactNativeBlobUtil from 'react-native-blob-util';

import { ApiError, type MobileClient } from '../api/client';
import type { SessionFileBytesBody } from '../types/api';
import { b64Encode } from './bytes';
import { adaptChunkSize } from './chunkSize';
import { safeFileName } from './fileSave';

/** 宿主区间读取对齐粒度（与 lib/mobile/session-file.js 的 FILE_CHUNK_BYTES 一致）。 */
export const DOWNLOAD_ALIGN_BYTES = 64 * 1024;
export const DEFAULT_DOWNLOAD_CHUNK_BYTES = 256 * 1024;
export const MAX_DOWNLOAD_CHUNK_BYTES = 2 * 1024 * 1024;

export type DownloadErrorCategory =
  | 'cancelled'
  | 'network'
  | 'forbidden'
  | 'missing'
  | 'too-large'
  | 'range'
  | 'storage'
  | 'unsupported'
  | 'server'
  | 'unknown';

export class DownloadError extends Error {
  category: DownloadErrorCategory;
  code: string;
  status?: number;
  cause?: unknown;

  constructor(
    category: DownloadErrorCategory,
    message: string,
    options: { code?: string; status?: number; cause?: unknown } = {},
  ) {
    super(message);
    this.name = 'DownloadError';
    this.category = category;
    this.code =
      options.code ??
      (category === 'cancelled'
        ? 'E_CANCELLED'
        : `E_DOWNLOAD_${category.toUpperCase().replace(/-/g, '_')}`);
    this.status = options.status;
    this.cause = options.cause;
  }
}

/** 把任意异常归类为下载错误类别，供 UI 选择本地化文案。 */
export function classifyDownloadError(error: unknown): DownloadErrorCategory {
  if (error instanceof DownloadError) {
    return error.category;
  }
  if (error instanceof ApiError) {
    if (error.status === 0) {
      return 'network';
    }
    if (error.status === 403) {
      return 'forbidden';
    }
    if (error.status === 404) {
      return 'missing';
    }
    if (error.status === 413) {
      return 'too-large';
    }
    if (
      error.status === 416 ||
      error.code === 'bad-range' ||
      error.code === 'bad-offset' ||
      error.code === 'bad-length' ||
      error.code === 'bad-request'
    ) {
      return 'range';
    }
    if (error.status === 429 || error.status >= 500) {
      return 'server';
    }
    return 'server';
  }
  if (error && typeof error === 'object') {
    const record = error as { code?: unknown; message?: unknown; name?: unknown };
    const code = typeof record.code === 'string' ? record.code : '';
    const message = typeof record.message === 'string' ? record.message : '';
    if (code === 'E_CANCELLED' || /^E_.*CANCEL/i.test(code)) {
      return 'cancelled';
    }
    if (
      code === 'E_STORAGE_PERMISSION' ||
      code === 'E_SAVE' ||
      code === 'E_STORAGE' ||
      code === 'ENOSPC' ||
      code === 'ENOENT' ||
      code === 'EACCES' ||
      code === 'EDQUOT'
    ) {
      return 'storage';
    }
    if (code === 'E_UNSUPPORTED') {
      return 'unsupported';
    }
    if (record.name === 'TypeError' || /network|fetch|timeout|socket/i.test(message)) {
      return 'network';
    }
  }
  if (error instanceof Error && /network|fetch|timeout/i.test(error.message)) {
    return 'network';
  }
  return 'unknown';
}

export interface CancelToken {
  readonly cancelled: boolean;
  cancel(): void;
  onCancel(listener: () => void): () => void;
  throwIfCancelled(): void;
}

/** 协作式取消令牌：每个分块前后检查；取消后 `readRange` 结束即抛出 cancelled。 */
export function createCancelToken(): CancelToken {
  let cancelled = false;
  const listeners = new Set<() => void>();
  return {
    get cancelled() {
      return cancelled;
    },
    cancel() {
      if (cancelled) {
        return;
      }
      cancelled = true;
      for (const listener of Array.from(listeners)) {
        try {
          listener();
        } catch {
          // 监听器异常不影响取消流程。
        }
      }
      listeners.clear();
    },
    onCancel(listener) {
      if (cancelled) {
        listener();
        return () => {};
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    throwIfCancelled() {
      if (cancelled) {
        throw new DownloadError('cancelled', '下载已取消');
      }
    },
  };
}

export type RangeReader = (
  offset: number,
  length: number,
) => Promise<SessionFileBytesBody>;

export interface DownloadProgress {
  bytes: number;
  total?: number;
  chunkBytes: number;
  chunkIndex: number;
  fraction?: number;
}

export interface TempFileWriter {
  readonly path: string;
  write(bytes: Uint8Array): Promise<void>;
  abort(): Promise<void>;
}

export interface BlobTempWriterOptions {
  tempDir?: string;
  now?: () => number;
  random?: () => number;
}

/** 基于 blob-util 的临时文件写入器：首块 writeFile、后续 appendFile，取消时删文件。 */
export function createBlobTempWriter(
  fileName: string,
  options: BlobTempWriterOptions = {},
): TempFileWriter {
  const safe = safeFileName(fileName);
  const dir = options.tempDir ?? ReactNativeBlobUtil.fs.dirs.CacheDir;
  const stamp = (options.now ?? Date.now)();
  const rnd = Math.floor((options.random ?? Math.random)() * 0xffffffff).toString(36);
  const path = `${dir}/dsh-download-${stamp}-${rnd}-${safe}`;
  let started = false;
  return {
    path,
    async write(bytes: Uint8Array) {
      const data = b64Encode(bytes);
      if (!started) {
        await ReactNativeBlobUtil.fs.writeFile(path, data, 'base64');
        started = true;
      } else if (bytes.length > 0) {
        await ReactNativeBlobUtil.fs.appendFile(path, data, 'base64');
      }
    },
    async abort() {
      if (!started) {
        return;
      }
      try {
        await ReactNativeBlobUtil.fs.unlink(path);
      } catch {
        // 临时文件清理失败不覆盖原始错误。
      }
    },
  };
}

function alignChunkSize(value: number | undefined, max: number): number {
  const maxAligned = Math.max(
    DOWNLOAD_ALIGN_BYTES,
    Math.min(
      MAX_DOWNLOAD_CHUNK_BYTES,
      Math.floor(max / DOWNLOAD_ALIGN_BYTES) * DOWNLOAD_ALIGN_BYTES,
    ),
  );
  const raw =
    typeof value === 'number' && Number.isFinite(value) && value > 0
      ? value
      : DEFAULT_DOWNLOAD_CHUNK_BYTES;
  const aligned = Math.max(
    DOWNLOAD_ALIGN_BYTES,
    Math.floor(raw / DOWNLOAD_ALIGN_BYTES) * DOWNLOAD_ALIGN_BYTES,
  );
  return Math.min(maxAligned, aligned);
}

export interface StreamDownloadOptions {
  fileName: string;
  mimeType?: string;
  readRange: RangeReader;
  totalBytes?: number;
  contentType?: string;
  chunkSize?: number;
  maxChunkSize?: number;
  token?: CancelToken;
  onProgress?: (progress: DownloadProgress) => void;
  writer?: TempFileWriter;
  tempDir?: string;
  now?: () => number;
}

export interface DownloadedTempFile {
  path: string;
  uri: string;
  fileName: string;
  mimeType: string;
  contentType: string;
  bytes: number;
  totalBytes?: number;
}

function normalizeMime(value: string | undefined): string {
  return String(value ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();
}

/**
 * 按 64KiB 对齐的区间逐块读取并追加写入临时文件。
 * - 进度：每块写完后回调 bytes/total/fraction；
 * - 取消：分块前后检查 token，取消时删除半成品并抛 DownloadError('cancelled')；
 * - 错误：任何异常归类为 DownloadError 并清理临时文件。
 */
export async function streamDownloadToTemp(
  options: StreamDownloadOptions,
): Promise<DownloadedTempFile> {
  const fileName = safeFileName(options.fileName);
  const now = options.now ?? Date.now;
  const writer =
    options.writer ?? createBlobTempWriter(fileName, { tempDir: options.tempDir, now });
  const token = options.token;
  const maxChunkSize = alignChunkSize(
    options.maxChunkSize,
    options.maxChunkSize ?? MAX_DOWNLOAD_CHUNK_BYTES,
  );
  let chunkSize = alignChunkSize(options.chunkSize, maxChunkSize);
  let total =
    typeof options.totalBytes === 'number' &&
    Number.isFinite(options.totalBytes) &&
    options.totalBytes >= 0
      ? Math.floor(options.totalBytes)
      : undefined;
  let offset = 0;
  let chunkIndex = 0;
  let wroteAny = false;
  let contentType = normalizeMime(options.contentType);
  let mimeType = normalizeMime(options.mimeType);

  try {
    token?.throwIfCancelled();
    for (;;) {
      token?.throwIfCancelled();
      if (total !== undefined && offset >= total) {
        break;
      }
      const remaining = total !== undefined ? total - offset : undefined;
      const length =
        remaining !== undefined ? Math.min(chunkSize, remaining) : chunkSize;
      if (length <= 0) {
        break;
      }
      const startedAt = now();
      let body: SessionFileBytesBody;
      try {
        body = await options.readRange(offset, length);
      } catch (error) {
        token?.throwIfCancelled();
        throw error;
      }
      token?.throwIfCancelled();
      const bytes =
        body.bytes instanceof Uint8Array
          ? body.bytes
          : new Uint8Array(body.bytes ?? []);
      if (!contentType && body.contentType) {
        contentType = normalizeMime(body.contentType);
      }
      if (!mimeType && contentType) {
        mimeType = contentType;
      }
      if (typeof body.size === 'number' && Number.isFinite(body.size) && body.size >= 0) {
        const reported = Math.floor(body.size);
        if (total === undefined) {
          if (reported > offset + bytes.length) {
            total = reported;
          }
        } else if (reported > total) {
          total = reported;
        }
      }
      if (bytes.length === 0) {
        if (offset === 0) {
          if (total !== undefined && total > 0) {
            throw new DownloadError('range', 'empty first chunk', {
              code: 'E_EMPTY_CHUNK',
            });
          }
          total = 0;
          await writer.write(bytes);
          wroteAny = true;
          break;
        }
        if (total !== undefined && offset < total) {
          throw new DownloadError('range', 'truncated response', {
            code: 'E_TRUNCATED',
          });
        }
        total = total ?? offset;
        break;
      }
      await writer.write(bytes);
      wroteAny = true;
      offset += bytes.length;
      chunkIndex += 1;
      const fraction =
        total !== undefined && total > 0 ? Math.min(1, offset / total) : undefined;
      options.onProgress?.({
        bytes: offset,
        total,
        chunkBytes: bytes.length,
        chunkIndex,
        fraction,
      });
      const elapsed = now() - startedAt;
      chunkSize = alignChunkSize(
        adaptChunkSize({
          chunkSize,
          maxChunkSize,
          chunkBytes: bytes.length,
          elapsedMs: elapsed,
        }),
        maxChunkSize,
      );
      if (total !== undefined) {
        if (offset >= total) {
          break;
        }
      } else if (bytes.length < length) {
        total = offset;
        break;
      }
    }

    if (!wroteAny) {
      await writer.write(new Uint8Array(0));
      if (total === 0) {
        options.onProgress?.({
          bytes: 0,
          total: 0,
          chunkBytes: 0,
          chunkIndex: 0,
          fraction: 1,
        });
      }
    }
    const resolvedContentType = contentType || mimeType || 'application/octet-stream';
    return {
      path: writer.path,
      uri: writer.path.startsWith('file://') ? writer.path : `file://${writer.path}`,
      fileName,
      mimeType: mimeType || resolvedContentType,
      contentType: resolvedContentType,
      bytes: offset,
      totalBytes: total ?? offset,
    };
  } catch (error) {
    try {
      await writer.abort();
    } catch {
      // 清理失败不覆盖原始错误。
    }
    if (error instanceof DownloadError) {
      throw error;
    }
    const category = classifyDownloadError(error);
    throw new DownloadError(
      category,
      error instanceof Error ? error.message : String(error),
      {
        cause: error,
        status: error instanceof ApiError ? error.status : undefined,
      },
    );
  }
}

function baseName(filePath: string): string {
  const parts = filePath.split('/').filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : filePath;
}

export interface ClientDownloadOptions {
  client: Pick<MobileClient, 'fileRead' | 'sessionFile'>;
  source?: 'file' | 'session';
  sessionId?: string;
  path: string;
  fileName?: string;
  mimeType?: string;
  totalBytes?: number;
  chunkSize?: number;
  maxChunkSize?: number;
  token?: CancelToken;
  onProgress?: (progress: DownloadProgress) => void;
  writer?: TempFileWriter;
  tempDir?: string;
  now?: () => number;
  /** 显式指定区间读取器（FileViewer 用它做 sessionFile→fileRead 回退）。 */
  readRange?: RangeReader;
}

/** 通过现有 client.fileRead / sessionFile 的 offset/length 区间流式下载到临时文件。 */
export async function downloadFileToTemp(
  options: ClientDownloadOptions,
): Promise<DownloadedTempFile> {
  const fileName = options.fileName?.trim() || baseName(options.path) || 'download.bin';
  const source = options.source ?? (options.sessionId ? 'session' : 'file');
  const readRange: RangeReader =
    options.readRange ??
    (source === 'session' && options.sessionId
      ? (offset, length) =>
          options.client.sessionFile(options.sessionId as string, options.path, {
            offset,
            length,
          })
      : (offset, length) =>
          options.client.fileRead(options.path, options.sessionId, offset, length));
  return streamDownloadToTemp({
    fileName,
    mimeType: options.mimeType,
    readRange,
    totalBytes: options.totalBytes,
    chunkSize: options.chunkSize,
    maxChunkSize: options.maxChunkSize,
    token: options.token,
    onProgress: options.onProgress,
    writer: options.writer,
    tempDir: options.tempDir,
    now: options.now,
  });
}

/**
 * FileViewer 用读取器：有 sessionId 时先试 `/session/file`（交付声明路径可能在工作区外），
 * 403/404 时回退 `/file/read`（右栏可浏览其它已登记工作区），选定后保持同一来源。
 */
export function createViewerRangeReader(
  client: Pick<MobileClient, 'fileRead' | 'sessionFile'>,
  options: { sessionId?: string; path: string },
): RangeReader {
  let chosen: 'session' | 'file' | null = null;
  return async (offset, length) => {
    const { sessionId, path } = options;
    if (chosen === 'session' && sessionId) {
      return client.sessionFile(sessionId, path, { offset, length });
    }
    if (chosen === 'file' || !sessionId) {
      const result = await client.fileRead(path, sessionId, offset, length);
      chosen = 'file';
      return result;
    }
    try {
      const result = await client.sessionFile(sessionId, path, { offset, length });
      chosen = 'session';
      return result;
    } catch (error) {
      if (
        error instanceof ApiError &&
        (error.status === 403 ||
          error.status === 404 ||
          error.code === 'outside-allowed' ||
          error.code === 'outside-allowed-realpath')
      ) {
        const result = await client.fileRead(path, sessionId, offset, length);
        chosen = 'file';
        return result;
      }
      throw error;
    }
  };
}
