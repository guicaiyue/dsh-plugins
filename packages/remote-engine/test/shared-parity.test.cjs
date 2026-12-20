// 用途：跨包契约测试——共享副本与宿主 lib/shared、lib/remote 的导出和行为保持一致。
// 独立 npm 包检出时宿主目录不存在，契约用例显示 skip，不把缺宿主当作通过。
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const hostShared = path.resolve(__dirname, '../../../lib/shared');
const hostRemote = path.resolve(__dirname, '../../../lib/remote');
const sharedPairs = [
  ['route-order.cjs', 'route-order.cjs'],
  ['route-channels.cjs', 'route-channels.cjs'],
  ['paths.cjs', 'paths.js'],
  ['e2ee.cjs', 'e2ee.js'],
];
const skipShared = sharedPairs.every(([, hostFile]) => fs.existsSync(path.join(hostShared, hostFile)))
  ? false
  : '宿主 lib/shared 不存在（独立 npm 包检出），跳过跨包契约对比';
const rootModules = [
  'browser-notice', 'controller', 'crypto', 'loading-page', 'local', 'local-headers',
  'local-port', 'local-upstream', 'network', 'router', 'shortcut-bridge', 'store', 'transport',
];
const skipRemote = rootModules.every((name) => fs.existsSync(path.join(hostRemote, `${name}.cjs`)))
  ? false
  : '宿主 lib/remote 不存在（独立 npm 包检出），跳过跨包契约对比';

const remotePaths = require('../shared/paths.cjs');
const remoteChannels = require('../shared/route-channels.cjs');
const remoteOrder = require('../shared/route-order.cjs');
const remoteE2ee = require('../shared/e2ee.cjs');

function hostRequire(name) {
  return require(path.join(hostShared, name));
}

test('共享副本与宿主 lib/shared 逐字节一致', { skip: skipShared }, () => {
  for (const [remoteFile, hostFile] of sharedPairs) {
    const localText = fs.readFileSync(path.join(__dirname, '..', 'shared', remoteFile), 'utf8');
    const hostText = fs.readFileSync(path.join(hostShared, hostFile), 'utf8');
    assert.equal(localText, hostText, `shared/${remoteFile} 必须与 lib/shared/${hostFile} 一致`);
  }
});

test('paths 与宿主一致：dshHome 与 relayStateFile 按 DSH_HOME 解析', { skip: skipShared }, (t) => {
  const hostPaths = hostRequire('paths.js');
  const previous = process.env.DSH_HOME;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-remote-engine-paths-'));
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previous;
    fs.rmSync(home, { recursive: true, force: true });
  });

  assert.deepEqual(Object.keys(remotePaths).sort(), Object.keys(hostPaths).sort());
  assert.equal(typeof remotePaths.relayStateFile, 'function');
  process.env.DSH_HOME = home;
  assert.equal(remotePaths.dshHome(), home);
  assert.equal(remotePaths.relayStateFile(), path.join(home, 'relay.json'));
  assert.equal(remotePaths.relayStateFile(), hostPaths.relayStateFile());
  assert.equal(remotePaths.dshHome(), hostPaths.dshHome());
  delete process.env.DSH_HOME;
  assert.equal(remotePaths.dshHome(), hostPaths.dshHome());
  assert.equal(remotePaths.relayStateFile(), hostPaths.relayStateFile());
});

test('通道表与宿主一致', { skip: skipShared }, () => {
  const hostChannels = hostRequire('route-channels.cjs');
  assert.deepEqual(Object.keys(remoteChannels).sort(), Object.keys(hostChannels).sort());
  assert.deepEqual(remoteChannels.ROUTE_CHANNELS, hostChannels.ROUTE_CHANNELS);
  assert.deepEqual(remoteChannels.ROUTE_CHANNELS.map((row) => row.channel),
    ['lan', 'ipv6', 'relay', 'tunnel', 'p2p', 'tcp', 'cloudflare']);
});

const writeRoutes = () => [
  { url: 'http://current', channel: 'lan' },
  { url: 'http://stale-lan', channel: 'lan' },
  { url: 'http://fresh-lan', channel: 'lan' },
  { url: 'http://suspect-lan', channel: 'lan' },
  { url: 'http://relay', channel: 'relay' },
  { url: 'http://cloudflare', channel: 'cloudflare' },
  { url: 'http://custom', channel: 'custom' },
  { url: 'http://tunnel', channel: 'tunnel' },
];

function prepareEvidence(policy, scope) {
  policy.forgetRouteFacts(scope);
  // 落后 3 轮超过 staleRounds=2，http://stale-lan 的延迟证据视为过期。
  policy.noteRouteLatency('http://stale-lan', 20, undefined, scope);
  policy.advanceRouteEvidenceRound(1, 1, scope);
  policy.advanceRouteEvidenceRound(1, 1, scope);
  policy.advanceRouteEvidenceRound(1, 1, scope);
  policy.noteRouteLatency('http://fresh-lan', 20, undefined, scope);
}

test('route-order 导出集合与宿主一致，verifiedWriteRoutes 存在且行为一致', { skip: skipShared }, () => {
  const hostOrder = hostRequire('route-order.cjs');
  assert.deepEqual(Object.keys(remoteOrder).sort(), Object.keys(hostOrder).sort());
  assert.equal(typeof remoteOrder.verifiedWriteRoutes, 'function');

  const remotePolicy = remoteOrder.createRoutePolicy();
  const hostPolicy = hostOrder.createRoutePolicy();
  assert.deepEqual(Object.keys(remotePolicy).sort(), Object.keys(hostPolicy).sort());
  assert.ok(Object.keys(remotePolicy).includes('verifiedWriteRoutes'));

  const scope = 'contract-verified';
  prepareEvidence(remotePolicy, scope);
  prepareEvidence(hostPolicy, scope);
  const suspect = (_channel, url) => url === 'http://suspect-lan';
  const routes = writeRoutes();
  const expected = ['http://current', 'http://fresh-lan', 'http://relay', 'http://cloudflare', 'http://custom'];

  const remoteKept = remotePolicy.verifiedWriteRoutes(routes, 'http://current', scope, true, suspect);
  const hostKept = hostPolicy.verifiedWriteRoutes(routes, 'http://current', scope, true, suspect);
  assert.deepEqual(remoteKept, hostKept);
  assert.deepEqual(remoteKept.map((route) => route.url), expected);

  const onlyStale = [{ url: 'http://stale-lan', channel: 'lan' }];
  assert.deepEqual(
    remotePolicy.verifiedWriteRoutes(onlyStale, 'http://current', scope, true, suspect),
    hostPolicy.verifiedWriteRoutes(onlyStale, 'http://current', scope, true, suspect),
  );
  assert.deepEqual(remotePolicy.verifiedWriteRoutes(onlyStale, 'http://current', scope, true, suspect), onlyStale);
  assert.deepEqual(remotePolicy.verifiedWriteRoutes([], 'http://current', scope, true, suspect), []);
});

test('route-order 选路结果与宿主一致', { skip: skipShared }, () => {
  const hostOrder = hostRequire('route-order.cjs');
  const remotePolicy = remoteOrder.createRoutePolicy();
  const hostPolicy = hostOrder.createRoutePolicy();
  const scope = 'contract-order';
  const routes = [
    { url: 'http://a', channel: 'lan' },
    { url: 'http://b', channel: 'relay' },
    { url: 'http://c', channel: 'tunnel' },
  ];
  for (const policy of [remotePolicy, hostPolicy]) {
    policy.forgetRouteFacts(scope);
    policy.noteRouteLatency('http://a', 120, undefined, scope);
    policy.noteRouteLatency('http://b', 30, undefined, scope);
    policy.noteRouteLatency('http://c', 200, undefined, scope);
    policy.noteRouteFailure('http://b', scope);
  }
  assert.deepEqual(
    remotePolicy.orderRouteCandidates(routes, 'http://a', [], scope),
    hostPolicy.orderRouteCandidates(routes, 'http://a', [], scope),
  );
  assert.deepEqual(
    remotePolicy.urlsForWrite(routes, true, () => false),
    hostPolicy.urlsForWrite(routes, true, () => false),
  );
});

test('e2ee 共享副本与宿主导出一致且固定向量一致', { skip: skipShared }, () => {
  const hostE2ee = hostRequire('e2ee.js');
  assert.deepEqual(Object.keys(remoteE2ee).sort(), Object.keys(hostE2ee).sort());
  const key = Buffer.alloc(32, 0x11);
  const nonce = Buffer.from('0f0e0d0c0b0a090807060504', 'hex');
  const plain = Buffer.from('{"v":1,"hello":"shared-parity"}');
  const aad = Buffer.from('dsh-computer-pair-v1|vector');
  const sealed = remoteE2ee.sealWithNonce(key, nonce, plain, aad);
  assert.deepEqual(sealed, hostE2ee.sealWithNonce(key, nonce, plain, aad));
  assert.deepEqual(remoteE2ee.open(key, sealed, aad), plain);
  assert.equal(remoteE2ee.PROTO_VERSION, hostE2ee.PROTO_VERSION);
});

test('根模块导出集合与宿主一致（transport 额外保留客户端路径常量）', { skip: skipRemote }, () => {
  const intentionalExtras = { transport: ['PAIR_PATH', 'TUNNEL_PATH'] };
  for (const name of rootModules) {
    const host = require(path.join(hostRemote, `${name}.cjs`));
    const local = require(path.join(__dirname, '..', `${name}.cjs`));
    const expected = [...new Set([...Object.keys(host), ...(intentionalExtras[name] || [])])].sort();
    assert.deepEqual(Object.keys(local).sort(), expected, `${name}.cjs 导出集合必须与宿主一致`);
  }
});

test('transport 路径常量与宿主一致', { skip: skipRemote }, () => {
  const host = require(path.join(hostRemote, 'host.cjs'));
  const transport = require('../transport.cjs');
  assert.equal(transport.PAIR_PATH, host.PAIR_PATH);
  assert.equal(transport.TUNNEL_PATH, host.TUNNEL_PATH);
});

test('同步后的客户端行为钉子：邀请线路上限与探测入口', async () => {
  const transport = require('../transport.cjs');
  const crypto = require('../crypto.cjs');
  const engine = require('../index.cjs');
  const { createLocalGateway } = require('../local.cjs');
  const { createRemoteController } = require('../controller.cjs');

  assert.equal(crypto.MAX_INVITE_ROUTES, 32);
  assert.equal(engine.MAX_INVITE_ROUTES, 32);

  const invite = {
    type: 'dsh-computer', version: 1, instanceId: 'inst-1', name: '电脑A',
    ticketId: 'a'.repeat(22), ticket: 'b'.repeat(43), expiresAt: Date.now() + 60_000,
    routes: Array.from({ length: 32 }, (_, index) => ({ url: `http://127.0.0.1:${index + 1}`, channel: 'lan' })),
  };
  assert.equal(transport.parseInvitation(invite).routes.length, 32);
  assert.throws(
    () => transport.parseInvitation({ ...invite, routes: [...invite.routes, { url: 'http://127.0.0.1:33', channel: 'lan' }] }),
    { code: 'REMOTE_INVITATION' },
  );

  const gateway = createLocalGateway({ connect: async () => { throw new Error('not used'); }, expiresAt: Date.now() + 60_000 });
  try {
    assert.equal(typeof gateway.probe, 'function');
  } finally {
    gateway.close();
  }

  const controller = createRemoteController({
    store: { list: async () => [], get: async () => null, put: async () => {}, update: async () => null, delete: async () => {} },
    transport: {}, name: 'contract-test', tunnels: null,
  });
  try {
    assert.equal(typeof controller.probePage, 'function');
  } finally {
    await controller.close();
  }
});
