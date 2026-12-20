/**
 * 协议字节运行环境适配类型声明（实现见 packages/protocol/src/runtime.js）。
 * Node 下 outBytes 返回 Buffer（Uint8Array 子类）；无 Buffer 环境返回 Uint8Array。
 */

export function toBytes(value: Uint8Array | ArrayLike<number> | null | undefined): Uint8Array;
export function outBytes(value: Uint8Array | ArrayLike<number>): Uint8Array;
