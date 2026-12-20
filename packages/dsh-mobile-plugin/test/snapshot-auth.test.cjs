'use strict';
// 2026-12-19：Tailscale-only 收口——快照捷径鉴权只认 Tailscale 落点代理信任头。

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { snapshotAuthorized, snapshotAuthRecord } = require('../lib/relay/snapshot-auth.js');
const { ensureTailscaleTrustToken, setTailscaleTrustToken } = require('../lib/tailscale/trust.cjs');
const { TAILSCALE_TRUST_HEADER } = require('../lib/tailscale/trust.cjs');

const ROOT = path.join(__dirname, '..');
const readSource = (relative) => {
  try { return fs.readFileSync(path.join(ROOT, relative), 'utf8'); } catch { return ''; }
};

function withTrust(run) {
  const previous = ensureTailscaleTrustToken();
  const token = 'synthetic-tailscale-token';
  setTailscaleTrustToken(token);
  try { run(token); } finally { setTailscaleTrustToken(previous); }
}

test('Tailscale 信任头齐全（via + 进程内 token）才放行', () => withTrust((token) => {
  assert.equal(snapshotAuthorized({ 'x-dsh-via': 'tailscale', [TAILSCALE_TRUST_HEADER]: token }), true);
  assert.equal(snapshotAuthorized({ 'X-Dsh-Via': 'tailscale', 'X-Dsh-Tailscale-Token': token }), true);
}));

test('缺头 / 伪造 via / 错 token / 旧设备凭据一律判否', () => withTrust(() => {
  assert.equal(snapshotAuthorized({}), false);
  assert.equal(snapshotAuthorized(null), false);
  assert.equal(snapshotAuthorized({ 'x-dsh-via': 'tailscale' }), false, '缺进程内 token 不放行');
  assert.equal(snapshotAuthorized({ [TAILSCALE_TRUST_HEADER]: 'wrong' }), false, '没有 via 也不放行');
  assert.equal(snapshotAuthorized({ 'x-dsh-via': 'lan', [TAILSCALE_TRUST_HEADER]: 'token' }), false, '非 tailscale 通道不放行');
  assert.equal(snapshotAuthorized({ 'x-dsh-device-credential': 'tok' }), false, '旧设备凭据已失效');
  assert.equal(snapshotAuthorized({ authorization: 'Bearer tok' }), false, '旧 Bearer 已失效');
  assert.equal(snapshotAuthorized({ cookie: 'dsh_lan=tok' }), false, '旧 dsh_lan cookie 已失效');
}));

test('token 未配置时一律判否', () => {
  setTailscaleTrustToken('');
  assert.equal(snapshotAuthorized({ 'x-dsh-via': 'tailscale', [TAILSCALE_TRUST_HEADER]: 'anything' }), false);
});

test('snapshotAuthRecord 兼容空实现：Tailscale 信任入口不再有设备密钥记录', () => {
  assert.equal(snapshotAuthRecord({ 'x-dsh-via': 'tailscale' }), null);
});

test('sidecar 快照读在回快照前调用 snapshotAuthorized，失败回源', () => {
  const worker = readSource('lib/sidecar-facade-worker.cjs');
  assert.match(worker, /require\('\.\/relay\/snapshot-auth\.js'\)/, '工人要引入这道鉴权');
  assert.match(worker, /if \(!snapshotAuthorized\(info && info\.headers,/, '快照前必须验凭据');
});

test('snapshot-auth 源码不再保留旧设备凭据候选 / HMAC 逻辑', () => {
  const source = readSource('lib/relay/snapshot-auth.js');
  assert.ok(!/x-dsh-device-credential/.test(source), '不应再认设备凭据头');
  assert.ok(!/dsh_lan=/.test(source), '不应再认 dsh_lan cookie');
  assert.ok(!/verifyLanToken/.test(source), '不应再验旧 HMAC 令牌');
  assert.ok(!/credentialCandidates/.test(source), '不应再收集旧凭据候选');
});
