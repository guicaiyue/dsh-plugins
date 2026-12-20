'use strict';
const { repoPaths } = require('@dsh-mobile/devtools/repo-root');

// 2026-12-19：旧配对移除后第三页改为 Tailscale 连接引导，扫码相关断言改为移除守卫。
// 2026-12-15：第一页下载区改成官网同款三端链接，守卫跟着认新组件。
// 2026-12-17：移除服务商线路（Cloudflare / ZeroNews）后，引导页收成三页。
// 2026-11-25：引导页「跳过」出口的守卫——不配服务商也能进控制台，且点了就落 onboarded。
// 2026-11-26：引导页拆成三页（下载 App / 配网络 / 扫码）。
// 2026-11-27：按用户要求插入「选个方式」页，变四页；配网络顺延到第三页、扫码到第四页，跳过常驻第三页。
// 2026-11-27：页码整体顺延后，这组断言跟着搬新页码（不是放宽规格）；另补一条钉住第三页能走到第四页。
/**
 * 引导页是小白必经之路，但不能把「不想扫码 / 自己有线路」的人也锁在外面。
 * 这里钉几件事：
 *   1. 引导页是三页，第二页选方式、第三页 Tailscale 连接，同一时刻只画一页；
 *   2. 「跳过」出口常驻，点它先落 onboarded 再进门；
 *   3. 第二页小白按钮真进第三页；
 *   4. 第三页只做 Tailscale 连接引导，不再有旧配对二维码 / 自检接口；
 *   5. 十一门语言的文案键都在，别让海外用户看到漏字。
 */

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const ROOT = repoPaths().root;
const PLUGIN = repoPaths().pluginRoot;
// 首段是 apps/ 的走仓库根，其余（lib/…）在插件包内。
const read = (...parts) => fs.readFileSync(path.join(parts[0] === 'apps' || parts[0] === 'packages' ? ROOT : PLUGIN, ...parts), 'utf8');

const page = read('apps', 'panel', 'src', 'Onboarding.tsx');
const messages = read('apps', 'panel', 'src', 'lib', 'i18n', 'messages', 'onboarding.ts');

test('引导页是三页：下载 App → 选个方式 → Tailscale 连接，同一时刻只画一页', () => {
  assert.match(page, /const \[step, setStep\] = useState<1 \| 2 \| 3>\(1\)/, '从第一页开始');

  const step1 = page.slice(page.indexOf('{step === 1 ? ('), page.indexOf('{step === 2 ? ('));
  // 2026-12-15 需求：第一页改成官网同款三端下载链接，原标题和渠道卡整块换掉。
  assert.match(step1, /<DownloadPlatformLinks \/>/, '第一页只摆官网同款三端下载链接');
  assert.match(step1, /onClick=\{\(\) => setStep\(2\)\}/, '第一页的「下一步」去选个方式');

  const step2 = page.slice(page.indexOf('{step === 2 ? ('), page.indexOf('{step === 3 ? ('));
  assert.match(step2, /t\('panel\.onboarding\.modeTitle'\)/, '第二页问网络基础：选个方式');
  assert.match(step2, /onClick=\{\(\) => setStep\(3\)\}/, '小白按钮去第三页');
  assert.match(step2, /void skipSetup\(\)/, '高手按钮直接跳过进控制台');

  const step3 = page.slice(page.indexOf('{step === 3 ? ('), page.indexOf('<FirewallDialog'));
  assert.match(step3, /panel\.tailscale\.title/, '第三页是 Tailscale 连接引导');
  assert.match(step3, /setTailscaleOpen\(true\)/, '第三页能打开 Tailscale 线路管理');
  assert.match(step3, /onClick=\{enterNow\}/, '第三页配完直接进控制台');
  assert.doesNotMatch(page, /dangerouslySetInnerHTML|qrSvg|PairingCard|usePairingCompletion/, '旧配对二维码 UI 已移除');

  assert.equal((page.match(/\{step === [123] \? \(/g) || []).length, 3, '三页各一段，别多出一页');
});

test('右侧赞助合作入口与顶栏获取密钥入口已整体移除', () => {
  // 2026-12-17 需求：不再需要赞助/合作/获取密钥入口。
  const shell = read('apps', 'panel', 'src', 'Shell.tsx');
  const consoleSrc = read('apps', 'panel', 'src', 'Console.tsx');
  assert.doesNotMatch(shell, /PartnerRail|PartnerRailVisibilityContext/, '外壳不再挂合作入口');
  assert.doesNotMatch(page, /usePartnerRailVisibility/, '引导页不再需要合作入口开关');
  assert.doesNotMatch(consoleSrc, /ModelGoTopBarEntry|获取密钥/, '顶栏不再有获取密钥入口');
  assert.equal(fs.existsSync(path.join(ROOT, 'apps', 'panel', 'src', 'components', 'PartnerRail.tsx')), false, '合作入口组件已删除');
  assert.equal(fs.existsSync(path.join(ROOT, 'apps', 'panel', 'src', 'components', 'SponsorButton.tsx')), false, '赞助按钮组件已删除');
  assert.doesNotMatch(shell, /AISetupLaunch/, '一键搭建网络入口已随功能移除');
});

test('第二页小白按钮真进第三页，不会停在原地', () => {
  const step2 = page.slice(page.indexOf('{step === 2 ? ('), page.indexOf('{step === 3 ? ('));
  assert.match(step2, /onClick=\{\(\) => setStep\(3\)\}/, '小白按钮必须去第三页');
  assert.ok(!/onClick=\{\(\) => setStep\(2\)\}/.test(step2), '第二页里不许有停在第二页的下一步');
});

test('跳过按钮常驻且不被禁用', () => {
  const step2 = page.slice(page.indexOf('{step === 2 ? ('), page.indexOf('{step === 3 ? ('));
  const expertAt = step2.indexOf('void skipSetup()');
  assert.notEqual(expertAt, -1, '第二页高手按钮跳过');
  const expert = step2.slice(expertAt - 160, expertAt + 80);
  assert.match(expert, /t\('panel\.onboarding\.modeExpert'\)/, '高手按钮要有文案键');
  assert.doesNotMatch(expert, /disabled=/, '跳过入口不许被 anyReady 或别的门禁禁用');

  const step3 = page.slice(page.indexOf('{step === 3 ? ('), page.indexOf('<FirewallDialog'));
  const skipAt = step3.indexOf('void skipSetup()');
  assert.notEqual(skipAt, -1, '第三页也要有跳过按钮');
  const skip = step3.slice(skipAt - 120, skipAt + 80);
  assert.match(skip, /t\('panel\.onboarding\.skipSetup'\)/, '跳过按钮要有文案键');
  assert.doesNotMatch(skip, /disabled=/, '跳过按钮不许被 anyReady 或别的门禁禁用');
});

test('服务商线路 UI 已从引导页移除', () => {
  assert.doesNotMatch(page, /providers\.map/, '不再渲染服务商列表');
  assert.doesNotMatch(page, /PROVIDER_LOOK|onboardingProvidersOf|regionHasReadyRoute/, '不再依赖服务商注册表');
  assert.doesNotMatch(page, /panel\.onboarding\.provider|panel\.onboarding\.setupTitle|panel\.onboarding\.regionAuto/, '服务商 / 地区文案不再使用');
  const code = page.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(code, /Cloudflare|ZeroNews|cloudflare|zeroNews/, '已移除的线路不再出现在引导页');
});

/** 真守卫：吃源码，验 skipSetup 先落盘再进门、失败吞掉。变异测试也喂它，才能证明守卫有效。 */
function skipSetupContract(source) {
  const start = source.indexOf('async function skipSetup()');
  assert.notEqual(start, -1, '要有 skipSetup');
  const fn = source.slice(start, start + source.slice(start).indexOf('\n  }'));
  const postAt = fn.indexOf("apiPost('/api/relay/onboarded', {})");
  const enterAt = fn.indexOf('enterNow()');
  assert.notEqual(postAt, -1, '跳过要幂等写一次 onboarded');
  assert.notEqual(enterAt, -1, '跳过要进门');
  assert.ok(postAt < enterAt, '先落盘再进门，写失败也不能卡住进门');
  assert.match(fn, /\.catch\(\(\) => undefined\)/, '落盘失败要吞掉，不能把跳过变成死路');
}

test('skipSetup 先落 onboarded 再进门，避免下次又回到引导页', () => {
  skipSetupContract(page);
});

test('变异证明：把 skipSetup 里的落盘或进门删掉会被真守卫抓住', () => {
  const start = page.indexOf('async function skipSetup()');
  const fn = page.slice(start, start + page.slice(start).indexOf('\n  }'));
  const noPost = fn.replace("apiPost('/api/relay/onboarded', {})", '');
  assert.throws(() => skipSetupContract(page.replace(fn, noPost)), assert.AssertionError);
  const noEnter = fn.replace('enterNow()', '');
  assert.throws(() => skipSetupContract(page.replace(fn, noEnter)), assert.AssertionError);
});

test('十一门语言的跳过文案齐全、非空', () => {
  // 2026-11-26：新增土耳其语，界面语言数由 10 变 11，断言跟着抬。
  const langs = ['zh-Hans', 'zh-Hant', 'en', 'ja', 'ko', 'de', 'es', 'fr', 'pt', 'ru', 'tr'];
  const blocks = [...messages.matchAll(/^  (?:'([\w-]+)'|(\w+)): \{\n([\s\S]*?)^  \},$/gm)];
  const found = new Map(blocks.map((block) => [block[1] || block[2], block[3]]));
  for (const lang of langs) {
    const block = found.get(lang);
    assert.ok(block !== undefined, `${lang} 语言块要在`);
    assert.match(block, /'panel\.onboarding\.skipSetup': '\S/, `${lang} 的跳过文案要在且不能空`);
  }
  assert.equal((messages.match(/'panel\.onboarding\.skipSetup':/g) || []).length, langs.length, '跳过文案只落在十一门语言各一处');
});

test('旧配对二维码 / 配对自检接口与卡片已从引导页移除', () => {
  for (const gone of [
    '/api/relay/pairing', '/api/relay/pairing-check', 'pairingRenewIn', 'usePairingCompletion',
    'PairingCard', 'startCheck', 'qrZoomOpen', 'panel.pairing.qr', 'panel.console.retryPairing',
  ]) {
    assert.ok(!page.includes(gone), `引导页里还残留旧配对引用：${gone}`);
  }
  assert.equal(fs.existsSync(path.join(ROOT, 'apps', 'panel', 'src', 'components', 'PairingCard.tsx')), false, 'PairingCard 应已删除');
  assert.equal(fs.existsSync(path.join(ROOT, 'apps', 'panel', 'src', 'lib', 'usePairingCompletion.ts')), false, 'usePairingCompletion 应已删除');
});
