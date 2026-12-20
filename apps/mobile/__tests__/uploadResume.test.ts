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
  UPLOAD_RESUME_KEY,
  UPLOAD_RESUME_TTL_MS,
  clearUploadResume,
  parseUploadResume,
  readUploadResume,
  serializeUploadResume,
  writeUploadResume,
  type UploadResumeRecord,
} from '../src/storage/uploadResume';

function makeRecord(
  overrides: Partial<UploadResumeRecord> = {},
): UploadResumeRecord {
  return {
    uploadId: 'up-1',
    name: 'report.pdf',
    size: 4096,
    nextIndex: 2,
    receivedBytes: 2048,
    chunkSize: 1024,
    localUri: 'file:///cache/report.pdf',
    fileHash: 'hash-1',
    updatedAt: Date.now(),
    ...overrides,
  };
}

describe('uploadResume', () => {
  beforeEach(async () => {
    await AsyncStorage.removeItem(UPLOAD_RESUME_KEY);
    jest.clearAllMocks();
  });

  describe('parseUploadResume / serializeUploadResume', () => {
    test('parses a full record and preserves optional fields', () => {
      const record = makeRecord({
        maxChunkSize: 4 * 1024 * 1024,
        wire: 'bin',
        destPath: '/mock/workspace',
      });
      expect(parseUploadResume(serializeUploadResume(record))).toEqual(record);
    });

    test('defaults wire to json and omits missing optional fields', () => {
      const parsed = parseUploadResume(JSON.stringify(makeRecord()));
      expect(parsed).toEqual({
        uploadId: 'up-1',
        name: 'report.pdf',
        size: 4096,
        nextIndex: 2,
        receivedBytes: 2048,
        chunkSize: 1024,
        maxChunkSize: undefined,
        wire: 'json',
        destPath: undefined,
        localUri: 'file:///cache/report.pdf',
        fileHash: 'hash-1',
        updatedAt: expect.any(Number),
      });
    });

    test('rejects missing, malformed and wrong-typed fields', () => {
      const record = makeRecord();
      expect(parseUploadResume(null)).toBeNull();
      expect(parseUploadResume('')).toBeNull();
      expect(parseUploadResume('{broken')).toBeNull();
      expect(parseUploadResume('[]')).toBeNull();
      expect(parseUploadResume(JSON.stringify({ ...record, uploadId: '' }))).toBeNull();
      expect(parseUploadResume(JSON.stringify({ ...record, name: '' }))).toBeNull();
      expect(parseUploadResume(JSON.stringify({ ...record, size: -1 }))).toBeNull();
      expect(
        parseUploadResume(JSON.stringify({ ...record, nextIndex: 1.5 })),
      ).toBeNull();
      expect(
        parseUploadResume(JSON.stringify({ ...record, nextIndex: -1 })),
      ).toBeNull();
      expect(
        parseUploadResume(JSON.stringify({ ...record, receivedBytes: -1 })),
      ).toBeNull();
      expect(
        parseUploadResume(JSON.stringify({ ...record, chunkSize: 0 })),
      ).toBeNull();
      expect(
        parseUploadResume(JSON.stringify({ ...record, localUri: '' })),
      ).toBeNull();
      expect(
        parseUploadResume(JSON.stringify({ ...record, updatedAt: 'now' })),
      ).toBeNull();
      expect(
        parseUploadResume(JSON.stringify({ ...record, wire: 'gzip' })),
      ).toBeNull();
    });

    test('rejects records older than the 7-day TTL', () => {
      const expired = makeRecord({
        updatedAt: Date.now() - UPLOAD_RESUME_TTL_MS - 1000,
      });
      expect(parseUploadResume(JSON.stringify(expired))).toBeNull();
      const fresh = makeRecord({
        updatedAt: Date.now() - UPLOAD_RESUME_TTL_MS + 60 * 1000,
      });
      expect(parseUploadResume(JSON.stringify(fresh))).not.toBeNull();
    });

    test('ignores invalid optional values instead of failing the record', () => {
      const parsed = parseUploadResume(
        JSON.stringify({ ...makeRecord(), maxChunkSize: -1, destPath: 42 }),
      );
      expect(parsed).toMatchObject({
        maxChunkSize: undefined,
        destPath: undefined,
      });
    });
  });

  describe('AsyncStorage IO', () => {
    test('writeUploadResume stores under dsh.upload-resume.v1', async () => {
      const record = makeRecord({ wire: 'bin' });
      await writeUploadResume(record);
      expect(AsyncStorage.setItem).toHaveBeenCalledWith(
        UPLOAD_RESUME_KEY,
        JSON.stringify(record),
      );
      await expect(readUploadResume()).resolves.toEqual(
        parseUploadResume(JSON.stringify(record)),
      );
    });

    test('readUploadResume returns valid records without cleanup', async () => {
      const record = makeRecord();
      await AsyncStorage.setItem(
        UPLOAD_RESUME_KEY,
        JSON.stringify(record),
      );
      jest.clearAllMocks();
      await expect(readUploadResume()).resolves.toEqual(
        parseUploadResume(JSON.stringify(record)),
      );
      expect(AsyncStorage.removeItem).not.toHaveBeenCalled();
    });

    test('readUploadResume removes corrupt and expired records', async () => {
      await AsyncStorage.setItem(UPLOAD_RESUME_KEY, '{broken');
      await expect(readUploadResume()).resolves.toBeNull();
      expect(AsyncStorage.removeItem).toHaveBeenCalledWith(UPLOAD_RESUME_KEY);
      await expect(AsyncStorage.getItem(UPLOAD_RESUME_KEY)).resolves.toBeNull();

      await AsyncStorage.setItem(
        UPLOAD_RESUME_KEY,
        JSON.stringify(
          makeRecord({
            updatedAt: Date.now() - UPLOAD_RESUME_TTL_MS - 1000,
          }),
        ),
      );
      jest.clearAllMocks();
      await expect(readUploadResume()).resolves.toBeNull();
      expect(AsyncStorage.removeItem).toHaveBeenCalledWith(UPLOAD_RESUME_KEY);
    });

    test('readUploadResume returns null when storage read fails', async () => {
      jest
        .mocked(AsyncStorage.getItem)
        .mockRejectedValueOnce(new Error('storage unavailable'));
      await expect(readUploadResume()).resolves.toBeNull();
    });

    test('writeUploadResume swallows storage errors', async () => {
      jest
        .mocked(AsyncStorage.setItem)
        .mockRejectedValueOnce(new Error('disk full'));
      await expect(writeUploadResume(makeRecord())).resolves.toBeUndefined();
    });

    test('clearUploadResume removes the key and swallows errors', async () => {
      await writeUploadResume(makeRecord());
      jest.clearAllMocks();
      await clearUploadResume();
      expect(AsyncStorage.removeItem).toHaveBeenCalledWith(UPLOAD_RESUME_KEY);
      await expect(AsyncStorage.getItem(UPLOAD_RESUME_KEY)).resolves.toBeNull();

      jest
        .mocked(AsyncStorage.removeItem)
        .mockRejectedValueOnce(new Error('permission denied'));
      await expect(clearUploadResume()).resolves.toBeUndefined();
    });
  });
});
