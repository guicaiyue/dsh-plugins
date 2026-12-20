/* eslint-env node, es2021 */
'use strict';

/**
 * Mock「@ 引用」发现路由（对应宿主 lib/mobile/references.js）：
 *  - GET /api/mobile/v1/file-references?sessionId=…&query=…
 *  - GET /api/mobile/v1/session-references?sessionId=…&query=…
 *
 * 校验口径与宿主一致：sessionId 缺失/空/超 200 字 → 400；query 超 200 字 → 400；
 * query 为空列出全部；非空按包含过滤（大小写不敏感）；最多 50 条。
 * 成功回包走 ctx.sendSealed（Tailscale 明文兼容别名），错误走 ctx.sendJson。
 * 会话候选的 mention 原样返回，不能拿 label 重建。
 */

const REFERENCE_ID_MAX_CHARS = 200;
const REFERENCE_QUERY_MAX_CHARS = 200;
const REFERENCE_MAX_ITEMS = 50;

const MOCK_FILE_REFERENCES = [
  { path: '/mock/workspace/notes.txt', kind: 'file' },
  { path: '/mock/workspace/todo.md', kind: 'file' },
  { path: '/mock/workspace/README.md', kind: 'file' },
  { path: '/mock/workspace/docs', kind: 'directory' },
  { path: '/mock/workspace/docs/guide.md', kind: 'file' },
  { path: '/mock/workspace/src', kind: 'directory' },
  { path: '/mock/workspace/src/main.ts', kind: 'file' },
  { path: '/mock/workspace/src/util.ts', kind: 'file' },
];

const MOCK_SESSION_REFERENCES = [
  {
    sessionId: 's-1',
    label: 'Mock 会话',
    mention: '@[Mock 会话](dsh-session:s-1)',
    cwd: '/mock/workspace',
    createdAt: 1766000000000,
  },
  {
    sessionId: 's-history',
    label: '长会话（历史分页）',
    mention: '@[长会话（历史分页）](dsh-session:s-history)',
    cwd: '/mock/workspace',
    createdAt: 1765990000000,
  },
];

function sendBadRequest(ctx, message) {
  ctx.sendJson(ctx.res, 400, {
    ok: false,
    error: { code: 'bad-request', message },
  });
  return true;
}

function validateSessionId(raw) {
  if (raw === null || raw === undefined) return { error: '缺少 sessionId' };
  if (typeof raw !== 'string') return { error: 'sessionId 必须是字符串' };
  const id = raw.trim();
  if (!id) return { error: '缺少 sessionId' };
  if (id.length > REFERENCE_ID_MAX_CHARS) return { error: 'sessionId 过长' };
  return { id };
}

function validateQuery(raw) {
  if (raw === null || raw === undefined) return { query: '' };
  if (typeof raw !== 'string') return { error: 'query 必须是字符串' };
  if (raw.length > REFERENCE_QUERY_MAX_CHARS) {
    return { error: `query 过长（上限 ${REFERENCE_QUERY_MAX_CHARS} 字符）` };
  }
  return { query: raw };
}

function containsQuery(value, query) {
  if (!query) return true;
  return String(value).toLowerCase().includes(query.toLowerCase());
}

async function handle(ctx) {
  if (ctx.req.method !== 'GET') return false;
  const isFile = ctx.pathname === '/api/mobile/v1/file-references';
  const isSession = ctx.pathname === '/api/mobile/v1/session-references';
  if (!isFile && !isSession) return false;

  const params = ctx.query || new URL(ctx.req.url, 'http://x').searchParams;
  const session = validateSessionId(params.get('sessionId'));
  if (session.error) return sendBadRequest(ctx, session.error);
  const query = validateQuery(params.get('query'));
  if (query.error) return sendBadRequest(ctx, query.error);

  const keyword = query.query;
  if (isFile) {
    const items = MOCK_FILE_REFERENCES.filter(item =>
      containsQuery(item.path, keyword),
    ).slice(0, REFERENCE_MAX_ITEMS);
    ctx.sendSealed(ctx.res, ctx.auth, { ok: true, items });
    return true;
  }

  const items = MOCK_SESSION_REFERENCES.filter(
    item =>
      containsQuery(item.label, keyword) ||
      containsQuery(item.sessionId, keyword),
  ).slice(0, REFERENCE_MAX_ITEMS);
  ctx.sendSealed(ctx.res, ctx.auth, { ok: true, items });
  return true;
}

module.exports = {
  handle,
  MOCK_FILE_REFERENCES,
  MOCK_SESSION_REFERENCES,
  REFERENCE_ID_MAX_CHARS,
  REFERENCE_QUERY_MAX_CHARS,
  REFERENCE_MAX_ITEMS,
};
