'use strict';

/**
 * 协议字节层的运行环境适配（内部模块，不单独对外导出）。
 *
 * 返回类型约定：
 *  - Node（存在全局 `Buffer`）返回 `Buffer`，兼容宿主/remote-engine 既有的
 *    `.toString('base64' | 'base64url' | 'hex' | 'utf8')` 与 Buffer 断言；
 *  - 没有 `Buffer` 的 Hermes/React Native 返回普通 `Uint8Array`。
 */

const NodeBuffer = typeof globalThis === 'object'
  && globalThis !== null
  && typeof globalThis.Buffer === 'function'
  && typeof globalThis.Buffer.from === 'function'
  ? globalThis.Buffer
  : null;

/** 保证入参是可索引的字节视图（Buffer / Uint8Array）；空值视作空字节。 */
function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value === undefined || value === null) return new Uint8Array(0);
  return Uint8Array.from(value);
}

/** Node 下保持 Buffer 返回；无 Buffer 的 Hermes 返回普通 Uint8Array。 */
function outBytes(value) {
  const bytes = value instanceof Uint8Array ? value : Uint8Array.from(value);
  if (NodeBuffer) return NodeBuffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return bytes;
}

module.exports = { toBytes, outBytes };
