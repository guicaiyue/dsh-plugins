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

const { toBytes, outBytes } = require('./runtime.js');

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
