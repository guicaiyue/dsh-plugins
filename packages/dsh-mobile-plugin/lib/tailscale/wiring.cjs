// 内置 Tailscale 节点装配门面：落点代理（带 x-dsh-via: tunnel 标记）+ 助手会话 + 启停 effect。
// 任何一步起不来都只意味着「这台机器没有内置 Tailscale 通道」，其余线路不受影响；绝不向装配层抛错。
'use strict';

/**
 * 把内置 Tailscale 节点挂进装配层。
 *
 * 为什么必须先过 `createTunnelForwarder`：tailnet 里进来的连接不是本机回环，若直接透传到 DSH web
 * 端口，控制面会把它们当成可信本机（`localOnly` 只看转发标记）。落点代理统一打上
 * `x-dsh-via: tunnel` 并转给 DSH web，和 tailcat 隧道走同一条边界。
 *
 * 端口是异步拿到的（`listen(0)` 要等 listening），所以会话在转发器就绪后才创建；对外先交一个
 * 稳定门面，没就绪时 status 如实报不可用。会话不把 auth key 交出去。
 */

const { createTailscaleSession, TSNET_PORT } = require('./session.cjs');
const { createTunnelForwarder } = require('../relay/tunnel-forwarder.cjs');
const { ensureTailscaleTrustToken } = require('./trust.cjs');

/**
 * @param {object} options
 * @param {Function} options.mount 装配层兜底挂载（`(name, fn) => fn()`）
 * @param {(message: string) => void} options.warn 告警出口
 * @param {object} options.state relay.json 内存状态（唯一真值）
 * @param {(state: object) => void} options.saveState 落盘
 * @param {() => number} options.webPort 宿主 web 端口
 * @param {() => string} options.webHost 宿主 web 绑定地址（缺省回环）
 * @param {() => string} options.hostName 电脑名
 * @param {object} options.ctx 只为 `ctx.effect`
 * @param {string} options.name effect 标签前缀
 * @param {Function} [options.createSession] 测试注入的会话构造器
 * @returns {{status: Function, connect: Function, disconnect: Function, start: Function, stop: Function, close: Function}}
 */
function mountTailscale(options = {}) {
  const mount = typeof options.mount === 'function' ? options.mount : (_name, fn) => fn();
  const warn = typeof options.warn === 'function' ? options.warn : () => {};
  const persistState = typeof options.saveState === 'function' ? options.saveState : () => {};
  const readState = () => {
    try {
      const value = typeof options.getState === 'function' ? options.getState() : options.state;
      return value && typeof value === 'object' ? value : {};
    } catch {
      return {};
    }
  };
  const createSession = typeof options.createSession === 'function' ? options.createSession : createTailscaleSession;
  const webPort = options.webPort;
  const webHost = options.webHost;
  const hostName = typeof options.hostName === 'function' ? options.hostName : () => options.hostName || '';
  const effectName = `${options.name || 'plugin'}: tailscale`;

  let session = null;
  let startupError = '';
  let shutDown = false;

  const failed = error => {
    const message = error && error.message ? error.message : String(error);
    if (!startupError) startupError = message;
    warn(`Tailscale 通道没有起来：${message}`);
  };

  const writeState = patch => {
    const current = readState();
    Object.assign(current, patch);
    persistState(current);
  };

  // 落点代理：转发前覆写 x-dsh-via，保证 tailnet 流量不是「本机可信控制面」。
  const forwarder = mount('Tailscale 落点代理', () => {
    try {
      const forwarderOptions = {
        upstreamPort: typeof webPort === 'function' ? webPort : () => options.webPort,
        log: message => warn(message),
        via: 'tailscale',
        trustToken: ensureTailscaleTrustToken(),
      };
      if (typeof webHost === 'function') forwarderOptions.upstreamHost = webHost;
      else if (typeof webHost === 'string' && webHost) forwarderOptions.upstreamHost = () => webHost;
      return createTunnelForwarder(forwarderOptions);
    } catch (error) {
      failed(error);
      throw error;
    }
  });

  const forwarding = (async () => {
    if (!forwarder) throw new Error('forwarder-unavailable');
    const port = Number(await forwarder.start());
    if (!Number.isInteger(port) || port <= 0) throw new Error('forwarder-port-unavailable');
    return port;
  })().catch(error => {
    failed(error);
    return 0;
  });

  const shutdown = () => {
    if (shutDown) return Promise.resolve();
    shutDown = true;
    const current = session;
    session = null;
    const closing = [];
    if (current) {
      try {
        closing.push(Promise.resolve(current.close()));
      } catch {
        /* 已经在关 */
      }
    }
    try {
      if (forwarder) forwarder.close();
    } catch {
      /* 已经关了 */
    }
    return Promise.allSettled(closing);
  };

  const attach = port => {
    if (shutDown || !port || startupError) return;
    let created;
    try {
      created = createSession({
        readState,
        writeState,
        localPort: port,
        hostName,
        log: message => warn(message),
      });
    } catch (error) {
      failed(error);
      return;
    }
    if (shutDown) {
      try {
        if (created && typeof created.close === 'function') void Promise.resolve(created.close()).catch(() => {});
      } catch {
        /* 已经在关 */
      }
      return;
    }
    session = created;
    try {
      if (typeof session.start === 'function') session.start();
    } catch (error) {
      failed(error);
    }
  };

  const fallbackStatus = () => {
    const state = readState();
    return {
      available: false,
      enabled: state.tailscaleEnabled === true,
      bound: state.tailscaleBound === true,
      running: false,
      online: false,
      state: 'stopped',
      ip4: '',
      ip6: '',
      dnsName: '',
      hostname: '',
      port: TSNET_PORT,
      url: typeof state.tailscaleUrl === 'string' ? state.tailscaleUrl : '',
      error: startupError || (shutDown ? 'closed' : ''),
    };
  };

  const door = {
    status: () => {
      if (!session || startupError) return fallbackStatus();
      try {
        return session.status();
      } catch (error) {
        failed(error);
        return fallbackStatus();
      }
    },
    connect: authKey => {
      if (!session) {
        return {
          ok: false,
          error: { code: startupError ? 'unavailable' : 'not-ready', message: startupError || 'Tailscale 通道还没有就绪' },
          status: door.status(),
        };
      }
      return session.connect(authKey);
    },
    disconnect: () => (session ? session.disconnect() : Promise.resolve(door.status())),
    start: () => {
      if (!session) return undefined;
      return session.start();
    },
    stop: () => (session ? session.disconnect() : Promise.resolve(door.status())),
    close: () => shutdown(),
  };

  if (options.ctx && typeof options.ctx.effect === 'function') {
    mount('Tailscale 生命周期', () => options.ctx.effect(() => {
      const wiring = Promise.resolve(forwarding).then(attach).catch(failed);
      return () => {
        void wiring.then(() => shutdown());
      };
    }, effectName));
  } else {
    // 没有装配层 effect 时也把会话接起来，避免门面永远不可用。
    void Promise.resolve(forwarding).then(attach).catch(failed);
  }

  return door;
}

module.exports = { mountTailscale, TSNET_PORT };
