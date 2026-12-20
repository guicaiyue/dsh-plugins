// 协议包阶段 1 测试：直接验证 src/policy 真源的导出与关键行为。
// 优先用仓库内 TypeScript 转译 TS 真源；独立检出且无 TypeScript 时退回宿主已同步生成物。
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const policyDir = path.resolve(__dirname, '../src/policy');

function loadTypeScript() {
  for (const pkg of [
    path.resolve(__dirname, '../../../apps/panel/package.json'),
    path.resolve(__dirname, '../../../package.json'),
  ]) {
    try {
      return createRequire(pkg)('typescript');
    } catch { /* 尝试下一个 */ }
  }
  return null;
}

function loadPolicy(tsFileName, hostFile, factory) {
  const source = path.join(policyDir, tsFileName);
  if (fs.existsSync(source)) {
    const ts = loadTypeScript();
    if (ts) {
      const output = ts.transpileModule(fs.readFileSync(source, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, removeComments: true },
        reportDiagnostics: true,
      }).outputText;
      // 与 scripts/sync-route-policy.mjs 相同的工厂包装：每次调用工厂得到独立状态。
      return new Function('require', `
        function ${factory}() {
          const exports = {};
${output}
          return exports;
        }
        return { ${factory}, ...${factory}() };
      `)(require);
    }
  }
  const generated = path.resolve(__dirname, '../../..', 'lib/shared', hostFile);
  if (fs.existsSync(generated)) return require(generated);
  return { [factory]: null };
}

const orderModule = loadPolicy('route-order.ts', 'route-order.cjs', 'createRoutePolicy');
const channelsModule = loadPolicy('route-channels.ts', 'route-channels.cjs', 'createRouteChannels');
const skip = orderModule.createRoutePolicy ? false : '缺少 TS 转译器与宿主生成物，跳过协议策略行为断言';

test('选路策略导出集合固定', { skip }, () => {
  assert.deepEqual(Object.keys(orderModule.createRoutePolicy()).sort(), [
    'advanceRouteEvidenceRound', 'forgetRouteFacts', 'freshRouteLatencyOf', 'isRouteForeign',
    'noteRouteFailure', 'noteRouteForeign', 'noteRouteLatency', 'noteRouteProven',
    'noteRouteVerified', 'noteStreamDrop', 'orderRouteCandidates', 'routeCostOf',
    'routeLatencyOf', 'urlsForWrite', 'verifiedWriteRoutes',
  ]);
});

test('通道表顺序与通道性格', { skip }, () => {
  assert.deepEqual(channelsModule.ROUTE_CHANNELS.map((row) => row.channel),
    ['lan', 'ipv6', 'relay', 'tunnel', 'p2p', 'tcp', 'cloudflare']);
  assert.equal(channelsModule.ROUTE_CHANNELS.find((row) => row.channel === 'tunnel').backoffThreshold, 1);
  assert.equal(channelsModule.ROUTE_CHANNELS.find((row) => row.channel === 'tunnel').budget, 'tunnel');
  assert.equal(channelsModule.ROUTE_CHANNELS.find((row) => row.channel === 'lan').budget, 'lan');
});

test('稳定正常线路不会为几毫秒收益换线，明显更快的线路可以接管', { skip }, () => {
  const routes = [{ url: 'http://lan', channel: 'lan' }, { url: 'https://relay', channel: 'relay' }];
  const policy = orderModule.createRoutePolicy();
  policy.noteRouteLatency(routes[0].url, 3);
  policy.noteRouteLatency(routes[1].url, 1);
  assert.equal(policy.orderRouteCandidates(routes, routes[0].url)[0].url, routes[0].url);
  policy.forgetRouteFacts();
  policy.advanceRouteEvidenceRound(2, 2);
  policy.noteRouteLatency(routes[0].url, 300);
  policy.noteRouteLatency(routes[1].url, 80);
  assert.equal(policy.orderRouteCandidates(routes, routes[0].url)[0].url, routes[0].url);
  policy.noteRouteLatency(routes[1].url, 80);
  assert.equal(policy.orderRouteCandidates(routes, routes[0].url)[0].url, routes[1].url);
});

test('不同策略实例与 scope 的失败/延迟/外来身份互不污染', { skip }, () => {
  const routes = [{ url: 'http://lan', channel: 'lan' }, { url: 'https://relay', channel: 'relay' }];
  const a = orderModule.createRoutePolicy();
  const b = orderModule.createRoutePolicy();
  a.noteRouteForeign(routes[0].url, 'device-a');
  a.noteRouteLatency(routes[1].url, 100, null, 'device-a');
  b.noteRouteLatency(routes[0].url, 1, null, 'device-b');
  assert.equal(a.orderRouteCandidates(routes, '', [], 'device-a')[0].url, routes[1].url);
  assert.equal(b.orderRouteCandidates(routes, '', [], 'device-b')[0].url, routes[0].url);
  a.forgetRouteFacts('device-a');
  assert.equal(a.isRouteForeign(routes[0].url, 'device-a'), false);
  assert.equal(a.routeLatencyOf(routes[1].url, 'device-a'), null);
});

test('Verified 只解除身份排除，Proven 才清业务失败，空 attempts 不洗丢包', { skip }, () => {
  const policy = orderModule.createRoutePolicy();
  const scope = 'instance';
  const url = 'http://lan';
  policy.advanceRouteEvidenceRound(2, 2, scope);
  policy.noteRouteLatency(url, 100, { ok: 1, attempts: 2 }, scope);
  policy.noteRouteFailure(url, scope);
  policy.noteRouteForeign(url, scope);
  policy.noteRouteLatency(url, 100, undefined, scope);
  assert.equal(policy.routeCostOf(url, scope), 300);
  assert.equal(policy.isRouteForeign(url, scope), true);
  policy.noteRouteVerified(url, scope);
  assert.equal(policy.isRouteForeign(url, scope), false);
  assert.equal(policy.routeCostOf(url, scope), 300);
  policy.noteRouteProven(url, scope);
  assert.equal(policy.routeCostOf(url, scope), 200);
});

test('常量与路由快照基本形状', () => {
  const constants = require('../src/constants.js');
  const routes = require('../src/routes.js');
  const errors = require('../src/errors.js');
  assert.equal(constants.PROTO_VERSION, 2);
  assert.equal(constants.ENVELOPE_VERSION, 2);
  assert.equal(constants.HEADERS.PROTO, 'X-Dsh-Proto');
  assert.equal(constants.API_PREFIX, '/api/mobile/v1');
  assert.ok(routes.MOBILE_ROUTES.length > 100);
  assert.ok(routes.MOBILE_ROUTES.some((row) => row.path === '/api/mobile/v1/status' && row.auth === 'guarded'));
  assert.deepEqual(routes.PUBLIC_MOBILE_ROUTE_PATHS, [
    '/api/mobile/v1/health',
    '/api/mobile/v1/remote-computers/pair',
  ]);
  assert.equal(routes.MOBILE_ROUTES.length, 215);
  assert.equal(routes.MOBILE_ROUTES.filter((row) => row.auth === 'guarded').length, 213);
  assert.equal(routes.MOBILE_ROUTES.filter((row) => row.auth === 'anonymous').length, 2);
  assert.equal(errors.isKnownErrorCode('e2ee-required'), true);
  assert.equal(errors.isKnownErrorCode('not-a-real-code'), false);
});
