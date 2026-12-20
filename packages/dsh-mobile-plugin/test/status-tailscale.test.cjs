'use strict';

/**
 * `/status` 的 T1 字段：serverTime（毫秒）与 tailscaleUrls（只来自 Tailscale 状态/用户配置）。
 * 候选不能掺入 LAN / 手填直连 / 中转 / 自定义线路。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.join(__dirname, '..');
const { registerMobileRoutes } = require(path.join(root, 'lib/routes/mobile-api.js'));
const { tailscaleUrlsOf, normalizeTailscaleUrl } = require(path.join(root, 'lib/mobile/tailscale-urls.js'));

function fakeRes() {
  const res = { status: 0, raw: '', headersSent: false, writableEnded: false };
  res.writeHead = (status) => { res.status = status; res.headersSent = true; };
  res.setHeader = () => {};
  res.write = () => true;
  res.end = (chunk) => { res.raw = String(chunk == null ? '' : chunk); res.writableEnded = true; };
  return res;
}

async function statusOf(state) {
  const routes = [];
  registerMobileRoutes({
    registerRoute: (route) => routes.push(route),
    registerUpgradeRoute: () => {},
    guarded: (handler) => handler,
    state,
    hostMetadata: () => ({}),
    getSidecarSnapshot: () => ({ tunnel: { state: 'connected', relayUrl: 'https://relay.example.com' } }),
    safeLanCandidates: () => [],
    safeIpv6Candidates: () => [],
    lanPortInUse: () => 0,
    preview: { handleUpgrade() {} },
    core: {},
  });
  const route = routes.find((item) => item.path === '/api/mobile/v1/status');
  assert.ok(route, '没装出 /status');
  const res = fakeRes();
  await route.handler({}, { url: '/api/mobile/v1/status', method: 'GET', headers: {} }, res);
  assert.equal(res.status, 200, res.raw.slice(0, 200));
  return JSON.parse(res.raw);
}

test('tailscaleUrls 只取 tailscaleUrl / 用户配置，不含 LAN / relay / customRoutes', async () => {
  const before = Date.now();
  const body = await statusOf({
    instanceId: 'i1',
    tailscaleUrl: 'http://100.64.0.10:48945/',
    manualLanUrl: 'https://lan.example.com',
    manualIpv6Url: 'http://[2001:db8::1]:18787',
    relayUrl: 'https://relay.example.com',
    customRoutes: [{ url: 'https://custom.example.com', transport: 'http' }],
  });
  assert.equal(typeof body.serverTime, 'number');
  assert.ok(body.serverTime >= before && body.serverTime <= Date.now() + 5000);
  assert.deepEqual(body.tailscaleUrls, ['http://100.64.0.10:48945']);
});

test('用户配置的 tailscaleUrls 在前，去重保序，坏值丢掉', async () => {
  const body = await statusOf({
    tailscaleUrls: ['https://ts-a.example.com/', 'not a url', 'ftp://nope', 'https://ts-a.example.com', 'http://100.64.0.11:48945'],
    tailscaleUrl: 'http://100.64.0.10:48945',
  });
  assert.deepEqual(body.tailscaleUrls, [
    'https://ts-a.example.com',
    'http://100.64.0.11:48945',
    'http://100.64.0.10:48945',
  ]);
});

test('没有 Tailscale 地址时回空数组，而不是别的线路候选', async () => {
  const body = await statusOf({ relayUrl: 'https://relay.example.com', manualLanUrl: 'https://lan.example.com' });
  assert.deepEqual(body.tailscaleUrls, []);
});

test('normalizeTailscaleUrl：http(s) 且非空主机，去尾斜杠、截断超长', () => {
  assert.equal(normalizeTailscaleUrl(' http://100.64.0.10:48945/// '), 'http://100.64.0.10:48945');
  assert.equal(normalizeTailscaleUrl('https://ts.example.com/'), 'https://ts.example.com');
  assert.equal(normalizeTailscaleUrl('ftp://x'), '');
  assert.equal(normalizeTailscaleUrl(''), '');
  assert.equal(normalizeTailscaleUrl(null), '');
  assert.equal(tailscaleUrlsOf({ tailscaleUrls: new Array(20).fill('http://100.64.0.1:1') }).length, 1);
});
