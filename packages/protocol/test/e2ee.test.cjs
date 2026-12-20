// 协议包 E2EE/bytes 单一真源自测：跨端向量、宿主/App 双命名导出、错误语义与字节行为。
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const e2ee = require('../src/e2ee.js');
const bytes = require('../src/bytes.js');
const vectorsPath = path.resolve(__dirname, '../vectors/e2ee-vectors.json');
const vectors = fs.existsSync(vectorsPath)
  ? JSON.parse(fs.readFileSync(vectorsPath, 'utf8'))
  : null;
const skipVectors = vectors ? false : '仓库级 packages/protocol/vectors/e2ee-vectors.json 不在场（独立包检出），跳过向量对比';

const hex = (value) => Buffer.from(value).toString('hex');
const fromHex = (value) => Buffer.from(value, 'hex');

test('导出同时覆盖宿主与 App 两套命名', () => {
  for (const name of [
    'PROTO_VERSION', 'ENVELOPE_VERSION', 'NONCE_BYTES', 'TAG_BYTES', 'KEY_BYTES',
    'b64url', 'unb64url', 'b64', 'unb64',
    'b64Decode', 'b64Encode', 'b64urlDecode', 'b64urlEncode',
    'hexEncode', 'hexDecode', 'utf8Decode', 'utf8Encode',
    'concatBytes', 'equalBytes', 'randomBytes',
    'hkdf32', 'derivePairKey', 'deriveSessionKeys', 'seal', 'sealWithNonce', 'open',
    'pairAad', 'upAad', 'binChunkAad', 'downAad', 'sseAad', 'fileAad', 'paramsAad',
    'canonicalString', 'sign', 'verifySignature',
  ]) {
    assert.equal(typeof e2ee[name] !== 'undefined', true, `e2ee 缺少导出 ${name}`);
  }
  for (const name of ['b64Encode', 'b64Decode', 'b64urlEncode', 'b64urlDecode', 'hexEncode', 'hexDecode', 'utf8Encode', 'utf8Decode', 'concatBytes', 'equalBytes', 'randomBytes']) {
    assert.equal(bytes[name], e2ee[name], `bytes.${name} 必须与 e2ee 同源`);
  }
});

test('base64 / base64url / utf8 / hex 往返与错误语义', () => {
  const raw = Uint8Array.from([0, 1, 2, 250, 251, 252, 253, 254, 255]);
  assert.deepEqual(Array.from(e2ee.b64Decode(e2ee.b64Encode(raw))), Array.from(raw));
  assert.equal(e2ee.b64Encode(raw), 'AAEC+vv8/f7/');
  assert.equal(e2ee.b64urlEncode(raw), 'AAEC-vv8_f7_');
  assert.equal(e2ee.b64urlEncode(raw), e2ee.b64url(raw));
  assert.deepEqual(Array.from(e2ee.unb64url(e2ee.b64urlEncode(raw))), Array.from(raw));
  assert.equal(e2ee.hexEncode(e2ee.utf8Encode('abc')), '616263');
  assert.equal(e2ee.utf8Decode(e2ee.utf8Encode('你好，世界 🌍 AI-HUB')), '你好，世界 🌍 AI-HUB');
  assert.throws(() => e2ee.b64urlDecode('!!!'), /bad base64url/);
  assert.throws(() => e2ee.unb64url('!!!'), /bad base64url/);
  assert.throws(() => e2ee.b64Decode('!!!'), /bad base64/);
  assert.throws(() => e2ee.unb64('!!!'), /bad base64/);
  assert.throws(() => e2ee.b64urlDecode('A'), /bad base64url/);
});

test('Node 下字节返回值为 Buffer（兼容宿主既有调用）', () => {
  const key = Buffer.alloc(32, 0x11);
  const nonce = Buffer.alloc(12, 0x44);
  const sealed = e2ee.sealWithNonce(key, nonce, Buffer.from('hello'), 'aad');
  assert.equal(Buffer.isBuffer(sealed), true);
  assert.equal(Buffer.isBuffer(e2ee.open(key, sealed, 'aad')), true);
  assert.equal(Buffer.isBuffer(e2ee.b64urlDecode(e2ee.b64urlEncode(Uint8Array.from([1, 2])))), true);
  assert.equal(typeof sealed.toString('base64url'), 'string');
  assert.equal(e2ee.open(key, sealed, 'aad').toString('utf8'), 'hello');
});

test('AAD / canonicalString 的方法大小写与缺省口径统一', () => {
  assert.equal(e2ee.upAad('post', '/api/mobile/v1/status'), 'v2|up|POST|/api/mobile/v1/status');
  assert.equal(e2ee.downAad('post', '/x', 1, 'n'), 'v2|down|POST|/x|1|n');
  assert.equal(e2ee.binChunkAad('post', '/x', 'up-1', 42), 'v2|up|POST|/x|up-1|42');
  const emptyHash = e2ee.hexEncode(require('node:crypto').createHash('sha256').update('').digest());
  assert.equal(
    e2ee.canonicalString({ path: '/x', query: '', ts: 1, nonce: 'n' }),
    ['v2', 'GET', '/x', '', '1', 'n', emptyHash].join('\n'),
  );
  assert.match(
    e2ee.canonicalString({ method: 'post', path: '/x', query: '?a=1', ts: 1, nonce: 'n', bodyBytes: Buffer.from('a') }),
    /^v2\nPOST\n\/x\n\?a=1\n1\nn\n[0-9a-f]{64}$/,
  );
});

test('错误语义：短密文、坏签名、认证失败', () => {
  const key = Buffer.alloc(32, 0x22);
  assert.throws(() => e2ee.open(key, Buffer.alloc(e2ee.NONCE_BYTES + e2ee.TAG_BYTES - 1)), /ciphertext too short/);
  assert.equal(e2ee.verifySignature(key, 'canonical', '!!!'), false);
  assert.equal(e2ee.verifySignature(key, 'canonical', e2ee.b64urlEncode(Buffer.alloc(31))), false);
  const sealed = e2ee.sealWithNonce(key, Buffer.alloc(12, 7), Buffer.from('data'), 'aad');
  assert.throws(() => e2ee.open(key, sealed, 'other-aad'));
});

test('跨端测试向量重算一致', { skip: skipVectors }, () => {
  const ticket = fromHex(vectors.inputs.ticket);
  const deviceKey = fromHex(vectors.inputs.deviceKey);
  const pairKey = e2ee.derivePairKey(ticket, vectors.inputs.instanceId);
  assert.equal(hex(pairKey), vectors.expect.pairKey);
  const keys = e2ee.deriveSessionKeys(deviceKey);
  assert.equal(hex(keys.up), vectors.expect.keyUp);
  assert.equal(hex(keys.down), vectors.expect.keyDown);
  assert.equal(hex(keys.sig), vectors.expect.keySig);

  const bodyPlain = e2ee.utf8Encode(vectors.inputs.bodyPlain);
  const bodyNonce = fromHex(vectors.inputs.bodyNonce);
  const upSealed = e2ee.sealWithNonce(
    keys.up,
    bodyNonce,
    bodyPlain,
    e2ee.upAad(vectors.inputs.requestMethod, vectors.inputs.requestPath),
  );
  assert.equal(hex(upSealed), vectors.expect.upSealed);
  assert.equal(e2ee.utf8Decode(e2ee.open(keys.up, upSealed, e2ee.upAad(vectors.inputs.requestMethod, vectors.inputs.requestPath))), vectors.inputs.bodyPlain);

  const canonical = e2ee.canonicalString({
    method: vectors.inputs.requestMethod,
    path: vectors.inputs.requestPath,
    query: vectors.inputs.requestQuery,
    ts: vectors.inputs.requestTs,
    nonce: e2ee.b64urlEncode(bodyNonce),
    bodyBytes: e2ee.utf8Encode(JSON.stringify({
      v: 2,
      c: e2ee.b64Encode(fromHex(vectors.expect.upSealed)),
    })),
  });
  assert.equal(canonical, vectors.expect.canonical);
  assert.equal(e2ee.sign(keys.sig, canonical), vectors.expect.signature);
  assert.equal(e2ee.verifySignature(keys.sig, canonical, vectors.expect.signature), true);
});
