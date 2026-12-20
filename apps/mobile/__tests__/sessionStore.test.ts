jest.mock('@react-native-async-storage/async-storage', () => {
  const store: Record<string, string> = {};
  return {
    __esModule: true,
    default: {
      getItem: jest.fn(async (key: string) => store[key] ?? null),
      setItem: jest.fn(async (key: string, value: string) => {
        store[key] = value;
      }),
      removeItem: jest.fn(async (key: string) => {
        delete store[key];
      }),
    },
  };
});

jest.mock('react-native-keychain', () => ({
  __esModule: true,
  ACCESSIBLE: {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'AccessibleWhenUnlockedThisDeviceOnly',
  },
  getGenericPassword: jest.fn(),
  setGenericPassword: jest.fn(),
  resetGenericPassword: jest.fn(),
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Keychain from 'react-native-keychain';

import {
  clearSessionStore,
  loadSessionStore,
  saveSessionStore,
  type SessionStoreState,
} from '../src/storage/sessionStore';

const FALLBACK_KEY = '@dsh/mobile/sessions/v1';
const KEYCHAIN_OPTIONS = {
  service: 'com.dsh.mobile.sessions',
  accessible: 'AccessibleWhenUnlockedThisDeviceOnly',
};

function makeState(
  instanceId = 'inst-1',
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    version: 1,
    authMode: 'tailscale',
    instanceId,
    hostName: 'Mock Desk',
    baseUrl: 'http://127.0.0.1:51887',
    backupBaseUrls: [],
    createdAt: 1,
    updatedAt: 2,
    ...overrides,
  };
}

function makeStoreState(session = makeState()): SessionStoreState {
  return {
    activeInstanceId: session.instanceId as string,
    sessions: [session as unknown as SessionStoreState['sessions'][number]],
  };
}

describe('sessionStore', () => {
  beforeEach(async () => {
    await AsyncStorage.removeItem(FALLBACK_KEY);
    jest.clearAllMocks();
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.mocked(Keychain.getGenericPassword).mockResolvedValue(false);
    jest.mocked(Keychain.setGenericPassword).mockResolvedValue({
      service: 'com.dsh.mobile.sessions',
      storage: 'keychain',
    });
    jest.mocked(Keychain.resetGenericPassword).mockResolvedValue(true);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('save success writes Keychain, clears legacy fallback, and never writes AsyncStorage', async () => {
    const state = makeStoreState();
    await AsyncStorage.setItem(FALLBACK_KEY, JSON.stringify(state));
    jest.clearAllMocks();

    await saveSessionStore(state);

    expect(Keychain.setGenericPassword).toHaveBeenCalledWith(
      'sessions',
      JSON.stringify(state),
      KEYCHAIN_OPTIONS,
    );
    expect(AsyncStorage.removeItem).toHaveBeenCalledWith(FALLBACK_KEY);
    expect(AsyncStorage.setItem).not.toHaveBeenCalled();
    await expect(AsyncStorage.getItem(FALLBACK_KEY)).resolves.toBeNull();
  });

  test('load returns Keychain state and cleans leftover plaintext fallback', async () => {
    const state = makeStoreState();
    await AsyncStorage.setItem(FALLBACK_KEY, JSON.stringify(makeStoreState(makeState('old'))));
    jest.mocked(Keychain.getGenericPassword).mockResolvedValue({
      username: 'sessions',
      password: JSON.stringify(state),
      service: 'com.dsh.mobile.sessions',
      storage: 'keychain',
    });
    jest.clearAllMocks();

    await expect(loadSessionStore()).resolves.toEqual(state);
    expect(Keychain.getGenericPassword).toHaveBeenCalledWith({
      service: 'com.dsh.mobile.sessions',
    });
    expect(AsyncStorage.removeItem).toHaveBeenCalledWith(FALLBACK_KEY);
    expect(Keychain.setGenericPassword).not.toHaveBeenCalled();
  });

  test('load normalizes malformed entries and active instance', async () => {
    const valid = makeState('inst-good');
    jest.mocked(Keychain.getGenericPassword).mockResolvedValue({
      username: 'sessions',
      password: JSON.stringify({
        activeInstanceId: 'missing',
        sessions: [
          valid,
          makeState('inst-bad', { baseUrl: 42 }),
          null,
        ],
      }),
      service: 'com.dsh.mobile.sessions',
      storage: 'keychain',
    });

    const loaded = await loadSessionStore();
    expect(loaded.activeInstanceId).toBe('inst-good');
    expect(loaded.sessions).toHaveLength(1);
    expect(loaded.sessions[0].instanceId).toBe('inst-good');
  });

  test('warns when Keychain fails and keeps secrets out of AsyncStorage', async () => {
    const state = makeStoreState();
    await AsyncStorage.setItem(FALLBACK_KEY, JSON.stringify(makeStoreState(makeState('legacy'))));
    jest.mocked(Keychain.setGenericPassword).mockRejectedValueOnce(
      new Error('keychain unavailable'),
    );
    jest.clearAllMocks();

    await expect(saveSessionStore(state)).resolves.toBeUndefined();

    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining('Keychain 不可用'),
    );
    expect(AsyncStorage.setItem).not.toHaveBeenCalled();
    expect(AsyncStorage.removeItem).toHaveBeenCalledWith(FALLBACK_KEY);
    await expect(AsyncStorage.getItem(FALLBACK_KEY)).resolves.toBeNull();
    expect(Keychain.setGenericPassword).toHaveBeenCalledWith(
      'sessions',
      JSON.stringify(state),
      KEYCHAIN_OPTIONS,
    );
  });

  test('treats Keychain false result as failure without plaintext fallback', async () => {
    const state = makeStoreState();
    await AsyncStorage.setItem(FALLBACK_KEY, JSON.stringify(state));
    jest.mocked(Keychain.setGenericPassword).mockResolvedValueOnce(false);
    jest.clearAllMocks();

    await expect(saveSessionStore(state)).resolves.toBeUndefined();

    expect(AsyncStorage.setItem).not.toHaveBeenCalled();
    expect(AsyncStorage.removeItem).toHaveBeenCalledWith(FALLBACK_KEY);
    await expect(AsyncStorage.getItem(FALLBACK_KEY)).resolves.toBeNull();
  });

  test('migrates legacy AsyncStorage plaintext into Keychain on load', async () => {
    const state = makeStoreState();
    await AsyncStorage.setItem(FALLBACK_KEY, JSON.stringify(state));
    jest.clearAllMocks();

    await expect(loadSessionStore()).resolves.toEqual(state);

    expect(Keychain.setGenericPassword).toHaveBeenCalledWith(
      'sessions',
      JSON.stringify(state),
      KEYCHAIN_OPTIONS,
    );
    expect(AsyncStorage.removeItem).toHaveBeenCalledWith(FALLBACK_KEY);
    await expect(AsyncStorage.getItem(FALLBACK_KEY)).resolves.toBeNull();
  });

  test('migrates legacy fallback even when Keychain read throws', async () => {
    const state = makeStoreState();
    await AsyncStorage.setItem(FALLBACK_KEY, JSON.stringify(state));
    jest
      .mocked(Keychain.getGenericPassword)
      .mockRejectedValueOnce(new Error('locked'));
    jest.clearAllMocks();

    await expect(loadSessionStore()).resolves.toEqual(state);
    expect(Keychain.setGenericPassword).toHaveBeenCalled();
    await expect(AsyncStorage.getItem(FALLBACK_KEY)).resolves.toBeNull();
  });

  test('clears legacy plaintext and returns empty when migration fails', async () => {
    const state = makeStoreState();
    await AsyncStorage.setItem(FALLBACK_KEY, JSON.stringify(state));
    jest
      .mocked(Keychain.getGenericPassword)
      .mockRejectedValueOnce(new Error('locked'));
    jest
      .mocked(Keychain.setGenericPassword)
      .mockRejectedValueOnce(new Error('locked'));
    jest.clearAllMocks();

    await expect(loadSessionStore()).resolves.toEqual({
      activeInstanceId: null,
      sessions: [],
    });
    expect(AsyncStorage.removeItem).toHaveBeenCalledWith(FALLBACK_KEY);
    await expect(AsyncStorage.getItem(FALLBACK_KEY)).resolves.toBeNull();
  });

  test('drops corrupt or invalid legacy fallback without writing Keychain', async () => {
    await AsyncStorage.setItem(FALLBACK_KEY, '{broken');
    await expect(loadSessionStore()).resolves.toEqual({
      activeInstanceId: null,
      sessions: [],
    });
    expect(Keychain.setGenericPassword).not.toHaveBeenCalled();
    await expect(AsyncStorage.getItem(FALLBACK_KEY)).resolves.toBeNull();

    await AsyncStorage.setItem(
      FALLBACK_KEY,
      JSON.stringify({ activeInstanceId: null, sessions: [] }),
    );
    await expect(loadSessionStore()).resolves.toEqual({
      activeInstanceId: null,
      sessions: [],
    });
    expect(Keychain.setGenericPassword).not.toHaveBeenCalled();
    await expect(AsyncStorage.getItem(FALLBACK_KEY)).resolves.toBeNull();
  });

  test('returns empty when Keychain is unavailable and no legacy fallback exists', async () => {
    jest
      .mocked(Keychain.getGenericPassword)
      .mockRejectedValueOnce(new Error('unavailable'));
    await expect(loadSessionStore()).resolves.toEqual({
      activeInstanceId: null,
      sessions: [],
    });
  });

  test('clearSessionStore resets Keychain and removes legacy fallback', async () => {
    await AsyncStorage.setItem(FALLBACK_KEY, JSON.stringify(makeStoreState()));
    jest.clearAllMocks();

    await clearSessionStore();

    expect(Keychain.resetGenericPassword).toHaveBeenCalledWith({
      service: 'com.dsh.mobile.sessions',
    });
    expect(AsyncStorage.removeItem).toHaveBeenCalledWith(FALLBACK_KEY);
    await expect(AsyncStorage.getItem(FALLBACK_KEY)).resolves.toBeNull();
  });

  test('clearSessionStore still removes fallback when Keychain reset fails', async () => {
    await AsyncStorage.setItem(FALLBACK_KEY, JSON.stringify(makeStoreState()));
    jest
      .mocked(Keychain.resetGenericPassword)
      .mockRejectedValueOnce(new Error('unavailable'));
    jest.clearAllMocks();

    await expect(clearSessionStore()).resolves.toBeUndefined();
    expect(AsyncStorage.removeItem).toHaveBeenCalledWith(FALLBACK_KEY);
    await expect(AsyncStorage.getItem(FALLBACK_KEY)).resolves.toBeNull();
  });
});
