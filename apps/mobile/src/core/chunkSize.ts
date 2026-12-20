/** 分片长度自适应：快的满片翻倍，过慢的片减半，受宿主下发范围约束。 */

export const DEFAULT_CHUNK_SIZE = 256 * 1024;
export const DEFAULT_MAX_CHUNK_SIZE = 2 * 1024 * 1024;
/** 满片在 1.5 秒内完成就翻倍；超过 4 秒减半，最低回到起步片长。 */
export const CHUNK_GROW_MS = 1500;
export const CHUNK_SHRINK_MS = 4000;

export function adaptChunkSize(input: {
  chunkSize: number;
  maxChunkSize: number;
  chunkBytes: number;
  elapsedMs: number;
}): number {
  const { chunkSize, maxChunkSize, chunkBytes, elapsedMs } = input;
  if (chunkBytes !== chunkSize) {
    return chunkSize;
  }
  if (elapsedMs <= CHUNK_GROW_MS && chunkSize < maxChunkSize) {
    return Math.min(maxChunkSize, chunkSize * 2);
  }
  if (elapsedMs >= CHUNK_SHRINK_MS && chunkSize > DEFAULT_CHUNK_SIZE) {
    return Math.max(DEFAULT_CHUNK_SIZE, Math.floor(chunkSize / 2));
  }
  return chunkSize;
}
