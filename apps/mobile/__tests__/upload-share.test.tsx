/**
 * T5 分享接收 / 流式上传 / 后台上传测试：
 * - 分享队列、原生 drain/peek 接入与上传断点记录扩展；
 * - 流式上传执行器（v3 bin / JSON 自适应 / 续传 / 恢复 / 取消 / 空分片）；
 * - 后台上传通知/保活降级与通知点击路由；
 * - 上传事件控制器（启动/前台分享、导航跳转、通知点击、待处理点击）；
 * - UploadScreen / InboxScreen 的分享队列渲染。
 */

jest.mock('@react-native-async-storage/async-storage', () => {
  const store: Record<string, string> = {};
  return {
    __esModule: true,
    default: {
      getItem: jest.fn(async (key: string) => store[key] ?? null),
      setItem: jest.fn(async (key: string, value: string) => {
        store[key] = value;
      }),
      removeItem: jest.fn(async (key: string) => {
        delete store[key];
      }),
    },
  };
});

jest.mock('react-native-blob-util', () => ({
  __esModule: true,
  default: {
    fs: {
      exists: jest.fn(async () => false),
      stat: jest.fn(async () => ({ size: 0 })),
      read: jest.fn(async () => new Uint8Array()),
      readFile: jest.fn(async () => ''),
      unlink: jest.fn(async () => undefined),
    },
  },
}));

jest.mock('@react-native-documents/picker', () => ({
  errorCodes: { OPERATION_CANCELED: 'OPERATION_CANCELED' },
  isErrorWithCode: (error: unknown) =>
    Boolean(error && typeof error === 'object' && 'code' in error),
  keepLocalCopy: jest.fn(async () => []),
  pick: jest.fn(async () => []),
}));

jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  return {
    ...actual,
    useNavigation: () => ({ goBack: jest.fn(), navigate: jest.fn() }),
  };
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('react-native/Libraries/Pressability/PressabilityDebug', () => ({
  PressabilityDebugView: () => null,
  isEnabled: () => false,
  setEnabled: () => undefined,
  useIsEnabled: () => false,
}));

jest.mock('../src/state/AppContext', () => ({
  useApp: () => ({ client: null }),
}));

jest.mock('../src/native/system', () => ({
  NOTIFICATION_CHANNEL_IDS: {
    default: 'dsh_default',
    downloads: 'dsh_downloads',
    keepAlive: 'dsh_keepalive',
  },
  systemNative: {
    available: true,
    receivedShares: {
      drain: jest.fn(async () => []),
      peek: jest.fn(async () => []),
      onShared: jest.fn(() => () => undefined),
    },
    notifications: {
      onNotificationClick: jest.fn(() => () => undefined),
      getPendingClick: jest.fn(async () => null),
      clearPendingClick: jest.fn(async () => undefined),
      show: jest.fn(async () => 1),
      cancel: jest.fn(async () => undefined),
      getPermissionStatus: jest.fn(async () => 'granted'),
      requestPermission: jest.fn(async () => 'granted'),
    },
    keepAlive: {
      start: jest.fn(async () => true),
      stop: jest.fn(async () => undefined),
      isRunning: jest.fn(async () => false),
    },
  },
}));

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import type { UploadBeginRequest } from '../src/api/client';
import { b64Decode } from '../src/core/bytes';
import type { StreamFileHandle } from '../src/core/streamFile';
import { I18nProvider, translate, type TranslateFn } from '../src/i18n';
import { systemNative } from '../src/native/system';
import type {
  NotificationClickPayload,
  SharedPayload,
  SystemNative,
} from '../src/native/types';
import { ThemeProvider } from '../src/theme';
import { InboxScreen } from '../src/screens/InboxScreen';
import { UploadScreen } from '../src/screens/UploadScreen';
import {
  addSharedEntries,
  clearSharedQueue,
  getSharedQueue,
  removeSharedEntriesByPath,
  removeSharedEntry,
  sharedFileEntries,
  subscribeSharedQueue,
} from '../src/screens/components/upload/shareQueue';
import {
  drainSharedShares,
  intakeSharedPayloads,
  peekSharedShares,
} from '../src/screens/components/upload/shareIntake';
import {
  UPLOAD_PROGRESS_NOTIFICATION_ID,
  UPLOAD_RESULT_NOTIFICATION_ID,
  createUploadBackground,
  resolveUploadNotificationRoute,
  type UploadBackground,
} from '../src/screens/components/upload/uploadBackground';
import {
  errorCode,
  isRecoverableUploadError,
  normalizeDestPath,
  runStreamUpload,
  type UploadClient,
} from '../src/screens/components/upload/uploadRunner';
import {
  createUploadEventController,
  type UploadNavigationTarget,
} from '../src/screens/components/upload/uploadEvents';
import {
  parseUploadResume,
  serializeUploadResume,
  type UploadResumeRecord,
} from '../src/storage/uploadResume';

function payload(
  overrides: Partial<SharedPayload> = {},
): SharedPayload {
  return {
    id: 'p1',
    kind: 'file',
    files: [
      {
        uri: 'content://media/1',
        name: 'report.pdf',
        mimeType: 'application/pdf',
        size: 2048,
        localPath: '/cache/shared/report.pdf',
      },
    ],
    receivedAt: 1000,
    source: 'intent',
    ...overrides,
  };
}

function bytesOf(size: number, seed = 1): Uint8Array {
  const out = new Uint8Array(size);
  let x = seed >>> 0;
  for (let i = 0; i < size; i += 1) {
    x = (x * 1103515245 + 12345) >>> 0;
    out[i] = x >>> 24;
  }
  return out;
}

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

function makeStream(bytes: Uint8Array) {
  const reads: Array<{ offset: number; length: number }> = [];
  let closed = false;
  const handle: StreamFileHandle = {
    path: '/cache/f.bin',
    size: bytes.length,
    read: async (offset, length) => {
      reads.push({ offset, length });
      return bytes.slice(offset, offset + length);
    },
    hash: async () => 'hash',
    close: async () => {
      closed = true;
    },
  };
  return { handle, reads, isClosed: () => closed };
}

function makeBackground(): UploadBackground & {
  start: jest.Mock;
  progress: jest.Mock;
  complete: jest.Mock;
  fail: jest.Mock;
  stop: jest.Mock;
} {
  return {
    supported: true,
    start: jest.fn(async () => undefined),
    progress: jest.fn(async () => undefined),
    complete: jest.fn(async () => undefined),
    fail: jest.fn(async () => undefined),
    stop: jest.fn(async () => undefined),
  };
}

describe('share queue and intake', () => {
  beforeEach(() => {
    clearSharedQueue();
    jest.clearAllMocks();
  });

  test('sharedFileEntries expands single/multi files and skips text-only payloads', () => {
    const entries = sharedFileEntries([
      payload(),
      payload({
        id: 'p2',
        kind: 'files',
        files: [
          {
            uri: 'content://media/2',
            name: 'notes.txt',
            mimeType: 'text/plain',
            localPath: null,
          },
          {
            uri: 'content://media/3',
            name: 'archive.zip',
            mimeType: '',
            localPath: '/cache/shared/archive.zip',
            size: 99,
          },
        ],
        receivedAt: 2000,
      }),
      payload({ id: 'p3', kind: 'text', files: [], text: 'hello' }),
      payload({
        id: 'p4',
        kind: 'file',
        files: [{ uri: '', name: 'no-path.bin', mimeType: 'x' }],
      }),
    ]);

    expect(entries).toHaveLength(3);
    expect(entries[0]).toMatchObject({
      payloadId: 'p1',
      name: 'report.pdf',
      mimeType: 'application/pdf',
      uri: 'content://media/1',
      localPath: '/cache/shared/report.pdf',
      size: 2048,
      receivedAt: 1000,
      source: 'intent',
    });
    expect(entries[1]).toMatchObject({
      payloadId: 'p2',
      name: 'notes.txt',
      mimeType: 'text/plain',
      localPath: null,
    });
    expect(entries[1]?.size).toBeUndefined();
    expect(entries[2]).toMatchObject({
      name: 'archive.zip',
      mimeType: 'application/octet-stream',
      localPath: '/cache/shared/archive.zip',
      size: 99,
    });
    expect(new Set(entries.map(entry => entry.id)).size).toBe(3);
  });

  test('queue store dedupes, notifies subscribers and removes by id/path', () => {
    const listener = jest.fn();
    const unsubscribe = subscribeSharedQueue(listener);
    const entries = sharedFileEntries([payload()]);
    addSharedEntries(entries);
    addSharedEntries(entries);
    expect(getSharedQueue()).toHaveLength(1);
    expect(listener).toHaveBeenCalledTimes(1);

    removeSharedEntry('does-not-exist');
    expect(listener).toHaveBeenCalledTimes(1);
    removeSharedEntry(entries[0]!.id);
    expect(getSharedQueue()).toHaveLength(0);
    expect(listener).toHaveBeenCalledTimes(2);

    addSharedEntries(entries);
    removeSharedEntriesByPath('file:///cache/shared/report.pdf');
    expect(getSharedQueue()).toHaveLength(0);
    unsubscribe();
  });

  test('drain/peek use native receivedShares and feed the queue', async () => {
    const drainMock = systemNative.receivedShares.drain as unknown as jest.Mock;
    const peekMock = systemNative.receivedShares.peek as unknown as jest.Mock;
    const first = payload();
    drainMock.mockResolvedValueOnce([first]);
    const drained = await drainSharedShares();
    expect(drained).toHaveLength(1);
    expect(getSharedQueue()).toHaveLength(1);
    expect(getSharedQueue()[0]?.name).toBe('report.pdf');

    const second = payload({
      id: 'p2',
      files: [
        {
          uri: 'content://media/2',
          name: 'peek.bin',
          mimeType: 'application/octet-stream',
        },
      ],
    });
    peekMock.mockResolvedValueOnce([second]);
    const peeked = await peekSharedShares();
    expect(peeked.map(entry => entry.name)).toEqual(['peek.bin']);
    expect(getSharedQueue()).toHaveLength(1);

    drainMock.mockRejectedValueOnce(new Error('native failed'));
    await expect(drainSharedShares()).resolves.toEqual([]);
  });

  test('intakeSharedPayloads appends once per unique file entry', () => {
    const entries = intakeSharedPayloads([payload()]);
    expect(entries).toHaveLength(1);
    intakeSharedPayloads([payload()]);
    expect(getSharedQueue()).toHaveLength(1);
  });
});

describe('uploadResume shared metadata', () => {
  test('round-trips source/sharedId and omits absent optional fields', () => {
    const shared: UploadResumeRecord = {
      uploadId: 'up-1',
      name: 'report.pdf',
      size: 10,
      nextIndex: 1,
      receivedBytes: 4,
      chunkSize: 4,
      maxChunkSize: 8,
      wire: 'bin',
      destPath: '/mock/workspace',
      localUri: 'file:///cache/shared/report.pdf',
      fileHash: 'hash',
      source: 'shared',
      sharedId: 'p1:0:content://media/1',
      updatedAt: Date.now(),
    };
    expect(parseUploadResume(serializeUploadResume(shared))).toEqual(shared);

    const plain = { ...shared };
    delete plain.source;
    delete plain.sharedId;
    const parsed = parseUploadResume(serializeUploadResume(plain));
    expect(parsed).toEqual(plain);
    expect(parsed && 'source' in parsed).toBe(false);
    expect(parsed && 'sharedId' in parsed).toBe(false);

    const invalid = parseUploadResume(
      JSON.stringify({ ...shared, source: 'camera', sharedId: '' }),
    );
    expect(invalid?.source).toBeUndefined();
    expect(invalid?.sharedId).toBeUndefined();
  });
});

describe('uploadRunner streaming', () => {
  test('v3 binary wire reads bounded chunks at byte offsets and records resume', async () => {
    const bytes = Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const stream = makeStream(bytes);
    const binCalls: Array<{
      uploadId: string;
      offset: number;
      bytes: number[];
    }> = [];
    const uploadBegin = jest.fn(
      async (_input: UploadBeginRequest) => ({
        ok: true as const,
        uploadId: 'up-1',
        chunkSize: 4,
        maxChunkSize: 8,
        wire: 'bin' as const,
      }),
    );
    const uploadChunk = jest.fn(
      async (_id: string, index: number) => ({
        ok: true as const,
        received: index + 1,
        receivedBytes: 0,
      }),
    );
    const uploadChunkBin = jest.fn(
      async (uploadId: string, offset: number, piece: Uint8Array) => {
        binCalls.push({
          uploadId,
          offset,
          bytes: Array.from(piece),
        });
        return { ok: true as const, received: offset + piece.length };
      },
    );
    const uploadFinish = jest.fn(async (uploadId: string) => ({
      ok: true as const,
      uploadId,
      path: '/mock/inbox/f.bin',
      name: 'f.bin',
      bytes: bytes.length,
    }));
    const client: UploadClient = {
      uploadBegin,
      uploadChunk,
      uploadChunkBin,
      uploadFinish,
    };
    const background = makeBackground();
    const records: UploadResumeRecord[] = [];
    const writeResume = jest.fn(async (record: UploadResumeRecord) => {
      records.push(record);
    });
    const clearResume = jest.fn(async () => undefined);
    const onResumeCleared = jest.fn();
    const onProgress = jest.fn();
    const onUploadId = jest.fn();

    const outcome = await runStreamUpload({
      client,
      file: {
        name: 'f.bin',
        size: 10,
        localUri: '/cache/f.bin',
        fileHash: 'hash',
        source: 'shared',
        sharedId: 'share-1',
      },
      destPath: '/mock/workspace/',
      openStream: async () => stream.handle,
      writeResume,
      clearResume,
      background,
      onResumeCleared,
      onProgress,
      onUploadId,
    });

    expect(outcome).toEqual({
      status: 'done',
      result: { name: 'f.bin', path: '/mock/inbox/f.bin', bytes: 10 },
    });
    expect(stream.reads).toEqual([
      { offset: 0, length: 4 },
      { offset: 4, length: 4 },
      { offset: 8, length: 2 },
    ]);
    expect(binCalls.map(call => call.offset)).toEqual([0, 4, 8]);
    expect(binCalls[2]?.bytes).toEqual([8, 9]);
    expect(uploadBegin).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'f.bin',
        size: 10,
        caps: { wire: 'bin', pipeline: 4 },
        destPath: '/mock/workspace',
      }),
    );
    expect(uploadChunkBin).toHaveBeenCalledTimes(3);
    expect(uploadFinish).toHaveBeenCalledWith('up-1');
    expect(onUploadId).toHaveBeenCalledWith('up-1');
    expect(clearResume).toHaveBeenCalledTimes(1);
    expect(onResumeCleared).toHaveBeenCalledTimes(1);
    expect(stream.isClosed()).toBe(true);
    expect(records[0]).toMatchObject({
      uploadId: 'up-1',
      nextIndex: 0,
      receivedBytes: 0,
      wire: 'bin',
      destPath: '/mock/workspace',
      source: 'shared',
      sharedId: 'share-1',
      fileHash: 'hash',
    });
    expect(records[records.length - 1]).toMatchObject({
      nextIndex: 3,
      receivedBytes: 10,
      source: 'shared',
      sharedId: 'share-1',
    });
    expect(onProgress).toHaveBeenCalledTimes(4);
    expect(background.start).toHaveBeenCalledWith({
      name: 'f.bin',
      size: 10,
    });
    expect(background.progress).toHaveBeenCalledWith({
      name: 'f.bin',
      received: 10,
      size: 10,
    });
    expect(background.complete).toHaveBeenCalledWith({
      name: 'f.bin',
      path: '/mock/inbox/f.bin',
      bytes: 10,
    });
    expect(background.stop).not.toHaveBeenCalled();
  });

  test('legacy JSON wire sends base64 chunks and adapts chunk size', async () => {
    const bytes = bytesOf(12, 5);
    const stream = makeStream(bytes);
    let clock = 0;
    let received = 0;
    const uploadBegin = jest.fn(async (_input: UploadBeginRequest) => ({
      ok: true as const,
      uploadId: 'up-json',
      chunkSize: 4,
      maxChunkSize: 8,
    }));
    const uploaded: Array<{
      index: number;
      bytes: Uint8Array;
    }> = [];
    const uploadChunk = jest.fn(
      async (_id: string, index: number, data: string) => {
        clock += 100;
        const decoded = b64Decode(data);
        uploaded.push({ index, bytes: decoded });
        received += decoded.length;
        return {
          ok: true as const,
          received: index + 1,
          receivedBytes: received,
        };
      },
    );
    const uploadChunkBin = jest.fn();
    const uploadFinish = jest.fn(async (uploadId: string) => ({
      ok: true as const,
      uploadId,
      path: '/mock/inbox/f.bin',
      name: 'f.bin',
      bytes: bytes.length,
    }));
    const client: UploadClient = {
      uploadBegin,
      uploadChunk,
      uploadChunkBin,
      uploadFinish,
    };
    const records: UploadResumeRecord[] = [];
    const background = makeBackground();

    const outcome = await runStreamUpload({
      client,
      file: {
        name: 'f.bin',
        size: bytes.length,
        localUri: '/cache/f.bin',
        fileHash: 'hash',
      },
      openStream: async () => stream.handle,
      writeResume: async record => {
        records.push(record);
      },
      clearResume: async () => undefined,
      background,
      now: () => clock,
    });

    expect(outcome.status).toBe('done');
    expect(stream.reads).toEqual([
      { offset: 0, length: 4 },
      { offset: 4, length: 8 },
    ]);
    expect(uploaded).toHaveLength(2);
    expect(uploaded[0]?.index).toBe(0);
    expect(Array.from(uploaded[0]!.bytes)).toEqual(Array.from(bytes.slice(0, 4)));
    expect(uploaded[1]?.index).toBe(1);
    expect(Array.from(uploaded[1]!.bytes)).toEqual(Array.from(bytes.slice(4)));
    expect(uploadChunkBin).not.toHaveBeenCalled();
    expect(records[records.length - 1]).toMatchObject({
      nextIndex: 2,
      receivedBytes: 12,
      wire: 'json',
      chunkSize: 8,
    });
    expect(background.complete).toHaveBeenCalledTimes(1);
  });

  test('resumes from recorded byte offset without begin', async () => {
    const bytes = bytesOf(10, 7);
    const stream = makeStream(bytes);
    const offsets: number[] = [];
    const uploadBegin = jest.fn();
    const uploadChunk = jest.fn();
    const uploadChunkBin = jest.fn(
      async (_id: string, offset: number, piece: Uint8Array) => {
        offsets.push(offset);
        return { ok: true as const, received: offset + piece.length };
      },
    );
    const uploadFinish = jest.fn(async (uploadId: string) => ({
      ok: true as const,
      uploadId,
      path: '/mock/workspace/f.bin',
      name: 'f.bin',
      bytes: bytes.length,
    }));
    const client: UploadClient = {
      uploadBegin,
      uploadChunk,
      uploadChunkBin,
      uploadFinish,
    };
    const records: UploadResumeRecord[] = [];
    const background = makeBackground();
    const resumeFrom: UploadResumeRecord = {
      uploadId: 'up-resume',
      name: 'f.bin',
      size: 10,
      nextIndex: 1,
      receivedBytes: 4,
      chunkSize: 4,
      maxChunkSize: 8,
      wire: 'bin',
      destPath: '/mock/workspace',
      localUri: 'file:///cache/f.bin',
      fileHash: 'hash',
      source: 'shared',
      sharedId: 'share-1',
      updatedAt: 1,
    };

    const outcome = await runStreamUpload({
      client,
      file: {
        name: 'f.bin',
        size: 10,
        localUri: 'file:///cache/f.bin',
        fileHash: 'hash',
        source: 'shared',
        sharedId: 'share-1',
      },
      resumeFrom,
      openStream: async () => stream.handle,
      writeResume: async record => {
        records.push(record);
      },
      clearResume: async () => undefined,
      background,
    });

    expect(outcome.status).toBe('done');
    expect(uploadBegin).not.toHaveBeenCalled();
    expect(offsets).toEqual([4, 8]);
    expect(stream.reads).toEqual([
      { offset: 4, length: 4 },
      { offset: 8, length: 2 },
    ]);
    expect(records[0]).toMatchObject({
      uploadId: 'up-resume',
      nextIndex: 1,
      receivedBytes: 4,
      destPath: '/mock/workspace',
      source: 'shared',
      sharedId: 'share-1',
    });
    expect(records[records.length - 1]).toMatchObject({
      nextIndex: 3,
      receivedBytes: 10,
    });
    expect(uploadFinish).toHaveBeenCalledWith('up-resume');
  });

  test('recoverable error restarts fresh once and completes', async () => {
    const bytes = bytesOf(6, 9);
    const stream = makeStream(bytes);
    let beginCount = 0;
    let chunkCalls = 0;
    const uploadBegin = jest.fn(async (_input: UploadBeginRequest) => {
      beginCount += 1;
      return {
        ok: true as const,
        uploadId: `up-${beginCount}`,
        chunkSize: 4,
        maxChunkSize: 8,
        wire: 'bin' as const,
      };
    });
    const uploadChunk = jest.fn();
    const uploadChunkBin = jest.fn(
      async (uploadId: string, offset: number, piece: Uint8Array) => {
        chunkCalls += 1;
        if (chunkCalls === 1) {
          const error = new Error('gone') as Error & {
            status?: number;
            code?: string;
          };
          error.status = 404;
          error.code = 'unknown-upload';
          throw error;
        }
        return { ok: true as const, received: offset + piece.length };
      },
    );
    const uploadFinish = jest.fn(async (uploadId: string) => ({
      ok: true as const,
      uploadId,
      path: '/mock/inbox/f.bin',
      name: 'f.bin',
      bytes: bytes.length,
    }));
    const client: UploadClient = {
      uploadBegin,
      uploadChunk,
      uploadChunkBin,
      uploadFinish,
    };
    const background = makeBackground();
    const clearResume = jest.fn(async () => undefined);
    const onResumeCleared = jest.fn();

    const outcome = await runStreamUpload({
      client,
      file: {
        name: 'f.bin',
        size: bytes.length,
        localUri: '/cache/f.bin',
        fileHash: 'hash',
      },
      openStream: async () => stream.handle,
      writeResume: async () => undefined,
      clearResume,
      background,
      onResumeCleared,
    });

    expect(outcome.status).toBe('done');
    expect(uploadBegin).toHaveBeenCalledTimes(2);
    expect(uploadChunkBin).toHaveBeenCalledTimes(3);
    expect(uploadChunkBin.mock.calls[1]?.[0]).toBe('up-2');
    expect(uploadChunkBin.mock.calls[1]?.[1]).toBe(0);
    expect(uploadFinish).toHaveBeenCalledWith('up-2');
    expect(clearResume).toHaveBeenCalledTimes(2);
    expect(onResumeCleared).toHaveBeenCalledTimes(2);
    expect(background.complete).toHaveBeenCalledTimes(1);
    expect(background.fail).not.toHaveBeenCalled();
  });

  test('non-recoverable error notifies failure and throws', async () => {
    const bytes = bytesOf(4, 2);
    const stream = makeStream(bytes);
    const error = new Error('window full') as Error & {
      status?: number;
      code?: string;
    };
    error.status = 409;
    error.code = 'window-exceeded';
    const uploadBegin = jest.fn(async () => ({
      ok: true as const,
      uploadId: 'up-1',
      chunkSize: 4,
      maxChunkSize: 8,
      wire: 'bin' as const,
    }));
    const uploadChunk = jest.fn();
    const uploadChunkBin = jest.fn(async () => {
      throw error;
    });
    const uploadFinish = jest.fn();
    const client: UploadClient = {
      uploadBegin,
      uploadChunk,
      uploadChunkBin,
      uploadFinish,
    };
    const background = makeBackground();

    await expect(
      runStreamUpload({
        client,
        file: {
          name: 'f.bin',
          size: bytes.length,
          localUri: '/cache/f.bin',
          fileHash: 'hash',
        },
        openStream: async () => stream.handle,
        writeResume: async () => undefined,
        clearResume: async () => undefined,
        background,
        errorMessage: err =>
          err instanceof Error ? err.message : String(err),
      }),
    ).rejects.toThrow('window full');

    expect(uploadBegin).toHaveBeenCalledTimes(1);
    expect(uploadFinish).not.toHaveBeenCalled();
    expect(background.fail).toHaveBeenCalledWith({
      name: 'f.bin',
      message: 'window full',
    });
    expect(background.stop).not.toHaveBeenCalled();
  });

  test('cancellation stops without finish and stops background', async () => {
    const bytes = bytesOf(8, 3);
    const stream = makeStream(bytes);
    let active = true;
    const uploadBegin = jest.fn(async () => ({
      ok: true as const,
      uploadId: 'up-1',
      chunkSize: 4,
      maxChunkSize: 8,
      wire: 'bin' as const,
    }));
    const uploadChunk = jest.fn();
    const uploadChunkBin = jest.fn(
      async (_id: string, offset: number, piece: Uint8Array) => {
        active = false;
        return { ok: true as const, received: offset + piece.length };
      },
    );
    const uploadFinish = jest.fn();
    const client: UploadClient = {
      uploadBegin,
      uploadChunk,
      uploadChunkBin,
      uploadFinish,
    };
    const background = makeBackground();
    const records: UploadResumeRecord[] = [];

    const outcome = await runStreamUpload({
      client,
      file: {
        name: 'f.bin',
        size: bytes.length,
        localUri: '/cache/f.bin',
        fileHash: 'hash',
      },
      openStream: async () => stream.handle,
      writeResume: async record => {
        records.push(record);
      },
      clearResume: async () => undefined,
      background,
      isActive: () => active,
    });

    expect(outcome).toEqual({ status: 'cancelled' });
    expect(uploadChunkBin).toHaveBeenCalledTimes(1);
    expect(uploadFinish).not.toHaveBeenCalled();
    expect(records).toHaveLength(1);
    expect(background.stop).toHaveBeenCalledTimes(1);
    expect(background.fail).not.toHaveBeenCalled();
    expect(stream.isClosed()).toBe(true);
  });

  test('empty chunk read throws empty-chunk and notifies failure', async () => {
    const uploadBegin = jest.fn(async () => ({
      ok: true as const,
      uploadId: 'up-1',
      chunkSize: 4,
      maxChunkSize: 8,
      wire: 'bin' as const,
    }));
    const uploadFinish = jest.fn();
    const client: UploadClient = {
      uploadBegin,
      uploadChunk: jest.fn(),
      uploadChunkBin: jest.fn(),
      uploadFinish,
    };
    const background = makeBackground();
    const emptyHandle: StreamFileHandle = {
      path: '/cache/e.bin',
      size: 4,
      read: async () => new Uint8Array(0),
      hash: async () => 'hash',
      close: async () => undefined,
    };

    await expect(
      runStreamUpload({
        client,
        file: {
          name: 'e.bin',
          size: 4,
          localUri: '/cache/e.bin',
          fileHash: 'hash',
        },
        openStream: async () => emptyHandle,
        writeResume: async () => undefined,
        clearResume: async () => undefined,
        background,
      }),
    ).rejects.toMatchObject({ code: 'empty-chunk' });
    expect(background.fail).toHaveBeenCalledTimes(1);
    expect(uploadFinish).not.toHaveBeenCalled();
  });

  test('helper error classification and dest path normalization', () => {
    expect(normalizeDestPath(' /tmp/out/ ')).toBe('/tmp/out');
    expect(normalizeDestPath('/')).toBe('/');
    expect(normalizeDestPath('')).toBe('');
    expect(errorCode({ code: 'unknown-upload' })).toBe('unknown-upload');
    expect(isRecoverableUploadError({ status: 404 })).toBe(true);
    expect(isRecoverableUploadError({ status: 409 })).toBe(true);
    expect(
      isRecoverableUploadError({ status: 409, code: 'window-exceeded' }),
    ).toBe(false);
    expect(isRecoverableUploadError({ status: 400 })).toBe(false);
  });
});

function makeBackgroundNative() {
  const notifications = {
    createChannel: jest.fn(async () => undefined),
    getPermissionStatus: jest.fn(
      async (): Promise<'granted' | 'denied' | 'prompt' | 'unavailable'> =>
        'prompt',
    ),
    requestPermission: jest.fn(
      async (): Promise<'granted' | 'denied' | 'prompt' | 'unavailable'> =>
        'granted',
    ),
    show: jest.fn(async () => 1),
    cancel: jest.fn(async () => undefined),
    cancelAll: jest.fn(async () => undefined),
    getPendingClick: jest.fn(async () => null),
    clearPendingClick: jest.fn(async () => undefined),
    onNotificationClick: jest.fn(() => () => undefined),
  };
  const keepAlive = {
    start: jest.fn(async () => true),
    stop: jest.fn(async () => undefined),
    isRunning: jest.fn(async () => false),
  };
  return {
    native: {
      notifications,
      keepAlive,
    } as unknown as Pick<SystemNative, 'notifications' | 'keepAlive'>,
    notifications,
    keepAlive,
  };
}

const keyT: TranslateFn = (key, params) =>
  params ? `${key}:${JSON.stringify(params)}` : String(key);

describe('uploadBackground', () => {
  test('Android starts keepAlive and sends throttled progress/completion notifications', async () => {
    const { native, notifications, keepAlive } = makeBackgroundNative();
    let stamp = 1000;
    const background = createUploadBackground({
      platform: 'android',
      native,
      t: keyT,
      now: () => stamp,
      throttleMs: 750,
    });
    expect(background.supported).toBe(true);

    await background.start({ name: 'a.bin', size: 100 });
    expect(notifications.getPermissionStatus).toHaveBeenCalledTimes(1);
    expect(notifications.requestPermission).toHaveBeenCalledTimes(1);
    expect(keepAlive.isRunning).toHaveBeenCalledTimes(1);
    expect(keepAlive.start).toHaveBeenCalledWith({
      title: 'upload.background.serviceTitle',
      body: 'upload.background.serviceBody:{"name":"a.bin"}',
    });
    expect(notifications.show).toHaveBeenCalledTimes(1);
    expect(notifications.show).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: UPLOAD_PROGRESS_NOTIFICATION_ID,
        channelId: 'dsh_downloads',
        ongoing: true,
        autoCancel: false,
        silent: true,
        data: expect.objectContaining({
          type: 'upload',
          screen: 'upload',
        }),
      }),
    );

    stamp = 1500;
    await background.progress({ name: 'a.bin', received: 50, size: 100 });
    expect(notifications.show).toHaveBeenCalledTimes(1);
    stamp = 1800;
    await background.progress({ name: 'a.bin', received: 50, size: 100 });
    expect(notifications.show).toHaveBeenCalledTimes(2);
    expect(notifications.show).toHaveBeenLastCalledWith(
      expect.objectContaining({
        body: 'upload.notify.progressBody:{"received":50,"total":100,"percent":50}',
      }),
    );
    stamp = 1900;
    await background.progress({ name: 'a.bin', received: 100, size: 100 });
    expect(notifications.show).toHaveBeenCalledTimes(3);

    await background.complete({
      name: 'a.bin',
      path: '/mock/inbox/a.bin',
      bytes: 100,
    });
    expect(notifications.cancel).toHaveBeenCalledWith(
      UPLOAD_PROGRESS_NOTIFICATION_ID,
    );
    expect(keepAlive.stop).toHaveBeenCalledTimes(1);
    expect(notifications.show).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: UPLOAD_RESULT_NOTIFICATION_ID,
        channelId: 'dsh_downloads',
        autoCancel: true,
        data: expect.objectContaining({
          type: 'uploadComplete',
          screen: 'inbox',
        }),
      }),
    );
  });

  test('does not stop keepAlive when it was already running before upload', async () => {
    const { native, notifications, keepAlive } = makeBackgroundNative();
    keepAlive.isRunning.mockResolvedValueOnce(true);
    const background = createUploadBackground({
      platform: 'android',
      native,
      t: keyT,
      now: () => 0,
    });
    notifications.getPermissionStatus.mockResolvedValueOnce('granted');
    await background.start({ name: 'a.bin', size: 10 });
    expect(keepAlive.start).not.toHaveBeenCalled();
    await background.complete({ name: 'a.bin', path: '/x', bytes: 10 });
    expect(keepAlive.stop).not.toHaveBeenCalled();
  });

  test('fail sends failure notification and stop cancels progress', async () => {
    const { native, notifications, keepAlive } = makeBackgroundNative();
    notifications.getPermissionStatus.mockResolvedValueOnce('granted');
    const background = createUploadBackground({
      platform: 'android',
      native,
      t: keyT,
      now: () => 0,
    });
    await background.start({ name: 'a.bin', size: 10 });
    await background.fail({ name: 'a.bin', message: 'boom' });
    expect(notifications.cancel).toHaveBeenCalledWith(
      UPLOAD_PROGRESS_NOTIFICATION_ID,
    );
    expect(keepAlive.stop).toHaveBeenCalledTimes(1);
    expect(notifications.show).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: UPLOAD_RESULT_NOTIFICATION_ID,
        data: expect.objectContaining({
          type: 'uploadFailed',
          screen: 'upload',
        }),
      }),
    );

    keepAlive.isRunning.mockResolvedValueOnce(false);
    await background.start({ name: 'b.bin', size: 10 });
    await background.stop();
    expect(notifications.cancel).toHaveBeenCalledTimes(2);
    expect(keepAlive.stop).toHaveBeenCalledTimes(2);
  });

  test('native notification/keepAlive failures are swallowed', async () => {
    const { native, notifications, keepAlive } = makeBackgroundNative();
    notifications.getPermissionStatus.mockRejectedValueOnce(new Error('no perm'));
    notifications.show.mockRejectedValue(new Error('show failed'));
    keepAlive.start.mockRejectedValueOnce(new Error('fg failed'));
    notifications.cancel.mockRejectedValue(new Error('cancel failed'));
    keepAlive.stop.mockRejectedValueOnce(new Error('stop failed'));
    const background = createUploadBackground({
      platform: 'android',
      native,
      t: keyT,
      now: () => 0,
    });
    await expect(
      background.start({ name: 'a.bin', size: 1 }),
    ).resolves.toBeUndefined();
    await expect(
      background.progress({ name: 'a.bin', received: 1, size: 1 }),
    ).resolves.toBeUndefined();
    await expect(
      background.complete({ name: 'a.bin', path: '/x', bytes: 1 }),
    ).resolves.toBeUndefined();
    await expect(
      background.fail({ name: 'a.bin', message: 'x' }),
    ).resolves.toBeUndefined();
    await expect(background.stop()).resolves.toBeUndefined();
  });

  test('iOS degrades without calling native keepAlive or notifications', async () => {
    const { native, notifications, keepAlive } = makeBackgroundNative();
    const background = createUploadBackground({
      platform: 'ios',
      native,
      t: keyT,
    });
    expect(background.supported).toBe(false);
    await background.start({ name: 'a.bin', size: 10 });
    await background.progress({ name: 'a.bin', received: 5, size: 10 });
    await background.complete({ name: 'a.bin', path: '/x', bytes: 10 });
    await background.fail({ name: 'a.bin', message: 'x' });
    await background.stop();
    expect(keepAlive.start).not.toHaveBeenCalled();
    expect(keepAlive.stop).not.toHaveBeenCalled();
    expect(notifications.show).not.toHaveBeenCalled();
    expect(notifications.requestPermission).not.toHaveBeenCalled();
  });

  test('resolveUploadNotificationRoute maps upload notifications and ignores others', () => {
    expect(
      resolveUploadNotificationRoute({ type: 'upload', screen: 'upload' }),
    ).toBe('Upload');
    expect(
      resolveUploadNotificationRoute({ type: 'uploadComplete', screen: 'inbox' }),
    ).toBe('Inbox');
    expect(
      resolveUploadNotificationRoute({ type: 'uploadFailed', screen: 'upload' }),
    ).toBe('Upload');
    expect(resolveUploadNotificationRoute({ type: 'uploadComplete' })).toBe(
      'Inbox',
    );
    expect(resolveUploadNotificationRoute({ type: 'upload' })).toBe('Upload');
    expect(resolveUploadNotificationRoute({ type: 'download' })).toBeNull();
    expect(resolveUploadNotificationRoute({ type: 'keepalive' })).toBeNull();
    expect(resolveUploadNotificationRoute(null)).toBeNull();
    expect(resolveUploadNotificationRoute(undefined)).toBeNull();
  });
});

describe('uploadEvents controller', () => {
  beforeEach(() => {
    clearSharedQueue();
    jest.clearAllMocks();
  });

  function makeHarness() {
    const state = {
      ready: false,
      current: undefined as string | undefined,
      routes: [] as string[],
      navigated: [] as string[],
    };
    const navigation: UploadNavigationTarget = {
      isReady: () => state.ready,
      currentRouteName: () => state.current,
      hasRoute: route => state.routes.includes(route),
      navigate: route => {
        state.navigated.push(route);
      },
    };
    let sharedListener: ((payloads: SharedPayload[]) => void) | null = null;
    let clickListener: ((click: NotificationClickPayload) => void) | null =
      null;
    let appListener: ((nextState: string) => void) | null = null;
    const unsubShared = jest.fn();
    const unsubClick = jest.fn();
    const appStateRemove = jest.fn();
    const native = {
      receivedShares: {
        drain: jest.fn(async () => [] as SharedPayload[]),
        onShared: jest.fn(
          (listener: (payloads: SharedPayload[]) => void) => {
            sharedListener = listener;
            return () => {
              sharedListener = null;
              unsubShared();
            };
          },
        ),
      },
      notifications: {
        onNotificationClick: jest.fn(
          (listener: (click: NotificationClickPayload) => void) => {
            clickListener = listener;
            return () => {
              clickListener = null;
              unsubClick();
            };
          },
        ),
        getPendingClick: jest.fn(
          async () => null as NotificationClickPayload | null,
        ),
        clearPendingClick: jest.fn(async () => undefined),
      },
    };
    const appState = {
      addEventListener: jest.fn(
        (_type: 'change', listener: (nextState: string) => void) => {
          appListener = listener;
          return {
            remove: () => {
              appListener = null;
              appStateRemove();
            },
          };
        },
      ),
    };
    const controller = createUploadEventController({
      navigation,
      native,
      appState,
    });
    return {
      state,
      navigation,
      native,
      appState,
      controller,
      unsubShared,
      unsubClick,
      appStateRemove,
      emitShared: (payloads: SharedPayload[]) => sharedListener?.(payloads),
      emitClick: (click: NotificationClickPayload) => clickListener?.(click),
      emitAppState: (next: string) => appListener?.(next),
    };
  }

  test('navigates to Upload for drained or shared payloads and queues files', async () => {
    const h = makeHarness();
    h.state.ready = true;
    h.state.routes = ['Upload', 'Inbox'];
    h.native.receivedShares.drain.mockResolvedValueOnce([payload()]);
    h.controller.start();
    await flush();
    expect(h.state.navigated).toEqual(['Upload']);
    expect(getSharedQueue()).toHaveLength(1);

    clearSharedQueue();
    h.emitShared([
      payload({
        id: 'p2',
        files: [
          {
            uri: 'content://media/2',
            name: 'b.txt',
            mimeType: 'text/plain',
          },
        ],
      }),
    ]);
    expect(h.state.navigated).toEqual(['Upload', 'Upload']);
    expect(getSharedQueue()[0]?.name).toBe('b.txt');
    h.controller.stop();
  });

  test('holds pending navigation until nav ready and Upload route exists', async () => {
    const h = makeHarness();
    h.state.ready = false;
    h.native.receivedShares.drain.mockResolvedValueOnce([payload()]);
    h.controller.start();
    await flush();
    expect(h.state.navigated).toEqual([]);

    h.state.ready = true;
    h.state.routes = ['Connect'];
    h.controller.retryPending();
    expect(h.state.navigated).toEqual([]);

    h.state.routes = ['Upload', 'Inbox'];
    h.controller.retryPending();
    expect(h.state.navigated).toEqual(['Upload']);
    h.controller.stop();
  });

  test('does not navigate when already on target route', () => {
    const h = makeHarness();
    h.state.ready = true;
    h.state.current = 'Upload';
    h.state.routes = ['Upload', 'Inbox'];
    h.controller.handleSharedPayloads([payload()]);
    expect(h.state.navigated).toEqual([]);
    expect(getSharedQueue()).toHaveLength(1);
  });

  test('foreground change drains shares; background does not', async () => {
    const h = makeHarness();
    h.state.ready = true;
    h.state.routes = ['Upload', 'Inbox'];
    h.controller.start();
    await flush();
    expect(h.native.receivedShares.drain).toHaveBeenCalledTimes(1);

    h.emitAppState('background');
    expect(h.native.receivedShares.drain).toHaveBeenCalledTimes(1);
    h.emitAppState('active');
    expect(h.native.receivedShares.drain).toHaveBeenCalledTimes(2);
    await flush();
    h.controller.stop();
  });

  test('handles notification clicks, pending click, and ignores non-upload clicks', async () => {
    const h = makeHarness();
    h.state.ready = true;
    h.state.routes = ['Upload', 'Inbox'];
    h.controller.start();
    await flush();

    h.emitClick({ id: 1, data: { type: 'uploadComplete', screen: 'inbox' } });
    expect(h.state.navigated).toEqual(['Inbox']);
    h.emitClick({ id: 2, data: { type: 'download', screen: 'downloads' } });
    h.emitClick({ id: 3 });
    expect(h.state.navigated).toEqual(['Inbox']);
    h.controller.stop();

    const pending = makeHarness();
    pending.state.ready = true;
    pending.state.routes = ['Upload', 'Inbox'];
    pending.native.notifications.getPendingClick.mockResolvedValueOnce({
      id: 9,
      data: { type: 'upload', screen: 'upload' },
    });
    pending.controller.start();
    await flush();
    expect(pending.native.notifications.clearPendingClick).toHaveBeenCalledTimes(1);
    expect(pending.state.navigated).toEqual(['Upload']);
    pending.controller.stop();

    const foreign = makeHarness();
    foreign.state.ready = true;
    foreign.state.routes = ['Upload', 'Inbox'];
    foreign.native.notifications.getPendingClick.mockResolvedValueOnce({
      id: 10,
      data: { type: 'download' },
    });
    foreign.controller.start();
    await flush();
    expect(
      foreign.native.notifications.clearPendingClick,
    ).not.toHaveBeenCalled();
    expect(foreign.state.navigated).toEqual([]);
    foreign.controller.stop();
  });

  test('stop unsubscribes shared, notification and app state listeners', () => {
    const h = makeHarness();
    h.controller.start();
    h.controller.stop();
    expect(h.unsubShared).toHaveBeenCalledTimes(1);
    expect(h.unsubClick).toHaveBeenCalledTimes(1);
    expect(h.appStateRemove).toHaveBeenCalledTimes(1);
  });
});

describe('screens render shared entries', () => {
  beforeEach(() => {
    clearSharedQueue();
    jest.clearAllMocks();
  });

  test('UploadScreen shows shared queue card and stream hint', () => {
    addSharedEntries(sharedFileEntries([payload()]));
    const html = renderToStaticMarkup(
      <ThemeProvider>
        <I18nProvider>
          <UploadScreen />
        </I18nProvider>
      </ThemeProvider>,
    );
    expect(html).toContain('来自分享');
    expect(html).toContain('report.pdf');
    expect(html).toContain('1 个文件');
    expect(html).toContain('来自系统分享');
    expect(html).toContain('流式读取');
  });

  test('InboxScreen shows shared entry marker and empty state', () => {
    addSharedEntries(sharedFileEntries([payload()]));
    const withEntries = renderToStaticMarkup(
      <ThemeProvider>
        <I18nProvider>
          <InboxScreen />
        </I18nProvider>
      </ThemeProvider>,
    );
    expect(withEntries).toContain('来自分享');
    expect(withEntries).toContain('report.pdf');
    expect(withEntries).toContain('去上传');
    expect(withEntries).toContain('1 个文件');

    clearSharedQueue();
    const empty = renderToStaticMarkup(
      <ThemeProvider>
        <I18nProvider>
          <InboxScreen />
        </I18nProvider>
      </ThemeProvider>,
    );
    expect(empty).toContain('来自分享');
    expect(empty).toContain('暂无来自分享的文件');
    expect(empty).toContain('0 个文件');
  });

  test('translate resolves new upload keys in zh-CN and en', () => {
    for (const key of [
      'upload.share.queueTitle',
      'upload.share.queueHint',
      'upload.share.inboxHint',
      'upload.share.empty',
      'upload.share.openUpload',
      'upload.stream.hint',
      'upload.stream.hashFailed',
      'upload.background.iosHint',
      'upload.background.keepAliveHint',
      'upload.notify.completeTitle',
      'upload.notify.failedBody',
    ] as const) {
      expect(translate('zh-CN', key)).not.toBe(key);
      expect(translate('en', key)).not.toBe(key);
    }
    expect(translate('zh-CN', 'upload.share.count', { count: 2 })).toBe(
      '2 个文件',
    );
    expect(translate('en', 'upload.share.count', { count: 2 })).toBe(
      '2 file(s)',
    );
  });
});
