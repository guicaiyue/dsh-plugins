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

import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  ONBOARDING_KEY,
  isOnboardingDone,
  markOnboardingDone,
  resetOnboarding,
} from '../src/storage/onboardingStore';

describe('onboarding store', () => {
  beforeEach(async () => {
    await AsyncStorage.removeItem(ONBOARDING_KEY);
    jest.clearAllMocks();
  });

  test('defaults to not done', async () => {
    await expect(isOnboardingDone()).resolves.toBe(false);
    expect(AsyncStorage.getItem).toHaveBeenCalledWith(ONBOARDING_KEY);
  });

  test('mark marks done and reset clears it', async () => {
    await markOnboardingDone();
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(ONBOARDING_KEY, '1');
    await expect(isOnboardingDone()).resolves.toBe(true);

    await resetOnboarding();
    expect(AsyncStorage.removeItem).toHaveBeenCalledWith(ONBOARDING_KEY);
    await expect(isOnboardingDone()).resolves.toBe(false);
  });

  test('read errors resolve false instead of throwing', async () => {
    jest
      .mocked(AsyncStorage.getItem)
      .mockRejectedValueOnce(new Error('storage unavailable'));
    await expect(isOnboardingDone()).resolves.toBe(false);
  });

  test('write and reset errors propagate to the caller', async () => {
    jest
      .mocked(AsyncStorage.setItem)
      .mockRejectedValueOnce(new Error('disk full'));
    await expect(markOnboardingDone()).rejects.toThrow('disk full');

    jest
      .mocked(AsyncStorage.removeItem)
      .mockRejectedValueOnce(new Error('permission denied'));
    await expect(resetOnboarding()).rejects.toThrow('permission denied');
  });
});
