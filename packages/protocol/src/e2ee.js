'use strict';

/**
 * 链路加密（协议 v2）的字节级原语 —— **单一真源**。
 *
 * 本文件位于 `@dsh-mobile/protocol`：
 *  - 宿主 `lib/shared/e2ee.js` 与 `packages/remote-engine/shared/e2ee.cjs` 是它的同源副本，
 *    由 `scripts/sync-protocol-e2ee.mjs` 生成（`--check --strict` 校验逐字节一致）；
 *  - App `apps/mobile/src/core/e2ee.ts` / `bytes.ts` 只是对本模块（及 `./bytes.js`）导出的薄 re-export；
 *  - 正确性由 `packages/protocol/vectors/e2ee-vectors.json` 的跨端测试向量钉住。
 *
 * 这一层只做「算字节」，不认识路由与业务：信封放在哪里、什么时候加解密由路由层负责。
 * 算法只用三样、两端现成：AES-256-GCM、HKDF-SHA256、HMAC-SHA256。实现统一用
 * `@noble/ciphers` + `@noble/hashes`（纯 JS，App/Hermes、Node 宿主、remote-engine 都能跑）。
 *
 * AEAD 必须用 AES-256-GCM 而不是 ChaCha20-Poly1305：桌面宿主跑在 Electron 里，那份 Node
 * 链接 BoringSSL，`crypto.getCiphers()` 里没有 chacha20-poly1305，解封会直接抛错，表现成
 * 扫码配对一律「配对码错误」。不引 HPKE 也不引新依赖：Node 不暴露 `crypto.hpke`，App 侧也没有
 * 现成的 X25519，而二维码里那张一次性票据已经解决了「怎么秘密交付密钥」。
 */

const { gcm } = require('@noble/ciphers/aes.js');
const { hkdf } = require('@noble/hashes/hkdf.js');
const { hmac } = require('@noble/hashes/hmac.js');
const { sha256 } = require('@noble/hashes/sha2.js');

const { toBytes, outBytes } = require('./runtime.js');
const bytes = require('./bytes.js');
const {
  b64url,
  unb64url,
  b64,
  unb64,
  b64Decode,
  b64Encode,
  b64urlDecode,
  b64urlEncode,
  hexEncode,
  hexDecode,
  utf8Decode,
  utf8Encode,
  concatBytes,
  equalBytes,
  randomBytes,
  base64UrlToBase64,
  base64ToBase64Url,
} = bytes;

const PROTO_VERSION = 2;
/** 线上信封里的 `v`。与 `X-Dsh-Proto` 同值，但要分开取：前者是信封形状，后者是会话属性。 */
const ENVELOPE_VERSION = 2;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

/* ── 密钥派生 ───────────────────────────────────────────────────────── */

function hkdf32(ikm, salt, info) {
  return outBytes(hkdf(
    sha256,
    toBytes(ikm),
    toBytes(salt),
    utf8Encode(String(info ?? '')),
    KEY_BYTES,
  ));
}

/**
 * 二维码里那张一次性票据 → 配对密钥。
 *
 * `salt` 取实例号，把两张不同宿主的二维码绑死在各自的机器上：换个实例号就算同一张票据，
 * 派出来的密钥也不同。
 */
function derivePairKey(ticket, instanceId) {
  return hkdf32(ticket, utf8Encode(String(instanceId)), 'dsh-pair-v2');
}

/**
 * 设备主密钥 → 三把方向/用途分开的密钥。
 *
 * **上下行必须分开**：两个方向各自随机产 nonce，而 AEAD 的 keystream 只由「密钥 + nonce」
 * 决定、AAD 不参与（实测：同 key 同 nonce、只换 AAD，正文密文逐字节相同）。共用一把时
 * 两个方向一旦撞 nonce，两条消息的正文直接 XOR 掉。签名用第三把，不和加密共用。
 */
function deriveSessionKeys(deviceKey) {
  const salt = new Uint8Array(0);
  return {
    up: hkdf32(deviceKey, salt, 'dsh-v2|up'),
    down: hkdf32(deviceKey, salt, 'dsh-v2|down'),
    sig: hkdf32(deviceKey, salt, 'dsh-v2|sig'),
  };
}

/* ── AEAD ──────────────────────────────────────────────────────────── */

/** AAD 既接受字符串也接受字节（remote-engine 的帧 AAD 是 Buffer）；空值视作不带 AAD。 */
function aadOf(aad) {
  if (!aad) return undefined;
  if (typeof aad === 'string') return utf8Encode(aad);
  return aad;
}

/** 封：`nonce(12) || 密文 || tag(16)`。 */
function sealWithNonce(key, nonce, plain, aad) {
  const nonceBytes = toBytes(nonce);
  const cipher = gcm(toBytes(key), nonceBytes, aadOf(aad));
  return concatBytes(nonceBytes, cipher.encrypt(toBytes(plain)));
}

/** 封（自己产 nonce）。 */
function seal(key, plain, aad) {
  return sealWithNonce(key, randomBytes(NONCE_BYTES), plain, aad);
}

/** 解：入参是 `nonce || 密文 || tag`。认证不过抛错，绝不返回半截明文。 */
function open(key, sealed, aad) {
  const buf = toBytes(sealed);
  if (buf.length < NONCE_BYTES + TAG_BYTES) throw new Error('ciphertext too short');
  const nonce = buf.subarray(0, NONCE_BYTES);
  const body = buf.subarray(NONCE_BYTES);
  try {
    return outBytes(gcm(toBytes(key), nonce, aadOf(aad)).decrypt(body));
  } catch (error) {
    // 对齐宿主原有 Node/BoringSSL 的认证失败文案，调用方/测试按这条口径匹配。
    if (error && typeof error.message === 'string' && /invalid tag/i.test(error.message)) {
      throw new Error('Unsupported state or unable to authenticate data');
    }
    throw error;
  }
}

/* ── AAD / 签名口径 ─────────────────────────────────────────────────── */

const upperMethod = (method) => String(method || 'GET').toUpperCase();

const pairAad = (instanceId) => `pair|v2|${instanceId}`;
const upAad = (method, path) => `v2|up|${upperMethod(method)}|${path}`;
/** v3 二进制分片的 AAD：`v2|up|METHOD|PATH|<uploadId>|<offset>`。 */
const binChunkAad = (method, path, uploadId, offset) => `v2|up|${upperMethod(method)}|${path}|${uploadId}|${String(offset)}`;
const downAad = (method, path, ts, nonce) => `v2|down|${upperMethod(method)}|${path}|${ts}|${nonce}`;
const sseAad = (path, ts, nonce, seq) => `v2|down|sse|${path}|${ts}|${nonce}|${seq}`;
const fileAad = (path, nonce, seq) => `v2|down|file|${path}|${nonce}|${seq}`;
const paramsAad = (ts, nonce) => `v2|params|${ts}|${nonce}`;

/**
 * 签名的规范串。**全部按线上原样**，不做任何规范化：
 *
 *   `v2 \n METHOD \n PATH \n QUERY \n TS \n NONCE \n HEX(sha256(body))`
 *
 * `PATH` 从 `API_BASE` 起算（中转会把部署前缀剥掉再交给宿主，按完整路径签必然对不上）。
 * `QUERY` 带 `?`、按实际发出的顺序，不排序：它必须和真发出去的那串一致。
 * 摘要用小写十六进制 64 字符，不是 base64。
 */
function canonicalString(input) {
  const source = input || {};
  const bodyBytes = toBytes(source.bodyBytes || new Uint8Array(0));
  const digest = hexEncode(sha256(bodyBytes));
  return [
    'v2',
    upperMethod(source.method),
    source.path,
    source.query || '',
    String(source.ts),
    source.nonce,
    digest,
  ].join('\n');
}

function sign(kSig, canonical) {
  const canonicalBytes = typeof canonical === 'string' ? utf8Encode(canonical) : toBytes(canonical);
  return b64urlEncode(hmac(sha256, toBytes(kSig), canonicalBytes));
}

function verifySignature(kSig, canonical, presented) {
  let got;
  try {
    got = b64urlDecode(presented);
  } catch {
    return false;
  }
  if (got.length !== 32) return false;
  const canonicalBytes = typeof canonical === 'string' ? utf8Encode(canonical) : toBytes(canonical);
  const want = hmac(sha256, toBytes(kSig), canonicalBytes);
  return equalBytes(want, got);
}

module.exports = {
  ...bytes,
  PROTO_VERSION,
  ENVELOPE_VERSION,
  NONCE_BYTES,
  TAG_BYTES,
  KEY_BYTES,
  AEAD: 'aes-256-gcm',
  hkdf32,
  derivePairKey,
  deriveSessionKeys,
  seal,
  sealWithNonce,
  open,
  pairAad,
  upAad,
  binChunkAad,
  downAad,
  sseAad,
  fileAad,
  paramsAad,
  canonicalString,
  sign,
  verifySignature,
};
