/**
 * 内置浏览器预览客户端（T6a）。
 *
 * 链路：
 *   WebView → http://127.0.0.1:<本地临时端口>（Android 原生回环桥）
 *     → WS /api/mobile/v1/preview?port=&host=&scheme=[&mode=webapp]（宿主预览字节管道）
 *     → 电脑端目标开发服务 / 宿主网页版。
 *
 * 这里只放与 React Native / WebView 无关的纯逻辑与会话控制器，便于 Jest 直接覆盖：
 * - URL 解析、目标白名单（与宿主 `isAllowedPreviewHost` 同一条线）；
 * - host-web 登录 URL、本地回环地址改写、WebView 导航拦截决策；
 * - Markdown 链接策略（localhost/私网/预览链接进内置浏览器，其余走系统浏览器，可配置）；
 * - 会话建立、token 过期（WS 升级 401 / 宿主网页 401）重取、并发去重、取消与错误。
 *
 * HTTPS 策略：目标为 https 时只把 `scheme=https` 交给宿主预览管道，TLS 由电脑端发起
 * （宿主既有实现允许本机自签证书）；手机 WebView 始终只访问本地回环明文，且不覆盖
 * Android WebView 的 SSL 错误处理——证书错误一律阻止，不会静默忽略。
 */

import type { BuiltRequest } from '../api/client';
import type { BrowserBridgeEvent, BrowserBridgeTarget, BrowserNative } from '../native/browser';
import type { HostWebBody, PreviewConnectionParams } from '../types/api';

export type PreviewScheme = 'http' | 'https';
export type BrowserSessionMode = 'preview' | 'webapp';

export interface ParsedPreviewUrl {
  /** 去掉首尾空白后的原始地址。 */
  url: string;
  scheme: PreviewScheme;
  host: string;
  port: number;
  /** pathname + search + hash，始终以 `/` 开头。 */
  path: string;
}

export interface BrowserLinkDecision {
  action: 'in-app' | 'system' | 'block';
  url: string;
  mode?: BrowserSessionMode;
}

/** 与宿主 `lib/relay/preview.js` 的 LOOPBACK_HOSTS 对齐。 */
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1', '::']);

/** 与宿主 ALLOWED_IPV4_RANGES 对齐：10/8、172.16/12、192.168/16、100.64/10、169.254/16、127/8。 */
const ALLOWED_IPV4_RANGES: Array<[number, number]> = [
  [0x0a000000, 0x0affffff],
  [0xac100000, 0xac1fffff],
  [0xc0a80000, 0xc0a8ffff],
  [0x64400000, 0x647fffff],
  [0xa9fe0000, 0xa9feffff],
  [0x7f000000, 0x7fffffff],
];

/** 与宿主 RESERVED_HOST_SUFFIXES 对齐。 */
const RESERVED_HOST_SUFFIXES = [
  '.localhost',
  '.test',
  '.local',
  '.internal',
  '.lan',
  '.home.arpa',
];

export type MarkdownLinkPolicy = 'local-in-app' | 'system';

let markdownLinkPolicy: MarkdownLinkPolicy = 'local-in-app';

/** 配置 Markdown 链接总策略（默认 local-in-app：本机/私网/保留域名进内置浏览器）。 */
export function setMarkdownLinkPolicy(policy: MarkdownLinkPolicy): void {
  markdownLinkPolicy = policy;
}

export function getMarkdownLinkPolicy(): MarkdownLinkPolicy {
  return markdownLinkPolicy;
}

export function normalizeHost(raw: string): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
}

export function isLoopbackHost(raw: string): boolean {
  return LOOPBACK_HOSTS.has(normalizeHost(raw));
}

/** 严格点分十进制 IPv4 → 无符号 32 位整数；非法返回 null。 */
export function ipv4Number(host: string): number | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return null;
  const parts = match.slice(1).map(part => Number(part));
  if (parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) {
    return null;
  }
  return (
    ((parts[0]! << 24) |
      (parts[1]! << 16) |
      (parts[2]! << 8) |
      parts[3]!) >>>
    0
  );
}

/** IPv6 唯一本地（fc00::/7）与链路本地（fe80::/10）：只看前 10 位即可判定。 */
function isPrivateIpv6(host: string): boolean {
  if (!host.includes(':') || !/^[0-9a-f:.]+$/i.test(host)) return false;
  const head = host.startsWith('::') ? 0 : parseInt(host.split(':')[0] || '0', 16);
  if (!Number.isFinite(head)) return false;
  return (head & 0xfe00) === 0xfc00 || (head & 0xffc0) === 0xfe80;
}

/**
 * 能否作为预览目标（只允许本机、私网与保留域名）。
 * 与宿主 `isAllowedPreviewHost` 同一判据：手机侧先拦一次，宿主侧仍会再判。
 */
export function isAllowedPreviewHost(raw: string): boolean {
  const host = normalizeHost(raw);
  if (!host) return false;
  if (LOOPBACK_HOSTS.has(host)) return true;
  const v4 = ipv4Number(host);
  if (v4 !== null) {
    return ALLOWED_IPV4_RANGES.some(([start, end]) => v4 >= start && v4 <= end);
  }
  if (host.includes(':')) return isPrivateIpv6(host);
  return RESERVED_HOST_SUFFIXES.some(
    suffix => host.length > suffix.length && host.endsWith(suffix),
  );
}

/**
 * 解析 `http(s)://host[:port]/path?query#hash`。
 * 不用全局 URL（Hermes 实现差异），手工解析并拒绝 userinfo / 非法端口。
 */
export function parsePreviewUrl(raw: string): ParsedPreviewUrl | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  const match = /^(https?):\/\/([^/?#]+)([^?#]*)?(\?[^#]*)?(#.*)?$/i.exec(text);
  if (!match) return null;
  const scheme = match[1]!.toLowerCase() as PreviewScheme;
  const authority = match[2]!;
  if (!authority || authority.includes('@')) return null;

  let hostPart = '';
  let portText: string | null = null;
  if (authority.startsWith('[')) {
    const end = authority.indexOf(']');
    if (end < 0) return null;
    hostPart = authority.slice(1, end);
    const rest = authority.slice(end + 1);
    if (rest) {
      if (!rest.startsWith(':')) return null;
      portText = rest.slice(1);
    }
  } else {
    const colon = authority.lastIndexOf(':');
    if (colon >= 0) {
      hostPart = authority.slice(0, colon);
      portText = authority.slice(colon + 1);
      if (hostPart.includes(':')) return null;
    } else {
      hostPart = authority;
    }
  }

  const host = normalizeHost(hostPart);
  if (!host || /\s/.test(host)) return null;

  let port: number;
  if (portText === null || portText === '') {
    port = scheme === 'https' ? 443 : 80;
  } else {
    if (!/^\d{1,5}$/.test(portText)) return null;
    port = Number(portText);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  }

  const pathname = match[3] && match[3].startsWith('/') ? match[3] : '/';
  const path = `${pathname}${match[4] ?? ''}${match[5] ?? ''}`;
  return { url: text, scheme, host, port, path };
}

/** 还原成地址栏展示用的目标地址（省略默认端口）。 */
export function formatTargetUrl(
  target: Pick<BrowserBridgeTarget, 'host' | 'port' | 'scheme'>,
  path = '/',
): string {
  const host = target.host.includes(':') ? `[${target.host}]` : target.host;
  const defaultPort = target.scheme === 'https' ? 443 : 80;
  const port = target.port === defaultPort ? '' : `:${target.port}`;
  const suffix = path.startsWith('/') ? path : `/${path}`;
  return `${target.scheme}://${host}${port}${suffix}`;
}

/** http(s):// → ws(s)://（OkHttp WebSocket 只需要 HTTP 形态的 URL）。 */
export function toWebSocketUrl(url: string): string {
  return String(url ?? '')
    .trim()
    .replace(/^http(s?):\/\//i, (_match, secure: string) => `ws${secure}://`);
}

/** 组装 client.previewConnection 的参数（webapp 那一档才带 mode）。 */
export function previewConnectionParams(
  target: BrowserBridgeTarget,
): PreviewConnectionParams {
  return {
    port: target.port,
    host: target.host,
    scheme: target.scheme,
    ...(target.mode === 'webapp' ? { mode: 'webapp' as const } : {}),
  };
}

export function buildLocalOrigin(localPort: number): string {
  return `http://127.0.0.1:${localPort}`;
}

export function buildLocalUrl(localPort: number, path = '/'): string {
  const suffix = path.startsWith('/') ? path : `/${path}`;
  return `${buildLocalOrigin(localPort)}${suffix}`;
}

export function buildHostWebLoginPath(token: string): string {
  return `/connect?token=${encodeURIComponent(token)}`;
}

/** 宿主网页版登录 URL（经本地回环桥）：token 是凭据，不要写日志。 */
export function buildHostWebLoginUrl(localPort: number, token: string): string {
  return buildLocalUrl(localPort, buildHostWebLoginPath(token));
}

/** 从任意地址/路径提取给 host-web 登录后跳转的路径。 */
export function pathFromUrl(raw?: string): string {
  if (!raw) return '/';
  const text = raw.trim();
  if (!text) return '/';
  if (text.startsWith('/')) return text;
  const parsed = parsePreviewUrl(text);
  return parsed ? parsed.path : '/';
}

/**
 * 把同目标的绝对地址改写成回环桥地址。
 * 例如页面里写 `http://localhost:3001/next`，实际应访问 `http://127.0.0.1:<localPort>/next`；
 * 环回主机视为同一目标（localhost / 127.0.0.1 等价）。
 */
export function rewriteSameTargetUrl(
  rawUrl: string,
  target: BrowserBridgeTarget,
  localPort: number,
): string | null {
  const parsed = parsePreviewUrl(rawUrl);
  if (!parsed) return null;
  if (parsed.scheme !== target.scheme || parsed.port !== target.port) return null;
  const sameHost =
    normalizeHost(parsed.host) === normalizeHost(target.host) ||
    (isLoopbackHost(parsed.host) && isLoopbackHost(target.host));
  if (!sameHost) return null;
  return buildLocalUrl(localPort, parsed.path);
}

export type BrowserNavigationAction =
  | { action: 'allow' }
  | { action: 'rewrite'; url: string }
  | { action: 'open-preview'; url: string }
  | { action: 'external'; url: string }
  | { action: 'block' };

export interface BrowserNavigationContext {
  localPort: number;
  target: BrowserBridgeTarget;
}

/**
 * WebView 导航拦截决策：
 * - 回环桥自身 / about / data / blob → allow；
 * - 同目标绝对地址 → rewrite 到回环桥；
 * - 其他本机/私网/保留域名 → open-preview（切换到该目标的回环桥会话）；
 * - 公网 http(s) 与其他协议（mailto/tel）→ external（系统浏览器）；
 * - javascript: → block。
 */
export function classifyBrowserNavigation(
  rawUrl: string,
  context: BrowserNavigationContext,
): BrowserNavigationAction {
  const url = String(rawUrl ?? '').trim();
  if (!url) return { action: 'block' };
  if (/^(about:|data:|blob:)/i.test(url)) return { action: 'allow' };

  const localOrigin = buildLocalOrigin(context.localPort);
  if (
    url === localOrigin ||
    url.startsWith(`${localOrigin}/`) ||
    url.startsWith(`${localOrigin}?`) ||
    url.startsWith(`${localOrigin}#`)
  ) {
    return { action: 'allow' };
  }
  const parsed = parsePreviewUrl(url);
  if (
    parsed &&
    isLoopbackHost(parsed.host) &&
    parsed.port === context.localPort
  ) {
    return {
      action: 'rewrite',
      url: buildLocalUrl(context.localPort, parsed.path),
    };
  }
  if (parsed) {
    const rewritten = rewriteSameTargetUrl(url, context.target, context.localPort);
    if (rewritten) return { action: 'rewrite', url: rewritten };
    if (isAllowedPreviewHost(parsed.host)) {
      return { action: 'open-preview', url };
    }
    return { action: 'external', url };
  }
  if (/^javascript:/i.test(url)) return { action: 'block' };
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return { action: 'external', url };
  return { action: 'allow' };
}

/**
 * Markdown 链接决策（可配置）：
 * - 默认 local-in-app：localhost / 127.0.0.1 / 私网 / 保留域名 → 内置浏览器 preview；
 *   其余 http(s) 与其他协议保持系统浏览器；javascript: 阻止；
 * - system：全部交给系统浏览器（javascript: 仍阻止）。
 */
export function resolveMarkdownLink(
  rawUrl: string,
  policy: MarkdownLinkPolicy = markdownLinkPolicy,
): BrowserLinkDecision {
  const url = String(rawUrl ?? '').trim();
  if (!url) return { action: 'block', url: '' };
  if (/^\s*javascript:/i.test(url)) return { action: 'block', url };
  if (policy === 'system') return { action: 'system', url };
  if (/^https?:\/\//i.test(url)) {
    const parsed = parsePreviewUrl(url);
    if (parsed && isAllowedPreviewHost(parsed.host)) {
      return { action: 'in-app', url, mode: 'preview' };
    }
    return { action: 'system', url };
  }
  return { action: 'system', url };
}

/** 兼容旧调用名：本地/私网/预览链接是否应进内置浏览器。 */
export function shouldOpenLinkInBrowser(
  rawUrl: string,
  policy: MarkdownLinkPolicy = markdownLinkPolicy,
): boolean {
  return resolveMarkdownLink(rawUrl, policy).action === 'in-app';
}

// ── 会话控制器 ───────────────────────────────────────────────────────────────

export class PreviewError extends Error {
  code: string;
  status?: number;
  reason?: string;

  constructor(
    code: string,
    message?: string,
    details: { status?: number; reason?: string } = {},
  ) {
    super(message || code);
    this.name = 'PreviewError';
    this.code = code;
    if (details.status !== undefined) this.status = details.status;
    if (details.reason !== undefined) this.reason = details.reason;
  }
}

export interface PreviewClientLike {
  hostWeb(): Promise<HostWebBody>;
  previewConnection(params: PreviewConnectionParams): BuiltRequest;
}

export type PreviewBridgeLike = Pick<
  BrowserNative,
  'startBridge' | 'stopBridge' | 'onEvent'
>;

export interface PreviewSessionState {
  sessionId: string;
  localPort: number;
  localOrigin: string;
  /** 初始加载地址（webapp 登录 URL 内含一次性 token，不要写日志）。 */
  localUrl: string;
  mode: BrowserSessionMode;
  target: BrowserBridgeTarget;
  /** 地址栏展示用的目标地址（不含本地端口与 token）。 */
  displayUrl: string;
  /** webapp 登录成功后要跳转到的路径（扩展页面/深链）。 */
  pendingPath?: string;
  https: boolean;
}

export interface PreviewControllerOptions {
  client: PreviewClientLike | null;
  bridge: PreviewBridgeLike;
  onSession?: (state: PreviewSessionState) => void;
  onError?: (error: PreviewError) => void;
  /** 短时间内连续 token 刷新上限，默认 2，防止登录页 401 死循环。 */
  maxTokenRefreshes?: number;
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return String(error);
}

function normalizeNextPath(raw?: string): string | undefined {
  const path = pathFromUrl(raw);
  return path && path !== '/' ? path : undefined;
}

/**
 * 一次内置浏览器会话：负责启动/停止回环桥、token 过期自动重取、取消与错误上报。
 * BrowserScreen 持有它；测试可以注入假 client/bridge 驱动全部状态转换。
 */
export class PreviewSessionController {
  private readonly client: PreviewClientLike | null;
  private readonly bridge: PreviewBridgeLike;
  private readonly onSession?: (state: PreviewSessionState) => void;
  private readonly onError?: (error: PreviewError) => void;
  private readonly maxTokenRefreshes: number;
  private readonly unsubscribe: () => void;
  private state: PreviewSessionState | null = null;
  private generation = 0;
  private disposed = false;
  private refreshCount = 0;
  private refreshing: Promise<PreviewSessionState> | null = null;

  constructor(options: PreviewControllerOptions) {
    this.client = options.client;
    this.bridge = options.bridge;
    this.onSession = options.onSession;
    this.onError = options.onError;
    this.maxTokenRefreshes = Math.max(1, options.maxTokenRefreshes ?? 2);
    this.unsubscribe = this.bridge.onEvent(this.handleBridgeEvent);
  }

  getState(): PreviewSessionState | null {
    return this.state;
  }

  /** 打开默认宿主网页版（或深链 nextPath）。 */
  async openWebapp(nextPath?: string): Promise<PreviewSessionState> {
    return this.openInternal('webapp', nextPath);
  }

  /** 打开普通本机/私网预览地址。 */
  async openPreview(url: string): Promise<PreviewSessionState> {
    return this.openInternal('preview', url);
  }

  /**
   * 自动分流：
   * - 无 url → 宿主网页版；
   * - 本机回环且端口命中 client.hostWeb().port → 走 webapp 登录并保留目标路径；
   * - 其他本机/私网/保留域名 → 普通预览；
   * - 其他 → host-not-allowed。
   */
  async openAuto(url?: string): Promise<PreviewSessionState> {
    if (this.disposed) throw new PreviewError('cancelled');
    if (!url || !url.trim()) return this.openWebapp();
    const parsed = parsePreviewUrl(url);
    if (!parsed) throw new PreviewError('invalid-preview-url');
    if (!isAllowedPreviewHost(parsed.host)) {
      throw new PreviewError('host-not-allowed');
    }
    if (parsed.scheme === 'http' && isLoopbackHost(parsed.host) && this.client) {
      try {
        const info = await this.client.hostWeb();
        if (info && info.available && info.port === parsed.port) {
          return this.openWebapp(parsed.path);
        }
      } catch {
        // 探测宿主 web 端口失败：按普通预览继续，由宿主判断端口边界。
      }
    }
    return this.openPreview(url);
  }

  /**
   * token 过期 / 宿主网页 401：重新 hostWeb() 取新端口与令牌，重启回环桥并重新登录。
   * 并发去重；超过 maxTokenRefreshes 次（页面加载成功后由 resetRefreshBudget 清零）报错。
   */
  async refreshHostWeb(): Promise<PreviewSessionState> {
    if (this.disposed) throw new PreviewError('cancelled');
    if (this.refreshing) return this.refreshing;
    if (this.refreshCount >= this.maxTokenRefreshes) {
      const error = new PreviewError('token-refresh-exhausted');
      this.emitError(error);
      throw error;
    }
    this.refreshCount += 1;
    const pendingPath =
      this.state && this.state.mode === 'webapp'
        ? this.state.pendingPath
        : undefined;
    let run: Promise<PreviewSessionState> | null = null;
    run = (async () => {
      try {
        const next = await this.openWebapp(pendingPath);
        this.emitSession(next);
        return next;
      } catch (error) {
        const previewError =
          error instanceof PreviewError
            ? error
            : new PreviewError('host-web-failed', messageOf(error));
        if (previewError.code !== 'cancelled') this.emitError(previewError);
        throw previewError;
      } finally {
        if (this.refreshing === run) this.refreshing = null;
      }
    })();
    this.refreshing = run;
    return run;
  }

  /** 页面成功加载后重新计算连续刷新预算（避免一次过期后后续正常轮换被永久限制）。 */
  resetRefreshBudget(): void {
    this.refreshCount = 0;
  }

  /** 取消会话：停止回环桥、释放所有连接、阻止迟到的启动结果接管。 */
  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.generation += 1;
    try {
      this.unsubscribe();
    } catch {
      // 取消订阅失败不应阻止停止桥。
    }
    await this.stopCurrent();
  }

  private async openInternal(
    kind: BrowserSessionMode,
    urlOrPath?: string,
  ): Promise<PreviewSessionState> {
    if (this.disposed) throw new PreviewError('cancelled');
    const client = this.client;
    if (!client) throw new PreviewError('no-client');

    const generation = ++this.generation;
    await this.stopCurrent();
    if (this.disposed || generation !== this.generation) {
      throw new PreviewError('cancelled');
    }

    let target: BrowserBridgeTarget;
    let initialPath: string;
    let displayUrl: string;
    let pendingPath: string | undefined;

    if (kind === 'webapp') {
      let info: HostWebBody;
      try {
        info = await client.hostWeb();
      } catch (error) {
        if (this.disposed || generation !== this.generation) {
          throw new PreviewError('cancelled');
        }
        throw new PreviewError('host-web-failed', messageOf(error));
      }
      if (this.disposed || generation !== this.generation) {
        throw new PreviewError('cancelled');
      }
      if (!info || !info.available || !info.port || !info.token) {
        throw new PreviewError(
          'host-web-unavailable',
          `host web unavailable${info?.reason ? `: ${info.reason}` : ''}`,
          { reason: info?.reason },
        );
      }
      target = {
        host: 'localhost',
        port: info.port,
        scheme: 'http',
        mode: 'webapp',
      };
      pendingPath = normalizeNextPath(urlOrPath);
      initialPath = buildHostWebLoginPath(info.token);
      displayUrl = formatTargetUrl(
        { host: 'localhost', port: info.port, scheme: 'http' },
        pendingPath ?? '/',
      );
    } else {
      const parsed = parsePreviewUrl(urlOrPath ?? '');
      if (!parsed) throw new PreviewError('invalid-preview-url');
      if (!isAllowedPreviewHost(parsed.host)) {
        throw new PreviewError('host-not-allowed');
      }
      target = { host: parsed.host, port: parsed.port, scheme: parsed.scheme };
      initialPath = parsed.path;
      displayUrl = formatTargetUrl(target, parsed.path);
    }

    if (this.disposed || generation !== this.generation) {
      throw new PreviewError('cancelled');
    }

    const built = client.previewConnection(previewConnectionParams(target));
    let started: { port: number; sessionId: string };
    try {
      started = await this.bridge.startBridge({
        url: toWebSocketUrl(built.url),
        headers: built.headers,
        target,
      });
    } catch (error) {
      if (this.disposed || generation !== this.generation) {
        throw new PreviewError('cancelled');
      }
      const code = (error as { code?: string } | null | undefined)?.code;
      if (code === 'E_UNSUPPORTED') {
        throw new PreviewError('unsupported', messageOf(error));
      }
      throw new PreviewError('bridge-start-failed', messageOf(error));
    }

    if (this.disposed || generation !== this.generation) {
      // 迟到的启动结果：立即回收原生桥，避免留下孤儿监听端口。
      await this.safeStop(started?.sessionId);
      throw new PreviewError('cancelled');
    }
    if (!started || !Number.isInteger(started.port) || started.port <= 0) {
      await this.safeStop(started?.sessionId);
      throw new PreviewError('bridge-start-failed', 'invalid local port');
    }

    const localOrigin = buildLocalOrigin(started.port);
    const state: PreviewSessionState = {
      sessionId: started.sessionId,
      localPort: started.port,
      localOrigin,
      localUrl: buildLocalUrl(started.port, initialPath),
      mode: kind,
      target,
      displayUrl,
      ...(pendingPath ? { pendingPath } : {}),
      https: target.scheme === 'https',
    };
    this.state = state;
    return state;
  }

  private async stopCurrent(): Promise<void> {
    const current = this.state;
    this.state = null;
    if (current) await this.safeStop(current.sessionId);
  }

  private async safeStop(sessionId?: string): Promise<void> {
    if (!sessionId) return;
    try {
      await this.bridge.stopBridge(sessionId);
    } catch {
      // 桥已停止/不存在：取消流程保持幂等。
    }
  }

  private emitSession(state: PreviewSessionState): void {
    if (this.disposed) return;
    try {
      this.onSession?.(state);
    } catch {
      // 回调异常不影响会话状态机。
    }
  }

  private emitError(error: PreviewError): void {
    if (this.disposed) return;
    try {
      this.onError?.(error);
    } catch {
      // 同上。
    }
  }

  private handleBridgeEvent = (event: BrowserBridgeEvent): void => {
    if (this.disposed) return;
    const current = this.state;
    if (!current || !event || event.sessionId !== current.sessionId) return;
    if (event.type === 'upgrade-failed') {
      if (event.status === 401) {
        if (current.mode === 'webapp') {
          void this.refreshHostWeb().catch(() => undefined);
        } else {
          this.emitError(
            new PreviewError('unauthorized', event.message, { status: 401 }),
          );
        }
        return;
      }
      this.emitError(
        new PreviewError('bridge-upgrade-failed', event.message, {
          status: event.status,
        }),
      );
      return;
    }
    if (event.type === 'error') {
      this.emitError(new PreviewError('bridge-error', event.message));
    }
  };
}

/** 把回环桥地址还原成地址栏展示地址；webapp 的 `/connect?token=` 不暴露令牌。 */
export function displayAddressFor(
  navUrl: string,
  state: Pick<PreviewSessionState, 'localOrigin' | 'target' | 'mode'>,
): string {
  if (!navUrl || !navUrl.startsWith(state.localOrigin)) return navUrl;
  const rest = navUrl.slice(state.localOrigin.length) || '/';
  if (state.mode === 'webapp' && /^\/connect(\?|$)/.test(rest)) {
    return formatTargetUrl(state.target, '/');
  }
  return formatTargetUrl(state.target, rest);
}

/** 判断地址是否属于需要内置浏览器接管的本机/私网/预览地址（Markdown 拦截用）。 */
export function isInAppLink(rawUrl: string): boolean {
  return resolveMarkdownLink(rawUrl).action === 'in-app';
}

/** 支持 http(s) 的目标是否由宿主处理自签证书（HTTPS 策略说明用）。 */
export function httpsHandledByHost(target: BrowserBridgeTarget): boolean {
  return target.scheme === 'https';
}
