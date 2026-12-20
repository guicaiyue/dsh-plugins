/**
 * Mock 过程播报开关：GET/POST /api/mobile/v1/narration。
 *
 * 与 lib/mobile/narration.js 对齐：GET 返回当前开关（默认关），
 * POST body { enabled: boolean } 切换；非布尔 400 bad-request「enabled 必须是布尔值」。
 * 状态只存在内存 ctx.mockExtras.narrationEnabled，mock 重启即恢复关闭。
 */
/* eslint-env node, es2021 */

function bad(ctx, message) {
  ctx.sendJson(ctx.res, 400, {
    ok: false,
    error: { code: 'bad-request', message },
  });
  return true;
}

async function handle(ctx) {
  if (ctx.pathname !== '/api/mobile/v1/narration') {
    return false;
  }
  if (ctx.req.method === 'GET') {
    ctx.sendSealed(ctx.res, ctx.auth, {
      ok: true,
      enabled: Boolean(ctx.mockExtras.narrationEnabled),
    });
    return true;
  }
  if (ctx.req.method === 'POST') {
    const body = ctx.auth.body || {};
    if (typeof body.enabled !== 'boolean') {
      return bad(ctx, 'enabled 必须是布尔值');
    }
    ctx.mockExtras.narrationEnabled = body.enabled;
    ctx.sendSealed(ctx.res, ctx.auth, {
      ok: true,
      enabled: body.enabled,
    });
    return true;
  }
  return false;
}

module.exports = { handle };
