/* eslint-env node, es2020 */
/**
 * Mock 路由：POST /api/mobile/v1/host-settings/secret。
 * 只接受 mock 声明的命名空间/凭据引用；env 来源拒绝覆盖（409）；不回显值。
 */

const DECLARED = {
  'web-search-deepseek': ['DEEPSEEK_API_KEY'],
  'web-deepseek-api': ['DEEPSEEK_API_KEY', 'DEEPSEEK_SEARCH_API_KEY'],
};
const REF_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const store = new Map([
  ['DEEPSEEK_API_KEY', { configured: true, source: 'file', value: 'mock-secret-value' }],
  ['DEEPSEEK_SEARCH_API_KEY', { configured: true, source: 'env' }],
]);

function view(entry) {
  const record = entry || { configured: false };
  return {
    configured: record.configured === true,
    ...(record.source ? { source: record.source } : {}),
    writable: true,
  };
}

module.exports = {
  DECLARED,
  store,
  async handle(ctx) {
    const { auth, pathname, res, sendJson } = ctx;
    if (auth.method !== 'POST' || pathname !== '/api/mobile/v1/host-settings/secret') return false;
    const body = auth.body && typeof auth.body === 'object' ? auth.body : {};
    const ns = typeof body.ns === 'string' ? body.ns.trim() : '';
    const ref = typeof body.ref === 'string' ? body.ref.trim() : '';
    const action = typeof body.action === 'string' ? body.action : '';
    if (!ns || !ref || !['describe', 'set', 'unset'].includes(action)) {
      sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: '需要 { ns, ref, action }' } });
      return true;
    }
    if (!REF_PATTERN.test(ref)) {
      sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: '凭据引用名不合法' } });
      return true;
    }
    if (action === 'set' && (typeof body.value !== 'string' || !body.value.trim())) {
      sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: 'set 需要非空 value' } });
      return true;
    }
    if (!Object.prototype.hasOwnProperty.call(DECLARED, ns)) {
      sendJson(res, 404, { ok: false, error: { code: 'namespace-not-found', message: `没有这个设置项：${ns}` } });
      return true;
    }
    if (!DECLARED[ns].includes(ref)) {
      sendJson(res, 400, { ok: false, error: { code: 'secret-ref-not-declared', message: '这个设置项没有声明该凭据引用' } });
      return true;
    }
    const current = store.get(ref);
    if (action !== 'describe' && current && current.configured && current.source && current.source !== 'file') {
      sendJson(res, 409, {
        ok: false,
        error: { code: 'credential-source-env', message: `该凭据来自 ${current.source}，不能在手机上覆盖`, source: current.source },
      });
      return true;
    }
    if (action === 'set') {
      store.set(ref, { configured: true, source: 'file', value: body.value });
    } else if (action === 'unset') {
      if (current && current.source) store.delete(ref);
    }
    sendJson(res, 200, { ok: true, ns, ref, ...view(store.get(ref)) });
    return true;
  },
};
