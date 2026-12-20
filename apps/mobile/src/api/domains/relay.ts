/**
 * Relay 领域 API：只依赖最小请求能力，不直接依赖 MobileClient / AppContext / storage。
 */

import type {
  RelayActionBody,
  RelayConfigBody,
  RelayDiagnosticsBody,
  RelayPortCheckBody,
  RelayProbeBody,
} from '../../types/api';

/** 领域方法所需的最小传输能力，与 MobileClient.request 的签名保持一致。 */
export interface RelayRequester {
  request<T>(
    method: string,
    path: string,
    query?: Record<string, string | number | boolean | undefined | null>,
    body?: unknown,
  ): Promise<T>;
}

export async function relayConfig(
  requester: RelayRequester,
): Promise<RelayConfigBody> {
  return requester.request<RelayConfigBody>(
    'GET',
    '/api/mobile/v1/relay/config',
  );
}

export async function relayDiagnostics(
  requester: RelayRequester,
): Promise<RelayDiagnosticsBody> {
  return requester.request<RelayDiagnosticsBody>(
    'GET',
    '/api/mobile/v1/relay/diagnostics',
  );
}

export async function relayCheckPort(
  requester: RelayRequester,
  port: number,
): Promise<RelayPortCheckBody> {
  return requester.request<RelayPortCheckBody>(
    'POST',
    '/api/mobile/v1/relay/check-port',
    undefined,
    { port },
  );
}

export async function relayReconnect(
  requester: RelayRequester,
): Promise<RelayActionBody> {
  return requester.request<RelayActionBody>(
    'POST',
    '/api/mobile/v1/relay/reconnect',
    undefined,
    {},
  );
}

export async function relayRestartSidecar(
  requester: RelayRequester,
): Promise<RelayActionBody> {
  return requester.request<RelayActionBody>(
    'POST',
    '/api/mobile/v1/relay/restart-sidecar',
    undefined,
    {},
  );
}

export async function relayProbe(
  requester: RelayRequester,
  urls: string[],
): Promise<RelayProbeBody> {
  return requester.request<RelayProbeBody>(
    'POST',
    '/api/mobile/v1/relay/probe',
    undefined,
    { urls },
  );
}
