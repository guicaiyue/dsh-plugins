jest.mock('react-native-blob-util', () => ({
  __esModule: true,
  default: {
    fs: {
      dirs: { CacheDir: '/tmp/cache', DocumentDir: '/tmp/docs' },
      writeFile: jest.fn(async () => 0),
      appendFile: jest.fn(async () => 0),
      unlink: jest.fn(async () => undefined),
      readFile: jest.fn(async () => ''),
      cp: jest.fn(async () => undefined),
      exists: jest.fn(async () => true),
    },
    media: { copyToMediaStore: jest.fn(async () => 'content://downloads/file') },
    android: { actionViewIntent: jest.fn(async () => undefined) },
    ios: { presentOpenInMenu: jest.fn(async () => undefined) },
  },
}));

import ReactNativeBlobUtil from 'react-native-blob-util';

import { ApiError, type MobileClient } from '../src/api/client';
import { b64Encode } from '../src/core/bytes';
import {
  classifyDownloadError,
  createBlobTempWriter,
  createCancelToken,
  createViewerRangeReader,
  downloadFileToTemp,
  DownloadError,
  streamDownloadToTemp,
  type TempFileWriter,
} from '../src/core/fileDownload';

const blob = ReactNativeBlobUtil as unknown as {
  fs: {
    writeFile: jest.Mock;
    appendFile: jest.Mock;
    unlink: jest.Mock;
  };
};

function makeWriter(path = '/tmp/cache/out.bin') {
  const chunks: Uint8Array[] = [];
  const writer: TempFileWriter = {
    path,
    write: jest.fn(async (bytes: Uint8Array) => {
      chunks.push(bytes);
    }),
    abort: jest.fn(async () => undefined),
  };
  return { writer, chunks };
}

function concatChunks(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function makeData(length: number): Uint8Array {
  const data = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) {
    data[i] = i % 251;
  }
  return data;
}

function makeRangeReader(
  data: Uint8Array,
  options: { reportSize?: boolean; contentType?: string } = {},
) {
  return jest.fn(async (offset: number, length: number) => {
    const bytes = data.slice(offset, offset + length);
    return {
      bytes,
      ...(options.reportSize === false ? {} : { size: data.length }),
      ...(options.contentType ? { contentType: options.contentType } : {}),
    };
  });
}

describe('classifyDownloadError', () => {
  test('maps ApiError status/code to categories', () => {
    expect(classifyDownloadError(new ApiError(0, 'network', 'down'))).toBe('network');
    expect(classifyDownloadError(new ApiError(403, 'outside-allowed', 'no'))).toBe('forbidden');
    expect(classifyDownloadError(new ApiError(404, 'missing', 'gone'))).toBe('missing');
    expect(classifyDownloadError(new ApiError(413, 'too-large', 'big'))).toBe('too-large');
    expect(classifyDownloadError(new ApiError(416, 'bad-range', 'range'))).toBe('range');
    expect(classifyDownloadError(new ApiError(400, 'bad-length', 'range'))).toBe('range');
    expect(classifyDownloadError(new ApiError(500, 'http-error', 'boom'))).toBe('server');
    expect(classifyDownloadError(new ApiError(429, 'rate', 'slow'))).toBe('server');
  });

  test('maps DownloadError, storage, unsupported and network errors', () => {
    expect(classifyDownloadError(new DownloadError('cancelled', 'cancel'))).toBe('cancelled');
    const storage = Object.assign(new Error('denied'), { code: 'E_STORAGE_PERMISSION' });
    expect(classifyDownloadError(storage)).toBe('storage');
    expect(classifyDownloadError(Object.assign(new Error('no'), { code: 'ENOSPC' }))).toBe('storage');
    expect(classifyDownloadError(Object.assign(new Error('no'), { code: 'E_UNSUPPORTED' }))).toBe(
      'unsupported',
    );
    expect(classifyDownloadError(new TypeError('Network request failed'))).toBe('network');
    expect(classifyDownloadError(new Error('boom'))).toBe('unknown');
  });
});

describe('streamDownloadToTemp', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('reads aligned chunks, writes incrementally and reports progress', async () => {
    const data = makeData(300 * 1024 + 123);
    const readRange = makeRangeReader(data, { contentType: 'application/pdf; charset=binary' });
    const { writer, chunks } = makeWriter();
    const progress: Array<{ bytes: number; total?: number; fraction?: number }> = [];
    const result = await streamDownloadToTemp({
      fileName: 'report.pdf',
      mimeType: 'application/pdf',
      readRange,
      writer,
      onProgress: event => {
        progress.push({ bytes: event.bytes, total: event.total, fraction: event.fraction });
      },
    });

    expect(readRange).toHaveBeenCalledTimes(2);
    expect(readRange.mock.calls[0]).toEqual([0, 256 * 1024]);
    expect(readRange.mock.calls[1]).toEqual([256 * 1024, 123 + 44 * 1024]);
    expect(readRange.mock.calls[1][1] % (64 * 1024)).not.toBe(0);
    expect(concatChunks(chunks)).toEqual(data);
    expect(writer.abort).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      path: '/tmp/cache/out.bin',
      uri: 'file:///tmp/cache/out.bin',
      fileName: 'report.pdf',
      mimeType: 'application/pdf',
      contentType: 'application/pdf',
      bytes: data.length,
      totalBytes: data.length,
    });
    expect(progress).toHaveLength(2);
    expect(progress[0]).toMatchObject({ bytes: 256 * 1024, total: data.length });
    expect(progress[0].fraction).toBeCloseTo((256 * 1024) / data.length, 5);
    expect(progress[1]).toEqual({ bytes: data.length, total: data.length, fraction: 1 });
  });

  test('stops on a short chunk when total size is unknown', async () => {
    const data = makeData(100);
    const readRange = makeRangeReader(data, { reportSize: false });
    const { writer, chunks } = makeWriter();
    const result = await streamDownloadToTemp({
      fileName: 'short.bin',
      readRange,
      writer,
    });
    expect(readRange).toHaveBeenCalledTimes(1);
    expect(readRange.mock.calls[0]).toEqual([0, 256 * 1024]);
    expect(concatChunks(chunks)).toEqual(data);
    expect(result.bytes).toBe(100);
    expect(result.totalBytes).toBe(100);
  });

  test('handles zero-byte files without requesting ranges', async () => {
    const readRange = jest.fn(async () => ({ bytes: new Uint8Array(0), size: 0 }));
    const { writer, chunks } = makeWriter();
    const events: Array<{ bytes: number; total?: number; fraction?: number }> = [];
    const result = await streamDownloadToTemp({
      fileName: 'empty.txt',
      totalBytes: 0,
      readRange,
      writer,
      onProgress: event => events.push(event),
    });
    expect(readRange).not.toHaveBeenCalled();
    expect(writer.write).toHaveBeenCalledTimes(1);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].length).toBe(0);
    expect(events).toEqual([
      { bytes: 0, total: 0, chunkBytes: 0, chunkIndex: 0, fraction: 1 },
    ]);
    expect(result.bytes).toBe(0);
    expect(result.totalBytes).toBe(0);
  });

  test('cancels between chunks and aborts the partial temp file', async () => {
    const data = makeData(700 * 1024);
    const readRange = makeRangeReader(data);
    const { writer } = makeWriter();
    const token = createCancelToken();
    const progress = jest.fn(() => token.cancel());
    await expect(
      streamDownloadToTemp({
        fileName: 'big.bin',
        readRange,
        writer,
        token,
        onProgress: progress,
      }),
    ).rejects.toMatchObject({ category: 'cancelled', code: 'E_CANCELLED' });
    expect(readRange).toHaveBeenCalledTimes(1);
    expect(progress).toHaveBeenCalledTimes(1);
    expect(writer.abort).toHaveBeenCalledTimes(1);
  });

  test('cancels before starting without reading ranges', async () => {
    const token = createCancelToken();
    token.cancel();
    const readRange = jest.fn(async () => ({ bytes: new Uint8Array(0), size: 0 }));
    const { writer } = makeWriter();
    await expect(
      streamDownloadToTemp({ fileName: 'x.bin', readRange, writer, token }),
    ).rejects.toMatchObject({ category: 'cancelled' });
    expect(readRange).not.toHaveBeenCalled();
    expect(writer.abort).toHaveBeenCalledTimes(1);
  });

  test('classifies read errors and cleans up', async () => {
    const readRange = jest.fn(async () => {
      throw new ApiError(403, 'outside-allowed', 'denied');
    });
    const { writer } = makeWriter();
    await expect(
      streamDownloadToTemp({ fileName: 'secret.txt', readRange, writer }),
    ).rejects.toMatchObject({
      category: 'forbidden',
      code: 'E_DOWNLOAD_FORBIDDEN',
      status: 403,
    });
    expect(writer.abort).toHaveBeenCalledTimes(1);
    expect(writer.write).not.toHaveBeenCalled();
  });

  test('rejects empty first chunk when total size is positive', async () => {
    const readRange = jest.fn(async () => ({ bytes: new Uint8Array(0), size: 100 }));
    const { writer } = makeWriter();
    await expect(
      streamDownloadToTemp({
        fileName: 'broken.bin',
        totalBytes: 100,
        readRange,
        writer,
      }),
    ).rejects.toMatchObject({ category: 'range', code: 'E_EMPTY_CHUNK' });
    expect(writer.abort).toHaveBeenCalledTimes(1);
  });
});

describe('createBlobTempWriter', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('writes first chunk with writeFile then appends and unlinks on abort', async () => {
    const writer = createBlobTempWriter('a/b.png', {
      tempDir: '/tmp/cache',
      now: () => 123,
      random: () => 0.5,
    });
    expect(writer.path).toContain('/tmp/cache/dsh-download-123-');
    expect(writer.path).toContain('a_b.png');
    await writer.write(new Uint8Array([1, 2]));
    expect(blob.fs.writeFile).toHaveBeenCalledWith(writer.path, b64Encode(new Uint8Array([1, 2])), 'base64');
    await writer.write(new Uint8Array([3]));
    expect(blob.fs.appendFile).toHaveBeenCalledWith(writer.path, b64Encode(new Uint8Array([3])), 'base64');
    await writer.abort();
    expect(blob.fs.unlink).toHaveBeenCalledWith(writer.path);
  });
});

describe('downloadFileToTemp and viewer range reader', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('uses sessionFile ranges for session artifacts', async () => {
    const data = makeData(100);
    const sessionFile = jest.fn(async () => ({ bytes: data, size: data.length }));
    const fileRead = jest.fn(async () => ({ bytes: data, size: data.length }));
    const { writer, chunks } = makeWriter();
    const client = { fileRead, sessionFile } as unknown as Pick<
      MobileClient,
      'fileRead' | 'sessionFile'
    >;
    const result = await downloadFileToTemp({
      client,
      source: 'session',
      sessionId: 's-1',
      path: '/mock/out.bin',
      writer,
    });
    expect(sessionFile).toHaveBeenCalledWith('s-1', '/mock/out.bin', {
      offset: 0,
      length: 256 * 1024,
    });
    expect(fileRead).not.toHaveBeenCalled();
    expect(concatChunks(chunks)).toEqual(data);
    expect(result.fileName).toBe('out.bin');
  });

  test('uses fileRead ranges for file browser entries', async () => {
    const data = makeData(64);
    const sessionFile = jest.fn(async () => ({ bytes: data, size: data.length }));
    const fileRead = jest.fn(async () => ({ bytes: data, size: data.length }));
    const { writer } = makeWriter();
    const client = { fileRead, sessionFile } as unknown as Pick<
      MobileClient,
      'fileRead' | 'sessionFile'
    >;
    await downloadFileToTemp({
      client,
      source: 'file',
      sessionId: 's-1',
      path: '/mock/workspace/a.txt',
      writer,
    });
    expect(fileRead).toHaveBeenCalledWith('/mock/workspace/a.txt', 's-1', 0, 256 * 1024);
    expect(sessionFile).not.toHaveBeenCalled();
  });

  test('viewer reader falls back from sessionFile 403 to fileRead and sticks to it', async () => {
    const data = new Uint8Array([1, 2, 3]);
    const sessionFile = jest.fn(async () => {
      throw new ApiError(403, 'outside-allowed', 'denied');
    });
    const fileRead = jest.fn(async () => ({ bytes: data, size: 3 }));
    const client = { fileRead, sessionFile } as unknown as Pick<
      MobileClient,
      'fileRead' | 'sessionFile'
    >;
    const reader = createViewerRangeReader(client, {
      sessionId: 's-1',
      path: '/other/workspace/a.pdf',
    });
    const first = await reader(0, 64 * 1024);
    const second = await reader(64 * 1024, 64 * 1024);
    expect(first.bytes).toEqual(data);
    expect(second.bytes).toEqual(data);
    expect(sessionFile).toHaveBeenCalledTimes(1);
    expect(fileRead).toHaveBeenCalledTimes(2);
  });

  test('viewer reader keeps sessionFile when it succeeds', async () => {
    const data = new Uint8Array([9]);
    const sessionFile = jest.fn(async () => ({ bytes: data, size: 1 }));
    const fileRead = jest.fn(async () => ({ bytes: data, size: 1 }));
    const client = { fileRead, sessionFile } as unknown as Pick<
      MobileClient,
      'fileRead' | 'sessionFile'
    >;
    const reader = createViewerRangeReader(client, {
      sessionId: 's-1',
      path: '/mock/workspace/a.pdf',
    });
    await reader(0, 64 * 1024);
    await reader(64 * 1024, 64 * 1024);
    expect(sessionFile).toHaveBeenCalledTimes(2);
    expect(fileRead).not.toHaveBeenCalled();
  });
});
