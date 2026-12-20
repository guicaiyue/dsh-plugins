/**
 * 协议字节与编码原语类型声明（实现见 packages/protocol/src/bytes.js）。
 * Node 下返回值为 Buffer（Uint8Array 子类）；Hermes/无 Buffer 环境返回 Uint8Array。
 */

export function b64url(buf: Uint8Array | string): string;
export function unb64url(text: string): Uint8Array;
export function b64(buf: Uint8Array | string): string;
export function unb64(text: string): Uint8Array;
export function b64Encode(bytes: Uint8Array): string;
export function b64Decode(text: string): Uint8Array;
export function b64urlEncode(bytes: Uint8Array): string;
export function b64urlDecode(text: string): Uint8Array;
export function hexEncode(bytes: Uint8Array): string;
export function hexDecode(text: string): Uint8Array;
export function utf8Encode(text: string): Uint8Array;
export function utf8Decode(bytes: Uint8Array): string;
export function concatBytes(...parts: Uint8Array[]): Uint8Array;
export function equalBytes(a: Uint8Array, b: Uint8Array): boolean;
export function randomBytes(length: number): Uint8Array;
export function base64UrlToBase64(text: string): string;
export function base64ToBase64Url(text: string): string;
