/**
 * 后台上传编排（T5）。
 *
 * - Android：上传期间启动 T3 `keepAlive` 前台服务（若用户已开启保活则不重复启动、
 *   结束后也不关闭用户自己的保活），并用 `notifications` 发送进行中/完成/失败通知；
 *   通知点击数据携带 `type/screen`，由 `resolveUploadNotificationRoute` 决定回到上传页或收件箱。
 * - iOS / 非 Android：明确降级，不调用 keepAlive/通知，界面提示不承诺后台上传。
 */

import { Platform } from 'react-native';

import { defaultTranslate, type TranslateFn } from '../../../i18n';
import { NOTIFICATION_CHANNEL_IDS, systemNative } from '../../../native/system';
import type { SystemNative } from '../../../native/types';

export const UPLOAD_PROGRESS_NOTIFICATION_ID = 4210;
export const UPLOAD_RESULT_NOTIFICATION_ID = 4211;
export const UPLOAD_PROGRESS_THROTTLE_MS = 750;

export interface UploadBackgroundStart {
  name: string;
  size: number;
}

export interface UploadBackgroundProgressUpdate {
  name: string;
  received: number;
  size: number;
}

export interface UploadBackgroundComplete {
  name: string;
  path: string;
  bytes: number;
}

export interface UploadBackgroundFailure {
  name: string;
  message: string;
}

export interface UploadBackground {
  /** 当前平台是否支持后台上传保活/通知（仅 Android）。 */
  readonly supported: boolean;
  start(file: UploadBackgroundStart): Promise<void>;
  progress(update: UploadBackgroundProgressUpdate): Promise<void>;
  complete(result: UploadBackgroundComplete): Promise<void>;
  fail(failure: UploadBackgroundFailure): Promise<void>;
  stop(): Promise<void>;
}

export interface CreateUploadBackgroundOptions {
  platform?: string;
  native?: Pick<SystemNative, 'notifications' | 'keepAlive'>;
  t?: TranslateFn;
  now?: () => number;
  throttleMs?: number;
  progressId?: number;
  resultId?: number;
}

function percentOf(received: number, size: number): number {
  if (!Number.isFinite(size) || size <= 0) {
    return 100;
  }
  const ratio = Number.isFinite(received) ? received / size : 0;
  return Math.max(0, Math.min(100, Math.floor(ratio * 100)));
}

export function createUploadBackground(
  options: CreateUploadBackgroundOptions = {},
): UploadBackground {
  const platform = options.platform ?? Platform.OS;
  const isAndroid = platform === 'android';
  const native = options.native ?? systemNative;
  const t = options.t ?? defaultTranslate;
  const now = options.now ?? (() => Date.now());
  const throttleMs = options.throttleMs ?? UPLOAD_PROGRESS_THROTTLE_MS;
  const progressId =
    options.progressId ?? UPLOAD_PROGRESS_NOTIFICATION_ID;
  const resultId = options.resultId ?? UPLOAD_RESULT_NOTIFICATION_ID;

  let ownKeepAlive = false;
  let started = false;
  let lastProgressAt = 0;

  const safe = async (run: () => Promise<unknown>): Promise<void> => {
    try {
      await run();
    } catch {
      // 通知/保活失败不阻断上传
    }
  };

  const showProgress = async (
    name: string,
    received: number,
    size: number,
  ): Promise<void> => {
    const percent = percentOf(received, size);
    await safe(() =>
      native.notifications.show({
        id: progressId,
        channelId: NOTIFICATION_CHANNEL_IDS.downloads,
        title: t('upload.notify.progressTitle', { name }),
        body: t('upload.notify.progressBody', {
          received: Math.max(0, Math.floor(received)),
          total: Math.max(0, Math.floor(size)),
          percent,
        }),
        ongoing: true,
        autoCancel: false,
        silent: true,
        data: {
          type: 'upload',
          screen: 'upload',
          name,
          percent,
        },
      }),
    );
  };

  const cancelProgress = async (): Promise<void> => {
    await safe(() => native.notifications.cancel(progressId));
  };

  const ensureKeepAlive = async (name: string): Promise<void> => {
    try {
      const running = await native.keepAlive.isRunning();
      if (running) {
        return;
      }
      const ok = await native.keepAlive.start({
        title: t('upload.background.serviceTitle'),
        body: t('upload.background.serviceBody', { name }),
      });
      ownKeepAlive = Boolean(ok);
    } catch {
      ownKeepAlive = false;
    }
  };

  const releaseKeepAlive = async (): Promise<void> => {
    if (!ownKeepAlive) {
      return;
    }
    ownKeepAlive = false;
    await safe(() => native.keepAlive.stop());
  };

  if (!isAndroid) {
    return {
      supported: false,
      async start() {},
      async progress() {},
      async complete() {},
      async fail() {},
      async stop() {},
    };
  }

  return {
    supported: true,
    async start(file) {
      started = true;
      lastProgressAt = now();
      try {
        const status = await native.notifications.getPermissionStatus();
        if (status === 'prompt') {
          await native.notifications.requestPermission();
        }
      } catch {
        // 权限查询失败时仍尝试发通知（原生侧会按权限拒绝）
      }
      await ensureKeepAlive(file.name);
      await showProgress(file.name, 0, file.size);
    },
    async progress(update) {
      if (!started) {
        return;
      }
      const stamp = now();
      const final = update.received >= update.size;
      if (!final && stamp - lastProgressAt < throttleMs) {
        return;
      }
      lastProgressAt = stamp;
      await showProgress(update.name, update.received, update.size);
    },
    async complete(result) {
      started = false;
      await cancelProgress();
      await releaseKeepAlive();
      await safe(() =>
        native.notifications.show({
          id: resultId,
          channelId: NOTIFICATION_CHANNEL_IDS.downloads,
          title: t('upload.notify.completeTitle'),
          body: t('upload.notify.completeBody', {
            name: result.name,
            path: result.path,
          }),
          autoCancel: true,
          data: {
            type: 'uploadComplete',
            screen: 'inbox',
            name: result.name,
            path: result.path,
          },
        }),
      );
    },
    async fail(failure) {
      started = false;
      await cancelProgress();
      await releaseKeepAlive();
      await safe(() =>
        native.notifications.show({
          id: resultId,
          channelId: NOTIFICATION_CHANNEL_IDS.downloads,
          title: t('upload.notify.failedTitle'),
          body: t('upload.notify.failedBody', {
            name: failure.name,
            message: failure.message,
          }),
          autoCancel: true,
          data: {
            type: 'uploadFailed',
            screen: 'upload',
            name: failure.name,
          },
        }),
      );
    },
    async stop() {
      started = false;
      await cancelProgress();
      await releaseKeepAlive();
    },
  };
}

export type UploadNotificationRoute = 'Upload' | 'Inbox';

/**
 * 解析上传相关通知点击的跳转目标；非上传通知返回 null（不抢其它通知的点击）。
 */
export function resolveUploadNotificationRoute(
  data?: Record<string, unknown> | null,
): UploadNotificationRoute | null {
  if (!data || typeof data !== 'object') {
    return null;
  }
  const type = typeof data.type === 'string' ? data.type : '';
  const screen = typeof data.screen === 'string' ? data.screen : '';
  if (type !== 'upload' && type !== 'uploadComplete' && type !== 'uploadFailed') {
    return null;
  }
  if (screen === 'inbox') {
    return 'Inbox';
  }
  if (screen === 'upload') {
    return 'Upload';
  }
  return type === 'uploadComplete' ? 'Inbox' : 'Upload';
}
