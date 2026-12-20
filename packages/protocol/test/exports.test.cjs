// 本测试验的就是「发布出去的那些入口能按包名解析」，所以这里必须写包名而不是相对路径。
/* eslint-disable @nx/enforce-module-boundaries -- 导出面测试的对象就是包名解析 */
// 协议包导出面自测：contracts 零加密依赖、legacy 兼容层与根入口组合。
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

test('contracts 导出面不加载 E2EE/@noble', () => {
  const contracts = require('@dsh-mobile/protocol/contracts');
  const loaded = Object.keys(require.cache).map((file) => file.split(path.sep).join('/'));
  const forbidden = loaded.filter((file) => /node_modules\/@noble\//.test(file)
    || /packages\/protocol\/src\/e2ee\.js$/.test(file));
  assert.deepEqual(forbidden, [], 'contracts 不得加载 @noble 或 e2ee');

  for (const name of [
    'PROTO_VERSION', 'ENVELOPE_VERSION', 'NONCE_BYTES', 'TAG_BYTES', 'KEY_BYTES',
    'AEAD', 'API_PREFIX', 'HKDF_INFO', 'HEADERS', 'HEADERS_LOWER',
    'KNOWN_ERROR_CODES', 'isKnownErrorCode',
    'MOBILE_ROUTES', 'MOBILE_ROUTE_PATHS', 'PUBLIC_MOBILE_ROUTE_PATHS', 'isRegisteredRoute',
    'b64url', 'unb64url', 'b64', 'unb64', 'b64Encode', 'b64Decode',
    'b64urlEncode', 'b64urlDecode', 'hexEncode', 'hexDecode',
    'utf8Encode', 'utf8Decode', 'concatBytes', 'equalBytes', 'randomBytes',
  ]) {
    assert.equal(typeof contracts[name] !== 'undefined', true, `contracts 缺少导出 ${name}`);
  }
  assert.equal('seal' in contracts, false, 'contracts 不应包含 E2EE 加密导出');
  assert.equal('toBytes' in contracts, false, 'contracts 不应暴露内部 runtime 适配');
});

test('legacy 导出面保留 E2EE/runtime 兼容，旧配对导出已删除', () => {
  const legacy = require('@dsh-mobile/protocol/legacy');
  const e2ee = require('../src/e2ee.js');
  const runtime = require('../src/runtime.js');
  assert.equal(legacy.seal, e2ee.seal);
  assert.equal(legacy.b64Encode, e2ee.b64Encode);
  assert.equal(legacy.toBytes, runtime.toBytes);
  assert.equal(legacy.outBytes, runtime.outBytes);
  for (const gone of ['openSealedPairRequest', 'sealPairResponse', 'parsePairingInvite', 'buildSealedPairRequest']) {
    assert.equal(Object.prototype.hasOwnProperty.call(legacy, gone), false, `旧配对导出应已删除：${gone}`);
  }
});

test('根入口组合 contracts 与 legacy 且保留既有导出', () => {
  const index = require('../src/index.js');
  const contracts = require('@dsh-mobile/protocol/contracts');
  const legacy = require('@dsh-mobile/protocol/legacy');
  for (const source of [contracts, legacy]) {
    for (const name of Object.keys(source)) {
      assert.equal(index[name], source[name], `根入口必须转出 ${name}`);
    }
  }
  assert.equal(index.PROTO_VERSION, 2);
  assert.equal(index.API_PREFIX, '/api/mobile/v1');
});
