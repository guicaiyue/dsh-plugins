// 2026-12-19：Tailscale-only 收口后，装配层不再接设备凭据续期/最近连接钩子。
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createGuarded } = require('../lib/mobile/guarded.js');

test('守卫在调 onAuthorized 之前已把认下的记录挂到 req.__dshRecord', async () => {
  const oldRecord = { deviceId: 'phone-1', instanceId: 'previous-instance', permissions: [] };
  let seen;
  const guarded = createGuarded({}, () => ({ ok: true, record: oldRecord }), null, {
    onAuthorized: (req) => { seen = req.__dshRecord; },
  });
  let handled = 0;
  await guarded(async () => { handled++; })({ url: '/api/mobile/v1/status', method: 'GET', headers: {} }, { writeHead() {}, end() {} });
  assert.equal(handled, 1);
  assert.equal(seen, oldRecord, '旧号下的记录原样交给 onAuthorized');
});

test('装配层不再接设备凭据续期钩子', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'impl.js'), 'utf8');
  assert.ok(!src.includes('credentials.touch('), 'Tailscale 通道没有设备凭据记录需要续期');
  assert.ok(!src.includes('onAuthorized:'), '装配层不再接旧设备记录钩子');
});
