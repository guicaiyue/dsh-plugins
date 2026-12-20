/**
 * Mock 路由：GET /api/mobile/v1/status。
 * 在原有心跳字段上补 `serverTime`（毫秒）与 `tailscaleUrls`（只来自 Tailscale 状态/用户配置）。
 */

// 搬家后宿主在 packages/dsh-mobile-plugin/（`../../../` 到仓库根，那里没有 lib/）。
// 夹具要复用宿主那份 pure helper：shared 不能依赖 plugin，复制一份等于两份实现。
// eslint-disable-next-line @nx/enforce-module-boundaries -- 测试夹具刻意复用宿主的实现
const { tailscaleUrlsOf } = require('../../dsh-mobile-plugin/lib/mobile/tailscale-urls.js');

module.exports = {
  async handle(ctx) {
    const { auth, pathname, res, sendJson } = ctx;
    if (auth.method !== 'GET' || pathname !== '/api/mobile/v1/status') return false;
    const state = {
      tailscaleUrl: 'http://100.64.0.10:48945',
      ...(Array.isArray(ctx.mockExtras.tailscaleUrls) ? { tailscaleUrls: ctx.mockExtras.tailscaleUrls } : {}),
    };
    sendJson(res, 200, {
      ok: true,
      apiVersion: 'mock-v1',
      instanceId: 'a1b2c3d4',
      name: 'Mock Desk',
      serverTime: ctx.now(),
      tailscaleUrls: tailscaleUrlsOf(state),
      remoteEnabled: false,
      relayUrl: null,
      relayUrls: [],
      p2p: null,
      customRoutes: [],
      teamAvailable: true,
    });
    return true;
  },
};
