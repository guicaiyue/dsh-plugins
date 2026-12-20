/**
 * 宿主设置密钥槽的纯逻辑：
 * - 从 settings.describe 返回的命名空间收集已声明的凭据引用（单 `credentialRef` 与
 *   多 `credentialRefs: [{ field, ref }]`）；
 * - 来源（file / env / project-env / user-env）与可写性判定：环境来源不可覆盖；
 * - 错误码到文案 key 的映射（绝不把输入密钥放进任何提示里）。
 */

import type { TranslationKey, TranslationParams } from '../../i18n';
import type {
  HostSecretBody,
  HostSettingNamespace,
} from '../../types/api';

export interface HostSecretRef {
  ref: string;
  /** 多 ref 时对应的设置字段名（如 searchApiKeyEnv / fetchApiKeyEnv）。 */
  field?: string;
}

export function hostSecretRefs(
  namespace: HostSettingNamespace | null | undefined,
): HostSecretRef[] {
  const out: HostSecretRef[] = [];
  if (!namespace) {
    return out;
  }
  const add = (raw: unknown, field?: string) => {
    if (typeof raw !== 'string') {
      return;
    }
    const ref = raw.trim();
    if (!ref || out.some(item => item.ref === ref)) {
      return;
    }
    out.push(field ? { ref, field } : { ref });
  };
  add(namespace.credentialRef);
  const refs = (namespace as { credentialRefs?: unknown }).credentialRefs;
  if (Array.isArray(refs)) {
    for (const entry of refs) {
      if (typeof entry === 'string') {
        add(entry);
      } else if (entry && typeof entry === 'object') {
        const record = entry as Record<string, unknown>;
        add(
          record.ref,
          typeof record.field === 'string' && record.field
            ? record.field
            : undefined,
        );
      }
    }
  }
  return out;
}

const ENV_SOURCES = ['env', 'project-env', 'user-env'] as const;

export function isEnvSecretSource(
  source: string | null | undefined,
): boolean {
  return (
    typeof source === 'string' &&
    (ENV_SOURCES as readonly string[]).includes(source)
  );
}

/** 该凭据槽当前是否允许在手机上写入/清除（环境来源与只读凭据都不可写）。 */
export function isSecretEditable(
  secret: HostSecretBody | null | undefined,
): boolean {
  if (!secret || secret.writable !== true) {
    return false;
  }
  return !isEnvSecretSource(secret.source);
}

export function secretConfiguredLabelKey(
  configured: boolean,
): TranslationKey {
  return configured
    ? 'hostSettings.secret.status.configured'
    : 'hostSettings.secret.status.unconfigured';
}

export function secretSourceInfo(
  source: string | null | undefined,
): { key: TranslationKey; params?: TranslationParams } | null {
  if (!source) {
    return null;
  }
  if (source === 'file') {
    return { key: 'hostSettings.secret.source.file' };
  }
  if (isEnvSecretSource(source)) {
    return { key: 'hostSettings.secret.source.env', params: { source } };
  }
  return { key: 'hostSettings.secret.source.other', params: { source } };
}

/** 本地校验：只判断非空，不改写用户输入；返回错误 key 或 null。 */
export function validateSecretDraft(value: string): TranslationKey | null {
  return typeof value === 'string' && value.trim() !== ''
    ? null
    : 'hostSettings.secret.error.empty';
}

function errorField(error: unknown, key: string): unknown {
  if (!error || typeof error !== 'object') {
    return undefined;
  }
  const body = (error as { body?: unknown }).body;
  if (body && typeof body === 'object') {
    const inner = (body as { error?: unknown }).error;
    if (inner && typeof inner === 'object' && key in inner) {
      return (inner as Record<string, unknown>)[key];
    }
    if (key in body) {
      return (body as Record<string, unknown>)[key];
    }
  }
  return (error as Record<string, unknown>)[key];
}

export interface HostSecretErrorInfo {
  key: TranslationKey;
  params?: TranslationParams;
}

/** 错误码 → 本地化文案；不拼接服务端 message，避免任何形式的密钥回显。 */
export function hostSecretErrorInfo(error: unknown): HostSecretErrorInfo {
  const code = errorField(error, 'code');
  const status = errorField(error, 'status');
  if (code === 'credential-source-env') {
    const source = errorField(error, 'source');
    return {
      key: 'hostSettings.secret.error.sourceEnv',
      params:
        typeof source === 'string' && source ? { source } : undefined,
    };
  }
  if (code === 'credential-not-writable') {
    return { key: 'hostSettings.secret.error.notWritable' };
  }
  if (code === 'credentials-unavailable') {
    return { key: 'hostSettings.secret.error.unavailable' };
  }
  if (code === 'secret-ref-not-declared') {
    return { key: 'hostSettings.secret.error.notDeclared' };
  }
  if (code === 'namespace-not-found') {
    return { key: 'hostSettings.secret.error.namespaceNotFound' };
  }
  if (code === 'bad-request') {
    return { key: 'hostSettings.secret.error.badRequest' };
  }
  if (code === 'network' || status === 0) {
    return { key: 'hostSettings.secret.error.network' };
  }
  return { key: 'hostSettings.secret.error.failed' };
}
