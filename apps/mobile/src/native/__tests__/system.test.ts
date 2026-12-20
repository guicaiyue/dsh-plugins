import { createSystemNative } from '../system';
import type {
  DownloadProgressEvent,
  NativeEventModule,
  OtaProgressEvent,
} from '../types';

describe('createSystemNative（无原生模块降级）', () => {
  it('notifications 提供 mock 权限与发送/取消流程', async () => {
    const native = createSystemNative({ nativeModule: null, platform: 'android' });
    expect(native.available).toBe(false);

    await expect(native.notifications.getPermissionStatus()).resolves.toBe('prompt');
    await expect(native.notifications.requestPermission()).resolves.toBe('granted');
    await expect(native.notifications.getPermissionStatus()).resolves.toBe('granted');
    await expect(
      native.notifications.show({ title: '标题', body: '正文', data: { type: 'chat' } }),
    ).resolves.toBe(1);
    await expect(native.notifications.show({ id: 9, title: '第二条' })).resolves.toBe(9);
    await expect(native.notifications.cancel(1)).resolves.toBeUndefined();
    await expect(native.notifications.cancelAll()).resolves.toBeUndefined();
    await expect(native.notifications.getPendingClick()).resolves.toBeNull();
    await expect(native.notifications.clearPendingClick()).resolves.toBeUndefined();

    const unsubscribe = native.notifications.onNotificationClick(() => {});
    expect(typeof unsubscribe).toBe('function');
    unsubscribe();
  });

  it('share / receivedShares 在 mock 中降级可用', async () => {
    const native = createSystemNative({ nativeModule: null, platform: 'android' });
    expect(native.share.isAvailable).toBe(false);
    await expect(native.share.shareFile({ path: '/cache/a.png' })).resolves.toBeUndefined();
    await expect(native.share.shareFiles({ uris: ['/cache/a.png'] })).resolves.toBeUndefined();
    await expect(native.share.shareText({ text: 'hello' })).resolves.toBeUndefined();
    await expect(native.share.getShareableUri('/cache/a.png')).resolves.toBe(
      'file:///cache/a.png',
    );

    await expect(native.receivedShares.drain()).resolves.toEqual([]);
    await expect(native.receivedShares.peek()).resolves.toEqual([]);
    await expect(native.receivedShares.clear()).resolves.toBeUndefined();
    const unsubscribe = native.receivedShares.onShared(() => {});
    expect(typeof unsubscribe).toBe('function');
    unsubscribe();
  });

  it('downloader 发送进度事件并返回 mock 结果', async () => {
    const native = createSystemNative({ nativeModule: null, platform: 'android' });
    const events: DownloadProgressEvent[] = [];
    const unsubscribe = native.downloader.onProgress(event => events.push(event));

    const result = await native.downloader.downloadUrl({
      url: 'https://example.test/a.bin',
      fileName: 'a.bin',
    });
    expect(result.fileName).toBe('a.bin');
    expect(result.uri).toBe('file:///mock/Download/a.bin');
    expect(events.map(event => event.phase)).toEqual(['start', 'progress', 'completed']);
    expect(events[0].id).toBe(result.id);
    await expect(native.downloader.cancel(result.id)).resolves.toBe(false);

    unsubscribe();
    await native.downloader.downloadUrl({ url: 'https://example.test/b.bin' });
    expect(events).toHaveLength(3);
  });

  it('keepAlive / widget / permissions 在 mock 中可切换', async () => {
    const native = createSystemNative({ nativeModule: null, platform: 'android' });
    await expect(native.keepAlive.isRunning()).resolves.toBe(false);
    await expect(native.keepAlive.start({ title: '保活' })).resolves.toBe(true);
    await expect(native.keepAlive.isRunning()).resolves.toBe(true);
    await expect(native.keepAlive.stop()).resolves.toBeUndefined();
    await expect(native.keepAlive.isRunning()).resolves.toBe(false);

    expect(native.widget.isSupported).toBe(false);
    await expect(native.widget.update({ host: '100.64.0.1', offline: false })).resolves.toBe(true);
    await expect(native.widget.getData()).resolves.toMatchObject({ host: '100.64.0.1' });
    await expect(native.widget.refresh()).resolves.toBeUndefined();

    await expect(native.permissions.getState('notifications')).resolves.toBe('prompt');
    await expect(native.permissions.request('notifications')).resolves.toBe('granted');
    await expect(native.permissions.getState('batteryOptimization')).resolves.toBe('denied');
    await expect(native.permissions.request('batteryOptimization')).resolves.toBe('granted');
  });

  it('OTA 在无原生环境明确返回降级状态与 E_UNSUPPORTED', async () => {
    const native = createSystemNative({ nativeModule: null, platform: 'android' });
    await expect(native.ota.getInstallerStatus()).resolves.toMatchObject({
      canInstall: false,
      unknownSourcesAllowed: false,
    });
    await expect(native.ota.openUnknownSourcesSettings()).resolves.toBeUndefined();
    await expect(native.ota.downloadApk({ url: 'https://example.test/app.apk' })).rejects.toMatchObject(
      { code: 'E_UNSUPPORTED' },
    );
    await expect(native.ota.verifyApk({ path: '/tmp/app.apk' })).rejects.toMatchObject({
      code: 'E_UNSUPPORTED',
    });
    await expect(native.ota.installApk({ path: '/tmp/app.apk' })).rejects.toMatchObject({
      code: 'E_UNSUPPORTED',
    });
    await expect(native.ota.cancelDownload('task')).resolves.toBe(false);

    const events: OtaProgressEvent[] = [];
    const unsubscribe = native.ota.onProgress(event => events.push(event));
    expect(typeof unsubscribe).toBe('function');
    unsubscribe();
  });
});

describe('createSystemNative（原生模块适配与结果规范化）', () => {
  function createFakeNativeModule() {
    const calls: Array<{ method: string; args: unknown[] }> = [];
    const record = (method: string, result?: unknown) => async (...args: unknown[]) => {
      calls.push({ method, args });
      return result;
    };
    const fake = {
      addListener: () => undefined,
      removeListeners: () => undefined,
      createChannel: record('createChannel', true),
      getNotificationPermissionStatus: record('getNotificationPermissionStatus', 'granted'),
      requestNotificationPermission: record('requestNotificationPermission', 'denied'),
      showNotification: record('showNotification', 42),
      cancelNotification: record('cancelNotification', true),
      cancelAllNotifications: record('cancelAllNotifications', true),
      getPendingNotificationClick: record('getPendingNotificationClick', {
        id: 7,
        dataJson: '{"type":"chat","n":2}',
      }),
      clearPendingNotificationClick: record('clearPendingNotificationClick', true),
      shareFile: record('shareFile', true),
      shareFiles: record('shareFiles', true),
      shareText: record('shareText', true),
      getShareableUri: record('getShareableUri', 'content://com.dsh.mobile.fileprovider/cache/a.png'),
      getSharedContent: record('getSharedContent', [
        {
          id: 'p1',
          kind: 'mixed',
          text: 'hi',
          subject: null,
          mimeType: 'text/plain',
          receivedAt: 123,
          source: 'intent',
          files: [
            {
              uri: 'content://x/a.png',
              name: 'a.png',
              mimeType: 'image/png',
              size: 12,
              localPath: '/cache/a.png',
            },
            {
              uri: 'content://y/b.bin',
              name: 'b.bin',
              mimeType: 'application/octet-stream',
              size: null,
              localPath: null,
            },
          ],
        },
      ]),
      peekSharedContent: record('peekSharedContent', []),
      clearSharedContent: record('clearSharedContent', true),
      saveUriToDownloads: record('saveUriToDownloads', {
        id: 'd1',
        uri: 'content://downloads/1',
        path: null,
        fileName: 'f.bin',
        mimeType: 'application/octet-stream',
        bytes: 5,
      }),
      downloadUrl: record('downloadUrl', {
        id: 'd2',
        uri: 'content://downloads/2',
        path: '/sdcard/Download/g.bin',
        fileName: 'g.bin',
        mimeType: 'application/octet-stream',
        bytes: 8,
      }),
      cancelDownload: record('cancelDownload', true),
      startKeepAlive: record('startKeepAlive', true),
      stopKeepAlive: record('stopKeepAlive', true),
      isKeepAliveRunning: record('isKeepAliveRunning', true),
      updateWidget: record('updateWidget', true),
      getWidgetData: record('getWidgetData', {
        host: '100.64.0.1',
        session: 's1',
        status: '在线',
        offline: false,
        updatedAt: 55,
      }),
      refreshWidget: record('refreshWidget', true),
      getInstallerStatus: record('getInstallerStatus', {
        canInstall: true,
        unknownSourcesAllowed: true,
        packageName: 'com.dsh.mobile',
        versionCode: 10,
        versionName: '1.0',
      }),
      openUnknownSourcesSettings: record('openUnknownSourcesSettings', true),
      downloadApk: record('downloadApk', {
        taskId: 't1',
        path: '/ota/app.apk',
        fileName: 'app.apk',
        size: 100,
        sha256: 'a'.repeat(64),
        verified: true,
      }),
      cancelApkDownload: record('cancelApkDownload', true),
      verifyApk: record('verifyApk', {
        path: '/ota/app.apk',
        sha256: 'a'.repeat(64),
        size: 100,
        packageName: 'com.dsh.mobile',
        versionCode: 11,
        versionName: '1.1',
        signerSha256: ['b'.repeat(64)],
        hashMatches: true,
        certificateMatches: false,
      }),
      installApk: record('installApk', { started: true, packageName: 'com.dsh.mobile' }),
      getPermissionState: record('getPermissionState', 'prompt'),
      requestPermission: record('requestPermission', 'denied'),
    };
    return { fake: fake as unknown as NativeEventModule, calls, raw: fake };
  }

  it('通知与文件分享映射到原生方法并规范化结果', async () => {
    const { fake, calls, raw } = createFakeNativeModule();
    const native = createSystemNative({ nativeModule: fake, platform: 'android' });
    expect(native.available).toBe(true);
    expect(native.share.isAvailable).toBe(true);

    await native.notifications.createChannel({ id: 'dsh_default', name: '通用' });
    await expect(native.notifications.getPermissionStatus()).resolves.toBe('granted');
    await expect(native.notifications.requestPermission()).resolves.toBe('denied');
    await expect(native.notifications.show({ title: 't' })).resolves.toBe(42);
    await native.notifications.cancel(42);
    await native.notifications.cancelAll();
    await expect(native.notifications.getPendingClick()).resolves.toEqual({
      id: 7,
      data: { type: 'chat', n: 2 },
    });
    await native.notifications.clearPendingClick();

    expect(calls.map(call => call.method)).toEqual([
      'createChannel',
      'getNotificationPermissionStatus',
      'requestNotificationPermission',
      'showNotification',
      'cancelNotification',
      'cancelAllNotifications',
      'getPendingNotificationClick',
      'clearPendingNotificationClick',
    ]);

    await native.share.shareFile({ path: '/cache/a.png', mimeType: 'image/png', title: '分享' });
    await expect(native.share.getShareableUri('/cache/a.png')).resolves.toBe(
      'content://com.dsh.mobile.fileprovider/cache/a.png',
    );
    expect(raw.shareFile).toBeDefined();
  });

  it('接收分享、下载器、保活、小组件、OTA、权限结果规范化', async () => {
    const { fake, calls } = createFakeNativeModule();
    const native = createSystemNative({ nativeModule: fake, platform: 'android' });

    const payloads = await native.receivedShares.drain();
    expect(payloads).toHaveLength(1);
    expect(payloads[0]).toMatchObject({
      id: 'p1',
      kind: 'mixed',
      text: 'hi',
      receivedAt: 123,
    });
    expect(payloads[0].subject).toBeUndefined();
    expect(payloads[0].files[0]).toEqual({
      uri: 'content://x/a.png',
      name: 'a.png',
      mimeType: 'image/png',
      size: 12,
      localPath: '/cache/a.png',
    });
    expect(payloads[0].files[1].size).toBeUndefined();
    expect(payloads[0].files[1].localPath).toBeNull();

    const saved = await native.downloader.saveUriToDownloads({ uri: 'content://x/a.png' });
    expect(saved).toEqual({
      id: 'd1',
      uri: 'content://downloads/1',
      path: null,
      fileName: 'f.bin',
      mimeType: 'application/octet-stream',
      bytes: 5,
    });
    const downloaded = await native.downloader.downloadUrl({ url: 'https://x/g.bin' });
    expect(downloaded.path).toBe('/sdcard/Download/g.bin');
    await expect(native.downloader.cancel('d2')).resolves.toBe(true);

    await expect(native.keepAlive.start({ title: '保活' })).resolves.toBe(true);
    await expect(native.keepAlive.isRunning()).resolves.toBe(true);
    await native.keepAlive.stop();

    expect(native.widget.isSupported).toBe(true);
    await expect(native.widget.update({ host: '100.64.0.1', offline: false })).resolves.toBe(true);
    await expect(native.widget.getData()).resolves.toEqual({
      host: '100.64.0.1',
      session: 's1',
      status: '在线',
      offline: false,
      updatedAt: 55,
    });
    await native.widget.refresh();

    await expect(native.ota.getInstallerStatus()).resolves.toEqual({
      canInstall: true,
      unknownSourcesAllowed: true,
      packageName: 'com.dsh.mobile',
      versionCode: 10,
      versionName: '1.0',
    });
    const apk = await native.ota.downloadApk({
      url: 'https://x/app.apk',
      expectedSha256: 'A'.repeat(64),
    });
    expect(apk).toMatchObject({ path: '/ota/app.apk', sha256: 'a'.repeat(64), verified: true });
    const verified = await native.ota.verifyApk({ path: '/ota/app.apk' });
    expect(verified).toMatchObject({
      packageName: 'com.dsh.mobile',
      versionCode: 11,
      signerSha256: ['b'.repeat(64)],
      hashMatches: true,
      certificateMatches: false,
    });
    await expect(native.ota.installApk({ path: '/ota/app.apk' })).resolves.toEqual({
      started: true,
      packageName: 'com.dsh.mobile',
    });
    await expect(native.ota.cancelDownload('t1')).resolves.toBe(true);

    await expect(native.permissions.getState('notifications')).resolves.toBe('prompt');
    await expect(native.permissions.request('notifications')).resolves.toBe('denied');

    expect(calls.some(call => call.method === 'getInstallerStatus')).toBe(true);
  });

  it('缺少原生方法时拒绝 E_UNSUPPORTED', async () => {
    const partial = {
      addListener: () => undefined,
      removeListeners: () => undefined,
    } as unknown as NativeEventModule;
    const native = createSystemNative({ nativeModule: partial, platform: 'android' });
    await expect(native.share.shareText({ text: 'x' })).rejects.toMatchObject({
      code: 'E_UNSUPPORTED',
    });
    await expect(native.notifications.getPermissionStatus()).rejects.toMatchObject({
      code: 'E_UNSUPPORTED',
    });
  });
});
