'use strict';
// 2026-12-19：Tailscale-only 收口——快照捷径不再接受旧设备凭据 / HMAC / cookie，只认
// Tailscale 落点代理覆盖写入的信任头（`x-dsh-via: tailscale` + 进程内 `x-dsh-tailscale-token`）。

/**
 * 读取隔离（镜像快照直回）这层的鉴权。
 *
 * `snapshotRead` 命中本地快照时直接回 JSON，**绕开了主进程的守卫**。移动端已收敛为
 * Tailscale-only，所以这里与 `lib/mobile/auth.js` 同一口径：只有同时看到 Tailscale 落点代理
 * 覆盖写入的 `x-dsh-via: tailscale` 与进程内随机 token 才放行；其余一律回源主进程。
 * 远程直连即使伪造 `x-dsh-via: tailscale`，拿不到进程内 token 仍判否。
 */
const { viaChannel } = require('../shared/via-header');
const { TAILSCALE_TRUST_HEADER, verifyTailscaleTrustToken } = require('../tailscale/trust.cjs');

/** 按大小写不敏感取一个头部的值；数组取第一个，非字符串或空值返回空串。 */
function headerValue(headers, target) {
  if (!headers || typeof headers !== 'object') return '';
  const lower = target.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() !== lower) continue;
    const raw = headers[key];
    const value = Array.isArray(raw) ? raw[0] : raw;
    return typeof value === 'string' ? value.trim() : '';
  }
  return '';
}

/** 快照捷径鉴权：只认 Tailscale 信任头。 */
function snapshotAuthorized(headers) {
  if (!headers || typeof headers !== 'object') return false;
  if (viaChannel({ headers }) !== 'tailscale') return false;
  return verifyTailscaleTrustToken(headerValue(headers, TAILSCALE_TRUST_HEADER));
}

/**
 * 旧协议 v2 设备密钥凭据的降级守卫已随旧配对删除：Tailscale 信任入口不带设备密钥，
 * 不再存在「绑了 deviceKey 的凭据被当成老客户端回明文快照」这条路径。保留空实现让
 * sidecar 调用方无需改动。
 */
function snapshotAuthRecord() {
  return null;
}

module.exports = { snapshotAuthorized, snapshotAuthRecord };
