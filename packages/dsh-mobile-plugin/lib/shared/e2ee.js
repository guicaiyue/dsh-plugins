'use strict';
// 生成物：由 scripts/sync-protocol-e2ee.mjs 从 packages/protocol/src/{runtime,bytes,e2ee}.js 生成。
// 不要直接编辑本文件；修改协议实现请改 packages/protocol/src/ 并重新运行同步脚本。
// 用途：remote computer 绑定与 mirror 历史加密的共享原语；移动端配对 / E2EE 信封已删除。

const __originalRequire = require;

// ── packages/protocol/src/runtime.js ────────────────────────────────
const __runtimeModule = (() => {
  const module = { exports: {} };
  const exports = module.exports;
  const require = (id) => __originalRequire(id);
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

  return module.exports;
})();

// ── packages/protocol/src/bytes.js ──────────────────────────────────
const __bytesModule = (() => {
  const module = { exports: {} };
  const exports = module.exports;
  const require = (id) => {
    if (id === './runtime.js') return __runtimeModule;
    return __originalRequire(id);
  };
'use strict';

/**
 * 字节与编码原语（协议 v2）—— **单一真源**，属于 `@dsh-mobile/protocol`。
 *
 * 无 Node 内置依赖：App/Hermes 直接用；Node（宿主、remote-engine）下若存在全局
 * `Buffer`，字节返回值保持为 `Buffer` 以兼容既有调用方的 `.toString('base64' | 'hex' | 'utf8')`
 * 与 Buffer 断言；没有 `Buffer` 的环境返回普通 `Uint8Array`。
 *
 * 协议 v2 的信封、配对与签名对编码口径很敏感：base64 标准字母表 vs base64url、
 * 是否带 padding、UTF-8 字节、十六进制小写。统一收在这一个文件里，避免各模块各写一份。
 */

const { toBytes, outBytes } = __runtimeModule;

const STD_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function makeDecodeTable(alphabet) {
  const table = new Int16Array(128).fill(-1);
  for (let i = 0; i < alphabet.length; i += 1) table[alphabet.charCodeAt(i)] = i;
  return table;
}

const STD_DECODE = makeDecodeTable(STD_ALPHABET);
const URL_DECODE = makeDecodeTable(URL_ALPHABET);

function encodeBase64(bytes, alphabet, pad) {
  const input = typeof bytes === 'string' ? utf8Encode(bytes) : toBytes(bytes);
  let out = '';
  const len = input.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = input[i] ?? 0;
    const has1 = i + 1 < len;
    const has2 = i + 2 < len;
    const b1 = has1 ? input[i + 1] ?? 0 : 0;
    const b2 = has2 ? input[i + 2] ?? 0 : 0;
    out += alphabet[b0 >> 2];
    out += alphabet[((b0 & 0x03) << 4) | (b1 >> 4)];
    if (has1) {
      out += alphabet[((b1 & 0x0f) << 2) | (b2 >> 6)];
    } else if (pad) {
      out += '=';
    }
    if (has2) {
      out += alphabet[b2 & 0x3f];
    } else if (pad) {
      out += '=';
    }
  }
  return out;
}

function decodeBase64(text, table, pattern, label) {
  const value = String(text ?? '');
  if (value !== '' && !pattern.test(value)) throw new Error(`bad ${label}`);
  const body = value.replace(/=+$/, '');
  if (body.length % 4 === 1) throw new Error(`bad ${label}`);
  const out = new Uint8Array(Math.floor((body.length * 3) / 4));
  let outLen = 0;
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < body.length; i += 1) {
    const code = body.charCodeAt(i);
    const digit = code < 128 ? table[code] ?? -1 : -1;
    if (digit < 0) throw new Error(`bad ${label}`);
    acc = (acc << 6) | digit;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[outLen] = (acc >> bits) & 0xff;
      outLen += 1;
    }
  }
  return outBytes(out.subarray(0, outLen));
}

const b64Encode = (bytes) => encodeBase64(bytes, STD_ALPHABET, true);
const b64Decode = (text) => decodeBase64(text, STD_DECODE, /^[A-Za-z0-9+/]*={0,2}$/, 'base64');
const b64urlEncode = (bytes) => encodeBase64(bytes, URL_ALPHABET, false);
const b64urlDecode = (text) => decodeBase64(text, URL_DECODE, /^[A-Za-z0-9_-]*={0,2}$/, 'base64url');

// 宿主命名（历史 API）：b64url/unb64url/b64/unb64。
const b64url = (buf) => b64urlEncode(buf);
const unb64url = (text) => b64urlDecode(String(text || ''));
const b64 = (buf) => b64Encode(buf);
const unb64 = (text) => b64Decode(String(text || ''));

const HEX = '0123456789abcdef';

function hexEncode(bytes) {
  const input = toBytes(bytes);
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const b = input[i] ?? 0;
    out += HEX[b >> 4];
    out += HEX[b & 0x0f];
  }
  return out;
}

function hexDecode(text) {
  const value = String(text ?? '');
  if (value.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(value)) {
    throw new Error('bad hex');
  }
  const out = new Uint8Array(value.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(value.slice(i * 2, i * 2 + 2), 16);
  }
  return outBytes(out);
}

function utf8Encode(text) {
  const value = String(text ?? '');
  const out = [];
  for (let i = 0; i < value.length; i += 1) {
    let cp = value.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < value.length) {
      const low = value.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (low - 0xdc00);
        i += 1;
      }
    }
    if (cp < 0x80) {
      out.push(cp);
    } else if (cp < 0x800) {
      out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      out.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    }
  }
  return outBytes(Uint8Array.from(out));
}

function utf8Decode(bytes) {
  const input = toBytes(bytes);
  const parts = [];
  let i = 0;
  while (i < input.length) {
    const b0 = input[i] ?? 0;
    let cp = 0xfffd;
    if (b0 < 0x80) {
      cp = b0;
      i += 1;
    } else if ((b0 & 0xe0) === 0xc0 && i + 1 < input.length) {
      cp = ((b0 & 0x1f) << 6) | ((input[i + 1] ?? 0) & 0x3f);
      i += 2;
    } else if ((b0 & 0xf0) === 0xe0 && i + 2 < input.length) {
      cp = ((b0 & 0x0f) << 12)
        | (((input[i + 1] ?? 0) & 0x3f) << 6)
        | ((input[i + 2] ?? 0) & 0x3f);
      i += 3;
    } else if ((b0 & 0xf8) === 0xf0 && i + 3 < input.length) {
      cp = ((b0 & 0x07) << 18)
        | (((input[i + 1] ?? 0) & 0x3f) << 12)
        | (((input[i + 2] ?? 0) & 0x3f) << 6)
        | ((input[i + 3] ?? 0) & 0x3f);
      i += 4;
    } else {
      i += 1;
    }
    if (cp > 0xffff) {
      cp -= 0x10000;
      parts.push(String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff)));
    } else {
      parts.push(String.fromCharCode(cp));
    }
  }
  return parts.join('');
}

function concatBytes(...parts) {
  let total = 0;
  for (const part of parts) total += toBytes(part).length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    const bytes = toBytes(part);
    out.set(bytes, offset);
    offset += bytes.length;
  }
  return outBytes(out);
}

function equalBytes(a, b) {
  const left = toBytes(a);
  const right = toBytes(b);
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0;
}

function randomBytes(length) {
  const c = globalThis.crypto;
  if (!c || typeof c.getRandomValues !== 'function') {
    throw new Error(
      'crypto.getRandomValues unavailable (react-native-get-random-values not loaded)',
    );
  }
  const out = new Uint8Array(length);
  c.getRandomValues(out);
  return outBytes(out);
}

function base64UrlToBase64(text) {
  return b64Encode(b64urlDecode(text));
}

function base64ToBase64Url(text) {
  return b64urlEncode(b64Decode(text));
}

module.exports = {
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
};

  return module.exports;
})();

// ── packages/protocol/src/e2ee.js ───────────────────────────────────
const __e2eeModule = (() => {
  const module = { exports: {} };
  const exports = module.exports;
  const require = (id) => {
    if (id === './runtime.js') return __runtimeModule;
    if (id === './bytes.js') return __bytesModule;
    return __originalRequire(id);
  };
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

const { toBytes, outBytes } = __runtimeModule;
const bytes = __bytesModule;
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

  return module.exports;
})();

module.exports = __e2eeModule;
