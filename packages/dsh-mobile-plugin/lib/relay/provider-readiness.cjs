// 2026-12-17：Cloudflare 兜底隧道退役后，把仍被「有没有别的公网线路」用到的就绪判据搬到这里。
'use strict';

/**
 * 其它直连线路此刻是不是真有可用公网落点。
 *
 * `ready` 只说助手节点在跑：tailcat 的 ready 事件允许带空 address（节点就绪但还没连手机），
 * p2p 的 ready 就是那条隧道在跑、url 也可能是空的 —— 这两种退化态手机根本拨不进来，不能算
 * 「已有线路」。p2p 只在拿到 url 或确实在转发（active）时才算线路。`path: 'failed'` 是打洞
 * 终态失败（如 nat-blocked）：此时 url 可能是 TUN 本地地址，看着非空，手机却拨不进来，和
 * 「没拿到落点」一样属于退化态，必须排除（反馈 2277:6579，与 p2p 自身 line 可用判据
 * `seen.path !== 'failed'` 对齐）。punching / waiting 是进行中，不算失败。
 * `paired` 是登记过的手机数（离线也算），不是此刻连着的线路，不拿它当判据。
 */
const tailcatRouteReady = status => Boolean(status && status.ready === true
  && typeof status.address === 'string' && status.address.trim() !== '');
const p2pRouteReady = status => Boolean(status && status.ready === true
  && status.path !== 'failed'
  && ((typeof status.url === 'string' && status.url.trim() !== '') || status.active === true));

module.exports = { tailcatRouteReady, p2pRouteReady };
