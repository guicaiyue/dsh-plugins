/**
 * 统一权限服务接口（通知 / 存储 / 安装未知应用 / 忽略电池优化）。
 *
 * 设计约定（T2a 基础层）：
 * - 本模块只负责策略判定与适配器编排，不直接调用任何原生 API；
 * - 原生桥由 T3 在 `src/native/system.ts` 提供后，由 T8/启动接线调用
 *   `setPermissionAdapter(adapter)` 注入；
 * - 桥未就绪（未注册 adapter / adapter.isReady() 为 false）时，所有需要原生能力的
 *   权限一律返回 `status: 'unavailable'`、`degraded: true`，绝不伪造 granted/denied；
 * - 存储权限按平台版本判定：Android API <= 28 需要请求，API >= 29 走 MediaStore
 *   无需请求（不使用旧 WRITE_EXTERNAL_STORAGE）；iOS 应用沙盒无需存储权限；
 * - 所有函数/服务可通过 `createPermissionService(adapter, platform)` 注入假实现做单测。
 */

import { Platform } from 'react-native';

export type PermissionId =
  | 'notifications'
  | 'storage'
  | 'installUnknownApps'
  | 'batteryOptimization';

export type PermissionStatus =
  | 'granted'
  | 'denied'
  | 'not-required'
  | 'unavailable'
  | 'unknown';

export interface PermissionPlatform {
  os: string;
  /** Android API level；其它平台可为 0。 */
  version: number;
}

export interface PermissionResult {
  id: PermissionId;
  status: PermissionStatus;
  /** 应用是否可以发起系统授权请求（例如通过系统弹窗）。 */
  canRequest: boolean;
  /** 是否因原生桥未就绪 / 适配器异常而处于降级状态。 */
  degraded: boolean;
  /** 机器可读原因：native-bridge-unavailable / unsupported-platform 等。 */
  reason?: string;
}

export interface PermissionAdapter {
  /** 原生桥是否可用；未就绪时服务不调用 getStatus/request。 */
  isReady(): boolean;
  getStatus(id: PermissionId): Promise<PermissionStatus>;
  request(id: PermissionId): Promise<PermissionStatus>;
  /** 打开对应系统设置页（可选）；返回是否成功打开。 */
  openSettings?(id: PermissionId): Promise<boolean>;
}

export interface PermissionService {
  platform: PermissionPlatform;
  getStatus(id: PermissionId): Promise<PermissionResult>;
  request(id: PermissionId): Promise<PermissionResult>;
  openSettings(id: PermissionId): Promise<boolean>;
  getAllStatuses(): Promise<PermissionResult[]>;
}

export const ALL_PERMISSIONS: readonly PermissionId[] = [
  'notifications',
  'storage',
  'installUnknownApps',
  'batteryOptimization',
];

export function normalizePlatform(
  os: string,
  version: number | string | undefined | null,
): PermissionPlatform {
  const parsed =
    typeof version === 'number' ? version : parseInt(String(version ?? ''), 10);
  return {
    os,
    version: Number.isFinite(parsed) ? parsed : 0,
  };
}

export function getCurrentPlatform(): PermissionPlatform {
  return normalizePlatform(Platform.OS, Platform.Version as number | string);
}

export interface StoragePermissionPolicy {
  /** 是否需要向系统申请存储权限。 */
  required: boolean;
  reason:
    | 'android-legacy-storage'
    | 'android-mediastore'
    | 'ios-sandbox'
    | 'unsupported-platform';
}

/**
 * 存储权限策略：
 * - Android API <= 28：需要申请（旧 WRITE_EXTERNAL_STORAGE）；
 * - Android API >= 29：MediaStore 写入无需申请；
 * - iOS：应用沙盒/文件选择器无需存储权限；
 * - 其它平台：不支持。
 */
export function storagePermissionPolicy(
  platform: PermissionPlatform,
): StoragePermissionPolicy {
  if (platform.os === 'android') {
    return platform.version > 0 && platform.version <= 28
      ? { required: true, reason: 'android-legacy-storage' }
      : { required: false, reason: 'android-mediastore' };
  }
  if (platform.os === 'ios') {
    return { required: false, reason: 'ios-sandbox' };
  }
  return { required: false, reason: 'unsupported-platform' };
}

const ANDROID_ONLY: readonly PermissionId[] = [
  'installUnknownApps',
  'batteryOptimization',
];

function unsupported(platform: PermissionPlatform, id: PermissionId): boolean {
  return platform.os !== 'android' && ANDROID_ONLY.includes(id);
}

function degradedUnavailable(
  id: PermissionId,
  reason: string,
): PermissionResult {
  return {
    id,
    status: 'unavailable',
    canRequest: false,
    degraded: true,
    reason,
  };
}

function toResult(
  id: PermissionId,
  status: PermissionStatus,
): PermissionResult {
  const settled = status === 'granted' || status === 'not-required';
  return {
    id,
    status,
    canRequest: !settled,
    degraded: false,
  };
}

export function createPermissionService(
  adapter: PermissionAdapter | null,
  platform: PermissionPlatform = getCurrentPlatform(),
): PermissionService {
  const storagePolicy = storagePermissionPolicy(platform);

  const getStatus = async (id: PermissionId): Promise<PermissionResult> => {
    if (id === 'storage') {
      if (!storagePolicy.required) {
        return {
          id,
          status:
            storagePolicy.reason === 'unsupported-platform'
              ? 'unavailable'
              : 'not-required',
          canRequest: false,
          degraded: false,
          reason: storagePolicy.reason,
        };
      }
      if (!adapter || !adapter.isReady()) {
        // Android API <= 28 确实需要授权，但原生桥未就绪：明确降级，不伪造结果。
        return degradedUnavailable(id, 'native-bridge-unavailable');
      }
      try {
        return toResult(id, await adapter.getStatus(id));
      } catch {
        return degradedUnavailable(id, 'adapter-error');
      }
    }

    if (unsupported(platform, id)) {
      return {
        id,
        status: 'unavailable',
        canRequest: false,
        degraded: false,
        reason: 'unsupported-platform',
      };
    }

    if (!adapter || !adapter.isReady()) {
      return degradedUnavailable(id, 'native-bridge-unavailable');
    }
    try {
      return toResult(id, await adapter.getStatus(id));
    } catch {
      return degradedUnavailable(id, 'adapter-error');
    }
  };

  const request = async (id: PermissionId): Promise<PermissionResult> => {
    if (id === 'storage') {
      if (!storagePolicy.required) {
        return getStatus(id);
      }
      if (!adapter || !adapter.isReady()) {
        return degradedUnavailable(id, 'native-bridge-unavailable');
      }
      try {
        return toResult(id, await adapter.request(id));
      } catch {
        return degradedUnavailable(id, 'adapter-error');
      }
    }

    if (unsupported(platform, id)) {
      return {
        id,
        status: 'unavailable',
        canRequest: false,
        degraded: false,
        reason: 'unsupported-platform',
      };
    }

    if (!adapter || !adapter.isReady()) {
      return degradedUnavailable(id, 'native-bridge-unavailable');
    }
    try {
      return toResult(id, await adapter.request(id));
    } catch {
      return degradedUnavailable(id, 'adapter-error');
    }
  };

  const openSettings = async (id: PermissionId): Promise<boolean> => {
    if (!adapter || !adapter.isReady() || !adapter.openSettings) {
      return false;
    }
    try {
      return await adapter.openSettings(id);
    } catch {
      return false;
    }
  };

  const getAllStatuses = async (): Promise<PermissionResult[]> => {
    return Promise.all(ALL_PERMISSIONS.map(id => getStatus(id)));
  };

  return {
    platform,
    getStatus,
    request,
    openSettings,
    getAllStatuses,
  };
}

let registeredAdapter: PermissionAdapter | null = null;

/**
 * 注册原生权限适配器（由 T3/T8 在原生桥就绪后调用）。
 * 传 null 可恢复未就绪 / 降级状态（用于测试或断开原生模块）。
 */
export function setPermissionAdapter(adapter: PermissionAdapter | null): void {
  registeredAdapter = adapter;
}

export function getPermissionAdapter(): PermissionAdapter | null {
  return registeredAdapter;
}

/** 获取基于当前平台与已注册适配器的权限服务。 */
export function getPermissionService(
  platform: PermissionPlatform = getCurrentPlatform(),
): PermissionService {
  return createPermissionService(registeredAdapter, platform);
}
