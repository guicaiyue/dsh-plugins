/* eslint-env node, es2020 */
/**
 * Mock 路由：GET /api/mobile/v1/status。
 * 在原有心跳字段上补 `serverTime`（毫秒）与 `tailscaleUrls`（只来自 Tailscale 状态/用户配置）。
 */

const { tailscaleUrlsOf } = require('../../../lib/mobile/tailscale-urls.js');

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
