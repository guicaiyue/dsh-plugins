/**
 * 会话存储：Tailscale 连接记录只放系统 Keychain。
 *
 * Keychain 不可用时不再把会话记录明文写进 AsyncStorage：本次运行只在内存里保留
 * 会话（由调用方持有），重启后需要重新连接。旧版本遗留在 AsyncStorage 的明文
 * 记录会在 Keychain 可用时迁移成功后删除；迁移不成功就清除，避免长期明文落盘。
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Keychain from 'react-native-keychain';

import type { MobileSession } from '../types/session';

const SERVICE = 'com.dsh.mobile.sessions';
const USERNAME = 'sessions';
const FALLBACK_KEY = '@dsh/mobile/sessions/v1';
// 单设备可访问：只在设备解锁时可用，且不随备份迁移到其他设备。
const ACCESSIBLE_DEVICE_ONLY =
  Keychain.ACCESSIBLE?.WHEN_UNLOCKED_THIS_DEVICE_ONLY;
const KEYCHAIN_OPTIONS = {
  service: SERVICE,
  ...(ACCESSIBLE_DEVICE_ONLY ? { accessible: ACCESSIBLE_DEVICE_ONLY } : {}),
};

let warnedKeychainUnavailable = false;

function warnKeychainUnavailable(): void {
  if (warnedKeychainUnavailable) {
    return;
  }
  warnedKeychainUnavailable = true;
  console.warn(
    '[sessionStore] Keychain 不可用：本次运行不会把会话记录写入本机存储，重启后需要重新连接。',
  );
}

export interface SessionStoreState {
  activeInstanceId: string | null;
  sessions: MobileSession[];
}

const EMPTY: SessionStoreState = { activeInstanceId: null, sessions: [] };

function normalize(value: unknown): SessionStoreState {
  if (!value || typeof value !== 'object') {
    return EMPTY;
  }
  const data = value as Record<string, unknown>;
  const sessions = Array.isArray(data.sessions)
    ? (data.sessions as MobileSession[]).filter(
        item =>
        item &&
          typeof item === 'object' &&
          item.authMode === 'tailscale' &&
          typeof item.instanceId === 'string' &&
          typeof item.baseUrl === 'string' &&
          item.baseUrl.length > 0,
      )
    : [];
  const active =
    typeof data.activeInstanceId === 'string' &&
    sessions.some(item => item.instanceId === data.activeInstanceId)
      ? data.activeInstanceId
      : sessions[0]?.instanceId ?? null;
  return { activeInstanceId: active, sessions };
}

export async function loadSessionStore(): Promise<SessionStoreState> {
  try {
    const credentials = await Keychain.getGenericPassword({ service: SERVICE });
    if (credentials && credentials.password) {
      const state = normalize(JSON.parse(credentials.password));
      // Keychain 可用：顺手清掉旧版本可能残留的明文兜底。
      await AsyncStorage.removeItem(FALLBACK_KEY).catch(() => undefined);
      return state;
    }
  } catch {
    // Keychain 不可用或记录损坏：尝试迁移/清理旧版明文兜底。
  }
  return migrateLegacyFallback();
}

async function migrateLegacyFallback(): Promise<SessionStoreState> {
  let raw: string | null;
  try {
    raw = await AsyncStorage.getItem(FALLBACK_KEY);
  } catch {
    return EMPTY;
  }
  if (!raw) {
    return EMPTY;
  }
  let state: SessionStoreState = EMPTY;
  try {
    state = normalize(JSON.parse(raw));
  } catch {
    state = EMPTY;
  }
  if (state.sessions.length === 0) {
    // 没有可迁移的秘密（损坏/空记录）：移除旧明文。
    await AsyncStorage.removeItem(FALLBACK_KEY).catch(() => undefined);
    return EMPTY;
  }
  try {
    const saved = await Keychain.setGenericPassword(
      USERNAME,
      JSON.stringify(state),
      KEYCHAIN_OPTIONS,
    );
    if (saved === false) {
      throw new Error('Keychain rejected write');
    }
    await AsyncStorage.removeItem(FALLBACK_KEY).catch(() => undefined);
    return state;
  } catch {
    // 无法迁移：清除旧明文，返回空状态；绝不继续把秘密留在 AsyncStorage。
    warnKeychainUnavailable();
    await AsyncStorage.removeItem(FALLBACK_KEY).catch(() => undefined);
    return EMPTY;
  }
}

export async function saveSessionStore(state: SessionStoreState): Promise<void> {
  const json = JSON.stringify(state);
  try {
    const saved = await Keychain.setGenericPassword(
      USERNAME,
      json,
      KEYCHAIN_OPTIONS,
    );
    if (saved === false) {
      throw new Error('Keychain rejected write');
    }
    // 成功写入 Keychain 后清掉可能残留的明文兜底。
    await AsyncStorage.removeItem(FALLBACK_KEY).catch(() => undefined);
    return;
  } catch {
    // Keychain 不可用（例如无锁屏/模拟器异常）：不落盘明文，本次仅在内存中可用。
  }
  warnKeychainUnavailable();
  await AsyncStorage.removeItem(FALLBACK_KEY).catch(() => undefined);
}

export async function clearSessionStore(): Promise<void> {
  await Keychain.resetGenericPassword({ service: SERVICE }).catch(() => undefined);
  await AsyncStorage.removeItem(FALLBACK_KEY).catch(() => undefined);
}
