// 2026-12-19：Tailscale-only 认证入口。tailnet 成员身份即认证；不依赖设备凭据/E2EE。
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-tailscale-auth-'));
process.env.DSH_HOME = DIR;
fs.writeFileSync(
  path.join(DIR, 'relay.json'),
  JSON.stringify({ instanceId: 'tailscale-test-instance' }),
);

const auth = require('../lib/mobile/auth.js');
const { createGuarded } = require('../lib/mobile/guarded.js');
const { viaChannel, withViaHeader } = require('../lib/shared/via-header.js');
const { createTunnelForwarder } = require('../lib/relay/tunnel-forwarder.cjs');
const trust = require('../lib/tailscale/trust.cjs');

const TOKEN = trust.setTailscaleTrustToken('test-tailscale-trust-token');
const trustedHeaders = {
  'x-dsh-via': 'tailscale',
  [trust.TAILSCALE_TRUST_HEADER]: TOKEN,
};

test.after(() => {
  fs.rmSync(DIR, { recursive: true, force: true });
});

function response() {
  return {
    status: 0,
    body: null,
    writeHead(status) {
      this.status = status;
    },
    setHeader() {},
    end(raw) {
      try {
        this.body = JSON.parse(String(raw));
      } catch {
        this.body = raw;
      }
    },
  };
}

test('Tailscale 通道无需设备凭据，直接获得全权移动客户端身份', () => {
  const outcome = auth.authOutcome({ headers: trustedHeaders });
  assert.equal(outcome.ok, true);
  assert.equal(outcome.record.tailscale, true);
  assert.equal(outcome.record.instanceId, 'tailscale-test-instance');
  assert.ok(outcome.record.permissions.includes('config'));
  assert.ok(outcome.record.permissions.includes('files.write'));
});

test('非 Tailscale 通道一律 unauthorized；Tailscale 通道忽略残留的设备凭据头', () => {
  assert.equal(auth.authOutcome({ headers: { 'x-dsh-via': 'tunnel' } }).reason, 'unauthorized');
  assert.equal(auth.authOutcome({ headers: {} }).reason, 'unauthorized');
  assert.equal(
    auth.authOutcome({ headers: { 'x-dsh-via': 'tailscale' } }).reason,
    'unauthorized',
    '只伪造 via 没有进程内 token 不能通过',
  );
  assert.equal(
    auth.authOutcome({ headers: { 'x-dsh-via': 'tailscale', [trust.TAILSCALE_TRUST_HEADER]: 'wrong' } }).reason,
    'unauthorized',
  );
  // 移动端不再认设备凭据；Tailscale 通道即使带着一条早已失效的旧凭据头也照常通过。
  assert.equal(
    auth.authOutcome({ headers: { ...trustedHeaders, 'x-dsh-device-credential': 'never-issued' } }).ok,
    true,
  );
});

test('Tailscale 通道请求走明文 JSON，不需要 X-Dsh-Proto/信封', async () => {
  let handled = 0;
  const guarded = createGuarded({}, auth.authOutcome, null, {
    envelope: {
      keyFor: () => null,
      readBody: async () => Buffer.alloc(0),
    },
  });
  const res = response();
  await guarded(async (_ctx, req) => {
    handled += 1;
    assert.equal(req.headers['x-dsh-proto'], undefined);
    res.writeHead(200);
    res.end(JSON.stringify({ ok: true, route: 'tailscale' }));
  })({
    url: '/api/mobile/v1/status',
    method: 'GET',
    headers: trustedHeaders,
  }, res);
  assert.equal(handled, 1);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true, route: 'tailscale' });
});

test('转发器覆盖的 via 标记支持 tailscale，且会清掉客户端伪造值', () => {
  assert.equal(viaChannel({ headers: { 'x-dsh-via': 'tailscale' } }), 'tailscale');
  const headers = withViaHeader(
    { 'x-dsh-via': 'lan', host: 'evil.example' },
    'tailscale',
    '127.0.0.1:3080',
  );
  assert.equal(headers['x-dsh-via'], 'tailscale');
  assert.equal(headers.host, '127.0.0.1:3080');
});

test('Tailscale 落点代理覆盖写入 via 与进程内 token，客户端伪造值不会穿透', async () => {
  let seen = null;
  const target = http.createServer((req, res) => {
    seen = { via: req.headers['x-dsh-via'], token: req.headers[trust.TAILSCALE_TRUST_HEADER] };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise(resolve => target.listen(0, '127.0.0.1', resolve));
  const forwarder = createTunnelForwarder({
    upstreamPort: () => target.address().port,
    via: 'tailscale',
    trustToken: TOKEN,
    log: () => {},
  });
  const port = await forwarder.start();
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/mobile/v1/status`, {
      headers: {
        'x-dsh-via': 'lan',
        [trust.TAILSCALE_TRUST_HEADER]: 'forged',
      },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(seen, { via: 'tailscale', token: TOKEN });
  } finally {
    forwarder.close();
    await new Promise(resolve => target.close(resolve));
  }
});
