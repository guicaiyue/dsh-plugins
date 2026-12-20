// Tailscale 落点代理的进程内信任标记：只有本机落点代理知道这枚随机 token，
// 并随转发请求覆盖写入；远程直连即使伪造 `x-dsh-via: tailscale` 也拿不到它。
'use strict';

const crypto = require('node:crypto');

const TAILSCALE_TRUST_HEADER = 'x-dsh-tailscale-token';
let token = '';

/** 取（必要时生成）当前进程的 Tailscale 信任 token。 */
function ensureTailscaleTrustToken() {
  if (!token) {
    token = crypto.randomBytes(32).toString('base64url');
  }
  return token;
}

/** 测试用：重置/注入 token。 */
function setTailscaleTrustToken(value) {
  token = typeof value === 'string' ? value : '';
  return token;
}

/** 校验代理覆盖写入的 token；未配置 token 时一律不认。 */
function verifyTailscaleTrustToken(value) {
  const presented = Array.isArray(value) ? value[0] : value;
  if (!token || typeof presented !== 'string' || !presented) {
    return false;
  }
  const expected = Buffer.from(token);
  const actual = Buffer.from(presented);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

module.exports = {
  TAILSCALE_TRUST_HEADER,
  ensureTailscaleTrustToken,
  setTailscaleTrustToken,
  verifyTailscaleTrustToken,
};
