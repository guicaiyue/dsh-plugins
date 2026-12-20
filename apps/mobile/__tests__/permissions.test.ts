import {
  ALL_PERMISSIONS,
  createPermissionService,
  getPermissionAdapter,
  getPermissionService,
  normalizePlatform,
  setPermissionAdapter,
  storagePermissionPolicy,
  type PermissionAdapter,
  type PermissionPlatform,
  type PermissionStatus,
} from '../src/core/permissions';

const ANDROID_28: PermissionPlatform = { os: 'android', version: 28 };
const ANDROID_29: PermissionPlatform = { os: 'android', version: 29 };
const ANDROID_34: PermissionPlatform = { os: 'android', version: 34 };
const IOS_17: PermissionPlatform = { os: 'ios', version: 17 };

function fakeAdapter(
  status: PermissionStatus = 'granted',
  overrides: Partial<PermissionAdapter> = {},
): PermissionAdapter & {
  getStatus: jest.Mock;
  request: jest.Mock;
  openSettings: jest.Mock;
  isReady: jest.Mock;
} {
  return {
    isReady: jest.fn(() => true),
    getStatus: jest.fn(async () => status),
    request: jest.fn(async () => status),
    openSettings: jest.fn(async () => true),
    ...overrides,
  } as PermissionAdapter & {
    getStatus: jest.Mock;
    request: jest.Mock;
    openSettings: jest.Mock;
    isReady: jest.Mock;
  };
}

describe('permissions policy', () => {
  test('normalizePlatform parses numeric and string versions', () => {
    expect(normalizePlatform('android', 34)).toEqual({
      os: 'android',
      version: 34,
    });
    expect(normalizePlatform('android', '28')).toEqual({
      os: 'android',
      version: 28,
    });
    expect(normalizePlatform('ios', undefined)).toEqual({
      os: 'ios',
      version: 0,
    });
  });

  test('storage policy requests on Android API <= 28 and skips on 29+', () => {
    expect(storagePermissionPolicy(ANDROID_28)).toEqual({
      required: true,
      reason: 'android-legacy-storage',
    });
    expect(storagePermissionPolicy(ANDROID_29)).toEqual({
      required: false,
      reason: 'android-mediastore',
    });
    expect(storagePermissionPolicy(ANDROID_34)).toEqual({
      required: false,
      reason: 'android-mediastore',
    });
    expect(storagePermissionPolicy(IOS_17)).toEqual({
      required: false,
      reason: 'ios-sandbox',
    });
    expect(storagePermissionPolicy({ os: 'web', version: 0 })).toEqual({
      required: false,
      reason: 'unsupported-platform',
    });
  });
});

describe('permission service degradation without native bridge', () => {
  test('reports unavailable/degraded instead of faking results', async () => {
    const service = createPermissionService(null, ANDROID_34);
    const notifications = await service.getStatus('notifications');
    expect(notifications).toEqual({
      id: 'notifications',
      status: 'unavailable',
      canRequest: false,
      degraded: true,
      reason: 'native-bridge-unavailable',
    });
    await expect(service.request('notifications')).resolves.toMatchObject({
      status: 'unavailable',
      degraded: true,
    });
    await expect(service.openSettings('notifications')).resolves.toBe(false);
    const all = await service.getAllStatuses();
    expect(all.map(item => item.id)).toEqual([...ALL_PERMISSIONS]);
  });

  test('storage on API 28 needs permission but degrades without bridge', async () => {
    const service = createPermissionService(null, ANDROID_28);
    await expect(service.getStatus('storage')).resolves.toEqual({
      id: 'storage',
      status: 'unavailable',
      canRequest: false,
      degraded: true,
      reason: 'native-bridge-unavailable',
    });
  });

  test('storage on API 29+ is not-required without bridge and never calls adapter', async () => {
    const adapter = fakeAdapter('denied');
    const service = createPermissionService(adapter, ANDROID_29);
    await expect(service.getStatus('storage')).resolves.toEqual({
      id: 'storage',
      status: 'not-required',
      canRequest: false,
      degraded: false,
      reason: 'android-mediastore',
    });
    await expect(service.request('storage')).resolves.toMatchObject({
      status: 'not-required',
    });
    expect(adapter.getStatus).not.toHaveBeenCalled();
    expect(adapter.request).not.toHaveBeenCalled();
  });

  test('adapter reporting not ready is treated as unavailable', async () => {
    const adapter = fakeAdapter('granted', {
      isReady: jest.fn(() => false),
    });
    const service = createPermissionService(adapter, ANDROID_34);
    await expect(service.getStatus('notifications')).resolves.toMatchObject({
      status: 'unavailable',
      degraded: true,
      reason: 'native-bridge-unavailable',
    });
    expect(adapter.getStatus).not.toHaveBeenCalled();
    expect(adapter.request).not.toHaveBeenCalled();
  });

  test('unsupported platform reports unavailable without degrading', async () => {
    const adapter = fakeAdapter('granted');
    const service = createPermissionService(adapter, IOS_17);
    await expect(service.getStatus('installUnknownApps')).resolves.toEqual({
      id: 'installUnknownApps',
      status: 'unavailable',
      canRequest: false,
      degraded: false,
      reason: 'unsupported-platform',
    });
    await expect(service.request('batteryOptimization')).resolves.toEqual({
      id: 'batteryOptimization',
      status: 'unavailable',
      canRequest: false,
      degraded: false,
      reason: 'unsupported-platform',
    });
    expect(adapter.getStatus).not.toHaveBeenCalled();
  });
});

describe('permission service with ready adapter', () => {
  test('delegates status and request to adapter', async () => {
    const adapter = fakeAdapter('granted');
    const service = createPermissionService(adapter, ANDROID_34);
    await expect(service.getStatus('notifications')).resolves.toEqual({
      id: 'notifications',
      status: 'granted',
      canRequest: false,
      degraded: false,
    });
    await expect(service.request('installUnknownApps')).resolves.toEqual({
      id: 'installUnknownApps',
      status: 'granted',
      canRequest: false,
      degraded: false,
    });
    expect(adapter.getStatus).toHaveBeenCalledWith('notifications');
    expect(adapter.request).toHaveBeenCalledWith('installUnknownApps');
  });

  test('denied status remains requestable', async () => {
    const adapter = fakeAdapter('denied');
    const service = createPermissionService(adapter, ANDROID_34);
    await expect(service.request('notifications')).resolves.toEqual({
      id: 'notifications',
      status: 'denied',
      canRequest: true,
      degraded: false,
    });
  });

  test('Android API 28 storage request goes through adapter', async () => {
    const adapter = fakeAdapter('denied');
    const service = createPermissionService(adapter, ANDROID_28);
    await expect(service.request('storage')).resolves.toMatchObject({
      status: 'denied',
      degraded: false,
    });
    expect(adapter.request).toHaveBeenCalledWith('storage');
  });

  test('adapter errors degrade without crashing', async () => {
    const adapter = fakeAdapter('granted', {
      getStatus: jest.fn(async () => {
        throw new Error('bridge died');
      }),
      request: jest.fn(async () => {
        throw new Error('bridge died');
      }),
    });
    const service = createPermissionService(adapter, ANDROID_34);
    await expect(service.getStatus('notifications')).resolves.toEqual({
      id: 'notifications',
      status: 'unavailable',
      canRequest: false,
      degraded: true,
      reason: 'adapter-error',
    });
    await expect(service.request('notifications')).resolves.toMatchObject({
      status: 'unavailable',
      degraded: true,
      reason: 'adapter-error',
    });
  });

  test('openSettings delegates and swallows adapter errors', async () => {
    const adapter = fakeAdapter('granted');
    const service = createPermissionService(adapter, ANDROID_34);
    await expect(service.openSettings('notifications')).resolves.toBe(true);
    expect(adapter.openSettings).toHaveBeenCalledWith('notifications');

    const throwing = fakeAdapter('granted', {
      openSettings: jest.fn(async () => {
        throw new Error('no settings');
      }),
    });
    await expect(
      createPermissionService(throwing, ANDROID_34).openSettings(
        'notifications',
      ),
    ).resolves.toBe(false);
  });
});

describe('registered adapter singleton', () => {
  afterEach(() => {
    setPermissionAdapter(null);
  });

  test('setPermissionAdapter wires getPermissionService and can be cleared', async () => {
    expect(getPermissionAdapter()).toBeNull();
    const adapter = fakeAdapter('granted');
    setPermissionAdapter(adapter);
    expect(getPermissionAdapter()).toBe(adapter);
    await expect(
      getPermissionService(ANDROID_34).getStatus('notifications'),
    ).resolves.toMatchObject({ status: 'granted', degraded: false });

    setPermissionAdapter(null);
    await expect(
      getPermissionService(ANDROID_34).getStatus('notifications'),
    ).resolves.toMatchObject({ status: 'unavailable', degraded: true });
  });
});
