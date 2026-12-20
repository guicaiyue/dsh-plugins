/**
 * SSE 逐帧解码器（Tailscale 明文模式）。
 *
 * Tailscale 直连不再使用协议 v2 信封：SSE 的 `data:` 就是明文 JSON，
 * 解码器原样返回。
 */

export function createSseFrameDecoder(): (wire: unknown) => unknown {
  return (wire: unknown): unknown => wire;
}
