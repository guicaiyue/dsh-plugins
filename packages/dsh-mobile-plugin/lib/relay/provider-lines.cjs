// 2026-12-13：公用中转作为绝对队尾 transport:'public' 候选上报；清单空/没连上就不报，心跳与二维码同源。
// 2026-12-09：provision 加载失败时跳过 MQTT 保底线路，回滚/裁剪包不再拖垮整张配对码。
// 以后加服务商只往这里加，二维码与手机都自动跟上，不再一处一处补。
'use strict';

/**
 * 服务商线路清单。
 *
 * 这几家（节点小宝 / Tailscale）是插件从运行时读到的独立字段，用户自己加的第三方线路在
 * `customRoutes`。共同形状只有两种：一条 http(s) 地址，或一条 `主机:端口` 的裸 TCP 地址。手机
 * （心跳的 `customRoutes`、总控信封的 `kind:'custom'`）与配对二维码认同一份形状，所以只在这里
 * 产出一次、别处不许再各拼一遍 —— 三处各拼一次迟早漏一处，表现是「心跳里有、二维码里没有」。
 *
 * 每条：`{ url, name, transport }`，`transport` 是 `'http'` / `'tcp'` / 队尾 MQTT 的 `'mqtt'` /
 * 绝对队尾公用中转的 `'public'`（多带 capabilities）；空地址、重复地址丢掉，顺序即配置顺序。
 */
function providerLinesOf(state) {
  const out = [];
  const seen = new Set();
  const push = (url, name, transport) => {
    const clean = typeof url === 'string' ? url.trim().replace(/\/+$/, '') : '';
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    out.push({
      url: clean,
      name: typeof name === 'string' ? name.trim().slice(0, 80) : '',
      transport: transport === 'tcp' || transport === 'mqtt' || transport === 'public' ? transport : 'http',
    });
  };
  const s = state && typeof state === 'object' ? state : {};
  // 节点小宝有「网页服务（https 域名）」与「TCP服务（主机:端口）」两类，由 lineOf 认形状。
  const { lineOf } = require('../jdxb/probe.cjs');
  const jdxb = lineOf(s.jdxbUrl);
  if (jdxb) push(jdxb.url, '节点小宝', jdxb.transport);
  // 内嵌 Tailscale 节点：入网且拿到地址后是一条 http 线路（http://100.x.x.x:48945）。
  const tailscale = typeof s.tailscaleUrl === 'string' ? s.tailscaleUrl.trim().replace(/\/+$/, '') : '';
  if (tailscale) push(tailscale, 'Tailscale', 'http');
  if (Array.isArray(s.customRoutes)) {
    for (const route of s.customRoutes) {
      if (!route || typeof route !== 'object') continue;
      push(route.url, route.name, route.transport);
    }
  }
  // MQTT 是队尾保底：运行时连上的每个 broker 各报一条，顺序由内置表决定；全断时清空。
  // 老状态只有三格（mqttUrl/mqttConnected）时按一条报，行为与以前一致。
  // 名字先用 url 兜底；provision 加载成功就换成它的显示名。回滚/裁剪后的包里没有 lib/mqtt，
  // require 抛 MODULE_NOT_FOUND 时整条 MQTT 跳过，已收集的其它线路照常返回，别拖垮整张配对码。
  let labelOf = (url) => (typeof url === 'string' ? url : 'MQTT');
  let provisionLoaded = true;
  try {
    ({ labelOf } = require('../mqtt/provision.cjs'));
  } catch { provisionLoaded = false; /* 整条 MQTT 跳过，公用中转让照常上报，别拖垮整张配对码 */ }
  if (provisionLoaded) {
    const lines = Array.isArray(s.mqttLines) ? s.mqttLines : [];
    let anyMqtt = false;
    for (const line of lines) {
      if (!line || typeof line.url !== 'string' || !line.url) continue;
      anyMqtt = true;
      push(line.url, labelOf(line.url), 'mqtt');
    }
    if (!anyMqtt && s.mqttConnected === true) push(s.mqttUrl, labelOf(s.mqttUrl), 'mqtt');
  }
  // 公用中转是绝对队尾的保底：清单空/没连上就不报；连上时按一台服务器一条上报，
  // capabilities 只送文字，App 的纯解析函数靠它自包含判可用（与 /status.publicRelay 同一份）。
  // 这条线路只由本格产出，心跳 customRoutes 与配对二维码 routes 共用，别在别处另拼。
  if (s.publicRelayConnected === true) {
    const clean = typeof s.publicRelayUrl === 'string' ? s.publicRelayUrl.trim().replace(/\/+$/, '') : '';
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push({
        url: clean,
        name: '公用中转',
        transport: 'public',
        capabilities: Array.isArray(s.publicRelayCapabilities) ? s.publicRelayCapabilities.filter((c) => c === 'text') : ['text'],
      });
    }
  }
  return out;
}

module.exports = { providerLinesOf };
