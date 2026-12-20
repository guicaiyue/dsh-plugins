'use strict';

/**
 * 给 `/status` 的 Tailscale 候选来源（`tailscaleUrls`）。
 *
 * 只认 Tailscale 自己的地址：内置 Tailscale 节点运行时写进 relay 状态的 `tailscaleUrl`，
 * 以及用户在状态里显式配置的 `tailscaleUrls`（备用入口清单）。**不**复用局域网候选、
 * IPv6 候选、手填直连/穿透地址或中转/自定义线路——那些各有自己的通道与失败退避账，
 * 混进来会让手机把别的线路当成 tailnet 入口。
 *
 * 输出永远是字符串数组（没有就是空数组）；坏值、非 http(s) 地址直接丢掉，去重并保序。
 */

const TAILSCALE_URLS_MAX = 8;
const TAILSCALE_URL_MAX = 300;

/** 收一条地址：去空白与尾斜杠，必须是 http(s) 绝对 URL；不合格回空串。 */
function normalizeTailscaleUrl(value) {
  if (typeof value !== 'string') return '';
  const raw = value.trim().slice(0, TAILSCALE_URL_MAX).replace(/\/+$/, '');
  if (!raw) return '';
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return '';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
  if (!parsed.hostname) return '';
  return raw;
}

/**
 * 从 relay 内存状态（唯一真值）提取 Tailscale 候选列表。
 *
 * 顺序：用户显式配置的清单在前，内置节点当前地址在后；同一地址只留第一次出现的位置。
 */
function tailscaleUrlsOf(state) {
  const out = [];
  const seen = new Set();
  const push = (value) => {
    const url = normalizeTailscaleUrl(value);
    if (!url || seen.has(url) || out.length >= TAILSCALE_URLS_MAX) return;
    seen.add(url);
    out.push(url);
  };
  const source = state && typeof state === 'object' ? state : {};
  if (Array.isArray(source.tailscaleUrls)) {
    for (const entry of source.tailscaleUrls) push(entry);
  }
  push(source.tailscaleUrl);
  return out;
}

module.exports = {
  TAILSCALE_URLS_MAX,
  normalizeTailscaleUrl,
  tailscaleUrlsOf,
};
