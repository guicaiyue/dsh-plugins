/**
 * 分片长度自适应纯函数测试（与 UploadScreen 共用 src/core/chunkSize.ts）。
 */
/* eslint-env node */

const {
  adaptChunkSize,
  CHUNK_GROW_MS,
  CHUNK_SHRINK_MS,
  DEFAULT_CHUNK_SIZE,
  DEFAULT_MAX_CHUNK_SIZE,
} = require('../src/core/chunkSize.ts');

describe('adaptChunkSize', () => {
  test('doubles a full chunk that completes quickly, capped at maxChunkSize', () => {
    expect(
      adaptChunkSize({
        chunkSize: DEFAULT_CHUNK_SIZE,
        maxChunkSize: DEFAULT_MAX_CHUNK_SIZE,
        chunkBytes: DEFAULT_CHUNK_SIZE,
        elapsedMs: 10,
      }),
    ).toBe(512 * 1024);
    expect(
      adaptChunkSize({
        chunkSize: 1536 * 1024,
        maxChunkSize: DEFAULT_MAX_CHUNK_SIZE,
        chunkBytes: 1536 * 1024,
        elapsedMs: CHUNK_GROW_MS,
      }),
    ).toBe(DEFAULT_MAX_CHUNK_SIZE);
    expect(
      adaptChunkSize({
        chunkSize: DEFAULT_MAX_CHUNK_SIZE,
        maxChunkSize: DEFAULT_MAX_CHUNK_SIZE,
        chunkBytes: DEFAULT_MAX_CHUNK_SIZE,
        elapsedMs: 1,
      }),
    ).toBe(DEFAULT_MAX_CHUNK_SIZE);
  });

  test('does not grow partial, slow or still-shrinking chunks', () => {
    expect(
      adaptChunkSize({
        chunkSize: DEFAULT_CHUNK_SIZE,
        maxChunkSize: DEFAULT_MAX_CHUNK_SIZE,
        chunkBytes: 1000,
        elapsedMs: 1,
      }),
    ).toBe(DEFAULT_CHUNK_SIZE);
    expect(
      adaptChunkSize({
        chunkSize: 512 * 1024,
        maxChunkSize: DEFAULT_MAX_CHUNK_SIZE,
        chunkBytes: 512 * 1024,
        elapsedMs: CHUNK_GROW_MS + 1,
      }),
    ).toBe(512 * 1024);
  });

  test('shrinks a slow chunk back toward the default size', () => {
    expect(
      adaptChunkSize({
        chunkSize: 2048 * 1024,
        maxChunkSize: DEFAULT_MAX_CHUNK_SIZE,
        chunkBytes: 2048 * 1024,
        elapsedMs: CHUNK_SHRINK_MS,
      }),
    ).toBe(1024 * 1024);
    expect(
      adaptChunkSize({
        chunkSize: 512 * 1024,
        maxChunkSize: DEFAULT_MAX_CHUNK_SIZE,
        chunkBytes: 512 * 1024,
        elapsedMs: CHUNK_SHRINK_MS + 50,
      }),
    ).toBe(DEFAULT_CHUNK_SIZE);
    expect(
      adaptChunkSize({
        chunkSize: DEFAULT_CHUNK_SIZE,
        maxChunkSize: DEFAULT_MAX_CHUNK_SIZE,
        chunkBytes: DEFAULT_CHUNK_SIZE,
        elapsedMs: CHUNK_SHRINK_MS + 50,
      }),
    ).toBe(DEFAULT_CHUNK_SIZE);
  });
});
