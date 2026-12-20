// 2026-12-07：连接状态卡改成「配过 / 在跑」才画一行，这里钉住每条通道的判据。
'use strict';
const { repoPaths } = require('@dsh-mobile/devtools/repo-root');

/**
 * 连接状态卡的行可见性。
 *
 * 这张卡以前对每条可选通道都常驻一行，没配的写「未配置 / 不可用 / 可用」—— 占着位置，又不指向
 * 任何动作。这条守卫钉两件事：
 *   1. 没配的通道不占行（手填 TCP 直连）；
 *   2. 内置、默认开着的通道**永远不许消失** —— Tailcat 与 P2P 的弹窗只从这一行进得去，
 *      用户关了它、或者助手没装上，行还得在，否则开关就再也找不回来。
 */

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const ROOT = path.join(__dirname, '..');
const REPO_ROOT = repoPaths().root;  // apps/ 在仓库层
// 首段是 apps/ 的走仓库根，其余（lib/…）在插件包内。
const read = (...parts) => fs.readFileSync(path.join(parts[0] === 'apps' || parts[0] === 'packages' ? REPO_ROOT : ROOT, ...parts), 'utf8');
const card = () => read('apps', 'panel', 'src', 'components', 'ConnectionCard.tsx');

test('没配的手填 TCP 直连不占行', () => {
  const src = card();
  assert.match(src, /\{tcpTarget \? \(/, 'TCP 直连没填地址不画');
  assert.ok(!src.includes('panel.connection.tcpOff'), '「未配置」那一档不许再出现');
  assert.match(src, /label=\{t\('panel\.connection\.tcp'\)\}/, '配了才画这一行');
});

test('内置的两条隧道不许消失：关掉、助手没装都还占一行', () => {
  const src = card();
  assert.match(src, /\{tailcat \? \(/, 'Tailcat 行只看宿主有没有这一格，不再按 available 隐藏');
  assert.match(src, /\{p2p \? \(/, 'P2P 行同上');
  assert.match(src, /panel\.tailcat\.unavailableShort/, '助手没装时报短状态词，不整行消失');
  assert.match(src, /panel\.p2p\.unavailableShort/, '同上');
  assert.match(src, /panel\.tailcat\.disabled/, '关掉了写「已关闭」，行还在');
  assert.match(src, /panel\.p2p\.disabled/, '同上');
  for (const dangling of ['tailcatVisible', 'p2pVisible']) {
    assert.ok(!src.includes(dangling), `${dangling} 这种隐藏开关不许留`);
  }
});

test('Tailscale 线路保留自己的行与「管理」入口', () => {
  const src = card();
  assert.match(src, /\{tailscale \? \(/, 'Tailscale 行仍在');
  assert.match(src, /onManageTailscale/, '打开 Tailscale 弹窗的回调还在');
  assert.match(src, /panel\.tailscale\.title/, 'Tailscale 行有标签');
});

test('内置通道那几条短状态词十一门齐（行不许消失，词就得在）', () => {
  const tailcat = read('apps', 'panel', 'src', 'lib', 'i18n', 'messages', 'tailcat.ts');
  assert.equal(tailcat.split("'panel.tailcat.unavailableShort':").length - 1, 11, 'Tailcat 短状态词十一门齐');
  const p2p = read('apps', 'panel', 'src', 'lib', 'i18n', 'messages', 'p2p.ts');
  assert.equal(p2p.split("'panel.p2p.unavailableShort':").length - 1, 11, 'P2P 短状态词十一门齐');
});
