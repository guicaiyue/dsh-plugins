import { Platform } from 'react-native';

import type { BuiltRequest } from '../src/api/client';
import { PreviewError, PreviewSessionController } from '../src/core/previewClient';
import { translate } from '../src/i18n';
import {
  browserBridgeSupport,
  browserNative,
  createBrowserNative,
  resolveBrowserBridgeSupport,
} from '../src/native/browser';
import type { BrowserBridgeOptions } from '../src/native/browser';
import type { HostWebBody, PreviewConnectionParams } from '../src/types/api';

const fs = require('fs') as {
  readFileSync(file: string, encoding: string): string;
  existsSync(file: string): boolean;
};
const nodePath = require('path') as {
  resolve(...parts: string[]): string;
  join(...parts: string[]): string;
};
const APP_ROOT = fs.existsSync(nodePath.resolve('src', 'screens'))
  ? nodePath.resolve('.')
  : nodePath.resolve('apps', 'mobile');

const sampleTarget = {
  host: 'localhost',
  port: 3001,
  scheme: 'http' as const,
};

const options: BrowserBridgeOptions = {
  url: 'ws://100.64.0.1:48945/api/mobile/v1/preview?port=3001',
  headers: { 'X-Dsh-Device': 'tailscale' },
  target: sampleTarget,
};

function fakeNativeModule() {
  return {
    startBridge: jest.fn(async () => ({ port: 43210, sessionId: 'ios-session' })),
    stopBridge: jest.fn(async () => true),
    getStatus: jest.fn(async () => ({ running: true })),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
  };
}

describe('iOS browser bridge downgrade (T6b)', () => {
  test('resolveBrowserBridgeSupport reports iOS explicitly and never treats it as supported', () => {
    // 即使误挂了同名原生模块，iOS 也没有本地回环桥实现，不能被当成可用。
    expect(
      resolveBrowserBridgeSupport({
        platform: 'ios',
        nativeModule: fakeNativeModule(),
      }),
    ).toEqual({
      supported: false,
      platform: 'ios',
      reason: 'ios-native-bridge-unimplemented',
    });
    expect(resolveBrowserBridgeSupport({ platform: 'ios' })).toEqual({
      supported: false,
      platform: 'ios',
      reason: 'ios-native-bridge-unimplemented',
    });
    expect(
      resolveBrowserBridgeSupport({
        platform: 'android',
        nativeModule: fakeNativeModule(),
      }),
    ).toEqual({ supported: true, platform: 'android', reason: null });
    expect(
      resolveBrowserBridgeSupport({ platform: 'android', nativeModule: null }),
    ).toEqual({
      supported: false,
      platform: 'android',
      reason: 'missing-native-module',
    });
    expect(
      resolveBrowserBridgeSupport({
        platform: 'web',
        nativeModule: fakeNativeModule(),
      }),
    ).toEqual({
      supported: false,
      platform: 'web',
      reason: 'unsupported-platform',
    });
  });

  test('createBrowserNative on iOS degrades with E_UNSUPPORTED and never calls the module', async () => {
    const nativeModule = fakeNativeModule();
    const native = createBrowserNative({ nativeModule, platform: 'ios' });
    expect(native.available).toBe(false);
    expect(native.support).toEqual({
      supported: false,
      platform: 'ios',
      reason: 'ios-native-bridge-unimplemented',
    });
    await expect(native.startBridge(options)).rejects.toMatchObject({
      code: 'E_UNSUPPORTED',
      platform: 'ios',
      reason: 'ios-native-bridge-unimplemented',
    });
    await expect(native.startBridge(options)).rejects.toThrow(/iOS/);
    await expect(native.startBridge(options)).rejects.toThrow(/WKWebView/);
    expect(nativeModule.startBridge).not.toHaveBeenCalled();
    expect(nativeModule.addListener).not.toHaveBeenCalled();
    await expect(native.stopBridge('ios-session')).resolves.toBeUndefined();
    await expect(native.getStatus()).resolves.toEqual({
      running: false,
      port: null,
      activeConnections: 0,
      totalConnections: 0,
    });
    const unsubscribe = native.onEvent(() => undefined);
    expect(typeof unsubscribe).toBe('function');
    expect(() => unsubscribe()).not.toThrow();
  });

  test('runtime singleton exposes the same support record as the created bridge', () => {
    expect(browserBridgeSupport.platform).toBe(Platform.OS);
    expect(browserNative.support).toEqual(browserBridgeSupport);
    expect(browserNative.available).toBe(browserBridgeSupport.supported);
    if (Platform.OS === 'ios') {
      expect(browserNative.available).toBe(false);
      expect(browserBridgeSupport.reason).toBe(
        'ios-native-bridge-unimplemented',
      );
    }
  });

  test('PreviewSessionController maps iOS downgrade to PreviewError(unsupported)', async () => {
    const previewCalls: PreviewConnectionParams[] = [];
    const client = {
      async hostWeb(): Promise<HostWebBody> {
        return { ok: true, available: true, port: 3080, token: 'tok' };
      },
      previewConnection(params: PreviewConnectionParams): BuiltRequest {
        previewCalls.push(params);
        return {
          url: 'http://100.64.0.1:48945/api/mobile/v1/preview?port=3001',
          headers: { 'X-Dsh-Device': 'tailscale' },
        };
      },
    };
    const bridge = createBrowserNative({ nativeModule: null, platform: 'ios' });
    const controller = new PreviewSessionController({ client, bridge });

    await expect(controller.openWebapp()).rejects.toMatchObject({
      code: 'unsupported',
    });
    await expect(
      controller.openPreview('http://localhost:3001/'),
    ).rejects.toMatchObject({ code: 'unsupported' });
    await expect(controller.openAuto('http://localhost:3001/')).rejects.toMatchObject({
      code: 'unsupported',
    });
    expect(controller.getState()).toBeNull();
    // openAuto 先探测 hostWeb 端口命中 3080 时走 webapp；不命中则普通预览。两者都到不了桥启动。
    expect(previewCalls.length).toBeGreaterThan(0);
    await expect(controller.dispose()).resolves.toBeUndefined();
  });

  test('does not silently swallow SSL failures on fallback path', () => {
    const error = new PreviewError('webview-error', 'SSL certificate error');
    expect(error.code).toBe('webview-error');
    // 降级路径只报 E_UNSUPPORTED，不提供忽略证书的开关或替代加载路径。
    const bridge = createBrowserNative({ nativeModule: null, platform: 'ios' });
    return expect(bridge.startBridge(options)).rejects.toMatchObject({
      code: 'E_UNSUPPORTED',
    });
  });

  test('UI hint keys mention iOS degradation in both locales', () => {
    expect(translate('zh-CN', 'browser.error.unsupported')).toContain('iOS');
    expect(translate('en', 'browser.error.unsupported')).toContain('iOS');
    expect(translate('zh-CN', 'browser.error.unsupported')).toContain('回环桥');
    expect(translate('en', 'browser.error.unsupported')).toContain('loopback bridge');
  });

  test('Info.plist keeps ATS strict while allowing loopback HTTP for the preview bridge', () => {
    const plistPath = nodePath.join(APP_ROOT, 'ios', 'DshApp', 'Info.plist');
    const plist = fs.readFileSync(plistPath, 'utf8');

    expect(plist).toMatch(
      /<key>NSAllowsArbitraryLoads<\/key>\s*<false\/>/,
    );
    expect(plist).not.toMatch(
      /<key>NSAllowsArbitraryLoads<\/key>\s*<true\/>/,
    );
    expect(plist).toMatch(
      /<key>NSAllowsLocalNetworking<\/key>\s*<true\/>/,
    );
    expect(plist).toMatch(
      /<key>NSExceptionDomains<\/key>\s*<dict>\s*<key>localhost<\/key>\s*<dict>[\s\S]*?<key>NSExceptionAllowsInsecureHTTPLoads<\/key>\s*<true\/>/,
    );
    expect(plist).toMatch(
      /<key>NSLocalNetworkUsageDescription<\/key>\s*<string>[^<]*(回环|127\.0\.0\.1)[^<]*<\/string>/,
    );
    // 注释说明 ATS/本地网络与不忽略 SSL 错误的策略。
    expect(plist).toContain('WKWebView');
    expect(plist).toContain('SSL');
  });
});
