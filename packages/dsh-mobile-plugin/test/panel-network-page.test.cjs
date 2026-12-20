// 2026-12-17：移除 Cloudflare / ZeroNews / FRP 与「服务商线路」后，网络配置页只保留自定义网络。
// 2026-12-11：主配置页给 NetworkRegions 多传了本机 frpc/cloudflared 弹窗入口，调用拆成多行；
// 「挂标签面板」那条断言改认组件与 prop、不再匹配整行字面，并把新增 prop 一并钉住。
// 2026-12-07：未连接也要能看到并点「重置本机设置」——登录走不通时的兜底入口，不再只挂在已连接分支。
// 2026-11-30 需求变更：ZeroNews 改原地一键接入，旧配置页 / 国内列表页 / AuthToken 兜底撤掉，相关断言随之收窄。
// 2026-11-28 需求变更：「去订阅」改跳 ZeroNews 用户中心，不再去官网定价页；旧断言随之收窄。
// 2026-11-28 需求变更：网络配置首页改两张大入口卡，点进去展开对应区域、顶部可返回。
// 2026-11-27 用户反馈第七轮：公网地址/带宽/设备三项同一行，每项标题左值右。
// 2026-11-27 用户反馈第六轮：当前档按钮改「正在使用」，付费档识别回顾（套餐名精确匹配）。
// 2026-11-27 用户反馈第五轮：价格标周期、重点参数加粗标亮、顶部四格压成两格。
// 2026-11-27 用户反馈第四轮：套餐卡片精简——统一按钮/胶囊/去下划线/紧凑布局/加价格。
// 2026-11-27 用户反馈第三轮：排版重做——套餐对照、去标题、地址独行、文案人话化、断开后刷新、去控制台按钮。
// 2026-11-27 用户反馈第二轮：补退出/清除入口、套餐权益扩三档、四格改带宽/设备/在线/并发。
// 2026-11-27 用户按截图反馈：面板去掉重复状态与详细配置按钮、删红框内容、套餐账号搬到标题下做副标题。
// 2026-11-27 需求变更：国内服务商只留 ZeroNews，节点小宝与 FRP 的配置页及文案从面板撤掉，
// 宿主侧线路能力保留；下面相应断言随之收窄。
// 2026-11-27 用户反馈第八轮：未接入时面板给「登录」按钮，点进服务商页走一键接入。
// 网络配置独立页：hash 路由、隐藏顶栏、自建中转检测与明文 http 提示。
'use strict';
const { repoPaths } = require('@dsh-mobile/devtools/repo-root');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const ROOT = repoPaths().root;
const PLUGIN = repoPaths().pluginRoot;
// 首段是 apps/ 的走仓库根，其余（lib/…）在插件包内。
const read = (...p) => fs.readFileSync(path.join(p[0] === 'apps' || p[0] === 'packages' ? ROOT : PLUGIN, ...p), 'utf8');

test('面板只剩控制台单页，语音页与移除的线路路由不存在', () => {
  const consoleSrc = read('apps', 'panel', 'src', 'Console.tsx');
  assert.doesNotMatch(consoleSrc, /window\.location\.hash|'hashchange'|showPage|VoicePage/, '语音页与 hash 路由已移除');
  assert.ok(!fs.existsSync(path.join(ROOT, 'apps', 'panel', 'src', 'components', 'VoicePage.tsx')), 'VoicePage 应已删除');
  assert.ok(!fs.existsSync(path.join(ROOT, 'apps', 'panel', 'src', 'lib', 'voice.ts')), '语音取数层应已删除');
  assert.ok(!fs.existsSync(path.join(ROOT, 'apps', 'panel', 'src', 'lib', 'voice-copy.ts')), '语音文案应已删除');
  assert.ok(!fs.existsSync(path.join(ROOT, 'apps', 'panel', 'src', 'lib', 'network-region.ts')), '服务商线路路由表已移除');
  for (const file of [
    'CloudflarePage.tsx', 'CloudflarePanel.tsx', 'CloudflareDialog.tsx', 'CloudflareNamedSection.tsx',
    'GlobalLinesPage.tsx', 'NetworkRegions.tsx', 'ProviderRegionPanel.tsx', 'ProviderCard.tsx',
    'ProviderLook.tsx', 'ProviderIcons.tsx', 'ZeroNewsQuickLink.tsx', 'FrpImportDialog.tsx',
  ]) {
    assert.ok(!fs.existsSync(path.join(ROOT, 'apps', 'panel', 'src', 'components', file)), `${file} 应已删除`);
  }
});

test('自建中转栏与它的检测入口已整体撤掉', () => {
  const page = read('apps', 'panel', 'src', 'components', 'RelayConfigDialog.tsx');
  assert.ok(!/checkSelfRelay|probeRelays|panel\.relay\.selfKind|panel\.relay\.selfRepo|relay-register-secret/.test(page), '自建中转栏与检测、密钥入口已撤');
});

test('明文 http 的直连 / 自建中转给出 iPhone ATS 提醒', () => {
  const page = read('apps', 'panel', 'src', 'components', 'RelayConfigDialog.tsx');
  assert.match(page, /panel\.address\.plainHttpWarn/, '明文 http 要提示 ATS');
  const panel = read('apps', 'panel', 'src', 'lib', 'i18n', 'messages', 'panel.ts');
  // 2026-11-26：新增土耳其语，界面语言数由 10 变 11，断言跟着抬。
  assert.equal(panel.split("'panel.address.plainHttpWarn':").length - 1, 11, '提示文案十一门齐全');
});

test('直连地址回环检测：打回宿主自己（service=dsh-mobile-plugin 且 instanceId 一致）', () => {
  const page = read('apps', 'panel', 'src', 'components', 'RelayConfigDialog.tsx');
  // 2026-11-22：检测抽成通用 probeLoop（各栏共用同一套回环口径），判据不变。
  assert.match(page, /async function probeLoop/, '要有回环检测函数');
  assert.match(page, /hit\.service === 'dsh-mobile-plugin'/, '要认宿主自己的服务标识');
  assert.match(page, /hit\.instanceId === status\.instanceId/, 'instanceId 与本机一致才算绕回本机');
  const panel = read('apps', 'panel', 'src', 'lib', 'i18n', 'messages', 'panel.ts');
  for (const key of ['panel.address.detectLoop', 'panel.address.detectLoopOk', 'panel.address.detectLoopOther', 'panel.address.detectLoopFail']) {
    // 2026-11-26：新增土耳其语，界面语言数由 10 变 11，断言跟着抬。
    assert.equal(panel.split(`'${key}':`).length - 1, 11, `${key} 要十一门齐全`);
  }
  // 2026-12-07：回环检测红字原写「检查地址端口」，无 NAT 回流时是误报；文案改为说明只是本机自查、外网以手机流量实测为准（反馈 2899）。
  assert.match(panel, /'panel\.address\.detectLoopFail': '本机回环自检没通过[^\x27]*手机能不能连入请以断 Wi-Fi 走流量实测为准'/, '失败文案要说明只是本机自查、外网以手机实测为准');
});

test('局域网 / IPv6 只选不手填，且能「添加地址」', () => {
  const page = read('apps', 'panel', 'src', 'components', 'RelayConfigDialog.tsx');
  assert.match(page, /readOnly/, '地址框设为只读（只能选）');
  assert.match(page, /function submitAdd/, '要有添加地址的处理');
  assert.match(page, /setAddOpen\('lan'\)/, '局域网能添加地址');
  assert.match(page, /setAddOpen\('ipv6'\)/, 'IPv6 能添加地址');
  assert.match(page, /extraLan/, '手动添加的局域网地址并入候选');
  // 2026-12-01：这一栏在宿主那边只挪候选顺序、不新增地址，网卡上没有的地址保存必被 400 拒。
  // 前端要按同一份候选先拦，并且只存裸地址（宿主按地址匹配，带端口永远匹配不上）。
  assert.match(page, /preferredCandidates/, '局域网那栏要按宿主检测到的候选先拦');
  assert.match(page, /preferredCandidates\.includes\(address\)/, '填的地址必须落在宿主检测到的候选里');
  assert.match(page, /setPreferredLan\(address\)/, '存进去的要是裸地址，不是用户敲的「主机:端口」');
  const panel = read('apps', 'panel', 'src', 'lib', 'i18n', 'messages', 'panel.ts');
  for (const key of ['panel.address.add', 'panel.address.addInvalid']) {
    // 2026-11-26：新增土耳其语，界面语言数由 10 变 11，断言跟着抬。
    assert.equal(panel.split(`'${key}':`).length - 1, 11, `${key} 要十一门齐全`);
  }
});

test('宿主探测端点也认宿主自己的健康响应（供直连回环检测）', () => {
  const cp = read('lib', 'routes', 'control-plane.js');
  assert.match(cp, /who\.service === 'dsh-mobile-plugin'/, 'probe-relays 要识别宿主自身的健康响应');
  assert.match(cp, /instanceId: who\.instanceId/, '要把 instanceId 带回面板做回环比对');
});

test('公网 IPv4 有独立一栏，写 manualIpv4Url', () => {
  const page = read('apps', 'panel', 'src', 'components', 'RelayConfigDialog.tsx');
  assert.match(page, /panel\.address\.ipv4Url/, '要有公网 IPv4 一栏');
  assert.match(page, /patch\.manualIpv4Url\s*=/, '保存写 manualIpv4Url');
  assert.match(page, /addressBook\?\.manualIpv4/, '现值从地址库 manualIpv4 预填');
  const panel = read('apps', 'panel', 'src', 'lib', 'i18n', 'messages', 'panel.ts');
  for (const key of ['panel.address.ipv4Url', 'panel.address.ipv4Placeholder']) {
    // 2026-11-26：新增土耳其语，界面语言数由 10 变 11，断言跟着抬。
    assert.equal(panel.split(`'${key}':`).length - 1, 11, `${key} 要十一门齐全`);
  }
});

test('宿主把公网 IPv4 单列一格并缀进候选（地址库与手机候选都覆盖）', () => {
  const cp = read('lib', 'routes', 'control-plane.js');
  assert.match(cp, /manualIpv4/, '地址库要带上公网 IPv4');
  assert.match(cp, /withManualIpv4Candidate/, '公网候选要缀上手填 IPv4');
  const lan = read('lib', 'relay', 'lan-network.cjs');
  assert.match(lan, /function manualIpv4Candidate/, '要有 manualIpv4Candidate（只认 IPv4 字面量）');
  assert.match(read('lib', 'routes', 'mobile-api.js'), /withManualIpv4Candidate/, '手机 connection-info 候选也要带上');
  assert.match(read('lib', 'routes', 'control-plane.js'), /withManualIpv4Candidate/, '面板地址库也要带上手填 IPv4');
  assert.ok(!fs.existsSync(path.join(PLUGIN, 'lib', 'relay', 'pairing-payload.cjs')), '旧配对载荷模块已删除');
});

test('网络配置页分区：自定义网络字段直接平铺，服务商线路区与 FRP 栏已移除', () => {
  const page = read('apps', 'panel', 'src', 'components', 'RelayConfigDialog.tsx');
  for (const key of ['panel.network.secRelay', 'panel.network.secDirect', 'panel.network.secLocal', 'panel.network.secFrp']) {
    assert.ok(!page.includes(`'${key}'`), `不再渲染分组标题 ${key}`);
  }
  assert.ok(!page.includes('NetworkRegions'), '不再挂服务商线路标签面板');
  assert.ok(!page.includes('<JdxbLineCard />'), '节点小宝不在主配置页里');
  assert.ok(!page.includes('panel.frp.'), 'FRP 栏已移除');
  assert.ok(!page.includes('panel.network.choice.'), '两张大入口卡已移除');
  for (const key of ['panel.address.tcp', 'panel.address.ipv4Url', 'panel.address.ipv6Url']) {
    assert.ok(page.includes(`'${key}'`), `要有字段 ${key}`);
  }
  assert.ok(!page.includes('relay-manual-lan'), '直连输入框已撤（换成 Tailscale 地址展示）');
  assert.ok(page.includes('relay-tailscale-address'), '要有 Tailscale 访问地址展示');
  assert.ok(!page.includes('panel.relay.selfKind'), '自建中转栏已撤');
  assert.match(page, /t\('panel\.network\.customTitle'\)/, '自定义网络标题保留');
  assert.match(page, /panel\.relay\.saveConfig/, '保存按钮保留');
});
