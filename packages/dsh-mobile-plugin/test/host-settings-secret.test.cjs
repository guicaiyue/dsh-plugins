'use strict';

/**
 * POST /host-settings/secret：命名空间声明的 ref 白名单、credentials describe/set/unset、
 * 环境来源拒绝覆盖、writable/source 检查、不回显值/masked。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { handleHostSettingsSecret } = require(path.join(__dirname, '..', 'lib/mobile/host-settings.js'));

function fakeRes() {
  const res = { status: 0, raw: '', headersSent: false, writableEnded: false };
  res.writeHead = (status) => { res.status = status; res.headersSent = true; };
  res.setHeader = () => {};
  res.write = () => true;
  res.end = (chunk) => { res.raw = String(chunk == null ? '' : chunk); res.writableEnded = true; };
  return res;
}

function namespaceFixture() {
  return {
    namespaces: [
      {
        ns: 'web-search-deepseek',
        value: { apiKeyEnv: 'DEEPSEEK_API_KEY' },
        secrets: [{ path: ['apiKey'], set: true }],
        schema: {
          uid: 1,
          refs: {
            1: { dict: { apiKey: 2, apiKeyEnv: 3 } },
            2: { type: 'string', meta: { role: 'secret' } },
            3: { type: 'string', meta: { role: 'credential-ref', default: 'DEEPSEEK_API_KEY' } },
          },
        },
      },
      {
        ns: 'web-deepseek-api',
        value: { searchApiKeyEnv: 'SEARCH_KEY', fetchApiKeyEnv: 'FETCH_KEY' },
        secrets: [],
        schema: {
          uid: 10,
          refs: {
            10: { dict: { searchApiKeyEnv: 11, fetchApiKeyEnv: 12 } },
            11: { type: 'string', meta: { role: 'credential-ref', default: 'DEEPSEEK_API_KEY' } },
            12: { type: 'string', meta: { role: 'credential-ref', default: 'DEEPSEEK_API_KEY' } },
          },
        },
      },
    ],
  };
}

function makeCtx(options = {}) {
  const calls = [];
  const creds = new Map(Object.entries(options.creds || {}));
  const describeCalls = [];
  const ctx = {
    apiProxy: {
      settings: {
        describe: async () => ({ result: { ok: true, value: namespaceFixture() } }),
      },
    },
    get: (key) => {
      if (key !== 'credentials') return undefined;
      if (options.noCredentials) return undefined;
      return {
        describe: async (ref) => {
          describeCalls.push(ref);
          const current = creds.get(ref);
          return current ? { ...current } : { configured: false, writable: options.writable === undefined ? true : options.writable };
        },
        set: async (ref, value) => {
          calls.push({ op: 'set', ref, value });
          if (options.setError) throw Object.assign(new Error('write failed'), options.setError);
          creds.set(ref, { configured: true, source: 'file', writable: true, masked: 'sk-xx…1234', secretValue: value });
        },
        unset: async (ref) => {
          calls.push({ op: 'unset', ref });
          if (options.unsetError) throw new Error('unset failed');
          const current = creds.get(ref);
          // 宿主 unset 只清托管文件条目；环境来源在 unset 后仍由 env 回退生效。
          if (current && current.source && current.source !== 'file') return;
          creds.delete(ref);
        },
      };
    },
  };
  return { ctx, calls, describeCalls, creds };
}

async function call(ctx, body) {
  const res = fakeRes();
  await handleHostSettingsSecret(ctx, { body, method: 'POST' }, res);
  return { status: res.status, body: JSON.parse(res.raw) };
}

test('set/describe/unset：安全视图不含 value/masked，set 写入后 unset 清空', async () => {
  const { ctx, calls } = makeCtx();
  const set = await call(ctx, { ns: 'web-search-deepseek', ref: 'DEEPSEEK_API_KEY', action: 'set', value: 'sk-real-secret' });
  assert.equal(set.status, 200);
  assert.deepEqual(set.body, { ok: true, ns: 'web-search-deepseek', ref: 'DEEPSEEK_API_KEY', configured: true, source: 'file', writable: true });
  assert.ok(!JSON.stringify(set.body).includes('sk-real-secret'));
  assert.ok(!JSON.stringify(set.body).includes('masked'));
  assert.deepEqual(calls[0], { op: 'set', ref: 'DEEPSEEK_API_KEY', value: 'sk-real-secret' });

  const described = await call(ctx, { ns: 'web-search-deepseek', ref: 'DEEPSEEK_API_KEY', action: 'describe' });
  assert.equal(described.status, 200);
  assert.equal(described.body.configured, true);
  assert.ok(!JSON.stringify(described.body).includes('masked'));

  const unset = await call(ctx, { ns: 'web-search-deepseek', ref: 'DEEPSEEK_API_KEY', action: 'unset' });
  assert.equal(unset.status, 200);
  assert.deepEqual(unset.body, { ok: true, ns: 'web-search-deepseek', ref: 'DEEPSEEK_API_KEY', configured: false, writable: true });
});

test('环境来源拒绝覆盖（409 credential-source-env），env 来源的 unset 允许但仍是环境来源', async () => {
  const { ctx, calls } = makeCtx({ creds: { DEEPSEEK_API_KEY: { configured: true, source: 'env', writable: true } } });
  const blocked = await call(ctx, { ns: 'web-search-deepseek', ref: 'DEEPSEEK_API_KEY', action: 'set', value: 'sk-x' });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.error.code, 'credential-source-env');
  assert.equal(blocked.body.error.source, 'env');
  assert.equal(calls.length, 0, '被拒时不能调用宿主 set');

  const unset = await call(ctx, { ns: 'web-search-deepseek', ref: 'DEEPSEEK_API_KEY', action: 'unset' });
  assert.equal(unset.status, 200);
  assert.equal(unset.body.source, 'env');
  assert.equal(unset.body.configured, true);
});

test('project-env / user-env 同样拒绝覆盖', async () => {
  for (const source of ['project-env', 'user-env']) {
    const { ctx } = makeCtx({ creds: { DEEPSEEK_API_KEY: { configured: true, source, writable: true } } });
    const res = await call(ctx, { ns: 'web-search-deepseek', ref: 'DEEPSEEK_API_KEY', action: 'set', value: 'x' });
    assert.equal(res.status, 409, source);
    assert.equal(res.body.error.source, source);
  }
});

test('writable:false 拒绝（403 credential-not-writable）', async () => {
  const { ctx, calls } = makeCtx({ creds: { DEEPSEEK_API_KEY: { configured: true, source: 'file', writable: false } } });
  const res = await call(ctx, { ns: 'web-search-deepseek', ref: 'DEEPSEEK_API_KEY', action: 'set', value: 'x' });
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'credential-not-writable');
  assert.equal(calls.length, 0);
});

test('web-deepseek-api 多 ref：两个声明的 ref 都能写，未声明的 400', async () => {
  const { ctx, calls } = makeCtx();
  const search = await call(ctx, { ns: 'web-deepseek-api', ref: 'SEARCH_KEY', action: 'set', value: 'a' });
  assert.equal(search.status, 200);
  const fetch = await call(ctx, { ns: 'web-deepseek-api', ref: 'FETCH_KEY', action: 'describe' });
  assert.equal(fetch.status, 200);
  assert.equal(fetch.body.configured, false);
  const undeclared = await call(ctx, { ns: 'web-deepseek-api', ref: 'ARBITRARY_REF', action: 'describe' });
  assert.equal(undeclared.status, 400);
  assert.equal(undeclared.body.error.code, 'secret-ref-not-declared');
  assert.equal(calls.length, 1);
});

test('未声明的 ref、未知命名空间、非法 ref、set 空值、缺 credentials 服务都明确报错', async () => {
  const { ctx } = makeCtx();
  const undeclared = await call(ctx, { ns: 'web-search-deepseek', ref: 'OTHER', action: 'describe' });
  assert.equal(undeclared.status, 400);
  assert.equal(undeclared.body.error.code, 'secret-ref-not-declared');

  const missingNs = await call(ctx, { ns: 'nope', ref: 'DEEPSEEK_API_KEY', action: 'describe' });
  assert.equal(missingNs.status, 404);
  assert.equal(missingNs.body.error.code, 'namespace-not-found');

  const badRef = await call(ctx, { ns: 'web-search-deepseek', ref: 'bad-ref', action: 'describe' });
  assert.equal(badRef.status, 400);
  assert.equal(badRef.body.error.code, 'bad-request');

  const emptySet = await call(ctx, { ns: 'web-search-deepseek', ref: 'DEEPSEEK_API_KEY', action: 'set', value: '   ' });
  assert.equal(emptySet.status, 400);

  const { ctx: noCtx } = makeCtx({ noCredentials: true });
  const unavailable = await call(noCtx, { ns: 'web-search-deepseek', ref: 'DEEPSEEK_API_KEY', action: 'describe' });
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.body.error.code, 'credentials-unavailable');
});
