#!/usr/bin/env node
'use strict';

/**
 * 旧配对二维码 CLI 已退役。
 *
 * 移动端改为 Tailscale-only 信任入口：手机加入同一个 tailnet 后，用宿主面板「Tailscale 线路」
 * 里的地址直连。这里只保留一个明确提示，不再输出二维码，也不再读取配对状态。
 */

process.stdout.write([
  '旧配对已移除，请用 Tailscale：',
  '  1. 在 DSH 面板的「Tailscale 线路」里填写一次 auth key，让节点入网；',
  '  2. 手机加入同一个 tailnet，在 App 的「连接 Tailscale 宿主」页填写宿主 100.x 地址（http://100.x.x.x:48945）。',
  '',
].join('\n'));
