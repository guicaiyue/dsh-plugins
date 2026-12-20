// 2026-12-19：Tailscale-only 移动认证收口——设备凭据、旧号过渡、Bearer 全部移除。
'use strict';

/**
 * dsh-mobile 鉴权：Tailscale 信任入口是唯一移动认证。
 *
 * Tailscale 落点代理（`lib/tailscale/wiring.cjs`）在转发时覆盖写入 `x-dsh-via: tailscale`
 * 与进程内随机 `x-dsh-tailscale-token`；只有两者同时成立才视为全权移动客户端（tailnet 成员
 * 身份即认证）。其余请求一律 `unauthorized`。设备凭据库仍留给 remote computer 绑定使用，
 * 但移动端不再凭它鉴权。
 */

const fs = require('node:fs');

const { viaChannel } = require('../shared/via-header');
const { permissionsForTier } = require('./permissions');
const { TAILSCALE_TRUST_HEADER, verifyTailscaleTrustToken } = require('../tailscale/trust.cjs');

// Resolved lazily: freezing the path at module load ignored a later DSH_HOME
// change and made the lookup order-dependent on import timing.
function relayStatePath() {
  return require('../shared/paths').relayStateFile();
}

function loadRelayState() {
  try {
    return JSON.parse(fs.readFileSync(relayStatePath(), 'utf8'));
  } catch {
    return null;
  }
}

/** 请求是否持有有效 Tailscale 信任凭据。 */
function authorized(req) {
  return authOutcome(req).ok;
}

/**
 * 鉴权结果。
 *
 * Tailscale 通道只认代理覆盖写入的 `x-dsh-via: tailscale`（转发器会先删客户端自带副本）
 * 与进程内 token。tailnet 成员身份即认证：宿主直接把这条通道视为全权移动客户端。
 *
 * @returns {{ ok: true, record: object } | { ok: false, reason: 'unauthorized' }}
 */
function authOutcome(req) {
  if (
    viaChannel(req) === 'tailscale'
    && verifyTailscaleTrustToken(req.headers && req.headers[TAILSCALE_TRUST_HEADER])
  ) {
    const state = loadRelayState();
    return {
      ok: true,
      record: {
        tailscale: true,
        deviceId: 'tailscale',
        instanceId: state && typeof state.instanceId === 'string' ? state.instanceId : '',
        permissions: permissionsForTier('full'),
      },
    };
  }
  return { ok: false, reason: 'unauthorized' };
}

module.exports = { loadRelayState, authorized, authOutcome };
