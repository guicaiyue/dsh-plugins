/**
 * 移动端 API 客户端：Tailscale 明文直连、候选地址回退、上传（JSON / v3 二进制分片）。
 *
 * 所有业务请求都走 `MobileClient.request`：宿主由 Tailscale 信任入口
 * （`x-dsh-via: tailscale` + 进程内 token）认证，App 发送明文 JSON、明文文件与明文 v3 分片，
 * 不再使用配对与 E2EE 信封。
 */

import { Platform } from 'react-native';

import { openSse } from './sse';

import {
  relayCheckPort as relayCheckPortRequest,
  relayConfig as relayConfigRequest,
  relayDiagnostics as relayDiagnosticsRequest,
  relayProbe as relayProbeRequest,
  relayReconnect as relayReconnectRequest,
  relayRestartSidecar as relayRestartSidecarRequest,
} from './domains/relay';
import { APP_VERSION } from '../version';
import type { MobileSession } from '../types/session';
import type {
  AgentPresetReadBody,
  AgentPresetsBody,
  ApprovalCard,
  InboxAutoBody,
  UploadBeginInput,
  UploadBeginBody,
  UploadChunkBody,
  UploadFinishBody,
  UploadAbortBody,
  InboxClearBody,
  InboxStatusBody,
  HostSettingsBody,
  HostSettingsMutateBody,
  HostSettingOp,
  DeviceProfileBody,
  DeviceProfileStudyBody,
  LearningSwitchesBody,
  NarrationResponse,
  ChannelsBody,
  ChannelSaveBody,
  ChannelDiscoverBody,
  ChannelDeleteBody,
  ActionCardActBody,
  ModelMetaBody,
  ModelMetaApplyBody,
  ModelMetaApplyInput,
  ModelOptionResponse,
  JobCancelBody,
  JobFollowFrame,
  JobsStartUnsupportedBody,
  GoalCreateBody,
  GoalHistoryBody,
  GoalRef,
  HostSecretAction,
  HostSecretBody,
  HostWebBody,
  SessionPlanModeBody,
  FeedbackSubmitBody,
  FeedbackSubmitInput,
  FeedbackThreadBody,
  AnnouncementsBody,
  PreviewConnectionParams,
  RelayConfigBody,
  RelayDiagnosticsBody,
  RelayPortCheckBody,
  RelayProbeBody,
  RelayActionBody,
  SessionFileBytesBody,
  LlmProvidersBody,
  LlmModelsBody,
  SessionStepBody,
  SessionArtifactsBody,
  TurnStepsBody,
  TurnOutlineResponse,
  WriteBodyResponse,
  AnswerSourcesResponse,
  SessionChangesResponse,
  StopSummaryResponse,
  SessionDeliveryResponse,
  RunTimelineResponse,
  AttachmentBody,
  ClearArchivedBody,
  CommandsBody,
  CreateWorkspaceBody,
  DeleteWorkspaceBody,
  DirectoryListingBody,
  DirectoryListingResponse,
  FileCreateResponse,
  FileDeleteResponse,
  FileReferencesResponse,
  FileRenameResponse,
  FileStatResponse,
  LocalImageResponse,
  ProjectWritesResponse,
  DirectoryRootsBody,
  NewSessionBody,
  OutgoingImage,
  QuestionCard,
  RenameWorkspaceBody,
  ScheduleCatalogBody,
  ScheduleHistoryBody,
  ScheduleRunBody,
  ScheduleSingleBody,
  ScheduleTarget,
  ScheduleTiming,
  SessionStatsBody,
  SessionGoalBody,
  SessionTeamModeBody,
  StatsOverviewBody,
  StatsRange,
  SendMessageBody,
  SessionDetailBody,
  SessionForkBody,
  SessionModelsBody,
  SessionReferencesResponse,
  SessionRow,
  SessionSearchBody,
  SessionsBody,
  SubagentsBody,
  WorkspacesBody,
} from '../types/api';

export class ApiError extends Error {
  status: number;
  code: string;
  body: unknown;

  constructor(status: number, code: string, message: string, body?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

// ── Accept-Language（T2a 设置语言通过 setApiLocale 同步）───────────────────────
type ApiLocale = 'zh-CN' | 'en';
let apiLocale: ApiLocale = 'zh-CN';

/** 切换到接口语言：影响普通请求、上传分片与 SSE 的 `Accept-Language` 头。 */
export function setApiLocale(locale: ApiLocale): void {
  apiLocale = locale === 'en' ? 'en' : 'zh-CN';
}

/** 当前接口语言（测试与诊断用）。 */
export function getApiLocale(): ApiLocale {
  return apiLocale;
}

// ── 统一退避重试策略 ─────────────────────────────────────────────────────────
export interface ClientRetryPolicy {
  /** 单个候选地址上的总尝试次数（含首发）；只有可重试请求才用满。 */
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

export const DEFAULT_RETRY_POLICY: ClientRetryPolicy = {
  maxAttempts: 3,
  baseDelayMs: 300,
  maxDelayMs: 2000,
};

/** 指数退避（确定值，无 jitter；测试用可注入时钟断言）。 */
export function retryDelayMs(attempt: number, policy: ClientRetryPolicy): number {
  const exponent = Math.max(0, attempt - 1);
  return Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** exponent);
}

const READ_ONLY_POST_PATHS = new Set([
  '/api/mobile/v1/file/read',
  '/api/mobile/v1/file/stat',
  '/api/mobile/v1/session/file',
  '/api/mobile/v1/session/archive',
  '/api/mobile/v1/session-log',
]);

/**
 * 这条请求能否自动重试：
 * - GET（只读）；
 * - fileRead / range 下载与只读 POST（file/stat、session/file、archive、session-log）；
 * - 上传分片（同 offset 重发幂等）；
 * - 带幂等键的请求（`clientMessageId` / `requestId` / `uploadId`；session/send 复用 clientMessageId）。
 * 其余写操作不盲目重试（候选地址切换仍由 request 的外层循环负责）。
 */
export function isRetryableRequest(method: string, path: string, body?: unknown): boolean {
  const verb = String(method || 'GET').toUpperCase();
  if (verb === 'GET') return true;
  if (READ_ONLY_POST_PATHS.has(path)) return true;
  if (path === '/api/mobile/v1/upload/chunk') return true;
  if (path === '/api/mobile/v1/session/send') return true;
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    const record = body as Record<string, unknown>;
    for (const key of ['clientMessageId', 'requestId', 'uploadId']) {
      if (typeof record[key] === 'string' && record[key]) return true;
    }
  }
  return false;
}

/** 网络错误 / 超时 / 5xx / 429 值得退避重试；4xx 业务错误不重试。 */
function isRetryableError(error: unknown): boolean {
  if (error instanceof ApiError) {
    if (error.status === 0) return true;
    return error.status === 429 || error.status >= 500;
  }
  return true;
}

/** `/upload/begin` 的能力协商（v3 二进制分片；老宿主忽略未知字段）。 */
export interface UploadBeginCaps {
  wire?: 'bin' | 'json';
  pipeline?: number;
}

export interface UploadBeginRequest extends UploadBeginInput {
  caps?: UploadBeginCaps;
}

/** v3 begin 回执：wire/pipeline/windowBytes 只在宿主协商出二进制分片时出现。 */
export interface UploadBeginResponse extends UploadBeginBody {
  wire?: 'bin' | 'json';
  pipeline?: number;
  windowBytes?: number;
}

/** v3 二进制分片回执：received 是宿主已连续落盘的明文总字节数。 */
export interface UploadChunkBinBody {
  ok: true;
  received: number;
}

interface ErrorParts {
  code: string;
  message: string;
}

function extractError(body: unknown, status: number): ErrorParts {
  if (body && typeof body === 'object') {
    const record = body as Record<string, unknown>;
    const error = record.error;
    if (typeof error === 'string' && error) {
      return { code: typeof record.code === 'string' ? record.code : `http-${status}`, message: error };
    }
    if (error && typeof error === 'object') {
      const e = error as Record<string, unknown>;
      return {
        code: typeof e.code === 'string' ? e.code : `http-${status}`,
        message: typeof e.message === 'string' && e.message ? e.message : `请求失败（HTTP ${status}）`,
      };
    }
    if (typeof record.message === 'string' && record.message) {
      return { code: typeof record.code === 'string' ? record.code : `http-${status}`, message: record.message };
    }
    if (typeof record.code === 'string' && record.code) {
      return { code: record.code, message: `请求失败（${record.code}）` };
    }
  }
  return { code: `http-${status}`, message: `请求失败（HTTP ${status}）` };
}

/** 明文模式的查询串；保留 `path`/`query`/`refs` 等参数。 */
function plainQuery(
  query?: Record<string, string | number | boolean | undefined | null>,
): string {
  if (!query) {
    return '';
  }
  const pairs: string[] = [];
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) {
      continue;
    }
    pairs.push(
      `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`,
    );
  }
  return pairs.length > 0 ? `?${pairs.join('&')}` : '';
}

function plainUrl(
  baseUrl: string,
  path: string,
  query?: Record<string, string | number | boolean | undefined | null>,
): string {
  return `${baseUrl.replace(/\/+$/, '')}${path}${plainQuery(query)}`;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const controller =
    typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller?.abort();
      reject(new Error('连接超时'));
    }, timeoutMs);
  });
  try {
    const request = fetchImpl(url, {
      ...init,
      ...(controller ? { signal: controller.signal } : {}),
    });
    return await Promise.race([request, timeoutPromise]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

export interface ClientCallbacks {
  onSessionPatch?: (patch: Partial<MobileSession>) => void;
  /** 测试注入：网络实现（缺省用全局 fetch）。 */
  fetchImpl?: typeof fetch;
  /** 测试注入：退避等待（缺省 setTimeout）。 */
  sleepImpl?: (ms: number) => Promise<void>;
  /** 测试注入：时钟（缺省 Date.now）。 */
  now?: () => number;
  /** 覆盖默认退避重试策略。 */
  retry?: Partial<ClientRetryPolicy>;
}

// HTTP 头值必须是 ASCII；中文设备名不进请求头。
const DEVICE_NAME = Platform.OS === 'android' ? 'Android Phone' : 'iPhone';

export interface BuiltRequest {
  headers: Record<string, string>;
  url: string;
}

export class MobileClient {
  private session: MobileSession;
  private onPatch?: (patch: Partial<MobileSession>) => void;
  private fetchImpl?: typeof fetch;
  private sleep: (ms: number) => Promise<void>;
  private now: () => number;
  private retryPolicy: ClientRetryPolicy;

  constructor(session: MobileSession, callbacks: ClientCallbacks = {}) {
    this.session = session;
    this.onPatch = callbacks.onSessionPatch;
    this.fetchImpl = callbacks.fetchImpl;
    this.now = callbacks.now ?? (() => Date.now());
    this.sleep =
      callbacks.sleepImpl ??
      ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
    this.retryPolicy = { ...DEFAULT_RETRY_POLICY, ...(callbacks.retry ?? {}) };
  }

  /** 对可重试请求做指数退避；不可重试请求只尝试一次。 */
  private async withRetry<T>(
    retryable: boolean,
    attempt: () => Promise<T>,
  ): Promise<T> {
    const maxAttempts = retryable
      ? Math.max(1, Math.floor(this.retryPolicy.maxAttempts))
      : 1;
    let lastError: unknown;
    for (let index = 1; index <= maxAttempts; index += 1) {
      try {
        return await attempt();
      } catch (error) {
        lastError = error;
        if (index >= maxAttempts || !isRetryableError(error)) {
          throw error;
        }
        await this.sleep(retryDelayMs(index, this.retryPolicy));
      }
    }
    throw lastError;
  }

  getSession(): MobileSession {
    return this.session;
  }

  /** Tailscale 直连的请求头：不带 X-Dsh-Proto / 设备凭据 / E2EE 信封。 */
  private plainHeaders(hasBody: boolean, sse = false): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: sse ? 'text/event-stream' : 'application/json',
      'X-Dsh-Device': 'tailscale',
      'X-Dsh-Device-Name': DEVICE_NAME,
      'X-Dsh-Platform': Platform.OS,
      'X-Dsh-App-Version': APP_VERSION,
      'Accept-Language': apiLocale,
    };
    if (hasBody) {
      headers['Content-Type'] = 'application/json';
    }
    return headers;
  }

  private candidateBaseUrls(): string[] {
    return [this.session.baseUrl, ...this.session.backupBaseUrls].filter(
      (url, index, all) => Boolean(url) && all.indexOf(url) === index,
    );
  }

  /**
   * 发一个明文请求；连接失败时自动换候选地址，成功后把 baseUrl 挪到第一个并落盘。
   */
  async request<T>(
    method: string,
    path: string,
    query?: Record<string, string | number | boolean | undefined | null>,
    body?: unknown,
  ): Promise<T> {
    const bases = this.candidateBaseUrls();
    const retryable = isRetryableRequest(method, path, body);
    let lastError: unknown = null;
    for (let attempt = 0; attempt < bases.length; attempt += 1) {
      const baseUrl = bases[attempt] as string;
      try {
        const result = await this.withRetry(retryable, () =>
          this.requestPlainOnBase<T>(baseUrl, method, path, query, body),
        );
        if (baseUrl !== this.session.baseUrl) {
          this.patchSession({
            baseUrl,
            backupBaseUrls: bases.filter(url => url !== baseUrl),
          });
        }
        return result;
      } catch (error) {
        if (error instanceof ApiError) {
          throw error;
        }
        lastError = error;
      }
    }
    throw new ApiError(
      0,
      'network',
      lastError instanceof Error ? lastError.message : '网络连接失败',
    );
  }

  private async requestPlainOnBase<T>(
    baseUrl: string,
    method: string,
    path: string,
    query?: Record<string, string | number | boolean | undefined | null>,
    body?: unknown,
  ): Promise<T> {
    const url = plainUrl(baseUrl, path, query);
    const hasBody = body !== undefined;
    let response: Response;
    try {
      response = await fetchWithTimeout(
        url,
        {
          method: method.toUpperCase(),
          headers: this.plainHeaders(hasBody),
          ...(hasBody ? { body: JSON.stringify(body) } : {}),
        },
        12000,
        this.fetchImpl,
      );
    } catch (error) {
      const message =
        error && typeof error === 'object' && 'message' in error
          ? String((error as { message?: unknown }).message)
          : String(error);
      throw new Error(message || '网络连接失败');
    }
    const text = await response.text();
    let json: unknown = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        throw new ApiError(
          response.status,
          'bad-json',
          `宿主返回了无法解析的内容（HTTP ${response.status}）`,
        );
      }
    }
    if (!response.ok) {
      const parts = extractError(json, response.status);
      throw new ApiError(response.status, parts.code, parts.message, json);
    }
    return (json ?? undefined) as T;
  }

  /**
   * 发一条 v3 二进制分片：请求体是裸明文字节（`X-Dsh-Wire: bin`），uploadId 与字节偏移
   * 只在请求头里；响应是普通明文 JSON，给出 `{ ok, received }`（字节 ACK）。
   */
  async uploadChunkBin(
    uploadId: string,
    offset: number,
    bytes: Uint8Array,
  ): Promise<UploadChunkBinBody> {
    const bases = this.candidateBaseUrls();
    let lastError: unknown = null;
    for (let attempt = 0; attempt < bases.length; attempt += 1) {
      const baseUrl = bases[attempt] as string;
      try {
        const result = await this.withRetry(true, () =>
          this.requestPlainBinOnBase(baseUrl, uploadId, offset, bytes),
        );
        if (baseUrl !== this.session.baseUrl) {
          this.patchSession({
            baseUrl,
            backupBaseUrls: bases.filter(url => url !== baseUrl),
          });
        }
        return result;
      } catch (error) {
        if (error instanceof ApiError) {
          throw error;
        }
        lastError = error;
      }
    }
    throw new ApiError(
      0,
      'network',
      lastError instanceof Error ? lastError.message : '网络连接失败',
    );
  }

  /** Tailscale 直连：v3 二进制分片明文直传（宿主按 X-Dsh-Wire: bin 读取 rawBody）。 */
  private async requestPlainBinOnBase(
    baseUrl: string,
    uploadId: string,
    offset: number,
    bytes: Uint8Array,
  ): Promise<UploadChunkBinBody> {
    let response: Response;
    try {
      response = await fetchWithTimeout(
        plainUrl(baseUrl, '/api/mobile/v1/upload/chunk'),
        {
          method: 'POST',
          headers: {
            ...this.plainHeaders(false),
            'Content-Type': 'application/octet-stream',
            'X-Dsh-Wire': 'bin',
            'X-Dsh-Upload-Id': uploadId,
            'X-Dsh-Upload-Offset': String(offset),
          },
          body: bytes,
        },
        30000,
        this.fetchImpl,
      );
    } catch (error) {
      const message =
        error && typeof error === 'object' && 'message' in error
          ? String((error as { message?: unknown }).message)
          : String(error);
      throw new Error(message || '网络连接失败');
    }
    const text = await response.text();
    let json: unknown = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        throw new ApiError(
          response.status,
          'bad-json',
          `宿主返回了无法解析的内容（HTTP ${response.status}）`,
        );
      }
    }
    if (!response.ok) {
      const parts = extractError(json, response.status);
      throw new ApiError(response.status, parts.code, parts.message, json);
    }
    return json as UploadChunkBinBody;
  }

  /** Tailscale 直连：文件/归档响应不再有分块信封，直接返回明文响应字节。 */
  private async requestPlainBytesOnBase(
    baseUrl: string,
    method: string,
    path: string,
    query?: Record<string, string | number | boolean | undefined | null>,
    body?: unknown,
  ): Promise<SessionFileBytesBody> {
    const hasBody = body !== undefined;
    let response: Response;
    try {
      response = await fetchWithTimeout(
        plainUrl(baseUrl, path, query),
        {
          method: method.toUpperCase(),
          headers: this.plainHeaders(hasBody),
          ...(hasBody ? { body: JSON.stringify(body) } : {}),
        },
        30000,
        this.fetchImpl,
      );
    } catch (error) {
      const message =
        error && typeof error === 'object' && 'message' in error
          ? String((error as { message?: unknown }).message)
          : String(error);
      throw new Error(message || '网络连接失败');
    }
    if (!response.ok) {
      const text = await response.text();
      let json: unknown = null;
      if (text) {
        try {
          json = JSON.parse(text);
        } catch {
          throw new ApiError(
            response.status,
            'http-error',
            `请求失败（HTTP ${response.status}）`,
          );
        }
      }
      const parts = extractError(json, response.status);
      throw new ApiError(response.status, parts.code, parts.message, json);
    }
    const raw = new Uint8Array(await response.arrayBuffer());
    const contentType = response.headers.get('content-type') || '';
    const headerSize = Number(response.headers.get('x-dsh-file-size'));
    return {
      bytes: raw,
      ...(contentType ? { contentType } : {}),
      size:
        Number.isFinite(headerSize) && headerSize >= 0
          ? headerSize
          : raw.length,
    };
  }

  /**
   * 发一个取字节的请求；连接失败时换候选地址，成功后把 baseUrl 挪到第一个并落盘。
   */
  async requestBytes(
    method: string,
    path: string,
    query?: Record<string, string | number | boolean | undefined | null>,
    body?: unknown,
  ): Promise<SessionFileBytesBody> {
    const bases = this.candidateBaseUrls();
    const retryable = isRetryableRequest(method, path, body);
    let lastError: unknown = null;
    for (let attempt = 0; attempt < bases.length; attempt += 1) {
      const baseUrl = bases[attempt] as string;
      try {
        const result = await this.withRetry(retryable, () =>
          this.requestPlainBytesOnBase(baseUrl, method, path, query, body),
        );
        if (baseUrl !== this.session.baseUrl) {
          this.patchSession({
            baseUrl,
            backupBaseUrls: bases.filter(url => url !== baseUrl),
          });
        }
        return result;
      } catch (error) {
        if (error instanceof ApiError) {
          throw error;
        }
        lastError = error;
      }
    }
    throw new ApiError(
      0,
      'network',
      lastError instanceof Error ? lastError.message : '网络连接失败',
    );
  }

  private patchSession(patch: Partial<MobileSession>): void {
    this.session = { ...this.session, ...patch, updatedAt: this.now() };
    this.onPatch?.(patch);
  }

  /** 构造一条明文 SSE 连接所需的 URL 与请求头。 */
  buildSseRequest(sessionId: string, lastSeq?: number): BuiltRequest {
    const query: Record<string, string | number | undefined> = { sessionId };
    if (lastSeq !== undefined && lastSeq > 0) {
      query.lastSeq = lastSeq;
    }
    return {
      headers: this.plainHeaders(false, true),
      url: plainUrl(this.session.baseUrl, '/api/mobile/v1/session/stream', query),
    };
  }

  /** 设备级事件流 `/events/stream` 的明文请求（侧栏实时刷新用）。 */
  buildEventStreamRequest(): BuiltRequest {
    return {
      headers: this.plainHeaders(false, true),
      url: plainUrl(this.session.baseUrl, '/api/mobile/v1/events/stream'),
    };
  }

  /** 单任务过程流 `/jobs/follow` 的请求 URL 与头（from 续传偏移原样带在查询串）。 */
  buildJobsFollowRequest(
    jobId: string,
    options: { sessionId?: string; from?: number } = {},
  ): BuiltRequest {
    return {
      headers: this.plainHeaders(false, true),
      url: plainUrl(this.session.baseUrl, '/api/mobile/v1/jobs/follow', {
        ...(options.sessionId ? { sessionId: options.sessionId } : {}),
        jobId,
        ...(options.from !== undefined ? { from: options.from } : {}),
      }),
    };
  }

  /**
   * 内置浏览器预览升级连接参数（不新增路由）：返回 `/api/mobile/v1/preview` 的 WS URL 与
   * Tailscale 明文请求头；`mode:'webapp'` 是宿主网页版那一档。
   */
  previewConnection(params: PreviewConnectionParams): BuiltRequest {
    return {
      headers: this.plainHeaders(false, true),
      url: plainUrl(this.session.baseUrl, '/api/mobile/v1/preview', {
        port: params.port,
        host: params.host ?? 'localhost',
        scheme: params.scheme ?? 'http',
        ...(params.mode ? { mode: params.mode } : {}),
      }),
    };
  }

  /**
   * 订阅一条后台任务的过程流（GET /jobs/follow SSE）。
   * 帧由 `onFrame` 逐条回调；终态 `status` 后服务端关闭流。返回值可 close 并 await done。
   */
  jobsFollow(
    jobId: string,
    options: {
      sessionId?: string;
      from?: number;
      onFrame?: (frame: JobFollowFrame) => void;
      onOpen?: () => void;
      onClose?: (reason: 'error' | 'end' | 'abort') => void;
    } = {},
  ): { close: () => void; done: Promise<void> } {
    const built = this.buildJobsFollowRequest(jobId, {
      ...(options.sessionId ? { sessionId: options.sessionId } : {}),
      ...(options.from !== undefined ? { from: options.from } : {}),
    });
    let resolveDone: () => void = () => {};
    const done = new Promise<void>(resolve => {
      resolveDone = resolve;
    });
    const subscription = openSse(built.url, built.headers, {
      onOpen: options.onOpen,
      onData: data => {
        const frame = parseJobsFollowFrame(data);
        if (frame) {
          options.onFrame?.(frame);
        }
      },
      onClose: reason => {
        options.onClose?.(reason);
        resolveDone();
      },
    });
    return {
      close: () => subscription.close(),
      done,
    };
  }


  async sessions(
    options: {
      archived?: boolean;
      fresh?: boolean;
      rev?: string;
      offset?: number;
      limit?: number;
    } = {},
  ): Promise<SessionsBody> {
    const query: Record<string, string | number | undefined> = {};
    if (options.archived) {
      query.archived = 1;
    }
    if (options.fresh) {
      query.fresh = 1;
    }
    if (options.rev) {
      query.rev = options.rev;
    }
    if (options.offset !== undefined) {
      query.offset = options.offset;
    }
    if (options.limit !== undefined) {
      query.limit = options.limit;
    }
    return this.request<SessionsBody>(
      'GET',
      '/api/mobile/v1/sessions',
      Object.keys(query).length > 0 ? query : undefined,
    );
  }

  async sessionDetail(sessionId: string): Promise<SessionDetailBody> {
    return this.request<SessionDetailBody>('GET', '/api/mobile/v1/session', {
      sessionId,
    });
  }

  async markSessionRead(sessionId: string): Promise<void> {
    await this.request('POST', '/api/mobile/v1/session/read', undefined, {
      sessionId,
    });
  }

  async renameSession(sessionId: string, title: string): Promise<void> {
    await this.request('POST', '/api/mobile/v1/session/rename', undefined, {
      sessionId,
      title,
    });
  }

  async forkSession(sessionId: string, atSeq?: number): Promise<SessionForkBody> {
    return this.request<SessionForkBody>(
      'POST',
      '/api/mobile/v1/session/fork',
      undefined,
      {
        sessionId,
        ...(atSeq !== undefined ? { atSeq } : {}),
      },
    );
  }

  async searchSessions(query: string): Promise<SessionSearchBody> {
    return this.request<SessionSearchBody>(
      'GET',
      '/api/mobile/v1/session/search',
      { query },
    );
  }

  async archiveSession(sessionId: string, stopActivity?: boolean): Promise<void> {
    await this.request('POST', '/api/mobile/v1/workspace/archive-session', undefined, {
      sessionId,
      ...(stopActivity ? { stopActivity: true } : {}),
    });
  }

  async unarchiveSession(sessionId: string): Promise<void> {
    await this.request('POST', '/api/mobile/v1/workspace/unarchive-session', undefined, {
      sessionId,
    });
  }

  async pinSession(sessionId: string): Promise<void> {
    await this.request('POST', '/api/mobile/v1/workspace/pin-session', undefined, {
      sessionId,
    });
  }

  async unpinSession(sessionId: string): Promise<void> {
    await this.request('POST', '/api/mobile/v1/workspace/unpin-session', undefined, {
      sessionId,
    });
  }

  async clearArchived(): Promise<ClearArchivedBody> {
    return this.request<ClearArchivedBody>(
      'POST',
      '/api/mobile/v1/workspace/clear-archived',
      undefined,
      { confirm: true },
    );
  }

  async sessionModels(
    sessionId: string,
    options: { fresh?: boolean } = {},
  ): Promise<SessionModelsBody> {
    return this.request<SessionModelsBody>(
      'GET',
      '/api/mobile/v1/session/models',
      {
        sessionId,
        ...(options.fresh ? { fresh: 1 } : {}),
      },
    );
  }

  async selectModel(
    sessionId: string,
    selection: { provider: string; model: string; reasoningEffort?: string },
  ): Promise<void> {
    await this.request('POST', '/api/mobile/v1/session/select-model', undefined, {
      sessionId,
      ...selection,
    });
  }

  /** 写一行模型附加选项（POST /session/model-option）；选项是 provider 级设置。 */
  async setModelOption(
    sessionId: string,
    provider: string,
    optionId: string,
    value: string,
  ): Promise<ModelOptionResponse> {
    return this.request<ModelOptionResponse>(
      'POST',
      '/api/mobile/v1/session/model-option',
      undefined,
      { sessionId, provider, optionId, value },
    );
  }

  async commands(sessionId?: string): Promise<CommandsBody> {
    return this.request<CommandsBody>(
      'GET',
      '/api/mobile/v1/commands',
      sessionId ? { sessionId } : undefined,
    );
  }

  async queueUpdate(
    sessionId: string,
    itemId: string,
    action:
      | { kind: 'remove' }
      | { kind: 'steer' }
      | { kind: 'edit'; content: Array<{ type: 'text'; text: string }> },
  ): Promise<void> {
    await this.request('POST', '/api/mobile/v1/session/queue/update', undefined, {
      sessionId,
      itemId,
      action,
    });
  }

  async attachment(
    sessionId: string,
    attachmentId: string,
  ): Promise<AttachmentBody> {
    return this.request<AttachmentBody>(
      'POST',
      '/api/mobile/v1/session/attachment',
      undefined,
      { sessionId, attachmentId },
    );
  }

  /**
   * 取正文里一张本地图片的字节（POST /session/local-image，body `{ id }`）。
   * 只认宿主投影时登记的短编号；宿主回 base64 JSON，错误 400/404/413 走 ApiError。
   */
  async sessionLocalImage(id: string): Promise<LocalImageResponse> {
    return this.request<LocalImageResponse>(
      'POST',
      '/api/mobile/v1/session/local-image',
      undefined,
      { id },
    );
  }

  /**
   * 「@ 引用」文件/目录候选（GET /file-references）。query 原样传（空串也传）；
   * 宿主校验 sessionId 与 query 的 200 字上限，超限/缺失走 ApiError 400。
   */
  async fileReferences(
    sessionId: string,
    query: string,
  ): Promise<FileReferencesResponse> {
    return this.request<FileReferencesResponse>(
      'GET',
      '/api/mobile/v1/file-references',
      { sessionId, query },
    );
  }

  /**
   * 「@ 引用」会话候选（GET /session-references）。mention 原样返回，客户端不得重建。
   */
  async sessionReferences(
    sessionId: string,
    query: string,
  ): Promise<SessionReferencesResponse> {
    return this.request<SessionReferencesResponse>(
      'GET',
      '/api/mobile/v1/session-references',
      { sessionId, query },
    );
  }

  async messages(
    sessionId: string,
    options: { limit?: number; beforeSeq?: number; afterSeq?: number; thin?: boolean } = {},
  ): Promise<import('../types/api').MessagesBody> {
    const query: Record<string, string | number | undefined> = {
      sessionId,
    };
    if (options.limit !== undefined) {
      query.limit = options.limit;
    }
    if (options.beforeSeq !== undefined) {
      query.beforeSeq = options.beforeSeq;
    }
    if (options.afterSeq !== undefined) {
      query.afterSeq = options.afterSeq;
    }
    if (options.thin) {
      query.thin = 1;
    }
    return this.request<import('../types/api').MessagesBody>(
      'GET',
      '/api/mobile/v1/session/messages',
      query,
    );
  }

  async sessionArtifacts(
    sessionId: string,
    paths: string[],
  ): Promise<SessionArtifactsBody> {
    return this.request<SessionArtifactsBody>(
      'POST',
      '/api/mobile/v1/session/artifacts',
      undefined,
      { sessionId, paths },
    );
  }

  async workspaces(
    options: { rev?: string; fresh?: boolean } = {},
  ): Promise<WorkspacesBody> {
    const query: Record<string, string | number | undefined> = {};
    if (options.rev) {
      query.rev = options.rev;
    }
    if (options.fresh) {
      query.fresh = 1;
    }
    return this.request<WorkspacesBody>(
      'GET',
      '/api/mobile/v1/workspaces',
      Object.keys(query).length > 0 ? query : undefined,
    );
  }

  async createWorkspace(path: string): Promise<CreateWorkspaceBody> {
    return this.request<CreateWorkspaceBody>(
      'POST',
      '/api/mobile/v1/workspace/create',
      undefined,
      { path },
    );
  }

  async renameWorkspace(
    workspaceId: string,
    title: string,
  ): Promise<RenameWorkspaceBody> {
    return this.request<RenameWorkspaceBody>(
      'POST',
      '/api/mobile/v1/workspace/rename',
      undefined,
      { workspaceId, title },
    );
  }

  async deleteWorkspace(workspaceId: string): Promise<DeleteWorkspaceBody> {
    return this.request<DeleteWorkspaceBody>(
      'POST',
      '/api/mobile/v1/workspace/delete',
      undefined,
      { workspaceId },
    );
  }

  async moveSessionToWorkspace(
    workspaceId: string,
    sessionId: string,
    beforeSessionId?: string,
  ): Promise<{ ok: true }> {
    return this.request<{ ok: true }>(
      'POST',
      '/api/mobile/v1/workspace/move-session',
      undefined,
      {
        workspaceId,
        sessionId,
        ...(beforeSessionId ? { beforeSessionId } : {}),
      },
    );
  }

  async listDirectory(path?: string): Promise<DirectoryListingBody> {
    return this.request<DirectoryListingBody>(
      'GET',
      '/api/mobile/v1/directory/list',
      path ? { path } : undefined,
    );
  }

  async directoryRoots(): Promise<DirectoryRootsBody> {
    return this.request<DirectoryRootsBody>(
      'GET',
      '/api/mobile/v1/directory/roots',
    );
  }

  async createDirectory(
    path: string,
    name: string,
  ): Promise<{ ok: true; path?: string }> {
    return this.request<{ ok: true; path?: string }>(
      'POST',
      '/api/mobile/v1/directory/create',
      undefined,
      { path, name },
    );
  }

  /** 文件浏览器的目录列表（GET /directory/listing）；path 缺省由宿主决定。 */
  async directoryListing(
    path?: string,
    sessionId?: string,
  ): Promise<DirectoryListingResponse> {
    return this.request<DirectoryListingResponse>(
      'GET',
      '/api/mobile/v1/directory/listing',
      {
        ...(path ? { path } : {}),
        ...(sessionId ? { sessionId } : {}),
      },
    );
  }

  /**
   * 读文件字节（POST /file/read，协议 v2 分块信封在客户端解密）。
   * offset 对齐与区间语义由宿主判：越界 400 bad-range，缺文件 404 missing。
   */
  async fileRead(
    path: string,
    sessionId?: string,
    offset?: number,
    length?: number,
  ): Promise<SessionFileBytesBody> {
    return this.requestBytes('POST', '/api/mobile/v1/file/read', undefined, {
      path,
      ...(sessionId ? { sessionId } : {}),
      ...(offset !== undefined ? { offset } : {}),
      ...(length !== undefined ? { length } : {}),
    });
  }

  /** 查询项目目录的插件写入是否暂停（GET /project/writes?path=…）。 */
  async projectWrites(path: string): Promise<ProjectWritesResponse> {
    return this.request<ProjectWritesResponse>(
      'GET',
      '/api/mobile/v1/project/writes',
      { path },
    );
  }

  /** 暂停/恢复该项目的插件写入排队（POST /project/writes，body {path, paused}）。 */
  async setProjectWrites(
    path: string,
    paused: boolean,
  ): Promise<ProjectWritesResponse> {
    return this.request<ProjectWritesResponse>(
      'POST',
      '/api/mobile/v1/project/writes',
      undefined,
      { path, paused },
    );
  }

  /** 问文件原文字节数（POST /file/stat），放行面与 fileRead 完全一致。 */
  async fileStat(path: string, sessionId?: string): Promise<{ size: number }> {
    const body = await this.request<FileStatResponse>(
      'POST',
      '/api/mobile/v1/file/stat',
      undefined,
      {
        path,
        ...(sessionId ? { sessionId } : {}),
      },
    );
    return { size: body.size };
  }

  /** 新建文本文件（POST /file/create）；同名已存在由宿主回 409 file-exists。 */
  async fileCreate(
    path: string,
    content?: string,
    sessionId?: string,
  ): Promise<FileCreateResponse> {
    return this.request<FileCreateResponse>(
      'POST',
      '/api/mobile/v1/file/create',
      undefined,
      {
        path,
        ...(content !== undefined ? { content } : {}),
        ...(sessionId ? { sessionId } : {}),
      },
    );
  }

  /** 删除一个普通文件（POST /file/delete）。 */
  async fileDelete(
    path: string,
    sessionId?: string,
  ): Promise<{ path: string; deleted: boolean }> {
    const body = await this.request<FileDeleteResponse>(
      'POST',
      '/api/mobile/v1/file/delete',
      undefined,
      {
        path,
        ...(sessionId ? { sessionId } : {}),
      },
    );
    return { path: body.path, deleted: body.deleted };
  }

  /** 同目录改名（POST /file/rename）；name 是单段文件名，可带 overwrite。 */
  async fileRename(
    path: string,
    name: string,
    sessionId?: string,
    overwrite?: boolean,
  ): Promise<FileRenameResponse> {
    return this.request<FileRenameResponse>(
      'POST',
      '/api/mobile/v1/file/rename',
      undefined,
      {
        path,
        name,
        ...(sessionId ? { sessionId } : {}),
        ...(overwrite !== undefined ? { overwrite } : {}),
      },
    );
  }

  /** 整会话轮次大纲（GET /session/turn-outline）；页内按轮号升序，cursor 为轮号游标。 */
  async turnOutline(
    sessionId: string,
    options?: { limit?: number; cursor?: number; q?: string },
  ): Promise<TurnOutlineResponse> {
    return this.request<TurnOutlineResponse>(
      'GET',
      '/api/mobile/v1/session/turn-outline',
      {
        sessionId,
        ...(options?.limit !== undefined ? { limit: options.limit } : {}),
        ...(options?.cursor !== undefined ? { cursor: options.cursor } : {}),
        ...(options?.q !== undefined ? { q: options.q } : {}),
      },
    );
  }

  /** 把回答正文原样落成文件（POST /session/write-body）；相对路径按会话工作区解析。 */
  async writeBody(
    sessionId: string,
    path: string,
    content: string,
    format?: 'markdown' | 'text',
    overwrite?: boolean,
  ): Promise<WriteBodyResponse> {
    return this.request<WriteBodyResponse>(
      'POST',
      '/api/mobile/v1/session/write-body',
      undefined,
      {
        sessionId,
        path,
        content,
        ...(format !== undefined ? { format } : {}),
        ...(overwrite !== undefined ? { overwrite } : {}),
      },
    );
  }

  /** 这一轮回答下面的来源（GET /session/answer-sources）；不带 turn 取最近一轮。 */
  async answerSources(
    sessionId: string,
    turn?: number,
  ): Promise<AnswerSourcesResponse> {
    return this.request<AnswerSourcesResponse>(
      'GET',
      '/api/mobile/v1/session/answer-sources',
      {
        sessionId,
        ...(turn !== undefined ? { turn } : {}),
      },
    );
  }

  /** 这一轮已证实的文件前后文本（GET /session/changes）；turn 必填。 */
  async sessionChanges(
    sessionId: string,
    turn: number,
  ): Promise<SessionChangesResponse> {
    return this.request<SessionChangesResponse>(
      'GET',
      '/api/mobile/v1/session/changes',
      { sessionId, turn },
    );
  }

  /** 停止交代（GET /session/stop-summary）；不带 turn 取最近一轮。 */
  async stopSummary(
    sessionId: string,
    turn?: number,
  ): Promise<StopSummaryResponse> {
    return this.request<StopSummaryResponse>(
      'GET',
      '/api/mobile/v1/session/stop-summary',
      {
        sessionId,
        ...(turn !== undefined ? { turn } : {}),
      },
    );
  }

  /** 按 clientMessageId 回查这一发是否进了会话（GET /session/delivery）。 */
  async sessionDelivery(
    sessionId: string,
    clientMessageId: string,
  ): Promise<SessionDeliveryResponse> {
    return this.request<SessionDeliveryResponse>(
      'GET',
      '/api/mobile/v1/session/delivery',
      { sessionId, clientMessageId },
    );
  }

  /** 这一轮跑过的步骤时间线（GET /session/run-timeline）；不带 turn 取最近一轮。 */
  async runTimeline(
    sessionId: string,
    turn?: number,
  ): Promise<RunTimelineResponse> {
    return this.request<RunTimelineResponse>(
      'GET',
      '/api/mobile/v1/session/run-timeline',
      {
        sessionId,
        ...(turn !== undefined ? { turn } : {}),
      },
    );
  }

  async newSession(workspaceId: string): Promise<NewSessionBody> {
    return this.request<NewSessionBody>('POST', '/api/mobile/v1/session/new', undefined, {
      workspaceId,
    });
  }

  async sendMessage(
    sessionId: string,
    text: string,
    clientMessageId: string,
    options: {
      mode?: 'queue' | 'steer';
      modelSelection?: {
        provider: string;
        model: string;
        reasoningEffort?: string;
      };
      images?: OutgoingImage[];
    } = {},
  ): Promise<SendMessageBody> {
    const content: Array<Record<string, unknown>> = [];
    if (text.trim()) {
      content.push({ type: 'text', text });
    }
    for (const image of options.images ?? []) {
      content.push({
        type: 'image',
        mediaType: image.mediaType,
        data: image.data,
        ...(image.name ? { name: image.name } : {}),
      });
    }
    if (content.length === 0) {
      content.push({ type: 'text', text });
    }
    return this.request<SendMessageBody>('POST', '/api/mobile/v1/session/send', undefined, {
      sessionId,
      content,
      clientMessageId,
      ...(options.mode ? { mode: options.mode } : {}),
      ...(options.modelSelection ? { modelSelection: options.modelSelection } : {}),
    });
  }

  async stopSession(sessionId: string): Promise<void> {
    await this.request('POST', '/api/mobile/v1/session/stop', undefined, { sessionId });
  }

  async respondApproval(
    card: ApprovalCard,
    outcome: 'allowed-once' | 'rejected',
    reason?: string,
  ): Promise<void> {
    await this.request('POST', '/api/mobile/v1/approval/respond', undefined, {
      rpcId: card.rpcId,
      sessionId: card.sessionId,
      approvalId: card.approvalId,
      outcome,
      ...(reason ? { reason } : {}),
    });
  }

  async respondQuestion(
    card: QuestionCard,
    answers: Array<{ id: string; selected: string[]; custom?: string }>,
  ): Promise<void> {
    await this.request('POST', '/api/mobile/v1/question/respond', undefined, {
      rpcId: card.rpcId,
      sessionId: card.sessionId,
      answer: { answers },
    });
  }

  async scheduleCatalog(): Promise<ScheduleCatalogBody> {
    return this.request<ScheduleCatalogBody>(
      'GET',
      '/api/mobile/v1/schedule/catalog',
    );
  }

  async scheduleView(id: string): Promise<ScheduleSingleBody> {
    return this.request<ScheduleSingleBody>(
      'GET',
      '/api/mobile/v1/schedule/view',
      { id },
    );
  }

  async scheduleHistory(
    id: string,
    options: { sessionId?: string; limit?: number; before?: string } = {},
  ): Promise<ScheduleHistoryBody> {
    const query: Record<string, string | number | undefined> = { id };
    if (options.sessionId) {
      query.sessionId = options.sessionId;
    }
    if (options.limit) {
      query.limit = options.limit;
    }
    if (options.before) {
      query.before = options.before;
    }
    return this.request<ScheduleHistoryBody>(
      'GET',
      '/api/mobile/v1/schedule/history',
      query,
    );
  }

  async scheduleCreate(input: {
    sessionId?: string;
    title: string;
    prompt: string;
    timing: ScheduleTiming;
    target?: ScheduleTarget;
  }): Promise<ScheduleSingleBody> {
    return this.request<ScheduleSingleBody>(
      'POST',
      '/api/mobile/v1/schedule/create',
      undefined,
      input,
    );
  }

  async scheduleUpdate(input: {
    id: string;
    patch: {
      title?: string;
      prompt?: string;
      timing?: ScheduleTiming;
      target?: ScheduleTarget;
      active?: boolean;
    };
    expectedUpdatedAt?: string | null;
  }): Promise<ScheduleSingleBody> {
    const { expectedUpdatedAt, ...rest } = input;
    return this.request<ScheduleSingleBody>(
      'POST',
      '/api/mobile/v1/schedule/update',
      undefined,
      {
        ...rest,
        ...(expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt }),
      },
    );
  }

  async schedulePause(
    id: string,
    expectedUpdatedAt?: string | null,
  ): Promise<ScheduleSingleBody> {
    return this.request<ScheduleSingleBody>(
      'POST',
      '/api/mobile/v1/schedule/pause',
      undefined,
      {
        id,
        ...(expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt }),
      },
    );
  }

  async scheduleResume(
    id: string,
    expectedUpdatedAt?: string | null,
  ): Promise<ScheduleSingleBody> {
    return this.request<ScheduleSingleBody>(
      'POST',
      '/api/mobile/v1/schedule/resume',
      undefined,
      {
        id,
        ...(expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt }),
      },
    );
  }

  async scheduleRun(id: string): Promise<ScheduleRunBody> {
    return this.request<ScheduleRunBody>(
      'POST',
      '/api/mobile/v1/schedule/run',
      undefined,
      { id },
    );
  }

  async scheduleDelete(
    id: string,
    sessionId?: string,
    expectedUpdatedAt?: string | null,
  ): Promise<{ ok: true; id: string; deleted?: boolean; code?: string }> {
    return this.request<{ ok: true; id: string; deleted?: boolean; code?: string }>(
      'POST',
      '/api/mobile/v1/schedule/delete',
      undefined,
      {
        id,
        ...(sessionId ? { sessionId } : {}),
        ...(expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt }),
      },
    );
  }

  async subagents(sessionId: string): Promise<SubagentsBody> {
    return this.request<SubagentsBody>(
      'GET',
      '/api/mobile/v1/subagents',
      { sessionId },
    );
  }

  async subagentPrompt(input: {
    parentSessionId: string;
    childSessionId: string;
    text: string;
    delivery?: 'queue' | 'steer';
    clientMessageId?: string;
  }): Promise<{ ok: true; accepted: true }> {
    return this.request<{ ok: true; accepted: true }>(
      'POST',
      '/api/mobile/v1/subagents/prompt',
      undefined,
      {
        parentSessionId: input.parentSessionId,
        childSessionId: input.childSessionId,
        text: input.text,
        delivery: input.delivery ?? 'queue',
        ...(input.clientMessageId
          ? { clientMessageId: input.clientMessageId }
          : {}),
      },
    );
  }

  async subagentInterrupt(
    parentSessionId: string,
    childSessionId: string,
  ): Promise<{ ok: true; accepted: true }> {
    return this.request<{ ok: true; accepted: true }>(
      'POST',
      '/api/mobile/v1/subagents/interrupt',
      undefined,
      { parentSessionId, childSessionId },
    );
  }

  async sessionStats(sessionId: string): Promise<SessionStatsBody> {
    return this.request<SessionStatsBody>(
      'GET',
      '/api/mobile/v1/session/stats',
      { sessionId },
    );
  }

  async sessionGoal(
    sessionId: string,
    action: 'edit' | 'pause' | 'resume' | 'complete' | 'clear',
    ref: GoalRef,
    objective?: string,
    maxGoalRounds?: number,
  ): Promise<SessionGoalBody> {
    return this.request<SessionGoalBody>(
      'POST',
      '/api/mobile/v1/session/goal',
      undefined,
      {
        sessionId,
        action,
        ref,
        ...(action === 'edit'
          ? {
              ...(objective !== undefined ? { objective } : {}),
              ...(maxGoalRounds !== undefined ? { maxGoalRounds } : {}),
            }
          : {}),
      },
    );
  }

  /** 创建目标（无 ref）；宿主会 arm 目标，可能触发自动续跑。 */
  async createGoal(
    sessionId: string,
    objective: string,
    maxGoalRounds?: number,
  ): Promise<GoalCreateBody> {
    return this.request<GoalCreateBody>(
      'POST',
      '/api/mobile/v1/session/goal',
      undefined,
      {
        sessionId,
        action: 'create',
        objective,
        ...(maxGoalRounds !== undefined ? { maxGoalRounds } : {}),
      },
    );
  }

  /** 完成目标（带 CAS ref）。 */
  async completeGoal(sessionId: string, ref: GoalRef): Promise<SessionGoalBody> {
    return this.sessionGoal(sessionId, 'complete', ref);
  }

  /** 目标历史（goal/change 事件，最新在前；beforeSeq 续传）。 */
  async goalHistory(
    sessionId: string,
    options: { beforeSeq?: number; limit?: number } = {},
  ): Promise<GoalHistoryBody> {
    return this.request<GoalHistoryBody>(
      'GET',
      '/api/mobile/v1/session/goal/history',
      {
        sessionId,
        ...(options.beforeSeq !== undefined ? { beforeSeq: options.beforeSeq } : {}),
        ...(options.limit !== undefined ? { limit: options.limit } : {}),
      },
    );
  }

  /** 切换计划模式（/plan / /plan off）；响应 pending 表示待下一步生效。 */
  async setPlanMode(sessionId: string, active: boolean): Promise<SessionPlanModeBody> {
    return this.request<SessionPlanModeBody>(
      'POST',
      '/api/mobile/v1/session/plan-mode',
      undefined,
      { sessionId, active },
    );
  }

  async setSessionTeamMode(
    sessionId: string,
    enabled: boolean,
  ): Promise<SessionTeamModeBody> {
    return this.request<SessionTeamModeBody>(
      'POST',
      '/api/mobile/v1/session/team-mode',
      undefined,
      { sessionId, enabled },
    );
  }

  async statsOverview(
    range: StatsRange = '7d',
    options: { fresh?: boolean } = {},
  ): Promise<StatsOverviewBody> {
    return this.request<StatsOverviewBody>(
      'GET',
      '/api/mobile/v1/stats/overview',
      { range, ...(options.fresh ? { fresh: 1 } : {}) },
    );
  }

  async agentPresets(): Promise<AgentPresetsBody> {
    return this.request<AgentPresetsBody>(
      'GET',
      '/api/mobile/v1/agent-presets',
    );
  }

  async readAgentPreset(agentPreset: string): Promise<AgentPresetReadBody> {
    return this.request<AgentPresetReadBody>(
      'POST',
      '/api/mobile/v1/agent-presets/read',
      undefined,
      { agentPreset },
    );
  }

  async copyAgentPreset(
    from: string,
    agentPreset: string,
    name?: string,
  ): Promise<{ ok: true; agentPreset: string }> {
    return this.request<{ ok: true; agentPreset: string }>(
      'POST',
      '/api/mobile/v1/agent-presets/copy',
      undefined,
      { from, agentPreset, ...(name ? { name } : {}) },
    );
  }

  async removeAgentPreset(
    agentPreset: string,
  ): Promise<{ ok: true; agentPreset: string }> {
    return this.request<{ ok: true; agentPreset: string }>(
      'POST',
      '/api/mobile/v1/agent-presets/remove',
      undefined,
      { agentPreset },
    );
  }

  async setDefaultAgentPreset(
    agentPreset: string,
  ): Promise<{ ok: true; agentPreset: string }> {
    return this.request<{ ok: true; agentPreset: string }>(
      'POST',
      '/api/mobile/v1/agent-presets/default',
      undefined,
      { agentPreset },
    );
  }

  async inboxStatus(): Promise<InboxStatusBody> {
    return this.request<InboxStatusBody>('GET', '/api/mobile/v1/inbox/status');
  }

  async inboxClear(): Promise<InboxClearBody> {
    return this.request<InboxClearBody>(
      'POST',
      '/api/mobile/v1/inbox/clear',
      undefined,
      { confirm: true },
    );
  }

  async inboxAuto(enabled: boolean): Promise<InboxAutoBody> {
    return this.request<InboxAutoBody>(
      'POST',
      '/api/mobile/v1/inbox/auto',
      undefined,
      { enabled },
    );
  }

  /** 开始一次分片上传（默认收件箱或指定 destPath；chunkSize 起步值/上限由宿主回）。 */
  async uploadBegin(input: UploadBeginRequest): Promise<UploadBeginResponse> {
    return this.request<UploadBeginResponse>(
      'POST',
      '/api/mobile/v1/upload/begin',
      undefined,
      input,
    );
  }

  /** 发送第 index 片（base64）；重复送同一片幂等，跳号 409。 */
  async uploadChunk(
    uploadId: string,
    index: number,
    data: string,
  ): Promise<UploadChunkBody> {
    return this.request<UploadChunkBody>(
      'POST',
      '/api/mobile/v1/upload/chunk',
      undefined,
      { uploadId, index, data },
    );
  }

  /**
   * 发送一片 v3 二进制密文分片（`X-Dsh-Wire: bin`）。
   *
   * offset 是这一片在文件里的字节偏移；宿主按字节 ACK（`received`），乱序片可进窗口，
   * 窗口满回 409 `window-exceeded`，跨边界 400 `bad-offset`。
   */

  /** 收口落盘；同一 uploadId 重放返回第一次的结果。 */
  async uploadFinish(uploadId: string): Promise<UploadFinishBody> {
    return this.request<UploadFinishBody>(
      'POST',
      '/api/mobile/v1/upload/finish',
      undefined,
      { uploadId },
    );
  }

  async uploadAbort(uploadId: string): Promise<UploadAbortBody> {
    return this.request<UploadAbortBody>(
      'POST',
      '/api/mobile/v1/upload/abort',
      undefined,
      { uploadId },
    );
  }

  async hostSettings(): Promise<HostSettingsBody> {
    return this.request<HostSettingsBody>('GET', '/api/mobile/v1/host-settings');
  }

  async hostSettingsMutate(
    ns: string,
    ops: HostSettingOp[],
    expectedRevision?: number,
  ): Promise<HostSettingsMutateBody> {
    return this.request<HostSettingsMutateBody>(
      'POST',
      '/api/mobile/v1/host-settings/mutate',
      undefined,
      {
        ns,
        ops,
        ...(typeof expectedRevision === 'number' && expectedRevision > 0
          ? { expectedRevision }
          : {}),
      },
    );
  }

  /** 宿主网页版一次性登录令牌（GET /host-web；token 是凭据，不缓存、不进日志）。 */
  async hostWeb(): Promise<HostWebBody> {
    return this.request<HostWebBody>('GET', '/api/mobile/v1/host-web');
  }

  /** 读取/写入/清除命名空间声明的密钥槽（POST /host-settings/secret）。 */
  async hostSecret(
    ns: string,
    ref: string,
    action: HostSecretAction,
    value?: string,
  ): Promise<HostSecretBody> {
    return this.request<HostSecretBody>(
      'POST',
      '/api/mobile/v1/host-settings/secret',
      undefined,
      {
        ns,
        ref,
        action,
        ...(action === 'set' ? { value } : {}),
      },
    );
  }

  describeHostSecret(ns: string, ref: string): Promise<HostSecretBody> {
    return this.hostSecret(ns, ref, 'describe');
  }

  setHostSecret(ns: string, ref: string, value: string): Promise<HostSecretBody> {
    return this.hostSecret(ns, ref, 'set', value);
  }

  clearHostSecret(ns: string, ref: string): Promise<HostSecretBody> {
    return this.hostSecret(ns, ref, 'unset');
  }

  /** 提交反馈（POST /feedback）；返回 threadKey 供本地保存与后续读取线程。 */
  async feedbackSubmit(input: FeedbackSubmitInput): Promise<FeedbackSubmitBody> {
    return this.request<FeedbackSubmitBody>(
      'POST',
      '/api/mobile/v1/feedback',
      undefined,
      input,
    );
  }

  /** 按 threadKey 读取反馈线程历史（GET /feedback/thread）。 */
  async feedbackThread(threadKey: string): Promise<FeedbackThreadBody> {
    return this.request<FeedbackThreadBody>(
      'GET',
      '/api/mobile/v1/feedback/thread',
      { threadKey },
    );
  }

  /** 宿主侧公告列表（GET /announcements；默认空列表，过期已过滤）。 */
  async announcements(): Promise<AnnouncementsBody> {
    return this.request<AnnouncementsBody>('GET', '/api/mobile/v1/announcements');
  }

  async llmProviders(): Promise<LlmProvidersBody> {
    return this.request<LlmProvidersBody>('GET', '/api/mobile/v1/llm/providers');
  }

  async llmModels(): Promise<LlmModelsBody> {
    return this.request<LlmModelsBody>('GET', '/api/mobile/v1/llm/models');
  }

  async deviceProfile(): Promise<DeviceProfileBody> {
    return this.request<DeviceProfileBody>('GET', '/api/mobile/v1/device-profile');
  }

  async deviceProfileRefresh(): Promise<DeviceProfileBody> {
    return this.request<DeviceProfileBody>(
      'POST',
      '/api/mobile/v1/device-profile/refresh',
      undefined,
      {},
    );
  }

  async deviceProfileStudy(
    options: { channelId?: string; model?: string } = {},
  ): Promise<DeviceProfileStudyBody> {
    return this.request<DeviceProfileStudyBody>(
      'POST',
      '/api/mobile/v1/device-profile/study',
      undefined,
      options,
    );
  }

  async learningSwitches(): Promise<LearningSwitchesBody> {
    return this.request<LearningSwitchesBody>(
      'GET',
      '/api/mobile/v1/learning-switches',
    );
  }

  async setLearningSwitches(patch: {
    passiveEnabled?: boolean;
    modelEnabled?: boolean;
  }): Promise<LearningSwitchesBody> {
    return this.request<LearningSwitchesBody>(
      'POST',
      '/api/mobile/v1/learning-switches',
      undefined,
      patch,
    );
  }

  /** 过程播报开关（GET /narration）；默认关，由宿主按电脑保存。 */
  async narration(): Promise<NarrationResponse> {
    return this.request<NarrationResponse>(
      'GET',
      '/api/mobile/v1/narration',
    );
  }

  /** 切换过程播报开关（POST /narration，body { enabled }）。 */
  async setNarration(enabled: boolean): Promise<NarrationResponse> {
    return this.request<NarrationResponse>(
      'POST',
      '/api/mobile/v1/narration',
      undefined,
      { enabled },
    );
  }

  async channels(): Promise<ChannelsBody> {
    return this.request<ChannelsBody>('GET', '/api/mobile/v1/channels');
  }

  async channelDiscover(input: {
    id?: string;
    protocol: string;
    baseUrl: string;
  }): Promise<ChannelDiscoverBody> {
    return this.request<ChannelDiscoverBody>(
      'POST',
      '/api/mobile/v1/channels/discover',
      undefined,
      input,
    );
  }

  async channelSave(input: {
    id?: string;
    name: string;
    protocol: string;
    baseUrl: string;
    models: { id: string; name?: string }[];
  }): Promise<ChannelSaveBody> {
    return this.request<ChannelSaveBody>(
      'POST',
      '/api/mobile/v1/channels/save',
      undefined,
      input,
    );
  }

  async channelDelete(id: string): Promise<ChannelDeleteBody> {
    return this.request<ChannelDeleteBody>(
      'POST',
      '/api/mobile/v1/channels/delete',
      undefined,
      { id },
    );
  }

  async sessionStep(
    sessionId: string,
    params: {
      kind: 'tool' | 'think';
      callId?: string;
      index?: number;
      seq?: number;
      resultSeq?: number;
    },
  ): Promise<SessionStepBody> {
    return this.request<SessionStepBody>(
      'GET',
      '/api/mobile/v1/session/step',
      {
        sessionId,
        kind: params.kind,
        ...(params.callId !== undefined ? { callId: params.callId } : {}),
        ...(params.index !== undefined ? { index: params.index } : {}),
        ...(params.seq !== undefined ? { seq: params.seq } : {}),
        ...(params.resultSeq !== undefined
          ? { resultSeq: params.resultSeq }
          : {}),
      },
    );
  }

  async turnSteps(
    sessionId: string,
    params: { turn: number; cursor?: string; limit?: number },
  ): Promise<TurnStepsBody> {
    return this.request<TurnStepsBody>(
      'GET',
      '/api/mobile/v1/session/turn-steps',
      {
        sessionId,
        turn: params.turn,
        ...(params.cursor !== undefined ? { cursor: params.cursor } : {}),
        ...(params.limit !== undefined ? { limit: params.limit } : {}),
      },
    );
  }

  async status(): Promise<import('../types/api').StatusBody> {
    return this.request<import('../types/api').StatusBody>('GET', '/api/mobile/v1/status');
  }

  async actionCardAct(
    sessionId: string,
    callId: string,
    verb: string,
    payload?: Record<string, unknown>,
  ): Promise<ActionCardActBody> {
    return this.request<ActionCardActBody>(
      'POST',
      '/api/mobile/v1/action-card/act',
      undefined,
      {
        sessionId,
        callId,
        verb,
        ...(payload !== undefined ? { payload } : {}),
      },
    );
  }

  async modelMeta(
    query?: string,
    limit?: number,
  ): Promise<ModelMetaBody> {
    return this.request<ModelMetaBody>(
      'GET',
      '/api/mobile/v1/model-meta',
      {
        ...(query ? { q: query } : {}),
        ...(limit !== undefined ? { limit } : {}),
      },
    );
  }

  async modelMetaApply(input: ModelMetaApplyInput): Promise<ModelMetaApplyBody> {
    return this.request<ModelMetaApplyBody>(
      'POST',
      '/api/mobile/v1/model-meta/apply',
      undefined,
      input,
    );
  }

  async jobCancel(sessionId: string, jobId: string): Promise<JobCancelBody> {
    return this.request<JobCancelBody>(
      'POST',
      '/api/mobile/v1/jobs/cancel',
      undefined,
      { sessionId, jobId },
    );
  }

  /**
   * `/jobs/start` 在宿主恒 501（设计上不开放任意任务启动）。这里把 501 收敛成显式的
   * unsupported 返回，UI 不必把它当网络错误重试/报红。
   */
  async jobsStart(sessionId: string): Promise<JobsStartUnsupportedBody> {
    try {
      await this.request<unknown>(
        'POST',
        '/api/mobile/v1/jobs/start',
        undefined,
        { sessionId },
      );
    } catch (error) {
      if (
        error instanceof ApiError &&
        (error.code === 'jobs-start-unsupported' || error.status === 501)
      ) {
        return {
          ok: false,
          supported: false,
          error: { code: 'jobs-start-unsupported', message: error.message },
        };
      }
      throw error;
    }
    return {
      ok: false,
      supported: false,
      error: {
        code: 'jobs-start-unsupported',
        message: '宿主不支持启动后台任务，只能查看与取消',
      },
    };
  }

  /**
   * 取会话交付文件的字节（协议 v2 分块信封在客户端解密）。
   * 路径放行面由宿主判：工作区文件 ∪ 本会话 present 声明；越权 403，缺失 404。
   */
  async sessionFile(
    sessionId: string,
    filePath: string,
    options: { offset?: number; length?: number } = {},
  ): Promise<SessionFileBytesBody> {
    return this.requestBytes(
      'POST',
      '/api/mobile/v1/session/file',
      undefined,
      {
        sessionId,
        path: filePath,
        ...(options.offset !== undefined ? { offset: options.offset } : {}),
        ...(options.length !== undefined ? { length: options.length } : {}),
      },
    );
  }

  /**
   * 把勾选的交付文件现打成 zip 字节流（协议 v2 分块信封在客户端解密）。
   * `folders` 可把路径映射成包内目录名（如按轮次分目录）；空 paths 由宿主回 400。
   */
  async sessionArchive(
    sessionId: string,
    paths: string[],
    folders?: Record<string, string>,
  ): Promise<SessionFileBytesBody> {
    return this.requestBytes(
      'POST',
      '/api/mobile/v1/session/archive',
      undefined,
      {
        sessionId,
        paths,
        ...(folders && Object.keys(folders).length > 0 ? { folders } : {}),
      },
    );
  }

  /**
   * 导出会话日志 zip（GET /session-log）。协议 v2 下响应同样是加密分块 zip，
   * requestBytes 已逐块解密；includeDescendants 缺省 true（整棵会话树）。
   */
  async sessionLog(
    sessionId: string,
    includeDescendants: boolean = true,
  ): Promise<SessionFileBytesBody> {
    return this.requestBytes('GET', '/api/mobile/v1/session-log', {
      sessionId,
      includeDescendants: includeDescendants ? 'true' : 'false',
    });
  }

  async relayConfig(): Promise<RelayConfigBody> {
    return relayConfigRequest(this);
  }

  async relayDiagnostics(): Promise<RelayDiagnosticsBody> {
    return relayDiagnosticsRequest(this);
  }

  async relayCheckPort(port: number): Promise<RelayPortCheckBody> {
    return relayCheckPortRequest(this, port);
  }

  async relayReconnect(): Promise<RelayActionBody> {
    return relayReconnectRequest(this);
  }

  async relayRestartSidecar(): Promise<RelayActionBody> {
    return relayRestartSidecarRequest(this);
  }

  async relayProbe(urls: string[]): Promise<RelayProbeBody> {
    return relayProbeRequest(this, urls);
  }
}

/** 解析一条 `/jobs/follow` SSE data 帧；不是对象或没有 type 时返回 null。 */
export function parseJobsFollowFrame(data: string): JobFollowFrame | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const type = (parsed as { type?: unknown }).type;
  if (typeof type !== 'string' || !type) {
    return null;
  }
  return parsed as JobFollowFrame;
}

export function sessionRowTitle(row: SessionRow): string {
  return (row.title || '未命名会话').trim();
}
