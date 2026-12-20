// 2026-12-09 修正：下载调用换行后，1ms 变异改掐声明处的 idleMs，别再匹配已不存在的参数片段。
// 2026-12-17：FRP 已整条移除，本文件只保留网络配置 / 地址选择器的面板守卫。
// T14：用真实监听端口驱动配置与组件回调，覆盖取消、探测、地址状态及对应变异。
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const ROOT = path.join(__dirname, '..');
const REPO_ROOT = require('@dsh-mobile/devtools/repo-root').repoPaths().root;  // apps/ 在仓库层
// 布局适配：apps/panel 在仓库层（D′ 组同一类漏），拼包根会「找不到就跳过」。
const SRC = path.join(REPO_ROOT, 'apps', 'panel', 'src');
// 布局适配：apps/ 在仓库层，不在插件包根下 —— 拼包根会「找不到就跳过」，那 4 条会被假绿盖住。
const appManifest = path.join(REPO_ROOT, 'apps/mobile/package.json');
const runtimeOptions = { skip: fs.existsSync(appManifest) ? false : '主仓 apps/mobile/ 不在场，缺少 TS 测试转译器' };
const requireApp = fs.existsSync(appManifest) ? createRequire(appManifest) : null;
const babel = requireApp ? requireApp('@babel/core') : null;
const preset = requireApp ? requireApp.resolve('@react-native/babel-preset') : null;
const text = (file) => fs.readFileSync(path.join(SRC, file), 'utf8');
const settle = () => new Promise((resolve) => setImmediate(resolve));
const t = (key, params = {}) => key + (params.target ? `:${params.target}` : '');

/** 沿用现有 Babel/VM 与最小 hooks 假体，执行实际 TSX 导出的回调及 effect。 */
function component(file, name, imports = {}, context = {}, mutate = (source) => source) {
  let cursor = 0;
  const slots = [];
  let effects = [];
  const element = (type, props, ...children) => ({ type, props: { ...props, ...(children.length ? { children: children.flat(Infinity) } : {}) } });
  const react = {
    createElement: element, Fragment: 'Fragment',
    useState(initial) {
      const at = cursor++;
      if (!(at in slots)) slots[at] = typeof initial === 'function' ? initial() : initial;
      return [slots[at], (next) => { slots[at] = typeof next === 'function' ? next(slots[at]) : next; }];
    },
    useRef(initial) { const at = cursor++; return slots[at] ||= { current: initial }; },
    useMemo(fn) { cursor++; return fn(); },
    useCallback(fn) { cursor++; return fn; },
    useEffect(fn, deps) {
      const at = cursor++;
      const previous = slots[at];
      if (!previous || !deps || deps.some((value, i) => value !== previous.deps[i])) {
        effects.push(() => { previous?.cleanup?.(); slots[at] = { deps, cleanup: fn() }; });
      }
    },
  };
  const module = { exports: {} };
  const code = babel.transformSync(mutate(text(file)), { filename: file, presets: [preset], configFile: false, babelrc: false }).code;
  const ui = new Proxy({}, { get: (_target, key) => key === '__esModule' ? true : key === 'buttonVariants' ? () => '' : key });
  const requireStub = (id) => {
    if (id.startsWith('@babel/runtime/')) return requireApp(id);
    if (id === 'react') return { ...react, default: react, __esModule: true };
    if (id === 'react/jsx-runtime' || id === 'react/jsx-dev-runtime') return { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }), jsxDEV: (type, props) => ({ type, props }), Fragment: 'Fragment' };
    if (Object.hasOwn(imports, id)) return imports[id];
    if (id.includes('i18n/index')) return { t };
    if (id.includes('format.ts')) return { cn: (...values) => values.filter(Boolean).join(' '), timeText: String };
    if (id.includes('embed-visibility')) return { pageVisible: () => true };
    if (id.includes('panel-load')) return { reportPanelState() {} };
    if (id.includes('notify')) return { useNotify: () => () => {} };
    // 2026-11-20：Console 现在也接 selfcheck（连接状态变就重查），这里补一份最小桩，
    // 只为了让渲染路径跑通，断言仍落在 api 调用与回调上。
    if (id.includes('selfcheck.ts')) return {
      mobileLooksIdle: () => false,
      useSelfCheck: () => ({ data: null, checking: false, error: '', missing: false, ensure() {}, refresh() {} }),
      selfCheckRow: () => ({ tone: 'off', text: 'panel.selfcheck.notChecked' }),
    };
    // 港口兜底引导弹窗不在这条守卫的射程内，给个不渲染的桩，让 Console 的渲染路径跑通。
    if (id.includes('PortConflictDialog')) return { PortConflictDialog: () => null, portConflictReason: (reason) => reason };
    return ui;
  };
  vm.runInNewContext(code, { module, exports: module.exports, require: requireStub, AbortController, performance,
    setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {},
    window: { setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {}, confirm: () => true },
    document: { addEventListener() {}, removeEventListener() {} }, ...context });
  return {
    render(props = {}) { cursor = 0; effects = []; return module.exports[name](props); },
    flush() { const pending = effects; effects = []; for (const effect of pending) effect(); },
  };
}
function nodes(root, type) {
  if (!root || typeof root !== 'object') return [];
  if (Array.isArray(root)) return root.flatMap((item) => nodes(item, type));
  return [...(root.type === type ? [root] : []), ...nodes(root.props?.children, type)];
}
const button = (root, key) => nodes(root, 'Button').find((item) => JSON.stringify(item.props.children).includes(key));
const STATUS = { enabled: true, relayUrl: '', name: 'host', tunnel: { state: 'off' }, lan: { state: 'listening', port: 18787 }, sidecar: {}, mirror: {}, pairingPolicy: 'code' };
const BOOK = { port: 18787, lan: [], public: [], ipv6: [], manualTcp: '' };

async function consoleEnvironment(overrides = {}) {
  const calls = [];
  const api = {
    pairingRenewIn: () => null, errorText: (error) => error.message,
    // Console 会读港口的冲突原因决定要不要弹兜底引导，这里给「没有待处理问题」。
    lanFallbackReason: () => '',
    apiGet: async (url) => { calls.push(['get', url]); return url.includes('status') ? STATUS : url.includes('addresses') ? BOOK : {}; },
    apiPost: async (url, body) => { calls.push(['post', url, body]); return STATUS; },
    ...overrides,
  };
  const env = component('Console.tsx', 'Console', { './lib/api.ts': api });
  env.render(); env.flush(); await settle();
  let tree = env.render(); env.flush(); await settle(); tree = env.render();
  return { env, calls, tree };
}
// 2026-12-17 需求变更：FRP 导入已随整条线路移除；保存仍只写用户填的配置。
test('PLUG-25 保存只写用户填的配置，补丁原样发回宿主', runtimeOptions, async () => {
  const { env, calls, tree } = await consoleEnvironment();
  nodes(tree, 'RelayConfigDialog')[0].props.onSave({ manualTcpUrl: 'example.com:22' });
  await settle();
  const posted = calls.find((row) => row[0] === 'post' && row[1] === '/api/relay/config');
  assert.equal(posted[2].manualTcpUrl, 'example.com:22', '手填的 TCP 目标原样保存');
  nodes(env.render(), 'RelayConfigDialog')[0].props.onSave({ manualTcpUrl: 'example.com:6001' });
  await settle();
  assert.equal(calls.filter((row) => row[0] === 'post' && row[1] === '/api/relay/config').at(-1)[2].manualTcpUrl, 'example.com:6001', '手改目标必须保留');
});
test('PLUG-34 地址失败单独显示并复用重试，成功空清单清错误', runtimeOptions, async () => {
  let fail = true;
  const { env } = await consoleEnvironment({ apiGet: async (url) => {
    if (url.includes('status')) return STATUS;
    if (url.includes('addresses')) { if (fail) throw new Error('address error'); return BOOK; }
    return {};
  } });
  let tree = env.render();
  const config = nodes(tree, 'RelayConfigDialog')[0];
  config.props.onRetryAddresses(); await settle(); tree = env.render();
  assert.equal(nodes(tree, 'RelayConfigDialog')[0].props.addressError, 'address error');
  fail = false;
  nodes(tree, 'RelayConfigDialog')[0].props.onRetryAddresses(); await settle(); tree = env.render();
  assert.equal(nodes(tree, 'RelayConfigDialog')[0].props.addressError, '');
  assert.equal(nodes(tree, 'RelayConfigDialog')[0].props.addressBook.public.length, 0);
});

test('PLUG-33/34 NAT 只是谨慎建议，错误、未读取、空地址与IPv6分开', runtimeOptions, () => {
  let retries = 0;
  const env = component('components/AddressPicker.tsx', 'AddressPicker');
  const props = { book: null, port: 18787, value: '', onChange() {}, onRetry: () => retries++ };
  let tree = env.render({ ...props, error: 'failed' });
  assert.match(JSON.stringify(tree), /panel.address.loadFailed/);
  button(tree, 'panel.address.retry').props.onClick(); assert.equal(retries, 1);
  assert.match(JSON.stringify(env.render(props)), /panel.address.empty/);
  const empty = JSON.stringify(env.render({ ...props, book: BOOK }));
  assert.match(empty, /panel.address.none/);
  assert.match(empty, /panel.address.natHint/, '成功全空候选也必须有谨慎NAT引导');
  assert.doesNotMatch(JSON.stringify(env.render({ ...props, error: 'failed', book: BOOK })), /panel.address.natHint/, '读取失败不推断NAT');
  const privateBook = { ...BOOK, lan: [{ address: '192.168.1.2' }] };
  assert.match(JSON.stringify(env.render({ ...props, book: privateBook })), /panel.address.natHint/);
  tree = env.render({ ...props, book: { ...privateBook, ipv6: [{ address: '240e::1' }] } });
  assert.doesNotMatch(JSON.stringify(tree), /panel.address.natHint/);
  const dict = text('lib/i18n/messages/panel.ts');
  assert.match(dict, /可能经过家庭路由、双重 NAT 或运营商 NAT；这不能确认公网是否可达/);
});

async function emptyNatContract(mutate) {
  const env = component('components/AddressPicker.tsx', 'AddressPicker', {}, {}, mutate);
  const tree = env.render({ book: BOOK, port: 18787, value: '', onChange() {} });
  assert.match(JSON.stringify(tree), /panel.address.none/);
  assert.match(JSON.stringify(tree), /panel.address.natHint/);
}
test('变异：成功全空提前返回会被NAT引导契约拒绝', runtimeOptions, async () => {
  await emptyNatContract();
  await assert.rejects(emptyNatContract((source) => source.replaceAll("{book ? <span className=\"font-sans text-xs text-foreground-muted\">{t('panel.address.natHint')}</span> : null}", '')), assert.AssertionError);
});
