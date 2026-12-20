/* eslint-env node, es2021 */
'use strict';

/**
 * 连接诊断 mock 路由：中转配置、诊断概览、端口自检、重连、重启后台服务、中转测速。
 *
 * 真实实现见 lib/mobile/relay-control.js，这里只回手机诊断页需要的最小子集。
 */

function mockAddresses() {
  return {
    port: 51887,
    preferred: '192.168.1.20',
    adjusted: false,
    lan: ['http://192.168.1.20:51887', 'http://10.0.2.2:51887'],
    public: ['http://203.0.113.10:51887'],
    ipv6: ['http://[fe80::1]:51887'],
    manual: '',
    manualIpv6: '',
    manualTcp: '',
  };
}

function mockConfig() {
  return {
    enabled: true,
    relayUrl: 'https://relay.example.com',
    relayUrls: ['https://relay.example.com', 'https://relay2.example.com'],
    name: 'Mock Desk',
    lanEnabled: true,
    lanDiscoveryEnabled: true,
    lanPort: 51887,
    lanPortFixed: false,
    pairingPolicy: 'auto',
    ipVersionPolicy: 'auto',
    preferredLanAddress: '192.168.1.20',
    manualLanUrl: '',
    manualIpv6Url: '',
    manualTcpUrl: '',
    registerSecretSet: true,
  };
}

function mockDiagnostics() {
  return {
    ok: true,
    faults: {
      installed: true,
      faults: [
        {
          at: 1766000000000,
          kind: 'relay-reconnect',
          message: '中转连接超时，已自动重试',
          fatal: false,
        },
      ],
      total: 1,
      stats: { total: 1, consecutive: 0, lastAt: 1766000000000, fatal: false },
    },
    apply: { ok: true, stage: 'commit', at: 1766000000000 },
    addresses: mockAddresses(),
    port: { requested: 51887, inUse: 51887, adjusted: false },
    tunnel: { state: 'connected', kind: 'relay', since: 1766000000000 },
    host: {
      plugin: '0.5.197',
      platform: 'linux',
      arch: 'x64',
      osVersion: '6.8.0-mock',
      webPort: 51999,
    },
    relay: { enabled: true },
    sidecar: { state: 'running', restarts: 0, restartedAt: 0, restartError: null },
    mirror: { pushedAt: 1766000000000, ok: true, error: null },
  };
}

let mockSidecarRestarts = 0;
let mockSidecarRestartedAt = 0;

function isIntegerPort(value) {
  return Number.isInteger(value) && value >= 1024 && value <= 65535;
}

module.exports = {
  async handle(ctx) {
    const { req, res, auth, pathname, sendJson, sendSealed, rawBody, now } = ctx;
    const method = req.method || 'GET';
    const body =
      auth && auth.body && typeof auth.body === 'object'
        ? auth.body
        : rawBody
          ? (() => {
              try {
                return JSON.parse(rawBody);
              } catch {
                return {};
              }
            })()
          : {};

    if (method === 'GET' && pathname === '/api/mobile/v1/relay/config') {
      sendSealed(res, auth, {
        ok: true,
        config: mockConfig(),
        addresses: mockAddresses(),
      });
      return true;
    }

    if (method === 'GET' && pathname === '/api/mobile/v1/relay/diagnostics') {
      const diagnostics = mockDiagnostics();
      diagnostics.sidecar = {
        state: 'running',
        restarts: mockSidecarRestarts,
        restartedAt: mockSidecarRestartedAt,
        restartError: null,
      };
      diagnostics.tunnel = {
        state: 'connected',
        kind: 'relay',
        since: now(),
      };
      sendSealed(res, auth, diagnostics);
      return true;
    }

    if (method === 'POST' && pathname === '/api/mobile/v1/relay/reconnect') {
      sendSealed(res, auth, { ok: true, started: true });
      return true;
    }

    if (method === 'POST' && pathname === '/api/mobile/v1/relay/restart-sidecar') {
      mockSidecarRestarts += 1;
      mockSidecarRestartedAt = now();
      sendSealed(res, auth, { ok: true, started: true });
      return true;
    }

    if (method === 'POST' && pathname === '/api/mobile/v1/relay/check-port') {
      const port = body && body.port;
      if (!isIntegerPort(port)) {
        sendSealed(res, auth, {
          ok: true,
          port: null,
          available: false,
          reason: 'out-of-range',
        });
        return true;
      }
      if (port === 51999) {
        sendSealed(res, auth, {
          ok: true,
          port,
          available: false,
          ours: false,
          listening: true,
          currentPort: 51887,
          reason: 'host-web-port',
        });
        return true;
      }
      if (port === 51887) {
        sendSealed(res, auth, {
          ok: true,
          port,
          available: true,
          ours: true,
          listening: true,
          currentPort: 51887,
        });
        return true;
      }
      if (port === 51888) {
        sendSealed(res, auth, {
          ok: true,
          port,
          available: false,
          ours: false,
          listening: false,
          currentPort: 51887,
          reason: 'in-use',
        });
        return true;
      }
      sendSealed(res, auth, {
        ok: true,
        port,
        available: true,
        ours: false,
        listening: false,
        currentPort: 51887,
      });
      return true;
    }

    if (method === 'POST' && pathname === '/api/mobile/v1/relay/probe') {
      const list = body && Array.isArray(body.urls) ? body.urls : [];
      const urls = list
        .filter(url => typeof url === 'string' && /^https?:\/\//i.test(url.trim()))
        .map(url => url.trim().replace(/\/+$/, ''))
        .slice(0, 8);
      if (urls.length === 0) {
        sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '需要 urls（http/https 地址数组）' },
        });
        return true;
      }
      sendSealed(res, auth, {
        ok: true,
        results: urls.map((url, index) => ({
          url,
          ms: 18 + ((url.length * 7 + index * 13) % 90),
        })),
      });
      return true;
    }

    return false;
  },
};
