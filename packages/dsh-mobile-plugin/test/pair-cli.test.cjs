// 2026-12-19：旧配对二维码 CLI 已移除，改为明确提示使用 Tailscale。
'use strict';

/**
 * 守卫：`dsh-mobile-plugin-pair` 旧配对入口已退役。
 *
 * 它不再读 relay.json、不再生成二维码，只打印「旧配对已移除，请用 Tailscale」以及两步接入说明；
 * bin 与 `files` 让这个提示命令在装进来的包里仍然存在。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const PKG_DIR = path.join(__dirname, '..');
const CLI = path.join(PKG_DIR, 'lib', 'cli', 'pair.cjs');
const PACKAGE_JSON = path.join(PKG_DIR, 'package.json');

function runCli(home, args = []) {
  return spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    env: { ...process.env, DSH_HOME: home },
  });
}

test('旧配对命令只提示改用 Tailscale，不输出二维码也不碰状态文件', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-pair-cli-'));
  const result = runCli(home, ['--svg', path.join(home, 'out.svg')]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /旧配对已移除，请用 Tailscale/);
  assert.match(result.stdout, /Tailscale 线路/);
  assert.equal(result.stdout.includes('▄'), false, '不许再打终端二维码');
  assert.equal(/dshpair:\/\//.test(result.stdout), false, '不许再输出配对链接');
  assert.equal(fs.existsSync(path.join(home, 'out.svg')), false, '不再写 SVG 二维码');
  assert.equal(fs.existsSync(path.join(home, 'relay.json')), false, '读状态不是写状态的借口');
});

test('旧配对载荷模块已删除，CLI 不再引用它', () => {
  assert.equal(fs.existsSync(path.join(PKG_DIR, 'lib', 'relay', 'pairing-payload.cjs')), false);
  assert.equal(fs.existsSync(path.join(PKG_DIR, 'lib', 'relay', 'pairing-check.cjs')), false);
  assert.equal(fs.existsSync(path.join(PKG_DIR, 'lib', 'relay', 'pairing-policy.js')), false);
  const source = fs.readFileSync(CLI, 'utf8');
  assert.ok(!/pairing-payload|qrcode|dshpair:\/\//.test(source), 'CLI 里不许残留旧配对载荷或二维码依赖');
});

test('命令随包发布：bin 注册了它，files 也带得上', () => {
  const pkg = JSON.parse(fs.readFileSync(PACKAGE_JSON, 'utf8'));
  assert.equal(pkg.bin['dsh-mobile-plugin-pair'], 'lib/cli/pair.cjs');
  assert.ok(fs.existsSync(CLI));
  assert.ok(pkg.files.includes('lib/**/*.cjs'), `files 里没有 lib/**/*.cjs：${pkg.files.join(', ')}`);
});
