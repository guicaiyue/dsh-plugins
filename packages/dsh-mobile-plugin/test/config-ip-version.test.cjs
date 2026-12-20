// 2026-12-12：QUIC 试点开关守卫——schema 收/拒、投影缺省与坏值、写回落盘、控制面白名单与面板补丁。
'use strict';
const { repoPaths } = require('@dsh-mobile/devtools/repo-root');
const REPO_ROOT = repoPaths().root;  // apps/、packages/ 在仓库层
// 协议族策略进配置 schema 与投影：默认 auto、非法值被 schema 拒绝、缺失归一为 auto。
// 2026-12-17：Cloudflare/FRP/ZeroNews 字段退役；补 Tailscale 三格投影与手填地址一次性迁移的守卫。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// core 在模块求值时就算出 relay.json 路径；先挪到临时目录，落盘用例不碰开发机真实状态。
process.env.DSH_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-quic-config-'));

const { RemoteControlSettingsSchema, configOf } = require('../lib/relay/config-store.js');
const core = require('../lib/relay/core.js');

test('ipVersionPolicy 默认 auto，三档可选，非法值被 schema 拒绝', () => {
  assert.equal(RemoteControlSettingsSchema({}).ipVersionPolicy, 'auto');
  for (const ok of ['auto', 'ipv4-first', 'ipv4-only']) {
    assert.equal(RemoteControlSettingsSchema({ ipVersionPolicy: ok }).ipVersionPolicy, ok);
  }
  assert.throws(() => RemoteControlSettingsSchema({ ipVersionPolicy: 'bogus' }));
});

test('configOf 投影缺省/非法值归一为 auto', () => {
  assert.equal(configOf({}).ipVersionPolicy, 'auto');
  assert.equal(configOf({ ipVersionPolicy: 'ipv4-only' }).ipVersionPolicy, 'ipv4-only');
  assert.equal(configOf({ ipVersionPolicy: 'nonsense' }).ipVersionPolicy, 'auto');
});

// 照 impl.js createConfigStore.update 的写回顺序复刻：configOf → 逐格接收（不在投影里的键会被跳过）
// → 地址两格收敛 → schema → 归一化 → 合并回 state。不落盘：合并进 state 的值就是下一步持久化的值。
function writeBack(state, patch) {
  const next = configOf(state);
  const incoming = patch || {};
  for (const [key, value] of Object.entries(incoming)) {
    if (value === undefined || !(key in next)) continue;
    next[key] = value;
  }
  core.applyRelayAddressPatch(next, incoming);
  const parsed = RemoteControlSettingsSchema(next);
  core.normalizeRelayAddresses(parsed);
  Object.assign(state, parsed);
  return configOf(state);
}

test('退役线路字段不再进 schema 与投影（cloudflare / frp / zeronews / 本地路径 / 兜底备份）', () => {
  const projected = configOf(core.defaultState());
  for (const key of [
    'cloudflareFallbackBackup', 'localFrpcPath', 'localCloudflaredPath',
    'cloudflareUrl', 'cloudflareNamedUrl', 'zeroNewsUrl', 'zeroNewsEnabled',
    'zeroNewsAutoMaintain', 'zeroNewsBound', 'zeroNewsClientId', 'zeroNewsNode', 'frpUrl',
  ]) {
    assert.equal(Object.hasOwn(projected, key), false, `${key} 不应再出现在 configOf 投影里`);
    assert.equal(Object.hasOwn(RemoteControlSettingsSchema({ name: '' }), key), false, `${key} 不应再进配置 schema`);
  }
});

test('Tailscale 三格进投影与 schema，坏值不冒充开着/入网', () => {
  assert.equal(Object.hasOwn(configOf(core.defaultState()), 'tailscaleUrl'), true, '投影要带 Tailscale 地址');
  const projected = configOf({
    tailscaleEnabled: true, tailscaleBound: true, tailscaleUrl: 'http://100.64.0.10:48945',
  });
  assert.equal(projected.tailscaleEnabled, true);
  assert.equal(projected.tailscaleBound, true);
  assert.equal(projected.tailscaleUrl, 'http://100.64.0.10:48945');
  assert.equal(configOf({ tailscaleEnabled: 'yes', tailscaleBound: 1 }).tailscaleEnabled, false);
  assert.equal(configOf({ tailscaleBound: 'yes' }).tailscaleBound, false);
  const parsed = RemoteControlSettingsSchema({ ...projected, name: '' });
  assert.equal(parsed.tailscaleEnabled, true);
  assert.equal(parsed.tailscaleUrl, 'http://100.64.0.10:48945');
});

test('一次性迁移：兜底备份里的手填地址还原回手动格，再丢掉备份字段', () => {
  const file = core.STATE_FILE;
  fs.writeFileSync(file, JSON.stringify({
    instanceId: 'inst-migrate',
    manualLanUrl: '', manualIpv6Url: '',
    manualIpv4Url: 'http://1.2.3.4:18787', manualTcpUrl: '',
    cloudflareFallbackBackup: {
      manualLanUrl: 'https://home.example.com:8443',
      manualIpv6Url: 'http://[240e::1]:18787',
      manualIpv4Url: 'http://9.9.9.9:18787',
      manualTcpUrl: 'tcp.example.com:9000',
    },
  }));
  const state = core.loadState();
  assert.equal(state.manualLanUrl, 'https://home.example.com:8443', '空手动格从备份还原');
  assert.equal(state.manualIpv6Url, 'http://[240e::1]:18787', '空手动格从备份还原');
  assert.equal(state.manualIpv4Url, 'http://1.2.3.4:18787', '已有值的格不被备份覆盖');
  assert.equal(state.manualTcpUrl, 'tcp.example.com:9000', '空手动格从备份还原');
  assert.equal(Object.hasOwn(state, 'cloudflareFallbackBackup'), false, '备份字段随退役一起丢掉');
});

test('quicPilotEnabled 默认关，schema 只收布尔值，configOf 只认显式 true', () => {
  assert.equal(RemoteControlSettingsSchema({}).quicPilotEnabled, false);
  assert.equal(RemoteControlSettingsSchema({ quicPilotEnabled: true }).quicPilotEnabled, true);
  assert.equal(RemoteControlSettingsSchema({ quicPilotEnabled: false }).quicPilotEnabled, false);
  for (const bad of ['true', 1, {}, []]) {
    assert.throws(() => RemoteControlSettingsSchema({ quicPilotEnabled: bad }), `坏值 ${JSON.stringify(bad)} 要被 schema 拒`);
  }
  assert.equal(configOf({}).quicPilotEnabled, false);
  assert.equal(configOf(core.defaultState()).quicPilotEnabled, false);
  assert.equal(configOf({ quicPilotEnabled: true }).quicPilotEnabled, true);
  for (const bad of ['false', 'true', 1, null, {}, []]) {
    assert.equal(configOf({ quicPilotEnabled: bad }).quicPilotEnabled, false, `坏值 ${JSON.stringify(bad)} 按关`);
  }
});

test('写回流程：开关落盘后重读仍是显式 true，关回去也落盘', () => {
  const state = core.defaultState();
  const saved = writeBack(state, { quicPilotEnabled: true });
  assert.equal(saved.quicPilotEnabled, true);
  assert.equal(state.quicPilotEnabled, true);
  core.saveState(state);
  assert.equal(core.loadState().quicPilotEnabled, true, '磁盘上就是显式 true');
  const cleared = writeBack(state, { quicPilotEnabled: false });
  core.saveState(state);
  assert.equal(cleared.quicPilotEnabled, false);
  assert.equal(core.loadState().quicPilotEnabled, false, '关回去也要落盘');
});

test('控制面白名单与面板补丁都带这一格，status 回显供开关预填', () => {
  const plane = fs.readFileSync(path.join(__dirname, '..', 'lib', 'routes', 'control-plane.js'), 'utf8');
  const at = plane.indexOf("'/api/relay/config'");
  assert.notEqual(at, -1);
  const end = plane.indexOf('registerRoute', at + 1);
  const route = plane.slice(at, end < 0 ? at + 1600 : end);
  assert.ok(route.includes('patch.quicPilotEnabled = body.quicPilotEnabled'), 'config 路由白名单要收这一格');
  assert.match(plane, /quicPilotEnabled: state\.quicPilotEnabled === true/, 'status 回显当前值供面板预填');

  const dialog = fs.readFileSync(path.join(REPO_ROOT, 'apps', 'panel', 'src', 'components', 'RelayConfigDialog.tsx'), 'utf8');
  assert.match(dialog, /import \{ Switch \} from '@appica\/ui-react\/switch'/, '沿用现有 Switch 组件');
  assert.match(dialog, /if \(quicPilotEnabled !== \(status\.quicPilotEnabled === true\)\) patch\.quicPilotEnabled = quicPilotEnabled/, '保存补丁只在翻开关时带字段');
  assert.match(dialog, /t\('panel\.network\.quicPilot'\)/, '文案走字典');
});
