/* eslint-env node, es2021 */
'use strict';

/**
 * Mock 正文内联本地图片：POST /api/mobile/v1/session/local-image { id }。
 *
 * 对齐真实宿主 `lib/mobile/session-local-image.js`：
 *  - `img-mock-1` → 200 { ok:true, mediaType:'image/png', data:<base64>, width:120, height:80 }；
 *  - `img-large` → 413 too-large + details.maxBytes；
 *  - 其它编号 → 404 not-found；
 *  - 缺/空 id → 400 bad-request「需要 { id }」。
 *
 * Mock 与真实宿主都走 Tailscale 明文 JSON：成功回包用 `ctx.sendSealed`（现在是明文
 * `sendJson` 的兼容别名），错误回包沿用 `ctx.sendJson`。
 */

const MAX_IMAGE_BYTES = 2621440;

// 160x100 的合法小 PNG（与 files.cjs 的 mock 截图同源）；返回元数据按本接口口径给 120x80。
const MOCK_INLINE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAKAAAABkCAIAAACO1KzYAAAA0klEQVR42u3RQQ0AIAwEwSpBCUqQyBtrvIsKElLmsgpuoo2pwoULAAuwAAuwAAuwAAMWYAEWYAEWYAEGLMACLMACLMACLMCABViABViABViAAQuwAAuwKgPvzwYYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDFmABFmDAXgAswAIswAIswAIMWIAFWIB1FzhXV+EAAxZgARZgARZgAQYswAIswAIswAIMWIAFWK91AD5coOEe47SeAAAAAElFTkSuQmCC';

function sendError(ctx, status, code, message, details) {
  ctx.sendJson(ctx.res, status, {
    ok: false,
    error: {
      code,
      message,
      ...(details ? { details } : {}),
    },
  });
  return true;
}

async function handle(ctx) {
  if (
    ctx.req.method !== 'POST' ||
    ctx.pathname !== '/api/mobile/v1/session/local-image'
  ) {
    return false;
  }
  const body = ctx.auth && ctx.auth.body ? ctx.auth.body : {};
  if (!body || typeof body.id !== 'string' || !body.id) {
    return sendError(ctx, 400, 'bad-request', '需要 { id }');
  }
  if (body.id === 'img-mock-1') {
    ctx.sendSealed(ctx.res, ctx.auth, {
      ok: true,
      mediaType: 'image/png',
      data: MOCK_INLINE_PNG_BASE64,
      width: 120,
      height: 80,
    });
    return true;
  }
  if (body.id === 'img-large') {
    return sendError(
      ctx,
      413,
      'too-large',
      '这张图超过了单张上限，手机这边取不回来',
      { maxBytes: MAX_IMAGE_BYTES },
    );
  }
  return sendError(ctx, 404, 'not-found', '这张图没有登记，或登记已失效');
}

module.exports = { handle, MAX_IMAGE_BYTES, MOCK_INLINE_PNG_BASE64 };
