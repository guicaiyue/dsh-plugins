// Host setting namespaces/fields, LLM provider/model and model meta types.

export interface HostSettingSecret {
  path: string;
  set: boolean;
}

export interface HostSettingNamespace {
  ns: string;
  value?: unknown;
  applies?: 'live' | 'restart' | string;
  revision?: number;
  secrets?: HostSettingSecret[];
  base?: unknown;
  user?: unknown;
  fields?: HostSettingField[];
  credentialRef?: string;
  [key: string]: unknown;
}

export interface HostSettingField {
  key: string;
  type: 'boolean' | 'string' | 'number' | 'enum' | 'map' | string;
  min?: number;
  max?: number;
  step?: number;
  options?: unknown[];
  required?: boolean;
  fields?: HostSettingField[];
  [key: string]: unknown;
}

export type HostSettingOp =
  | { op: 'set'; path: string[]; value: unknown }
  | { op: 'unset'; path: string[] };

export interface HostSettingsMutateBody {
  ok: true;
  namespace: HostSettingNamespace;
}

export interface HostSettingsBody {
  ok: true;
  writable?: boolean;
  hasDocument?: boolean;
  namespaces: HostSettingNamespace[];
  webProviders?: {
    search?: { id: string; title?: string; description?: string }[];
    fetch?: { id: string; title?: string; description?: string }[];
  };
}

export interface LlmProvider {
  provider: string;
  displayName?: string;
  active?: boolean;
  [key: string]: unknown;
}

export interface LlmProvidersBody {
  ok: true;
  providers: LlmProvider[];
  revision?: string;
}

export interface LlmModel {
  id: string;
  name?: string;
  reasoningEfforts?: { id: string; name?: string; description?: string }[];
  [key: string]: unknown;
}

export interface LlmModelGroup {
  provider: string;
  displayName?: string;
  models: LlmModel[];
}

export interface LlmModelsBody {
  ok: true;
  groups: LlmModelGroup[];
  revision?: string;
}

export interface ModelMetaItem {
  id: string;
  name?: string;
  contextWindow?: number;
  maxTokens?: number;
  vision?: boolean;
  reasoning?: string[];
  reasoningWires?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface ModelMetaBody {
  ok: true;
  revision: string;
  total?: number;
  items: ModelMetaItem[] | Record<string, unknown>;
  overrides?: Record<string, Record<string, unknown>>;
}

export interface ModelMetaApplyInput {
  provider: string;
  model: string;
  contextWindow?: number;
  maxTokens?: number;
  vision?: boolean;
  reasoning?: string[];
}

export interface ModelMetaApplyBody {
  ok: true;
  provider: string;
  model: string;
  capability: {
    contextWindow?: number;
    maxTokens?: number;
    vision?: boolean;
    reasoning?: string[];
    [key: string]: unknown;
  };
}


export type HostSecretAction = 'describe' | 'set' | 'unset';

export interface HostSecretRequest {
  ns: string;
  ref: string;
  action: HostSecretAction;
  /** action === 'set' 时必填；describe/unset 不带。 */
  value?: string;
}

/** 安全视图：不回显 value / masked，只报是否已配置、来源与可写性。 */
export interface HostSecretBody {
  ok: true;
  ns: string;
  ref: string;
  configured: boolean;
  source?: 'file' | 'env' | 'project-env' | 'user-env' | string;
  writable: boolean;
}

/** GET /api/mobile/v1/host-web：宿主网页版一次性登录令牌。 */
export interface HostWebBody {
  ok: true;
  available: boolean;
  port?: number;
  token?: string;
  reason?: 'no-port' | 'no-launch-token' | string;
}

/** /api/mobile/v1/preview 升级连接的查询参数（由 client.previewConnection 构造 URL）。 */
export interface PreviewConnectionParams {
  port: number;
  host?: string;
  scheme?: 'http' | 'https';
  mode?: 'webapp';
}
