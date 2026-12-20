jest.mock('react-native-blob-util', () => ({
  __esModule: true,
  default: {
    fs: {
      dirs: { CacheDir: '/tmp/cache', DocumentDir: '/tmp/docs' },
      writeFile: jest.fn(async () => 0),
      appendFile: jest.fn(async () => 0),
      unlink: jest.fn(async () => undefined),
      readFile: jest.fn(async () => '\uFEFFhello world'),
      cp: jest.fn(async () => undefined),
      exists: jest.fn(async () => true),
    },
    media: { copyToMediaStore: jest.fn(async () => 'content://downloads/file') },
    android: { actionViewIntent: jest.fn(async () => undefined) },
    ios: { presentOpenInMenu: jest.fn(async () => undefined) },
  },
}));

jest.mock('../src/native/system', () => {
  const state = { available: true, shareAvailable: false };
  const mocks = {
    saveUriToDownloads: jest.fn(async (..._args: unknown[]) => ({
      id: 'task-1',
      uri: 'file:///tmp/docs/a.pdf',
      path: '/tmp/docs/a.pdf',
      fileName: 'a.pdf',
      mimeType: 'application/pdf',
      bytes: 12,
    })),
    shareFile: jest.fn(async (..._args: unknown[]) => undefined),
    show: jest.fn(async (..._args: unknown[]) => 1),
    getState: jest.fn(async (..._args: unknown[]) => 'granted'),
    request: jest.fn(async (..._args: unknown[]) => 'granted'),
  };
  return {
    __state: state,
    __mocks: mocks,
    NOTIFICATION_CHANNEL_IDS: {
      default: 'dsh_default',
      downloads: 'dsh_downloads',
      keepAlive: 'dsh_keepalive',
    },
    systemNative: {
      get available() {
        return state.available;
      },
      permissions: {
        getState: (...args: unknown[]) => mocks.getState(...args),
        request: (...args: unknown[]) => mocks.request(...args),
      },
      downloader: {
        saveUriToDownloads: (...args: unknown[]) => mocks.saveUriToDownloads(...args),
      },
      notifications: {
        show: (...args: unknown[]) => mocks.show(...args),
      },
      share: {
        get isAvailable() {
          return state.shareAvailable;
        },
        shareFile: (...args: unknown[]) => mocks.shareFile(...args),
      },
    },
  };
});

import { Platform } from 'react-native';
import ReactNativeBlobUtil from 'react-native-blob-util';

import {
  FileOpenError,
  openLocalFileWithSystem,
  readLocalTextFile,
  saveLocalFileToDownloads,
} from '../src/core/fileSave';

interface NativeMock {
  __state: { available: boolean; shareAvailable: boolean };
  __mocks: {
    saveUriToDownloads: jest.Mock;
    shareFile: jest.Mock;
    show: jest.Mock;
    getState: jest.Mock;
    request: jest.Mock;
  };
}

const nativeMock = jest.requireMock('../src/native/system') as NativeMock;
const blob = ReactNativeBlobUtil as unknown as {
  fs: { cp: jest.Mock; readFile: jest.Mock };
  android: { actionViewIntent: jest.Mock };
  ios: { presentOpenInMenu: jest.Mock };
};

const originalOS = Platform.OS;

function setPlatform(os: 'android' | 'ios') {
  Object.defineProperty(Platform, 'OS', {
    value: os,
    configurable: true,
  });
}

afterEach(() => {
  setPlatform(originalOS === 'android' ? 'android' : 'ios');
  nativeMock.__state.available = true;
  nativeMock.__state.shareAvailable = false;
  nativeMock.__mocks.saveUriToDownloads.mockClear();
  nativeMock.__mocks.shareFile.mockClear();
  nativeMock.__mocks.show.mockClear();
  nativeMock.__mocks.getState.mockReset();
  nativeMock.__mocks.request.mockReset();
  nativeMock.__mocks.getState.mockResolvedValue('granted');
  nativeMock.__mocks.request.mockResolvedValue('granted');
  Object.values(blob).forEach(group => {
    Object.values(group).forEach(fn => {
      if (typeof (fn as { mockClear?: unknown }).mockClear === 'function') {
        (fn as jest.Mock).mockClear();
      }
    });
  });
});

describe('saveLocalFileToDownloads', () => {
  test('uses T3 downloader and shows iOS completion notification', async () => {
    setPlatform('ios');
    const saved = await saveLocalFileToDownloads('/tmp/cache/a.pdf', 'a.pdf', 'application/pdf', {
      notify: { title: 'Download complete', body: 'Saved: a.pdf' },
    });
    expect(nativeMock.__mocks.getState).not.toHaveBeenCalled();
    expect(nativeMock.__mocks.saveUriToDownloads).toHaveBeenCalledWith({
      uri: 'file:///tmp/cache/a.pdf',
      fileName: 'a.pdf',
      mimeType: 'application/pdf',
    });
    expect(nativeMock.__mocks.show).toHaveBeenCalledWith(
      expect.objectContaining({
        channelId: 'dsh_downloads',
        title: 'Download complete',
        body: 'Saved: a.pdf',
      }),
    );
    expect(saved).toMatchObject({
      name: 'a.pdf',
      location: 'documents',
      path: '/tmp/docs/a.pdf',
      bytes: 12,
    });
  });

  test('requests Android storage permission and fails clearly when denied', async () => {
    setPlatform('android');
    nativeMock.__mocks.getState.mockResolvedValueOnce('prompt');
    nativeMock.__mocks.request.mockResolvedValueOnce('denied');
    await expect(
      saveLocalFileToDownloads('/tmp/cache/a.pdf', 'a.pdf', 'application/pdf'),
    ).rejects.toMatchObject({ code: 'E_STORAGE_PERMISSION' });
    expect(nativeMock.__mocks.saveUriToDownloads).not.toHaveBeenCalled();
  });

  test('falls back to blob-util copy when native bridge is unavailable', async () => {
    setPlatform('ios');
    nativeMock.__state.available = false;
    const saved = await saveLocalFileToDownloads('/tmp/cache/a.txt', 'a.txt', 'text/plain');
    expect(blob.fs.cp).toHaveBeenCalledWith('/tmp/cache/a.txt', '/tmp/docs/a.txt');
    expect(saved).toMatchObject({
      name: 'a.txt',
      uri: 'file:///tmp/docs/a.txt',
      location: 'documents',
    });
  });
});

describe('openLocalFileWithSystem', () => {
  test('uses Android ACTION_VIEW intent', async () => {
    setPlatform('android');
    await openLocalFileWithSystem('/tmp/cache/a.docx', 'application/msword', 'a.docx');
    expect(blob.android.actionViewIntent).toHaveBeenCalledWith(
      '/tmp/cache/a.docx',
      'application/msword',
      'a.docx',
    );
  });

  test('uses iOS document interaction menu', async () => {
    setPlatform('ios');
    await openLocalFileWithSystem('/tmp/cache/a.xlsx', 'application/vnd.ms-excel');
    expect(blob.ios.presentOpenInMenu).toHaveBeenCalledWith('/tmp/cache/a.xlsx');
  });

  test('falls back to native share when iOS open-in menu fails', async () => {
    setPlatform('ios');
    blob.ios.presentOpenInMenu.mockRejectedValueOnce(new Error('menu failed'));
    nativeMock.__state.shareAvailable = true;
    await openLocalFileWithSystem('/tmp/cache/a.xlsx', 'application/vnd.ms-excel', 'a.xlsx');
    expect(nativeMock.__mocks.shareFile).toHaveBeenCalledWith({
      path: '/tmp/cache/a.xlsx',
      mimeType: 'application/vnd.ms-excel',
      title: 'a.xlsx',
    });
  });

  test('reports E_NO_VIEWER when no app can open the file', async () => {
    setPlatform('android');
    blob.android.actionViewIntent.mockRejectedValueOnce(
      new Error('No Activity found to handle Intent'),
    );
    await expect(
      openLocalFileWithSystem('/tmp/cache/a.docx', 'application/msword'),
    ).rejects.toMatchObject({ name: 'FileOpenError', code: 'E_NO_VIEWER' });
    expect(new FileOpenError('E_OPEN', 'x')).toBeInstanceOf(FileOpenError);
  });
});

describe('readLocalTextFile', () => {
  test('strips BOM and truncates with flag', async () => {
    blob.fs.readFile.mockResolvedValueOnce('\uFEFFabcdef');
    await expect(readLocalTextFile('/tmp/cache/a.csv', 3)).resolves.toEqual({
      text: 'abc',
      truncated: true,
    });
    blob.fs.readFile.mockResolvedValueOnce('\uFEFFabc');
    await expect(readLocalTextFile('/tmp/cache/a.csv')).resolves.toEqual({
      text: 'abc',
      truncated: false,
    });
  });
});
