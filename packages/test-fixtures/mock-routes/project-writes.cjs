/**
 * Mock 项目写入暂停：GET/POST /api/mobile/v1/project/writes。
 *
 * 与 lib/mobile/project-writes.js 对齐：GET 需要 path，返回 { ok, path, paused }；
 * POST body { path, paused: boolean } 切换该目录的插件写入排队状态；明文 JSON（sendJson）。
 * 暂停状态只存在内存 Set（ctx.mockExtras.projectWritesPaused），mock 重启即恢复允许写入。
 */
/* eslint-env node, es2021 */

function pausedSet(ctx) {
  if (!(ctx.mockExtras.projectWritesPaused instanceof Set)) {
    ctx.mockExtras.projectWritesPaused = new Set();
  }
  return ctx.mockExtras.projectWritesPaused;
}

function bad(ctx, message) {
  ctx.sendJson(ctx.res, 400, { ok: false, error: { code: 'bad-request', message } });
  return true;
}

async function handle(ctx) {
  if (ctx.pathname !== '/api/mobile/v1/project/writes') return false;
  const paused = pausedSet(ctx);
  if (ctx.req.method === 'GET') {
    const path = (ctx.query.get('path') || '').trim();
    if (!path) {
      return bad(ctx, '需要 path（项目目录的绝对路径）');
    }
    ctx.sendSealed(ctx.res, ctx.auth, { ok: true, path, paused: paused.has(path) });
    return true;
  }
  if (ctx.req.method === 'POST') {
    const body = ctx.auth.body || {};
    const path = typeof body.path === 'string' ? body.path.trim() : '';
    if (!path || typeof body.paused !== 'boolean') {
      return bad(ctx, '需要 { path, paused: true|false }');
    }
    if (body.paused) {
      paused.add(path);
    } else {
      paused.delete(path);
    }
    ctx.sendSealed(ctx.res, ctx.auth, { ok: true, path, paused: paused.has(path) });
    return true;
  }
  return false;
}

module.exports = { handle };
