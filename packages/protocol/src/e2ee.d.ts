/**
 * 协议 v2 E2EE 字节原语类型声明（实现见 packages/protocol/src/e2ee.js）。
 */

export * from './bytes';

export const PROTO_VERSION: 2;
export const ENVELOPE_VERSION: 2;
export const NONCE_BYTES: 12;
export const TAG_BYTES: 16;
export const KEY_BYTES: 32;
export const AEAD: string;

export interface SessionKeys {
  up: Uint8Array;
  down: Uint8Array;
  sig: Uint8Array;
}

export interface CanonicalInput {
  method?: string;
  path: string;
  query?: string;
  ts: number;
  nonce: string;
  bodyBytes?: Uint8Array;
}

export function hkdf32(ikm: Uint8Array, salt: Uint8Array, info: string): Uint8Array;
export function derivePairKey(ticket: Uint8Array, instanceId: string): Uint8Array;
export function deriveSessionKeys(deviceKey: Uint8Array): SessionKeys;
export function seal(key: Uint8Array, plain: Uint8Array, aad?: string | Uint8Array): Uint8Array;
export function sealWithNonce(
  key: Uint8Array,
  nonce: Uint8Array,
  plain: Uint8Array,
  aad?: string | Uint8Array,
): Uint8Array;
export function open(key: Uint8Array, sealed: Uint8Array, aad?: string | Uint8Array): Uint8Array;
export function pairAad(instanceId: string): string;
export function upAad(method: string, path: string): string;
export function binChunkAad(method: string, path: string, uploadId: string, offset: string | number): string;
export function downAad(method: string, path: string, ts: number, nonce: string): string;
export function sseAad(path: string, ts: number, nonce: string, seq: number): string;
export function fileAad(path: string, nonce: string, seq: number): string;
export function paramsAad(ts: number, nonce: string): string;
export function canonicalString(input: CanonicalInput): string;
export function sign(kSig: Uint8Array, canonical: string): string;
export function verifySignature(kSig: Uint8Array, canonical: string, presented: string): boolean;
