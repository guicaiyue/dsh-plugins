/**
 * 流式上传执行器（T5）：把原 UploadScreen 内联的上传循环抽成可测试的编排。
 *
 * 与旧实现保持同一协议行为：
 * - begin 带 `caps: { wire: 'bin', pipeline: 4 }` 协商 v3 二进制分片；
 * - v3 按字节偏移提交裸分片并以 ACK 的 received 字节为进度；
 * - 老宿主回 JSON 分片时按 base64 发送并自适应片长；
 * - 断点续传记录（uploadResume）在每片后落盘，可恢复错误重新 begin 一次；
 * - 每次只从磁盘读取当前分片（由 `openStream` 提供），不整文件读入内存。
 */

import type {
  UploadBeginRequest,
  UploadBeginResponse,
  UploadChunkBinBody,
} from '../../../api/client';
import { b64Encode } from '../../../core/bytes';
import {
  adaptChunkSize,
  DEFAULT_CHUNK_SIZE,
  DEFAULT_MAX_CHUNK_SIZE,
} from '../../../core/chunkSize';
import { errorText } from '../../../core/errors';
import type { StreamFileHandle } from '../../../core/streamFile';
import type { UploadResumeRecord } from '../../../storage/uploadResume';
import type {
  UploadChunkBody,
  UploadFinishBody,
} from '../../../types/api';
import type { UploadBackground } from './uploadBackground';

/** 与宿主协商 v3 二进制分片时的流水线深度与片长兜底值。 */
export const BIN_PIPELINE = 4;
export const BIN_CHUNK_FALLBACK = 4 * 1024 * 1024;
export const BIN_MAX_CHUNK_FALLBACK = 6 * 1024 * 1024;

export interface UploadClient {
  uploadBegin(input: UploadBeginRequest): Promise<UploadBeginResponse>;
  uploadChunk(
    uploadId: string,
    index: number,
    data: string,
  ): Promise<UploadChunkBody>;
  uploadChunkBin(
    uploadId: string,
    offset: number,
    bytes: Uint8Array,
  ): Promise<UploadChunkBinBody>;
  uploadFinish(uploadId: string): Promise<UploadFinishBody>;
}

export interface UploadRunnerFile {
  name: string;
  size: number;
  localUri: string;
  fileHash: string;
  source?: 'picker' | 'shared';
  sharedId?: string;
}

export interface UploadProgressSnapshot {
  uploadId: string;
  name: string;
  size: number;
  nextIndex: number;
  receivedBytes: number;
  totalChunks: number;
  chunkSize: number;
}

export interface UploadRunnerResult {
  name: string;
  path: string;
  bytes: number;
}

export type UploadRunOutcome =
  | { status: 'done'; result: UploadRunnerResult }
  | { status: 'cancelled' };

export interface RunStreamUploadOptions {
  client: UploadClient;
  file: UploadRunnerFile;
  destPath?: string;
  resumeFrom?: UploadResumeRecord | null;
  openStream: (localUri: string, sizeHint: number) => Promise<StreamFileHandle>;
  writeResume: (record: UploadResumeRecord) => Promise<void>;
  clearResume: () => Promise<void>;
  background?: UploadBackground | null;
  isActive?: () => boolean;
  onUploadId?: (uploadId: string) => void;
  onProgress?: (
    snapshot: UploadProgressSnapshot,
    record: UploadResumeRecord,
  ) => void;
  onResumeCleared?: () => void;
  now?: () => number;
  errorMessage?: (error: unknown) => string;
}

export function normalizeDestPath(value: string | undefined): string {
  const trimmed = (value || '').trim();
  if (!trimmed) {
    return '';
  }
  return trimmed.replace(/\/+$/, '') || '/';
}

export function errorStatus(error: unknown): number | null {
  if (error && typeof error === 'object' && 'status' in error) {
    const status = (error as { status?: unknown }).status;
    return typeof status === 'number' ? status : null;
  }
  return null;
}

export function errorCode(error: unknown): string | null {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : null;
  }
  return null;
}

export function codedUploadError(
  code: string,
  message: string,
): Error & { code: string } {
  const error = new Error(message) as Error & { code: string };
  error.code = code;
  return error;
}

/** 宿主重启/暂存过期（404）、分片序号/偏移对不上（409/400）时允许重新 begin 一次。 */
export function isRecoverableUploadError(error: unknown): boolean {
  const status = errorStatus(error);
  const code = errorCode(error);
  if (code === 'window-exceeded') {
    return false;
  }
  return (
    status === 404 ||
    status === 409 ||
    code === 'unknown-upload' ||
    code === 'out-of-order' ||
    code === 'bad-offset' ||
    code === 'wire-mismatch'
  );
}

/**
 * 执行一次流式分片上传。
 * - 返回 `done` 表示 finish 成功；
 * - 返回 `cancelled` 表示 `isActive()` 变为 false（取消/页面卸载），续传记录保留；
 * - 失败时抛出错误（并已发送失败通知/停止保活）。
 */
export async function runStreamUpload(
  options: RunStreamUploadOptions,
): Promise<UploadRunOutcome> {
  const { client, file, resumeFrom, background } = options;
  const now = options.now ?? (() => Date.now());
  const isActive = options.isActive ?? (() => true);
  const describeError = options.errorMessage ?? errorText;

  const stream = await options.openStream(file.localUri, file.size);
  const size = stream.size;
  const uploadDestPath = normalizeDestPath(
    resumeFrom ? resumeFrom.destPath : options.destPath,
  );

  let uploadId = '';
  let chunkSize = 0;
  let maxChunkSize = DEFAULT_MAX_CHUNK_SIZE;
  let wire: 'json' | 'bin' = 'json';
  let nextIndex = 0;
  let receivedBytes = 0;
  let totalChunks = 0;
  let restarted = false;
  let settled = false;

  const recalcTotalChunks = () => {
    totalChunks =
      nextIndex +
      (size > receivedBytes
        ? Math.ceil((size - receivedBytes) / chunkSize)
        : 0);
  };

  const commit = async () => {
    if (!uploadId || chunkSize <= 0) {
      return;
    }
    const record: UploadResumeRecord = {
      uploadId,
      name: file.name,
      size,
      nextIndex,
      receivedBytes,
      chunkSize,
      maxChunkSize,
      wire,
      destPath: uploadDestPath || undefined,
      localUri: file.localUri,
      fileHash: file.fileHash,
      updatedAt: now(),
      ...(file.source ? { source: file.source } : {}),
      ...(file.sharedId ? { sharedId: file.sharedId } : {}),
    };
    options.onProgress?.(
      {
        uploadId,
        name: file.name,
        size,
        nextIndex,
        receivedBytes,
        totalChunks,
        chunkSize,
      },
      record,
    );
    await options.writeResume(record);
    void Promise.resolve(
      background?.progress({
        name: file.name,
        received: receivedBytes,
        size,
      }),
    ).catch(() => undefined);
  };

  const beginFresh = async (): Promise<boolean> => {
    const began = await client.uploadBegin({
      name: file.name,
      size,
      caps: { wire: 'bin', pipeline: BIN_PIPELINE },
      ...(uploadDestPath ? { destPath: uploadDestPath } : {}),
    });
    if (!isActive()) {
      return false;
    }
    uploadId = began.uploadId;
    wire = began.wire === 'bin' ? 'bin' : 'json';
    const fallbackChunk = wire === 'bin' ? BIN_CHUNK_FALLBACK : DEFAULT_CHUNK_SIZE;
    const fallbackMax =
      wire === 'bin' ? BIN_MAX_CHUNK_FALLBACK : DEFAULT_MAX_CHUNK_SIZE;
    chunkSize = began.chunkSize > 0 ? began.chunkSize : fallbackChunk;
    maxChunkSize =
      typeof began.maxChunkSize === 'number' &&
      began.maxChunkSize >= chunkSize
        ? began.maxChunkSize
        : Math.max(chunkSize, fallbackMax);
    nextIndex = 0;
    receivedBytes = 0;
    recalcTotalChunks();
    options.onUploadId?.(uploadId);
    return true;
  };

  const restartFresh = async (): Promise<boolean> => {
    restarted = true;
    await options.clearResume();
    options.onResumeCleared?.();
    uploadId = '';
    if (!(await beginFresh())) {
      return false;
    }
    await commit();
    return true;
  };

  try {
    await background?.start({ name: file.name, size });

    if (resumeFrom) {
      uploadId = resumeFrom.uploadId;
      wire = resumeFrom.wire === 'bin' ? 'bin' : 'json';
      const fallbackChunk = wire === 'bin' ? BIN_CHUNK_FALLBACK : DEFAULT_CHUNK_SIZE;
      const fallbackMax =
        wire === 'bin' ? BIN_MAX_CHUNK_FALLBACK : DEFAULT_MAX_CHUNK_SIZE;
      chunkSize =
        resumeFrom.chunkSize > 0 ? resumeFrom.chunkSize : fallbackChunk;
      maxChunkSize = Math.max(
        resumeFrom.maxChunkSize && resumeFrom.maxChunkSize > 0
          ? resumeFrom.maxChunkSize
          : fallbackMax,
        chunkSize,
      );
      nextIndex = Math.max(0, resumeFrom.nextIndex);
      receivedBytes = Math.max(0, Math.min(resumeFrom.receivedBytes, size));
      recalcTotalChunks();
      options.onUploadId?.(uploadId);
      await commit();
    } else {
      if (!(await beginFresh())) {
        return { status: 'cancelled' };
      }
      await commit();
    }

    for (;;) {
      while (receivedBytes < size) {
        if (!isActive()) {
          return { status: 'cancelled' };
        }
        const start = receivedBytes;
        const end = Math.min(start + chunkSize, size);
        const want = end - start;
        const raw = await stream.read(start, want);
        if (!isActive()) {
          return { status: 'cancelled' };
        }
        if (!raw || raw.length === 0) {
          throw codedUploadError('empty-chunk', 'empty chunk read');
        }
        const piece = raw.length > want ? raw.subarray(0, want) : raw;

        if (wire === 'bin') {
          // v3：按字节偏移提交裸分片，进度以宿主 ACK 的 received 字节为准。
          try {
            const chunkResult = await client.uploadChunkBin(
              uploadId,
              start,
              piece,
            );
            if (!isActive()) {
              return { status: 'cancelled' };
            }
            const acked = Number.isFinite(chunkResult.received)
              ? Math.min(size, chunkResult.received)
              : end;
            if (acked <= start) {
              throw codedUploadError('no-ack', 'host did not acknowledge chunk');
            }
            nextIndex += 1;
            receivedBytes = acked;
            recalcTotalChunks();
            await commit();
          } catch (err) {
            if (!restarted && isRecoverableUploadError(err)) {
              if (!(await restartFresh())) {
                return { status: 'cancelled' };
              }
              continue;
            }
            throw err;
          }
        } else {
          const data = b64Encode(piece);
          const chunkStarted = now();
          try {
            const chunkResult = await client.uploadChunk(
              uploadId,
              nextIndex,
              data,
            );
            if (!isActive()) {
              return { status: 'cancelled' };
            }
            const elapsed = now() - chunkStarted;
            nextIndex += 1;
            receivedBytes = Number.isFinite(chunkResult.receivedBytes)
              ? chunkResult.receivedBytes
              : end;
            chunkSize = adaptChunkSize({
              chunkSize,
              maxChunkSize,
              chunkBytes: end - start,
              elapsedMs: elapsed,
            });
            recalcTotalChunks();
            await commit();
          } catch (err) {
            if (!restarted && isRecoverableUploadError(err)) {
              if (!(await restartFresh())) {
                return { status: 'cancelled' };
              }
              continue;
            }
            throw err;
          }
        }
      }

      if (!isActive()) {
        return { status: 'cancelled' };
      }
      try {
        const finish = await client.uploadFinish(uploadId);
        await options.clearResume();
        options.onResumeCleared?.();
        const result: UploadRunnerResult = {
          name: finish.name || file.name,
          path: finish.path,
          bytes: finish.bytes,
        };
        await background?.complete({
          name: result.name,
          path: result.path,
          bytes: result.bytes,
        });
        settled = true;
        return { status: 'done', result };
      } catch (err) {
        if (!restarted && isRecoverableUploadError(err)) {
          if (!(await restartFresh())) {
            return { status: 'cancelled' };
          }
          continue;
        }
        throw err;
      }
    }
  } catch (err) {
    if (isActive()) {
      await background?.fail({
        name: file.name,
        message: describeError(err),
      });
    } else {
      await background?.stop();
    }
    settled = true;
    throw err;
  } finally {
    if (!settled) {
      await background?.stop();
    }
    try {
      await stream.close();
    } catch {
      // 关闭句柄失败忽略
    }
  }
}
