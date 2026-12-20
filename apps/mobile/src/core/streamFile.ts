/**
 * 流式文件读取与增量哈希（T5）。
 *
 * 大文件上传不再把整文件读成 base64/Uint8Array 放进内存：
 * - `readFileChunk` 用 react-native-blob-util 的偏移读取只取当前分片；
 * - `hashFileIncremental` 用 @noble/hashes 的增量 SHA-256 按块更新；
 * - `openStreamFile` 组合成可按偏移读取、可流式哈希的文件句柄。
 *
 * 所有读取长度都有上限，内存占用只与单块长度相关，与文件总大小无关。
 */

import { sha256 } from '@noble/hashes/sha2.js';
import ReactNativeBlobUtil from 'react-native-blob-util';

import { b64Decode, hexEncode } from './bytes';

/** 流式哈希默认块长：1MB（避免一次性把整文件读入内存）。 */
export const STREAM_HASH_CHUNK_SIZE = 1024 * 1024;

export type StreamErrorCode =
  | 'E_STREAM_NOT_FOUND'
  | 'E_STREAM_EOF'
  | 'E_STREAM_READ'
  | 'E_STREAM_BAD_RANGE';

export type StreamError = Error & { code: StreamErrorCode };

function streamError(code: StreamErrorCode, message: string): StreamError {
  const error = new Error(message) as StreamError;
  error.code = code;
  return error;
}

/** 去掉 file:// 前缀；content:// 等 URI 原样保留。 */
export function normalizeLocalPath(uriOrPath: string): string {
  return String(uriOrPath ?? '').replace(/^file:\/\//, '');
}

function toUint8Array(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) {
    return value;
  }
  if (Array.isArray(value)) {
    return Uint8Array.from(value as number[]);
  }
  if (typeof value === 'string') {
    return b64Decode(value);
  }
  if (value && typeof value === 'object' && 'buffer' in value) {
    const view = value as ArrayBufferView;
    return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  }
  throw streamError('E_STREAM_READ', 'unexpected file read result');
}

/** 文件是否存在；读取异常按不存在处理。 */
export async function fileExists(uriOrPath: string): Promise<boolean> {
  const path = normalizeLocalPath(uriOrPath);
  if (!path) {
    return false;
  }
  try {
    return Boolean(await ReactNativeBlobUtil.fs.exists(path));
  } catch {
    return false;
  }
}

/** 读取文件实际大小（字节）。 */
export async function fileSize(uriOrPath: string): Promise<number> {
  const path = normalizeLocalPath(uriOrPath);
  if (!path) {
    throw streamError('E_STREAM_NOT_FOUND', 'missing file path');
  }
  let stat: unknown;
  try {
    stat = await ReactNativeBlobUtil.fs.stat(path);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw streamError('E_STREAM_READ', message || 'stat failed');
  }
  const size = Number((stat as { size?: unknown } | null)?.size);
  if (!Number.isFinite(size) || size < 0) {
    throw streamError('E_STREAM_READ', 'invalid file size');
  }
  return size;
}

/**
 * 从文件偏移 `offset` 读取至多 `length` 字节。
 * 只返回这一段数据（Uint8Array），不会把整个文件读进内存。
 */
export async function readFileChunk(
  uriOrPath: string,
  offset: number,
  length: number,
): Promise<Uint8Array> {
  const path = normalizeLocalPath(uriOrPath);
  if (!path) {
    throw streamError('E_STREAM_NOT_FOUND', 'missing file path');
  }
  if (
    !Number.isFinite(offset) ||
    !Number.isFinite(length) ||
    offset < 0 ||
    length < 0
  ) {
    throw streamError('E_STREAM_BAD_RANGE', 'invalid read range');
  }
  const start = Math.floor(offset);
  const want = Math.floor(length);
  if (want === 0) {
    return new Uint8Array(0);
  }
  try {
    const raw = await ReactNativeBlobUtil.fs.read(path, {
      position: start,
      length: want,
      encoding: 'bytes',
    });
    return toUint8Array(raw);
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error) {
      throw error;
    }
    const message = error instanceof Error ? error.message : String(error);
    throw streamError('E_STREAM_READ', message || 'read failed');
  }
}

export interface IncrementalHashOptions {
  /** 单次读取上限，默认 1MB。 */
  chunkSize?: number;
  /** 已知文件大小时可传入，省一次 stat。 */
  size?: number;
  /** 每读完一块回调（已读字节数、总字节数）。 */
  onProgress?: (bytesRead: number, total: number) => void;
}

export interface IncrementalHashResult {
  /** 小写十六进制 SHA-256。 */
  hash: string;
  /** 实际参与哈希的字节数。 */
  size: number;
}

/**
 * 流式增量 SHA-256：按块读取并 update，内存占用有界。
 * 与一次性 `sha256(bytes)` 的结果逐字节一致。
 */
export async function hashFileIncremental(
  uriOrPath: string,
  options: IncrementalHashOptions = {},
): Promise<IncrementalHashResult> {
  const path = normalizeLocalPath(uriOrPath);
  if (!path) {
    throw streamError('E_STREAM_NOT_FOUND', 'missing file path');
  }
  const requested = Math.floor(options.chunkSize ?? STREAM_HASH_CHUNK_SIZE);
  const chunkSize = requested > 0 ? requested : STREAM_HASH_CHUNK_SIZE;
  const total =
    typeof options.size === 'number' &&
    Number.isFinite(options.size) &&
    options.size >= 0
      ? Math.floor(options.size)
      : await fileSize(path);

  const hasher = sha256.create();
  let offset = 0;
  while (offset < total) {
    const want = Math.min(chunkSize, total - offset);
    const chunk = await readFileChunk(path, offset, want);
    if (chunk.length === 0) {
      throw streamError('E_STREAM_EOF', 'unexpected end of file');
    }
    hasher.update(chunk);
    offset += chunk.length;
    options.onProgress?.(offset, total);
  }
  return { hash: hexEncode(hasher.digest()), size: offset };
}

export interface StreamFileHandle {
  /** 去掉 file:// 后的本地路径。 */
  readonly path: string;
  /** 文件实际字节数。 */
  readonly size: number;
  /** 按偏移读取一段（至多 length 字节）。 */
  read(offset: number, length: number): Promise<Uint8Array>;
  /** 增量计算整文件 SHA-256（小写 hex）。 */
  hash(options?: Omit<IncrementalHashOptions, 'size'>): Promise<string>;
  close(): Promise<void>;
}

/**
 * 打开一个可流式读取的文件句柄。
 * 先确认文件存在并取实际大小；`sizeHint` 只在 stat 失败时兜底。
 */
export async function openStreamFile(
  uriOrPath: string,
  sizeHint?: number,
): Promise<StreamFileHandle> {
  const path = normalizeLocalPath(uriOrPath);
  if (!path) {
    throw streamError('E_STREAM_NOT_FOUND', 'missing file path');
  }
  if (!(await fileExists(path))) {
    throw streamError('E_STREAM_NOT_FOUND', `file not found: ${path}`);
  }
  let size: number;
  try {
    size = await fileSize(path);
  } catch (error) {
    if (
      typeof sizeHint === 'number' &&
      Number.isFinite(sizeHint) &&
      sizeHint >= 0
    ) {
      size = Math.floor(sizeHint);
    } else {
      throw error;
    }
  }
  return {
    path,
    size,
    read: (offset, length) => readFileChunk(path, offset, length),
    hash: async options =>
      (await hashFileIncremental(path, { ...options, size })).hash,
    close: async () => undefined,
  };
}

/** 删除本地缓存文件；不存在或删除失败都忽略。 */
export async function unlinkFile(uriOrPath: string): Promise<void> {
  const path = normalizeLocalPath(uriOrPath);
  if (!path) {
    return;
  }
  try {
    if (await ReactNativeBlobUtil.fs.exists(path)) {
      await ReactNativeBlobUtil.fs.unlink(path);
    }
  } catch {
    // 缓存副本清理失败忽略
  }
}
