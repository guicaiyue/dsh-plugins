/**
 * 字节与编码原语（App 本地实现，无外部密码学/协议依赖）。
 *
 * 仅保留 App 明文模式实际用到的 base64 / hex / UTF-8 编解码。
 */

const STD_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function makeDecodeTable(alphabet: string): Int16Array {
  const table = new Int16Array(128).fill(-1);
  for (let i = 0; i < alphabet.length; i += 1) {
    table[alphabet.charCodeAt(i)] = i;
  }
  return table;
}

const STD_DECODE = makeDecodeTable(STD_ALPHABET);
const URL_DECODE = makeDecodeTable(URL_ALPHABET);

function toBytes(value: string | Uint8Array): Uint8Array {
  return typeof value === 'string' ? utf8Encode(value) : value;
}

function encodeBase64(
  bytes: string | Uint8Array,
  alphabet: string,
  pad: boolean,
): string {
  const input = toBytes(bytes);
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

function decodeBase64(
  text: string,
  table: Int16Array,
  pattern: RegExp,
  label: string,
): Uint8Array {
  const value = String(text ?? '');
  if (value !== '' && !pattern.test(value)) {
    throw new Error(`bad ${label}`);
  }
  const body = value.replace(/=+$/, '');
  if (body.length % 4 === 1) {
    throw new Error(`bad ${label}`);
  }
  const out = new Uint8Array(Math.floor((body.length * 3) / 4));
  let outLen = 0;
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < body.length; i += 1) {
    const code = body.charCodeAt(i);
    const digit = code < 128 ? table[code] ?? -1 : -1;
    if (digit < 0) {
      throw new Error(`bad ${label}`);
    }
    acc = (acc << 6) | digit;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[outLen] = (acc >> bits) & 0xff;
      outLen += 1;
    }
  }
  return out.subarray(0, outLen);
}

export function b64Encode(bytes: string | Uint8Array): string {
  return encodeBase64(bytes, STD_ALPHABET, true);
}

export function b64Decode(text: string): Uint8Array {
  return decodeBase64(text, STD_DECODE, /^[A-Za-z0-9+/]*={0,2}$/, 'base64');
}

export function b64urlEncode(bytes: string | Uint8Array): string {
  return encodeBase64(bytes, URL_ALPHABET, false);
}

export function b64urlDecode(text: string): Uint8Array {
  return decodeBase64(text, URL_DECODE, /^[A-Za-z0-9_-]*={0,2}$/, 'base64url');
}

const HEX = '0123456789abcdef';

export function hexEncode(bytes: string | Uint8Array): string {
  const input = toBytes(bytes);
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const b = input[i] ?? 0;
    out += HEX[b >> 4];
    out += HEX[b & 0x0f];
  }
  return out;
}

export function hexDecode(text: string): Uint8Array {
  const value = String(text ?? '');
  if (value.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(value)) {
    throw new Error('bad hex');
  }
  const out = new Uint8Array(value.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(value.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function utf8Encode(text: string): Uint8Array {
  const value = String(text ?? '');
  const out: number[] = [];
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
  return Uint8Array.from(out);
}

export function utf8Decode(bytes: string | Uint8Array): string {
  const input = toBytes(bytes);
  const parts: string[] = [];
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
      cp =
        ((b0 & 0x0f) << 12) |
        (((input[i + 1] ?? 0) & 0x3f) << 6) |
        ((input[i + 2] ?? 0) & 0x3f);
      i += 3;
    } else if ((b0 & 0xf8) === 0xf0 && i + 3 < input.length) {
      cp =
        ((b0 & 0x07) << 18) |
        (((input[i + 1] ?? 0) & 0x3f) << 12) |
        (((input[i + 2] ?? 0) & 0x3f) << 6) |
        ((input[i + 3] ?? 0) & 0x3f);
      i += 4;
    } else {
      i += 1;
    }
    if (cp > 0xffff) {
      cp -= 0x10000;
      parts.push(
        String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff)),
      );
    } else {
      parts.push(String.fromCharCode(cp));
    }
  }
  return parts.join('');
}
