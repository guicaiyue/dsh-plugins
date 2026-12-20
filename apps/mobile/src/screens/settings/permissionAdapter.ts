/**
 * T8 权限适配器：把 T3 `systemNative.permissions` 接到 T2a 的 `PermissionService`。
 *
 * - `isReady` 只在原生桥真实存在时为 true；mock/Web/iOS 降级时由权限服务统一返回
 *   `unavailable/degraded`，不伪造授权结果；
 * - 存储权限策略仍由 `core/permissions` 按 Android API 级别判定；
 * - 打开系统设置：安装未知应用走 `ota.openUnknownSourcesSettings`，电池优化走
 *   `permissions.request('batteryOptimization')`，其余走系统应用设置页。
 */

import { Linking } from 'react-native';

import {
  type PermissionAdapter,
  type PermissionId,
  type PermissionStatus,
} from '../../core/permissions';
import { systemNative } from '../../native/system';
import type {
  SystemNative,
  SystemPermissionState,
  SystemPermissionType,
} from '../../native/types';

export function nativePermissionType(id: PermissionId): SystemPermissionType {
  switch (id) {
    case 'notifications':
      return 'notifications';
    case 'storage':
      return 'storage';
    case 'installUnknownApps':
      return 'installPackages';
    case 'batteryOptimization':
      return 'batteryOptimization';
  }
}

export function mapNativePermissionState(
  state: SystemPermissionState,
): PermissionStatus {
  switch (state) {
    case 'granted':
      return 'granted';
    case 'denied':
      return 'denied';
    case 'prompt':
      return 'denied';
    case 'unavailable':
    default:
      return 'unavailable';
  }
}

export function createNativePermissionAdapter(
  native: SystemNative = systemNative,
): PermissionAdapter {
  return {
    isReady: () => native.available === true,
    getStatus: async id =>
      mapNativePermissionState(
        await native.permissions.getState(nativePermissionType(id)),
      ),
    request: async id =>
      mapNativePermissionState(
        await native.permissions.request(nativePermissionType(id)),
      ),
    openSettings: async id => {
      try {
        if (id === 'installUnknownApps') {
          await native.ota.openUnknownSourcesSettings();
          return true;
        }
        if (id === 'batteryOptimization') {
          await native.permissions.request('batteryOptimization');
          return true;
        }
        await Linking.openSettings();
        return true;
      } catch {
        return false;
      }
    },
  };
}
