/**
 * T5 流式文件读取与增量哈希测试：用内存文件模拟 react-native-blob-util 的偏移读取，
 * 验证分块读取有界、增量 SHA-256 与一次性结果一致、错误码与清理行为。
 */

jest.mock('react-native-blob-util', () => {
  const files = new Map<string, Uint8Array>();
  const readCalls: Array<{
    path: string;
    position?: number;
    length?: number;
    encoding?: string;
  }> = [];
  const failStat = new Set<string>();
  const fs = {
    exists: jest.fn(async (path: string) => files.has(path)),
    stat: jest.fn(async (path: string) => {
      if (failStat.has(path)) {
        throw new Error('stat failed');
      }
      const data = files.get(path);
      if (!data) {
        const error = new Error('not found') as Error & { code?: string };
        error.code = 'ENOENT';
        throw error;
      }
      return { size: data.length };
    }),
    read: jest.fn(
      async (
        path: string,
        options: { position?: number; length?: number; encoding?: string },
      ) => {
        readCalls.push({
          path,
          position: options.position,
          length: options.length,
          encoding: options.encoding,
        });
        const data = files.get(path);
        if (!data) {
          const error = new Error('not found') as Error & { code?: string };
          error.code = 'ENOENT';
          throw error;
        }
        const start = options.position ?? 0;
        const end =
          options.length === undefined
            ? data.length
            : Math.min(data.length, start + options.length);
        const slice = data.subarray(start, end);
        if (options.encoding === 'bytes') {
          return new Uint8Array(slice);
        }
        if (options.encoding === 'base64') {
          return (
            jest.requireActual('../src/core/bytes') as typeof import('../src/core/bytes')
          ).b64Encode(slice);
        }
        return Array.from(slice).map(code => String.fromCharCode(code)).join('');
      },
    ),
    readFile: jest.fn(async (path: string, encoding?: string) => {
      const data = files.get(path);
      if (!data) {
        throw new Error('not found');
      }
      return encoding === 'base64'
        ? (
            jest.requireActual('../src/core/bytes') as typeof import('../src/core/bytes')
          ).b64Encode(data)
        : Array.from(data).map(code => String.fromCharCode(code)).join('');
    }),
    unlink: jest.fn(async (path: string) => {
      files.delete(path);
    }),
  };
  return {
    __esModule: true,
    default: { fs, __files: files, __readCalls: readCalls, __failStat: failStat },
  };
});

import { sha256 } from '@noble/hashes/sha2.js';
import ReactNativeBlobUtil from 'react-native-blob-util';

import { hexEncode } from '../src/core/bytes';
import {
  STREAM_HASH_CHUNK_SIZE,
  fileExists,
  fileSize,
  hashFileIncremental,
  normalizeLocalPath,
  openStreamFile,
  readFileChunk,
  unlinkFile,
} from '../src/core/streamFile';

interface MockBlob {
  fs: {
    read: jest.Mock;
    readFile: jest.Mock;
    exists: jest.Mock;
    stat: jest.Mock;
    unlink: jest.Mock;
  };
  __files: Map<string, Uint8Array>;
  __readCalls: Array<{
    path: string;
    position?: number;
    length?: number;
    encoding?: string;
  }>;
  __failStat: Set<string>;
}

const blob = ReactNativeBlobUtil as unknown as MockBlob;

function bytesOf(size: number, seed = 1): Uint8Array {
  const out = new Uint8Array(size);
  let x = seed >>> 0;
  for (let i = 0; i < size; i += 1) {
    x = (x * 1103515245 + 12345) >>> 0;
    out[i] = x >>> 24;
  }
  return out;
}

function sha256Hex(bytes: Uint8Array): string {
  return hexEncode(sha256(bytes));
}

describe('streamFile', () => {
  beforeEach(() => {
    blob.__files.clear();
    blob.__readCalls.length = 0;
    blob.__failStat.clear();
    blob.fs.read.mockClear();
    blob.fs.readFile.mockClear();
    blob.fs.exists.mockClear();
    blob.fs.stat.mockClear();
    blob.fs.unlink.mockClear();
  });

  test('normalizeLocalPath strips file:// only', () => {
    expect(normalizeLocalPath('file:///data/cache/a.bin')).toBe(
      '/data/cache/a.bin',
    );
    expect(normalizeLocalPath('/data/cache/a.bin')).toBe('/data/cache/a.bin');
    expect(normalizeLocalPath('content://media/1')).toBe('content://media/1');
    expect(normalizeLocalPath('')).toBe('');
  });

  test('readFileChunk reads only the requested offset range', async () => {
    const data = bytesOf(16);
    blob.__files.set('/cache/a.bin', data);

    await expect(readFileChunk('file:///cache/a.bin', 4, 5)).resolves.toEqual(
      data.subarray(4, 9),
    );
    expect(blob.__readCalls).toEqual([
      {
        path: '/cache/a.bin',
        position: 4,
        length: 5,
        encoding: 'bytes',
      },
    ]);

    // 越过文件尾只返回已有字节；length=0 不发读取调用。
    await expect(readFileChunk('/cache/a.bin', 14, 10)).resolves.toEqual(
      data.subarray(14),
    );
    const callsBefore = blob.__readCalls.length;
    await expect(readFileChunk('/cache/a.bin', 0, 0)).resolves.toEqual(
      new Uint8Array(0),
    );
    expect(blob.__readCalls.length).toBe(callsBefore);
  });

  test('readFileChunk rejects invalid ranges and missing paths', async () => {
    blob.__files.set('/cache/a.bin', bytesOf(4));
    await expect(readFileChunk('/cache/a.bin', -1, 2)).rejects.toMatchObject({
      code: 'E_STREAM_BAD_RANGE',
    });
    await expect(readFileChunk('/cache/a.bin', 0, -2)).rejects.toMatchObject({
      code: 'E_STREAM_BAD_RANGE',
    });
    await expect(readFileChunk('', 0, 2)).rejects.toMatchObject({
      code: 'E_STREAM_NOT_FOUND',
    });
  });

  test('fileExists / fileSize report real metadata', async () => {
    blob.__files.set('/cache/a.bin', bytesOf(9));
    await expect(fileExists('file:///cache/a.bin')).resolves.toBe(true);
    await expect(fileExists('/cache/missing.bin')).resolves.toBe(false);
    await expect(fileSize('file:///cache/a.bin')).resolves.toBe(9);
    await expect(fileSize('/cache/missing.bin')).rejects.toMatchObject({
      code: 'E_STREAM_READ',
    });
  });

  test('hashFileIncremental matches one-shot SHA-256 with bounded reads', async () => {
    const data = bytesOf(4096 + 777, 7);
    blob.__files.set('/cache/big.bin', data);
    const progress: Array<[number, number]> = [];
    const result = await hashFileIncremental('/cache/big.bin', {
      chunkSize: 1024,
      onProgress: (read, total) => progress.push([read, total]),
    });

    expect(result).toEqual({ hash: sha256Hex(data), size: data.length });
    expect(blob.__readCalls.length).toBeGreaterThan(1);
    for (const call of blob.__readCalls) {
      expect(call.encoding).toBe('bytes');
      expect(call.length).toBeLessThanOrEqual(1024);
      expect(call.position).toBeGreaterThanOrEqual(0);
    }
    expect(progress).toEqual([
      [1024, data.length],
      [2048, data.length],
      [3072, data.length],
      [4096, data.length],
      [data.length, data.length],
    ]);
    expect(blob.fs.readFile).not.toHaveBeenCalled();
  });

  test('hashFileIncremental handles empty files and default chunk size', async () => {
    blob.__files.set('/cache/empty.bin', new Uint8Array(0));
    await expect(hashFileIncremental('/cache/empty.bin')).resolves.toEqual({
      hash: sha256Hex(new Uint8Array(0)),
      size: 0,
    });
    expect(blob.fs.read).not.toHaveBeenCalled();

    const data = bytesOf(2048, 3);
    blob.__files.set('/cache/small.bin', data);
    const result = await hashFileIncremental('/cache/small.bin');
    expect(result.hash).toBe(sha256Hex(data));
    expect(blob.__readCalls[0]?.length).toBeLessThanOrEqual(
      STREAM_HASH_CHUNK_SIZE,
    );
  });

  test('hashFileIncremental reports unexpected EOF when file shrinks', async () => {
    blob.__files.set('/cache/shrink.bin', bytesOf(100));
    await expect(
      hashFileIncremental('/cache/shrink.bin', { size: 500, chunkSize: 100 }),
    ).rejects.toMatchObject({ code: 'E_STREAM_EOF' });
  });

  test('openStreamFile exposes size, bounded read and streaming hash', async () => {
    const data = bytesOf(1500, 11);
    blob.__files.set('/cache/open.bin', data);
    const handle = await openStreamFile('file:///cache/open.bin', 999999);
    expect(handle.path).toBe('/cache/open.bin');
    expect(handle.size).toBe(data.length);
    await expect(handle.read(100, 50)).resolves.toEqual(
      data.subarray(100, 150),
    );
    await expect(handle.hash({ chunkSize: 512 })).resolves.toBe(sha256Hex(data));
    await expect(handle.close()).resolves.toBeUndefined();
    for (const call of blob.__readCalls) {
      expect((call.length ?? 0) <= 512 || call.length === 50).toBe(true);
    }
  });

  test('openStreamFile rejects missing files and falls back to size hint', async () => {
    await expect(openStreamFile('/cache/none.bin')).rejects.toMatchObject({
      code: 'E_STREAM_NOT_FOUND',
    });

    blob.__files.set('/cache/hint.bin', bytesOf(8));
    blob.__failStat.add('/cache/hint.bin');
    const handle = await openStreamFile('/cache/hint.bin', 8);
    expect(handle.size).toBe(8);
    await expect(handle.read(0, 4)).resolves.toEqual(
      (blob.__files.get('/cache/hint.bin') as Uint8Array).subarray(0, 4),
    );
  });

  test('unlinkFile removes existing cache files and ignores misses', async () => {
    blob.__files.set('/cache/a.bin', bytesOf(1));
    await unlinkFile('file:///cache/a.bin');
    expect(blob.__files.has('/cache/a.bin')).toBe(false);
    await expect(unlinkFile('/cache/missing.bin')).resolves.toBeUndefined();
    await expect(unlinkFile('')).resolves.toBeUndefined();
  });
});
