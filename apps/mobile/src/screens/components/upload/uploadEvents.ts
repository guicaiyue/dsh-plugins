/**
 * 上传/分享事件控制器（T5）：把 App 启动/前台分享接收、通知点击跳转逻辑
 * 抽成可注入依赖的控制器，App.tsx 只做最小接线。
 */

import type {
  NotificationClickPayload,
  SharedPayload,
  SystemNative,
} from '../../../native/types';
import { resolveUploadNotificationRoute } from './uploadBackground';
import { intakeSharedPayloads } from './shareIntake';
import type { SharedUploadEntry } from './shareQueue';

export type UploadEventRoute = 'Upload' | 'Inbox';

export interface UploadNavigationTarget {
  isReady(): boolean;
  currentRouteName(): string | undefined;
  hasRoute(route: UploadEventRoute): boolean;
  navigate(route: UploadEventRoute): void;
}

export interface UploadEventsNative {
  receivedShares: Pick<
    SystemNative['receivedShares'],
    'drain' | 'onShared'
  >;
  notifications: Pick<
    SystemNative['notifications'],
    'onNotificationClick' | 'getPendingClick' | 'clearPendingClick'
  >;
}

export interface UploadAppStateSource {
  addEventListener(
    type: 'change',
    listener: (state: string) => void,
  ): { remove(): void };
}

export interface CreateUploadEventControllerOptions {
  navigation: UploadNavigationTarget;
  native: UploadEventsNative;
  appState?: UploadAppStateSource | null;
  onSharedEntries?: (entries: SharedUploadEntry[]) => void;
}

export interface UploadEventController {
  start(): void;
  stop(): void;
  retryPending(): void;
  handleSharedPayloads(payloads: SharedPayload[]): SharedUploadEntry[];
  handleNotificationClick(click: NotificationClickPayload): void;
  handleAppStateChange(state: string): void;
  drain(): Promise<SharedUploadEntry[]>;
}

export function createUploadEventController(
  options: CreateUploadEventControllerOptions,
): UploadEventController {
  const { navigation, native, appState, onSharedEntries } = options;
  let pendingRoute: UploadEventRoute | null = null;
  let started = false;
  let alive = false;
  let unsubscribeShared: (() => void) | null = null;
  let unsubscribeClick: (() => void) | null = null;
  let appSub: { remove(): void } | null = null;

  const go = (route: UploadEventRoute): void => {
    try {
      if (!navigation.isReady()) {
        pendingRoute = route;
        return;
      }
      if (navigation.currentRouteName() === route) {
        pendingRoute = null;
        return;
      }
      if (!navigation.hasRoute(route)) {
        pendingRoute = route;
        return;
      }
      pendingRoute = null;
      navigation.navigate(route);
    } catch {
      pendingRoute = route;
    }
  };

  const handleSharedPayloads = (
    payloads: SharedPayload[],
  ): SharedUploadEntry[] => {
    const entries = intakeSharedPayloads(payloads);
    onSharedEntries?.(entries);
    if (entries.length > 0) {
      go('Upload');
    }
    return entries;
  };

  const handleNotificationClick = (click: NotificationClickPayload): void => {
    const route = resolveUploadNotificationRoute(click.data);
    if (route) {
      go(route);
    }
  };

  const drain = async (): Promise<SharedUploadEntry[]> => {
    try {
      const payloads = await native.receivedShares.drain();
      return handleSharedPayloads(payloads);
    } catch {
      return [];
    }
  };

  const handleAppStateChange = (state: string): void => {
    if (state === 'active') {
      void drain();
    }
  };

  const retryPending = (): void => {
    if (pendingRoute) {
      go(pendingRoute);
    }
  };

  const start = (): void => {
    if (started) {
      return;
    }
    started = true;
    alive = true;
    unsubscribeShared = native.receivedShares.onShared(payloads => {
      handleSharedPayloads(payloads);
    });
    unsubscribeClick = native.notifications.onNotificationClick(click => {
      handleNotificationClick(click);
    });
    appSub = appState
      ? appState.addEventListener('change', handleAppStateChange)
      : null;
    void drain();
    void native.notifications
      .getPendingClick()
      .then(async click => {
        if (!alive || !click) {
          return;
        }
        const route = resolveUploadNotificationRoute(click.data);
        if (!route) {
          return;
        }
        try {
          await native.notifications.clearPendingClick();
        } catch {
          // 清理待处理点击失败不阻断跳转
        }
        if (alive) {
          go(route);
        }
      })
      .catch(() => {
        // 读取待处理点击失败忽略
      });
  };

  const stop = (): void => {
    alive = false;
    started = false;
    if (unsubscribeShared) {
      unsubscribeShared();
      unsubscribeShared = null;
    }
    if (unsubscribeClick) {
      unsubscribeClick();
      unsubscribeClick = null;
    }
    if (appSub) {
      appSub.remove();
      appSub = null;
    }
  };

  return {
    start,
    stop,
    retryPending,
    handleSharedPayloads,
    handleNotificationClick,
    handleAppStateChange,
    drain,
  };
}
