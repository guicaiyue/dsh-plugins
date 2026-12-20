// 2026-12-19：移动端 Tailscale-only 收口——删除旧设备凭据 / HMAC / cookie 鉴权与移动路由转发，
// 局域网代理只保留远程电脑配对/隧道与健康检查的最小入口。
// 2026-12-16：上游 HTTPS 为 opt-in，证书由使用者经环境变量指定；默认明文行为不变。
// 2026-12-15：转发远程电脑跨源请求时把 Origin 对齐到上游 Host，避免宿主同源校验回 403（issue #105）。
// 2026-12-02：畸形请求行在 URL 解析处抛错会穿透成进程级未捕获异常，收进 try 后回 400。
// 2026-11-30：Windows 上系统服务持有首选端口时 listen 抛 EACCES/EPERM，专属回环入口同样退到内核另分端口。
'use strict';
// 只绑定指定入口；换号决策交给带发现能力保护的生命周期。
// 电脑加密配对与隧道透传仅按精确路径放行，身份由上游独立协议校验。
// 浏览器是跨源客户端，仅这两条精确路径回 CORS 并接住预检；其余请求一律回不带身份的 404。

/**
 * 局域网入口代理：移动端已收敛为 Tailscale-only，本代理不再服务旧手机的局域网直连
 * （旧设备凭据 / HMAC / cookie 鉴权与移动路由转发已删除）。现在只保留：
 *  - `/healthz` 与 `/api/mobile/v1/health`（地址体检）；
 *  - 远程电脑的配对入口 `POST /api/mobile/v1/remote-computers/pair`（含 CORS 预检）；
 *  - 远程电脑的隧道升级 `/api/mobile/v1/remote-computers/tunnel`。
 *
 * 其余路径一律回不带身份的 404（直连口可能暴露在公网，扫描器不该从回包里认出这是什么）。
 * 电脑配对与隧道的身份由上游 `remote/host.cjs` 的独立协议校验。
 */

const http = require('node:http');
const https = require('node:https');
const { WebSocketServer, WebSocket } = require('ws');
const { webUpstreamOf, requestOptions, wsOptions, wsProtocolOf } = require('./upstream-tls.cjs');
const { withViaHeader } = require('../shared/via-header');

const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailer', 'transfer-encoding', 'upgrade', 'content-length',
]);

// 上游 WS 握手的一发超时：连上之后这条连接就是长连接（HMR、SSE 都从它过），
// 所以只在「还没握上」这段时间里计时。
const WS_UPSTREAM_HANDSHAKE_MS = 10_000;
// 上游已经握上、手机的握手还没完成的这一瞬间，上游先推过来的字节最多攒这么多。
// 它兜的是一个**停不下来的源头**（页面在自增、在循环 push，而手机那头永远不来握手），
// 不是「一轮推送有多大」：预览页面一次推几 MB 很正常，按 1MiB 判超限只会把正常的页面
// 判成 502。
const WS_UPSTREAM_PENDING_MAX_BYTES = 32 * 1024 * 1024;
// 局域网直连允许同时活着的上游 SSE 条数。它兜的是**半开连接**：手机走了但 TCP 还没
// 被拆掉（飞机模式、睡死、拔线都不会发 FIN），只有这种情况才需要一道闸。
// 与中转路的上限（tunnel.js 的 MAX_UPSTREAM_SSE_CONNECTIONS，同为 64）取同一个数：两条路
// 通向同一个宿主、同一种资源，一台手机的几个被丢弃连接不该把另一条路挡在 429 外面。
// 这边每台设备各有自己的 TCP，实测 3 台设备正常十来条，所以这个数只当失控闸——正常使用
// 不该碰到它。
const MAX_UPSTREAM_SSE_CONNECTIONS = 64;

// 电脑加密配对那条精确路径。浏览器跨源发它必然带一次预检，而预检带不了任何自定义头，
// 所以它必须能在未认证分支之前被接下来（见 handleCorsPreflight）。
const REMOTE_PAIR_PATH = '/api/mobile/v1/remote-computers/pair';
// CORS 只给这一条路径（升级那条约定的 101 不用 CORS 也不做预检），且只回显请求的 Origin：
// 这里不是鉴权边界，回显只服务于电脑独立配对的 CORS。
const CORS_ALLOW_METHODS = 'POST, OPTIONS';
const CORS_ALLOW_HEADERS = 'content-type, x-dsh-instance';
const CORS_MAX_AGE = '600';

function createLanProxy(opts) {
  const {
    lanPort,
    // 专属回环入口的首选端口（落盘值）。0 = 让内核分配；被占时也退到内核分配，实绑值对外报出去。
    ingressPort = 0,
    ipv4Enabled = true,
    upstreamPort,
    upstreamHost = '127.0.0.1',
    // 用户手填的直连地址（穿透域名 / 公网 IP）：经第三方穿透落到本代理的请求用它判通道。
    manualLanUrl = '',
    onLog = () => {},
    /** 上游 SSE 的失控闸，默认见 MAX_UPSTREAM_SSE_CONNECTIONS。 */
    maxUpstreamSse = MAX_UPSTREAM_SSE_CONNECTIONS,
  } = opts;
  const webUpstream = webUpstreamOf();
  const upstreamRequest = webUpstream.enabled ? https.request : http.request;

  // 手填直连地址的 host。经第三方穿透落到本代理的请求，Host 是穿透域名而不是
  // 局域网那台的 IP；不区分就会把「外网穿透」在设备列表里显示成「局域网」，排查直接被带偏。
  const manualDirectHost = (() => {
    try { return manualLanUrl ? new URL(manualLanUrl).hostname.toLowerCase() : '' } catch { return '' }
  })();
  /** 这条请求实际从哪条通道来：命中手填直连的 Host 记 direct，回环来源记 tunnel，否则按监听族分 ipv6 / lan。 */
  const channelFor = (req) => {
    if (manualDirectHost) {
      const host = String(req?.headers?.host || '').trim();
      if (host) {
        try {
          if (new URL(`http://${host}`).hostname.toLowerCase() === manualDirectHost) return 'direct';
        } catch { /* 非法 Host 当没命中 */ }
      }
    }
    // 反馈 1562：第三方穿透（节点小宝等）从回环把流量转进本代理，本机监听是 IPv4、
    // Host 又不命中手填域名，旧判据会记成 lan，把「外网穿透」在设备列表里显示成「局域网」。
    // 回环来源一律记 tunnel（白名单内、面板有文案、控制面只看标记非空），不冒充局域网。
    const remote = String(req?.socket?.remoteAddress || '').toLowerCase();
    if (remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1') return 'tunnel';
    return req?.socket?.localFamily === 'IPv6' ? 'ipv6' : 'lan';
  };

  const inboundSockets = new Set();
  const trackSocket = socket => {
    inboundSockets.add(socket);
    // 手机切网/睡死时 TCP 可能半开无 FIN。开保活让内核在空闲后主动探测对端，
    // 别让一条僵尸连接一直占着订阅与内存直到 OS 的分钟级重传超时。
    try { socket.setKeepAlive(true, 30_000) } catch { /* 已关闭/老运行时忽略 */ }
    socket.once('close', () => inboundSockets.delete(socket));
  };
  let server = null;
  // IPv6 那条监听（`::`，ipv6Only）。它可能压根没建立（机器没有 IPv6），所以单独存一份。
  let v6Server = null;
  // 专属回环入口那条监听；它只听 127.0.0.1，实绑端口单独报给宿主落盘。
  let ingressServer = null;
  let actualIngressPort = 0;
  let wss = null;
  // 活着的上游请求计数（自检台账与失控闸消费）：见 proxyToUpstream 的拆除注释。
  let upstreamOpen = 0;
  let upstreamSseOpen = 0;
  // 实际监听的端口。首选端口被占时（见 lib/relay/port-allocator.cjs）会退到内核
  // 分配的空闲端口，这时对外必须报 `actualPort` 而不是 `lanPort`，否则状态接口和
  // 配对二维码里带的都是那个根本没在监听的死端口。
  let actualPort = 0;
  function log(...args) {
    onLog('[lan-proxy]', ...args);
  }
  /** 日志里的监听地址：IPv6 按 URL 习惯套方括号（`[::]`），IPv4 原样。 */
  function formatHost(host) {
    const text = String(host);
    return text.includes(':') ? `[${text}]` : text;
  }

  /**
   * 转给上游前对齐 Origin：手机页同源请求写的 Origin 是它访问代理用的那个地址，上游 Host
   * 已经换成回环/绑定地址，原样带过去宿主的同源校验会回 403。只在 Origin 与请求 Host 的
   * 主机端口一致（确实是同源请求）时改写；跨源 Origin 原样留，交给宿主照旧拒绝；没有不动。
   */
  function alignOrigin(req, headers, authority) {
    const origin = req.headers.origin;
    const requestHost = req.headers.host;
    if (typeof origin !== 'string' || !origin || typeof requestHost !== 'string' || !requestHost) return;
    try {
      const parsed = new URL(origin);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return;
      // 按 Origin 自己的协议解析 Host，默认端口归一化才和浏览器看到的一致（宿主也是这么比的）。
      if (parsed.host !== new URL(`${parsed.protocol}//${requestHost}`).host) return;
    } catch {
      return;
    }
    headers.origin = `http://${authority}`;
  }

  /**
   * 手里一枚凭据都没有时的统一出口：404，正文只有 `{"ok":false}`。
   *
   * 直连口会被用户直接放到公网上（IPv6 直连、DDNS、反代），扫描器打根路径或随便一条路径时，
   * 回一句带产品味道的 401 等于告诉对方这里跑的是什么。中转对未认领路径早就统一回「not found」
   * （见 dsh-mobile-server 的 `NOT_FOUND`），这里跟同一个口径：路径存在与否、是不是给外人的，
   * 都不再是一个可探测的比特。正文仍用 JSON 而不是纯文本：App 的响应解析只认 JSON 对象，纯文本
   * 会被判成「响应无效」并记一次通道失败；`{"ok":false}` 对扫描器同样没有信息量。
   *
   * 浏览器导航也走这条路：这里**不再**提供网页版的配对页与配对后进入的网页本体，手机端只有 App
   * 一条路。给网页回 200 HTML 曾是刻意行为，但 App 的 `response.ok` 会当成功、把连接通道钉在
   * 局域网并重置熔断，随后解析失败就永久卡住 —— 这点便利不值那条风险。
   */
  function sendNotFound(res) {
    try {
      res.writeHead(404, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end('{"ok":false}');
    } catch { /* 客户端已断开 */ }
  }

  /**
   * 回显请求的 Origin。跨源请求只有拿到与自己一字不差的这一条，浏览器才把响应的字节交回页面。
   *
   * 这里**不是**鉴权边界：只在电脑独立配对的 CORS 分支使用，未出示凭据的落到 `sendNotFound`。
   * 按请求回显，不做来源白名单。
   */
  function allowOrigin(req) {
    const origin = req.headers.origin;
    return typeof origin === 'string' ? origin : '';
  }

  /**
   * 浏览器对 `/pair` 这一次 POST 必然先发一次预检（它带 `content-type: application/json`），
   * 而预检本身带不了 `x-dsh-instance`，所以它只能在鉴权之前按**精确路径**接下来 ——
   * 别的路径（含同一个前缀下的其它子路径）一律照旧落到未认证的 JSON 401。
   *
   * 预检里没有凭据、也没有配对体，答它一页空响应即可：真正的配对仍要过票据与证明。
   *
   * @returns {boolean} 这条请求已经被答掉（调用方直接 return）
   */
  function handleCorsPreflight(req, url, res) {
    if (req.method !== 'OPTIONS' || url.pathname !== REMOTE_PAIR_PATH) return false;
    try {
      res.writeHead(204, {
        'access-control-allow-origin': allowOrigin(req),
        'access-control-allow-methods': CORS_ALLOW_METHODS,
        'access-control-allow-headers': CORS_ALLOW_HEADERS,
        'access-control-max-age': CORS_MAX_AGE,
        // 官网是公网 HTTPS，从它直接打本机局域网地址会被浏览器当成「本地网络访问」拦下：
        // 预检里会带 Access-Control-Request-Private-Network，这里必须显式放行，否则请求根本到不了设备。
        'access-control-allow-private-network': 'true',
      });
      res.end();
    } catch { /* 客户端已断开 */ }
    return true;
  }

  function proxyToUpstream(req, res) {
    const authority = `${formatHost(upstreamHost)}:${upstreamPort}`;
    const headers = withViaHeader(
      Object.fromEntries(Object.entries(req.headers).filter(([k]) => !HOP_BY_HOP.has(k))),
      channelFor(req),
      authority,
    );
    alignOrigin(req, headers, authority);
    const isSse = String(req.headers.accept || '').toLowerCase().includes('text/event-stream');
    if (isSse && upstreamSseOpen >= maxUpstreamSse) {
      // 留一行日志：否则事后只看到手机端「连不上」，看不出是被这道闸挡的。
      log(`上游 SSE 已达上限 ${maxUpstreamSse}，拒绝新流（手机侧会重连）`);
      try {
        res.writeHead(429, { 'content-type': 'text/plain; charset=utf-8', 'retry-after': '2' });
        res.end('局域网直连的上游长流已达上限，请稍后重连\n');
      } catch { /* 已关闭 */ }
      return;
    }
    upstreamOpen += 1;
    if (isSse) upstreamSseOpen += 1;
    const up = upstreamRequest(
      {
        hostname: upstreamHost, port: upstreamPort, method: req.method, path: req.url, headers,
        ...requestOptions(webUpstream, upstreamHost),
      },
      (ures) => {
        const out = {};
        for (const [k, v] of Object.entries(ures.headers)) {
          // `content-length` 照原样转出去（**它不是逐跳头**，见 `HOP_BY_HOP` 上面那条说明）：
          // 丢了它，每一发响应都退化成 chunked，客户端拿不到长度 —— 小到进度条、大到
          // 「这份文件收完了没有」都无从判断。中转那条路早就这么处理了
          //（`dsh-mobile-server` 的 `headers.rs` 里那个 `forwardable_response_header`），
          // 两条路对同一个宿主必须给同一份头，否则同一个文件在 Wi-Fi 下和在外面表现不一样。
          if (!HOP_BY_HOP.has(k) || k === 'content-length') out[k] = v;
        }
        res.writeHead(ures.statusCode, out);
        // SSE 的第一段（`: connected` 与响应头）要立刻到手机，别等内核攒够一个段。
        // 少了这一下，弱网 / 代理缓冲会把「流建好了」拖到十几秒之后。
        if (typeof res.flushHeaders === 'function') res.flushHeaders();
        ures.pipe(res);
      },
    );
    // 计数只在这里退：ClientRequest 的 close 一定会来（正常收尾、报错、被 destroy 都算）。
    up.on('close', () => {
      upstreamOpen -= 1;
      if (isSse) upstreamSseOpen -= 1;
    });
    up.on('error', (err) => {
      log('proxy error:', err.message);
      try {
        res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
        res.end(`upstream error: ${err.message}`);
      } catch { /* 已关闭 */ }
    });
    /**
     * 手机走了，必须把上游这条请求一起拆掉。
     *
     * 只挂 `error` 的话，手机断开后上游请求还活着，宿主那边的响应永远等不到 `close`，events
     * 流与每条会话流的订阅就永不退订，宿主继续往一条没人读的连接上生成帧与正文。中转路径有
     * `httpCancel` 帧负责拆，局域网这条路同样要有。
     *
     * 判据是 `res.writableEnded`：正常活完的响应结束时就已置位，只有客户端提前走才落到 false。
     */
    res.on('close', () => {
      if (res.writableEnded) return;
      try { up.destroy() } catch { /* 已断开 */ }
    });
    // GET/HEAD 没有请求体：直接收尾发出去，不要依赖 `req` 的 `end` 事件 —— SSE 客户端的
    // 那条连接未必会像普通 fetch 一样把请求流收掉，`pipe` 一直不 end，上游就永远不处理。
    if (req.method === 'GET' || req.method === 'HEAD') up.end();
    else req.pipe(up);
  }

  /** 升级还没被 ws 接管时的普通 HTTP 应答（对方看到的是握手失败与状态码）。 */
  function refuseSocket(socket, status, message) {
    const safe = String(message).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
    const body = Buffer.from(
      `<!doctype html><meta charset="utf-8"><title>预览未建立</title><p>${safe}</p>`,
      'utf8',
    );
    try {
      socket.write(
        `HTTP/1.1 ${status} ${http.STATUS_CODES[status] || 'Error'}\r\n`
        + 'Content-Type: text/html; charset=utf-8\r\n'
        + `Content-Length: ${body.length}\r\n`
        + 'Connection: close\r\n\r\n',
      );
      socket.end(body);
    } catch { /* 对端可能已经走了 */ }
  }

  /**
   * 局域网入口上的 WebSocket 升级：只放行远程电脑隧道。
   *
   * 先连上游、连上再对客户端回 101；上游拒绝时状态码原样回给客户端。上游在客户端收到 101
   * 之前推来的字节只能暂存在 `pending`，凡是这条连接已废（客户端走了、上游断了、攒不下）
   * 的地方都必须清空它 —— 少一次，这份缓冲就永久留在闭包里，几小时后宿主整进程 OOM。
   */
  function handleUpgrade(req, socket, head) {
    const pathname = String(req.url || '').split('?')[0];
    if (req.method !== 'GET' || pathname !== '/api/mobile/v1/remote-computers/tunnel') {
      try {
        socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
        socket.end();
      } catch { /* 对端可能已经走了 */ }
      socket.destroy();
      return;
    }

    const authority = `${formatHost(upstreamHost)}:${upstreamPort}`;
    const headers = withViaHeader(
      Object.fromEntries(Object.entries(req.headers).filter(([key, value]) => !HOP_BY_HOP.has(key) && value !== undefined)),
      channelFor(req),
      authority,
    );
    alignOrigin(req, headers, authority);

    let up;
    try {
      up = new WebSocket(`${wsProtocolOf(webUpstream)}//${formatHost(upstreamHost)}:${upstreamPort}${req.url}`, {
        headers,
        handshakeTimeout: WS_UPSTREAM_HANDSHAKE_MS,
        ...wsOptions(webUpstream, upstreamHost),
      });
    } catch (err) {
      refuseSocket(socket, 502, `无法连接上游：${err.message}`);
      return;
    }

    /** 是否已经给手机回过响应（成功或失败），保证只回一次。 */
    let settled = false;
    let phoneWs = null;
    let upstreamReady = false;
    let pendingBytes = 0;
    /** 上游已连上、手机握手还没完成时先到达的字节。 */
    const pending = [];

    const dropUpstream = () => { try { up.terminate(); } catch { /* 可能还没连上 */ } };

    /**
     * 丢暂存：这条路已经废了（手机走了、上游断了、攒不下）。
     *
     * 少这一次释放，每失败一次预览就永久留一份这份缓冲——手机那头不来握手的窗口里它
     * 能涨到上限。凡是「这段窗口结束且不再交出去」的地方都必须走这里。
     */
    const dropPending = () => {
      pending.length = 0;
      pendingBytes = 0;
    };

    const fail = (status, message) => {
      if (settled) return;
      settled = true;
      log(`ws 升级未建立：${status} ${message}`);
      dropPending();
      dropUpstream();
      refuseSocket(socket, status, message);
    };

    // 手机在等上游的时候先走了：别白连上游。这两个监听还兼着兜底 socket 错误——
    // 这段窗口里 socket 是我们在拿着，没有人接 'error' 会冒泡成未捕获异常。
    const abandon = () => {
      if (settled) return;
      settled = true;
      dropPending();
      dropUpstream();
    };
    socket.on('error', abandon);
    socket.on('close', abandon);

    up.on('unexpected-response', (_req, res) => {
      const status = res.statusCode || 502;
      try { res.resume(); } catch { /* 读掉就走 */ }
      fail(status, `上游拒绝了这次升级（${status}）`);
    });

    up.on('message', (data, isBinary) => {
      const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data);
      if (phoneWs) {
        if (phoneWs.readyState === WebSocket.OPEN) phoneWs.send(chunk, { binary: isBinary });
        return;
      }
      pendingBytes += chunk.length;
      if (pendingBytes > WS_UPSTREAM_PENDING_MAX_BYTES) {
        fail(502, '上游数据积压超过上限');
        return;
      }
      pending.push({ chunk, isBinary });
    });

    up.on('open', () => {
      upstreamReady = true;
      if (settled) return;
      // 暂停并**同步**把握手交给 `ws` 办：它是先读掉握手响应、再在 socket 上回调，上游
      // 紧跟着推的第一帧此刻已经在缓冲里。中间插一次 await 或 setTimeout，`message` 就
      // 可能先于握手回调到达，那一帧落进暂存分支之后再没人发出去。预览页面刚加载正是
      // 这种推送节奏。
      up.pause();
      wss.handleUpgrade(req, socket, head, (ws) => {
        settled = true;
        phoneWs = ws;
        try {
          // 先补发暂存、再放行上游：暂停期间挂监听不会丢，恢复才一次性派发。
          for (const entry of pending) {
            if (ws.readyState !== WebSocket.OPEN) break;
            ws.send(entry.chunk, { binary: entry.isBinary });
          }
          dropPending();
          up.resume();
        } catch { /* 已断开 */ }
        ws.on('message', (data, isBinary) => {
          if (up.readyState === WebSocket.OPEN) up.send(data, { binary: isBinary });
        });
        ws.on('close', () => { try { up.close(); } catch { /* ignore */ } });
        ws.on('error', () => { try { up.terminate(); } catch { /* ignore */ } });
        up.on('close', () => { try { ws.close(); } catch { /* ignore */ } });
      });
    });

    up.on('error', (err) => {
      const code = (err && err.code) || (err && err.message) || 'unknown';
      if (!upstreamReady) {
        const status = /timeout/i.test(String(code)) ? 504 : 502;
        fail(status, `连不上上游 ${upstreamHost}:${upstreamPort}（${code}）`);
        return;
      }
      log(`ws 上游中断：${code}`);
      // 上游已经出局，暂存再没有去处。
      dropPending();
      if (phoneWs && phoneWs.readyState === WebSocket.OPEN) {
        try { phoneWs.close(1011, 'upstream error'); } catch { /* ignore */ }
      }
    });
  }

  function start() {
    return new Promise((resolve, reject) => {
      /**
       * v4 / v6 两条监听共用的请求处理器。协议族只影响 `req.socket.remoteAddress` 的
       * 形状（IPv4 是 `::ffff:a.b.c.d` 或 `a.b.c.d`，IPv6 是原生地址），路由与鉴权完全一致。
       */
      const handleRequest = (req, res) => {
        try {
          const url = new URL(req.url, 'http://lan.local');
          // 预检要在鉴权之前接住（它带不了任何自定义头），且只认那一条精确路径。
          if (handleCorsPreflight(req, url, res)) return;
          if (url.pathname === '/healthz') {
            res.writeHead(200, { 'content-type': 'text/plain' });
            res.end('ok');
            return;
          }
          // 地址体检：只回服务名与版本，不是能力面。
          if (url.pathname === '/api/mobile/v1/health') {
            proxyToUpstream(req, res);
            return;
          }
          if (req.method === 'POST' && url.pathname === REMOTE_PAIR_PATH) {
            // 预检已经放行，真请求这条同样要回 CORS，否则浏览器拿到了 200 也不把字节交给页面。
            // 在转发之前设上：上游那批响应头是按对象整体写出去的，同名头会把它盖掉。
            const origin = allowOrigin(req);
            if (origin) res.setHeader('access-control-allow-origin', origin);
            proxyToUpstream(req, res);
            return;
          }
          // 其余路径（旧手机移动 API、预览、mux、旧配对入口等）已不再服务。
          sendNotFound(res);
        } catch (err) {
          // 畸形请求行（`//%2e%2e%2f%2eenv` 之类）在 URL 解析处抛 ERR_INVALID_URL。
          // 解析在 try 外时这是进程级未捕获异常：公网扫一次就打死整个 sidecar worker，
          // 三条入口一起没人监听。这种输入回 400，正文不回显原始路径。
          if (err && err.code === 'ERR_INVALID_URL') {
            log('request error: invalid url');
            try {
              res.writeHead(400, { 'content-type': 'text/plain' });
              res.end('bad request');
            } catch { /* ignore */ }
            return;
          }
          log('request error:', err.message);
          try {
            res.writeHead(500);
            res.end('internal error');
          } catch { /* ignore */ }
        }
      };

      /**
       * 专属回环入口：只听 127.0.0.1，和主入口共用同一个 handleRequest —— 路由只有这一份实现。
       * 首选端口被占（别人抢走了那个号）就让内核另分一次，把实绑端口
       * 报上去保存，之后稳定；局域网 18787 与 0.0.0.0 那条绑定完全不动。
       */
      const bindIngress = (port) => new Promise((onDone) => {
        const ingress = http.createServer(handleRequest);
        ingress.on('connection', trackSocket);
        ingress.on('upgrade', handleUpgrade);
        ingress.once('error', (err) => {
          try { ingress.close(); } catch { /* 没监听成 */ }
          onDone({ error: err });
        });
        ingress.once('listening', () => {
          ingress.on('error', (err) => log('回环入口 server error:', err.message));
          ingressServer = ingress;
          const address = ingress.address();
          actualIngressPort = address && typeof address.port === 'number' ? address.port : 0;
          log(`回环入口 listening on 127.0.0.1:${actualIngressPort}`);
          onDone({ port: actualIngressPort });
        });
        try { ingress.listen(port, '127.0.0.1'); }
        catch (err) { onDone({ error: err }); }
      });
      const startIngress = async () => {
        const preferred = Number.isInteger(ingressPort) && ingressPort > 0 ? ingressPort : 0;
        let result = await bindIngress(preferred);
        // Windows 上端口被系统级服务（如 PID 4 services.exe）持有时，listen 抛的是 EACCES/EPERM，
        // 不是 EADDRINUSE。三者都按「首选端口不可用」处理，让内核另分一次；实绑端口照旧回写落盘。
        // 其它错误码仍只记日志、返回 0。
        if (result.error && preferred > 0 && (result.error.code === 'EADDRINUSE' || result.error.code === 'EACCES' || result.error.code === 'EPERM')) {
          log(`回环入口 ${preferred} 被占或权限不足（${result.error.code}），改由内核另分一次`);
          result = await bindIngress(0);
        }
        if (result.error) {
          log(`回环入口未建立（${result.error.code || result.error.message}），只保留局域网入口`);
          actualIngressPort = 0;
          return 0;
        }
        return actualIngressPort;
      };

      server = http.createServer(handleRequest);
      server.on('connection', trackSocket);

      wss = new WebSocketServer({ noServer: true });
      server.on('upgrade', handleUpgrade);

      // 每次绑定只结算一次，实际端口只在 listening 后可见。
      const bind = (port) => new Promise((onBound, onFailed) => {
        let settled = false
        const onError = (err) => {
          if (settled) return
          settled = true
          server.off('error', onError)
          onFailed(err)
        }
        const onListening = () => {
          if (settled) return
          settled = true
          server.off('error', onError)
          server.on('error', (err) => log('server error:', err.message))
          const address = server.address()
          actualPort = address && typeof address.port === 'number' ? address.port : port
          const boundHost = address && address.address ? address.address : '0.0.0.0'
          log(`listening on ${formatHost(boundHost)}:${actualPort}`)
          onBound()
        }
        server.once('error', onError)
        server.once('listening', onListening)
        if (ipv4Enabled) server.listen(port, '0.0.0.0')
        else server.listen({ port, host: '::', ipv6Only: true })
      })

      /**
       * IPv6 那条监听：拿 IPv4 实绑的端口，`::` + 显式 `ipv6Only: true`。
       *
       * IPv4 与 IPv6 显式分开，避免两条监听互相占用。
       *
       * 它是软的：只有「手机不在同一 Wi-Fi、只有 IPv6」时才用得上，绑不上就记一行、只留 IPv4。
       */
      const startV6 = () => new Promise((onDone) => {
        const v6 = http.createServer(handleRequest);
        v6.on('connection', trackSocket);
        v6.on('upgrade', handleUpgrade);
        v6.once('error', (err) => {
          log(`IPv6 监听未建立（${err.code || err.message}），只保留 IPv4 直连`);
          onDone();
        });
        v6.once('listening', () => {
          v6.on('error', (err) => log('IPv6 server error:', err.message));
          v6Server = v6;
          const address = v6.address();
          log(`listening on ${formatHost(address.address)}:${address.port}`);
          onDone();
        });
        try {
          // options 必须整个作为**第一个**参数传：`listen(port, host, backlog)` 的第三位
          // 是 backlog（数字），传对象进去会被忽略 —— 于是 `ipv6Only` 从来没生效过。
          // macOS / BSD 的 v6 套接字默认就是 v6only，所以这条在本机一直"看着正常"；
          // Linux 默认是双栈，它会跟上面那条 `0.0.0.0` 撞成 EADDRINUSE，整条 IPv6
          // 监听静默不建立（GitHub Actions 上就是这么红的）。
          v6.listen({ port: actualPort, host: '::', ipv6Only: true });
        } catch (err) {
          log(`IPv6 监听未建立（${err.code || err.message}），只保留 IPv4 直连`);
          onDone();
        }
      });

      bind(lanPort).then(async () => {
        await startIngress();
        if (ipv4Enabled) await startV6();
        resolve();
      }, reject);
    });
  }

  async function stop() {
    if (wss) {
      for (const client of wss.clients) { try { client.terminate(); } catch { /* 已断开 */ } }
      try { wss.close(); } catch { /* 已关闭 */ }
      wss = null;
    }
    for (const socket of inboundSockets) socket.destroy();
    inboundSockets.clear();
    const servers = [server, v6Server, ingressServer].filter(Boolean);
    server = null;
    v6Server = null;
    ingressServer = null;
    actualPort = 0;
    actualIngressPort = 0;
    await Promise.all(servers.map(item => new Promise(resolve => {
      try {
        item.close(resolve);
        item.closeAllConnections?.();
      } catch { resolve(); }
    })));
  }

  // 对外只暴露「实际在监听的端口」。配置端口仍是 `lanPort`（那只是首选值）。
  const port = () => actualPort;
  /** 专属回环入口实际在听的端口；没建起来就是 0，宿主据此重新分配并落盘。 */
  const ingressPortOf = () => actualIngressPort;

  return {
    start,
    stop,
    port,
    ingressPort: ingressPortOf,
    /**
     * 自检用：此刻活着的上游请求数，以及其中 SSE 的条数。
     * 两个数都该跟着手机连接一起涨落；只涨不落就说明拆除那一环又断了。
     */
    stats: () => ({ upstreamOpen, sseOpen: upstreamSseOpen }),
  };
}

module.exports = { createLanProxy };
