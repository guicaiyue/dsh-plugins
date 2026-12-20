// 内置 Tailscale 节点的宿主侧会话：独立助手进程 + 持久身份目录 + relay.json 状态格。
// auth key 只留在进程内存里（重启助手未完成入网前可以重发），从不写进状态、日志或状态回报。
'use strict';

/**
 * 内置 Tailscale 节点（tsnet）会话。
 *
 * 与 tailcat 的会话共用同一个助手程序，但用**独立的助手进程实例**（allowedClients: []，
 * 不启动 tailcat 节点）。这里只做三件事：把助手事件翻成 relay.json 里的
 * `tailscaleUrl / tailscaleEnabled / tailscaleBound` 三格、记住内存里的 auth key 以便助手
 * 进程重启后继续入网、对外给一份不含任何密钥的状态。
 *
 * 规则：
 *   - 节点 running 且拿到合法的 100.x IPv4：写 `{tailscaleUrl, tailscaleEnabled:true, tailscaleBound:true}`
 *     并清掉内存里的 auth key（之后用 tsnet 目录里的持久身份，authKey 传空串）。
 *   - 显式断开：写 `{tailscaleUrl:'', tailscaleEnabled:false}`，`tailscaleBound` 保留 ——
 *     再连接不用重新输 key。等待中的内存 key 一并清掉。
 *   - 助手报错：只清 `tailscaleUrl`，enabled/bound 原样保留；错误只留固定错误码。
 *   - 助手二进制不存在不算崩溃：status.available=false，error='helper-unavailable'；
 *     每次 start/connect 都会重新找一次，装上了就能起来。
 */

const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { createTailcatHost, resolveBinary, TSNET_PORT } = require('../tailcat/host-process.cjs');
const { dshHome } = require('../shared/paths.js');

/** relay.json 里属于内置 Tailscale 的三格。 */
const STATE = {
  url: 'tailscaleUrl',
  enabled: 'tailscaleEnabled',
  bound: 'tailscaleBound',
};

/** 助手事件里允许的 tsnet 状态值。 */
const TSNET_STATES = new Set(['stopped', 'starting', 'running', 'error']);

/** IPv4 字面量（100.x tailnet 地址；助手不该给出别的东西）。 */
function isIpv4(value) {
  if (typeof value !== 'string') return false;
  const parts = value.split('.');
  if (parts.length !== 4) return false;
  return parts.every(part => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

/** 把机器名洗成可用的 tsnet hostname：小写、[a-z0-9-]、折叠连字符、截到 63、带 dsh- 前缀。 */
function sanitizeHostname(raw) {
  const label = String(raw === undefined || raw === null ? '' : raw)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!label) return 'dsh-node';
  const name = `dsh-${label}`.slice(0, 63).replace(/-+$/g, '');
  return name || 'dsh-node';
}

/** 错误码清洗：去控制字符、截断到 128；助手层已经洗过，这里再挡一次注入事件。 */
function sanitizeErrorCode(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 128);
}

/**
 * @param {object} options
 * @param {() => object} options.readState 读 relay.json 当前状态
 * @param {(patch: object) => void} options.writeState 合并写入（调用方落盘）
 * @param {number|(() => number)} options.localPort 落点代理端口（转发到 DSH web 的入口）
 * @param {() => string} [options.hostName] 机器名（派生出 tsnet hostname）
 * @param {(message: string) => void} [options.log] 诊断日志（已做 key 脱敏）
 * @param {object} [options.host] 测试注入的助手句柄
 * @param {() => (string|null)} [options.resolveBinary] 测试注入的二进制查找
 * @param {Function} [options.createHost] 测试注入的助手构造器
 * @param {string} [options.dir] tsnet 状态目录覆盖（缺省 $DSH_HOME/tailscale/tsnet）
 */
function createTailscaleSession(options = {}) {
  const findBinary = typeof options.resolveBinary === 'function' ? options.resolveBinary : resolveBinary;
  const makeHost = typeof options.createHost === 'function' ? options.createHost : createTailcatHost;
  const readStateRaw = typeof options.readState === 'function' ? options.readState : () => ({});
  const writeStateRaw = typeof options.writeState === 'function' ? options.writeState : () => {};
  const logSink = typeof options.log === 'function' ? options.log : () => {};

  /** 内存里的 auth key：绝不落盘、绝不进日志/状态。 */
  let memoryKey = null;
  /** 助手进程（懒创建；close 后为 null）。 */
  let host = null;
  let hostGeneration = 0;
  let closed = false;
  /** 本轮配置是否已经成功下发给当前助手进程（ready 后清零重发）。 */
  let pushed = false;
  /** 当前助手进程是否已经发过 ready（真助手要等 ready 才能收命令；注入的假助手视作就绪）。 */
  let hostReady = false;
  /** 最近一次 tsnetStatus 事件带来的节点现状；null 表示还没收到过。 */
  let lastStatus = null;
  let lastError = '';
  /** 等待节点进入 stopped 的挂起者（重新认证前先停旧节点）。 */
  const stoppedWaiters = new Set();

  function redact(message) {
    let text = String(message === undefined || message === null ? '' : message);
    if (memoryKey) text = text.split(memoryKey).join('***');
    return text;
  }

  function log(message) {
    try {
      logSink(redact(message));
    } catch {
      /* 日志出口自己坏了不影响会话 */
    }
  }

  let binary;
  if (options.host && !options.resolveBinary) binary = 'injected';
  else {
    try {
      binary = findBinary() || null;
    } catch {
      binary = null;
    }
  }

  function rawHostName() {
    try {
      const value = typeof options.hostName === 'function' ? options.hostName() : options.hostName;
      if (typeof value === 'string' && value.trim()) return value;
    } catch {
      /* 读不到机器名就退回 os.hostname */
    }
    return os.hostname();
  }

  const derivedHostname = () => sanitizeHostname(rawHostName());

  function resolveDir() {
    if (typeof options.dir === 'string' && options.dir.trim()) return options.dir.trim();
    return path.join(dshHome(), 'tailscale', 'tsnet');
  }

  function currentLocalPort() {
    try {
      const value = typeof options.localPort === 'function' ? options.localPort() : options.localPort;
      const port = Number(value);
      return Number.isSafeInteger(port) && port >= 0 ? port : 0;
    } catch {
      return 0;
    }
  }

  function snapshot() {
    try {
      const state = readStateRaw() || {};
      return {
        enabled: state[STATE.enabled] === true,
        bound: state[STATE.bound] === true,
        url: typeof state[STATE.url] === 'string' ? state[STATE.url] : '',
      };
    } catch {
      return { enabled: false, bound: false, url: '' };
    }
  }

  /** 写状态差异：已经一致的键不再重复写（避免事件风暴时反复落盘）。 */
  function persist(patch) {
    let current = {};
    try {
      current = readStateRaw() || {};
    } catch {
      current = {};
    }
    const next = {};
    for (const [key, value] of Object.entries(patch)) {
      if (current[key] !== value) next[key] = value;
    }
    if (Object.keys(next).length === 0) return true;
    try {
      writeStateRaw(next);
      return true;
    } catch (error) {
      log(`Tailscale：写配置失败 ${error && error.message ? error.message : error}`);
      return false;
    }
  }

  /** 当前是否应该让节点保持运行：开关开着，并且有持久身份或内存里的新 key。 */
  function wantRunning() {
    if (closed) return false;
    const state = snapshot();
    return state.enabled && (state.bound || memoryKey !== null);
  }

  /** 找一次助手二进制（找不到留着 null，下次入口再探）。 */
  function locate() {
    if (binary) return binary;
    try {
      binary = findBinary() || null;
    } catch {
      binary = null;
    }
    if (binary) log(`Tailscale：找到助手 ${binary}`);
    return binary;
  }

  /** 把 tsnet 配置下发给助手；错误里绝不带 auth key。 */
  function pushStart(authKey) {
    if (!host || typeof host.tsnetStart !== 'function') return false;
    try {
      host.tsnetStart({
        authKey: typeof authKey === 'string' ? authKey : '',
        hostname: derivedHostname(),
        dir: resolveDir(),
      });
      pushed = true;
      return true;
    } catch (error) {
      lastError = 'start-failed';
      log(`Tailscale：下发启动命令失败（${error && error.message ? error.message : error}）`);
      return false;
    }
  }

  /**
   * 助手事件入口（真实路径是子进程 stdout；测试用 `_event` 直接喂）。
   * 注意 helper 的 ready 与 tsnetStatus 是两层状态：ready 只说明进程能收命令。
   */
  function handleEvent(event) {
    if (closed || !event || typeof event !== 'object') return;
    switch (event.event) {
      case 'ready':
        hostReady = true;
        lastError = '';
        pushed = false;
        // 助手进程（重新）就绪：把 tsnet 配置重新下发一次（新 key 或持久身份）。
        if (wantRunning()) pushStart(memoryKey || '');
        break;
      case 'tsnetStatus':
        applyTsnetStatus(event);
        break;
      case 'error':
        // 助手级错误事件：只清 url、留下错误码，enabled/bound 不动。
        lastError = sanitizeErrorCode(event.code) || 'error';
        persist({ [STATE.url]: '' });
        break;
      default:
        break;
    }
  }

  function applyTsnetStatus(event) {
    const nextState = TSNET_STATES.has(event.state) ? event.state : 'stopped';
    // 断开之后迟到的 running 事件（助手还没来得及处理 tsnetStop）不能把开关重新打开。
    if (nextState === 'running' && !wantRunning()) return;
    lastStatus = {
      running: event.running === true,
      online: event.online === true,
      state: nextState,
      ip4: typeof event.ip4 === 'string' ? event.ip4 : '',
      ip6: typeof event.ip6 === 'string' ? event.ip6 : '',
      dnsName: typeof event.dnsName === 'string' ? event.dnsName : '',
      hostname: typeof event.hostname === 'string' ? event.hostname : '',
      port: Number.isSafeInteger(event.port) && event.port > 0 ? event.port : TSNET_PORT,
    };
    let errorCode = sanitizeErrorCode(event.error);
    // 重复下发 / 停已停节点不是故障：别让这类良性回执把线路标成 error。
    if (errorCode === 'already-running' || errorCode === 'not-running') errorCode = '';
    if (lastStatus.state === 'running') {
      lastError = errorCode;
      if (wantRunning() && isIpv4(lastStatus.ip4)) {
        const url = `http://${lastStatus.ip4}:${lastStatus.port}`;
        persist({ [STATE.url]: url, [STATE.enabled]: true, [STATE.bound]: true });
        // 入网成功后清掉内存里的 key：之后重启助手用 tsnet 目录里的持久身份重连。
        memoryKey = null;
      }
    } else if (lastStatus.state === 'error') {
      lastError = errorCode || 'start-failed';
      persist({ [STATE.url]: '' });
    } else {
      lastError = errorCode;
      // 只要不在运行，已播出的地址就必须撤掉（助手退出/重启/刚启动都不能留旧地址）。
      persist({ [STATE.url]: '' });
      if (lastStatus.state === 'stopped') {
        pushed = false;
        for (const finish of [...stoppedWaiters]) finish(true);
        stoppedWaiters.clear();
      }
    }
  }

  /** 等助手报 stopped（最多 timeoutMs）；期间助手退出也会经由合成 stopped 事件放行。 */
  function waitForStopped(timeoutMs) {
    return new Promise(resolve => {
      let done = false;
      const finish = ok => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        stoppedWaiters.delete(finish);
        resolve(ok);
      };
      const timer = setTimeout(() => finish(false), timeoutMs);
      stoppedWaiters.add(finish);
    });
  }

  function createHostAndStart() {
    if (host) return host;
    const generation = ++hostGeneration;
    pushed = false;
    hostReady = false;
    let created;
    try {
      created = options.host || makeHost({
        localPort: currentLocalPort(),
        name: String(rawHostName() || derivedHostname()).slice(0, 64),
        state: null,
        allowedClients: [],
        // 助手进程用会话刚找到的那份二进制（测试注入 resolveBinary 时也能对上）。
        resolve: () => binary,
        readState: () => null,
        onEvent: event => {
          if (generation !== hostGeneration || closed) return;
          handleEvent(event);
        },
      });
    } catch (error) {
      lastError = 'start-failed';
      log(`Tailscale：创建助手失败（${error && error.message ? error.message : error}）`);
      return null;
    }
    host = created;
    // 注入的假助手没有 ready 事件，直接视作就绪；真助手要等 stdout 的 ready。
    if (options.host) hostReady = true;
    try {
      created.start();
    } catch (error) {
      lastError = 'start-failed';
      log(`Tailscale：拉起助手失败（${error && error.message ? error.message : error}）`);
      host = null;
      hostGeneration += 1;
      try {
        if (created && typeof created.close === 'function') void created.close();
      } catch {
        /* 已经关了 */
      }
      return null;
    }
    return host;
  }

  /** 拉起助手进程；如果状态要求运行就把配置下发一次（已下发过则不重复发）。 */
  function start() {
    if (closed) return;
    if (!locate()) return;
    if (!createHostAndStart()) return;
    // 真助手要先等 ready 才收命令：在 ready 之前下发会被重复发送（下一条 ready 又发一次）。
    if (hostReady && wantRunning() && !pushed) pushStart(memoryKey || '');
  }

  /**
   * 连接（或重新认证）。authKey 可以为 '' 且必须已有持久身份（bound）；
   * 首次连接缺 key 返回 `{ok:false, error:{code:'auth-key-required'}}`。
   * 返回值统一为 `{ok, error: {code,message}|null, status}`；永远不含 auth key。
   */
  function connect(authKey) {
    if (closed) {
      return { ok: false, error: { code: 'closed', message: 'Tailscale 会话已经关闭' }, status: status() };
    }
    if (typeof authKey !== 'string') {
      return { ok: false, error: { code: 'auth-key-invalid', message: 'auth key 必须是字符串' }, status: status() };
    }
    const key = authKey.trim();
    if (key.length > 512) {
      return { ok: false, error: { code: 'auth-key-invalid', message: 'auth key 长度超限' }, status: status() };
    }
    const state = snapshot();
    if (!key && !state.bound) {
      lastError = 'auth-key-required';
      return { ok: false, error: { code: 'auth-key-required', message: '首次连接需要 Tailscale auth key' }, status: status() };
    }
    if (!locate()) {
      return { ok: false, error: { code: 'helper-unavailable', message: '找不到隧道助手' }, status: status() };
    }
    if (!persist({ [STATE.enabled]: true })) {
      return { ok: false, error: { code: 'state-write-failed', message: 'Tailscale 开关保存失败' }, status: status() };
    }
    lastError = '';
    // 已绑定且显式给了新 key：tsnet 在身份已存在时会忽略 AuthKey，必须停节点、清掉旧身份目录再入网。
    if (key && state.bound) return rekey(key);
    // auth key 只留在内存：绑定成功（running+有效 ip4）或显式断开时清掉。
    memoryKey = key || null;
    // 无新 key 的重连：节点已在跑/启动中就直接返回现状，不重复下发（否则助手回 already-running）。
    if (!key && lastStatus && (lastStatus.state === 'running' || lastStatus.state === 'starting')) {
      return { ok: true, error: null, status: status() };
    }
    pushed = false;
    start();
    if (!host) {
      return {
        ok: false,
        error: { code: lastError || 'helper-unavailable', message: '隧道助手没有起来' },
        status: status(),
      };
    }
    return { ok: true, error: null, status: status() };
  }

  /**
   * 重新认证/换绑：先停旧节点并等它真正停下，再清掉旧身份目录（tsnet 不会因新 AuthKey
   * 改身份），最后用新 key 入网。异步返回，结果只在动作落实后给出，不提前报成功。
   */
  async function rekey(key) {
    memoryKey = key;
    if (!createHostAndStart()) {
      return { ok: false, error: { code: 'helper-unavailable', message: '隧道助手没有起来' }, status: status() };
    }
    const active = pushed || Boolean(lastStatus && (lastStatus.state === 'running' || lastStatus.state === 'starting'));
    if (active) {
      const stopped = waitForStopped(3000);
      try {
        if (typeof host?.tsnetStop === 'function') host.tsnetStop();
      } catch (error) {
        log(`Tailscale：重认证前下发停止命令失败（${error && error.message ? error.message : error}）`);
      }
      const ok = await stopped;
      if (!ok) {
        lastError = 'rekey-failed';
        return { ok: false, error: { code: 'rekey-failed', message: '旧 Tailscale 节点没有停止' }, status: status() };
      }
    }
    try {
      fs.rmSync(resolveDir(), { recursive: true, force: true });
    } catch (error) {
      lastError = 'state-write-failed';
      log(`Tailscale：清理旧身份目录失败 ${error && error.message ? error.message : error}`);
      return { ok: false, error: { code: 'state-write-failed', message: '清理旧 Tailscale 身份失败' }, status: status() };
    }
    lastStatus = null;
    lastError = '';
    pushed = false;
    if (hostReady) pushStart(key);
    return { ok: true, error: null, status: status() };
  }

  /** 显式断开：清 url、关开关，保留 bound（下次不用重新输 key）。 */
  async function disconnect() {
    memoryKey = null;
    pushed = false;
    lastError = '';
    lastStatus = null;
    if (host && typeof host.tsnetStop === 'function') {
      try {
        host.tsnetStop();
      } catch (error) {
        log(`Tailscale：下发停止命令失败（${error && error.message ? error.message : error}）`);
      }
    }
    persist({ [STATE.url]: '', [STATE.enabled]: false });
    return status();
  }

  /** 会话关闭：收掉助手进程，之后不再接受事件。 */
  async function close() {
    if (closed) return;
    closed = true;
    memoryKey = null;
    pushed = false;
    lastStatus = null;
    hostGeneration += 1;
    const current = host;
    host = null;
    if (!current) return;
    try {
      await current.close();
    } catch (error) {
      log(`Tailscale：关闭助手失败（${error && error.message ? error.message : error}）`);
    }
  }

  /**
   * 面板 / 路由看到的状态。字段固定，任何情况下都不含 auth key。
   */
  function status() {
    const state = snapshot();
    let liveError = '';
    if (host && typeof host.status === 'function') {
      try {
        const live = host.status();
        if (live && typeof live.error === 'string') liveError = live.error;
      } catch {
        /* 助手自己的状态读不到不致命 */
      }
    }
    const port = lastStatus ? lastStatus.port : TSNET_PORT;
    let url = state.url;
    if (!url && lastStatus && lastStatus.state === 'running' && isIpv4(lastStatus.ip4)) {
      url = `http://${lastStatus.ip4}:${port}`;
    }
    const error = lastError || liveError || (binary ? '' : 'helper-unavailable');
    return {
      available: Boolean(binary),
      enabled: state.enabled,
      bound: state.bound,
      running: Boolean(lastStatus && lastStatus.running),
      online: Boolean(lastStatus && lastStatus.online),
      state: lastStatus ? lastStatus.state : 'stopped',
      ip4: lastStatus ? lastStatus.ip4 : '',
      ip6: lastStatus ? lastStatus.ip6 : '',
      dnsName: lastStatus ? lastStatus.dnsName : '',
      hostname: lastStatus && lastStatus.hostname ? lastStatus.hostname : derivedHostname(),
      port,
      url,
      error,
    };
  }

  return {
    start,
    stop: close,
    close,
    status,
    connect,
    disconnect,
    /** 测试缝：直接喂一条助手事件（真实路径是子进程 stdout）。 */
    _event: handleEvent,
    /** 供诊断/测试：派生出的 tsnet hostname。 */
    hostname: derivedHostname,
    constants: { TSNET_PORT },
    stateKeys: STATE,
  };
}

module.exports = {
  createTailscaleSession,
  sanitizeHostname,
  STATE,
  TSNET_PORT,
};
