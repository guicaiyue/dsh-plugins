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
  OUTBOX_STORAGE_KEY,
  clearAllLocalData,
  clearLocalBookmarksAndTags,
  clearLocalDrafts,
  clearLocalPromptTemplates,
  readLocalDataSummary,
  summarizeLocalData,
  type LocalDataRaw,
} from '../src/storage/localData';
import { PROMPT_TEMPLATES_KEY } from '../src/storage/promptTemplates';
import { SESSION_DRAFTS_KEY } from '../src/storage/sessionDrafts';
import { BOOKMARKS_KEY, TAGS_KEY } from '../src/storage/sessionPrefs';
import { UPLOAD_RESUME_KEY } from '../src/storage/uploadResume';

const CREDENTIAL_KEY = 'dsh.mobile.credentials.v1';

function resumeJson(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    uploadId: 'up-1',
    name: 'report.pdf',
    size: 1024,
    nextIndex: 1,
    receivedBytes: 512,
    chunkSize: 512,
    localUri: 'file:///cache/report.pdf',
    fileHash: 'abc123',
    updatedAt: Date.now(),
    ...overrides,
  });
}

const EMPTY_RAW: LocalDataRaw = {
  drafts: null,
  templates: null,
  bookmarks: null,
  tags: null,
  uploadResumes: null,
  outbox: null,
};

function seedRaw(raw: LocalDataRaw) {
  const entries: [string, string | null][] = [
    [SESSION_DRAFTS_KEY, raw.drafts],
    [PROMPT_TEMPLATES_KEY, raw.templates],
    [BOOKMARKS_KEY, raw.bookmarks],
    [TAGS_KEY, raw.tags],
    [UPLOAD_RESUME_KEY, raw.uploadResumes],
    [OUTBOX_STORAGE_KEY, raw.outbox],
  ];
  return Promise.all(
    entries.map(([key, value]) =>
      value === null
        ? AsyncStorage.removeItem(key)
        : AsyncStorage.setItem(key, value),
    ),
  );
}

describe('localData', () => {
  beforeEach(async () => {
    await seedRaw(EMPTY_RAW);
    await AsyncStorage.removeItem(CREDENTIAL_KEY);
    jest.clearAllMocks();
  });

  describe('summarizeLocalData', () => {
    test('counts drafts, templates, bookmarks, tags and outbox', () => {
      const raw: LocalDataRaw = {
        drafts: JSON.stringify({
          version: 1,
          drafts: {
            s1: { text: 'hello', updatedAt: 1 },
            s2: { text: 'world', updatedAt: 2 },
          },
        }),
        templates: JSON.stringify({
          version: 1,
          templates: [
            {
              id: 't1',
              title: 'A',
              text: 'alpha',
              createdAt: 1,
              updatedAt: 1,
            },
            {
              id: 't2',
              title: 'B',
              text: 'beta',
              createdAt: 2,
              updatedAt: 2,
            },
          ],
        }),
        bookmarks: JSON.stringify(['s1', 's2', 's3']),
        tags: JSON.stringify({
          version: 1,
          tags: { s1: ['k'], s2: ['k', 'x'] },
        }),
        uploadResumes: resumeJson(),
        outbox: JSON.stringify([
          { id: 'o1' },
          { id: 'o2' },
          { id: 'o3' },
        ]),
      };
      expect(summarizeLocalData(raw)).toEqual({
        drafts: 2,
        templates: 2,
        bookmarks: 3,
        taggedSessions: 2,
        tags: 3,
        uploadResumes: 1,
        outbox: 3,
      });
    });

    test('treats null, empty and malformed values as zero', () => {
      expect(summarizeLocalData(EMPTY_RAW)).toEqual({
        drafts: 0,
        templates: 0,
        bookmarks: 0,
        taggedSessions: 0,
        tags: 0,
        uploadResumes: 0,
        outbox: 0,
      });
      expect(
        summarizeLocalData({
          drafts: '',
          templates: '{broken',
          bookmarks: '[broken',
          tags: 'not json',
          uploadResumes: '{broken',
          outbox: 'oops',
        }),
      ).toEqual({
        drafts: 0,
        templates: 0,
        bookmarks: 0,
        taggedSessions: 0,
        tags: 0,
        uploadResumes: 0,
        outbox: 0,
      });
    });

    test('treats non-array outbox and wrong shapes as zero', () => {
      expect(
        summarizeLocalData({ ...EMPTY_RAW, outbox: '{"not":"array"}' }),
      ).toMatchObject({ uploadResumes: 0, outbox: 0 });
      expect(
        summarizeLocalData({ ...EMPTY_RAW, outbox: '"string"' }),
      ).toMatchObject({ uploadResumes: 0, outbox: 0 });
      expect(
        summarizeLocalData({ ...EMPTY_RAW, outbox: 'null' }),
      ).toMatchObject({ uploadResumes: 0, outbox: 0 });
      expect(
        summarizeLocalData({
          ...EMPTY_RAW,
          drafts: '{"version":1,"drafts":[]}',
          templates: '{"version":1,"templates":"nope"}',
          bookmarks: '{"not":"array"}',
          tags: '{"version":1,"tags":[]}',
        }),
      ).toEqual({
        drafts: 0,
        templates: 0,
        bookmarks: 0,
        taggedSessions: 0,
        tags: 0,
        uploadResumes: 0,
        outbox: 0,
      });
    });

    test('counts a valid upload resume and ignores expired or invalid ones', () => {
      expect(
        summarizeLocalData({ ...EMPTY_RAW, uploadResumes: resumeJson() }),
      ).toMatchObject({ uploadResumes: 1 });
      expect(
        summarizeLocalData({
          ...EMPTY_RAW,
          uploadResumes: resumeJson({
            updatedAt: Date.now() - 8 * 24 * 60 * 60 * 1000,
          }),
        }),
      ).toMatchObject({ uploadResumes: 0 });
      expect(
        summarizeLocalData({
          ...EMPTY_RAW,
          uploadResumes: resumeJson({ uploadId: '' }),
        }),
      ).toMatchObject({ uploadResumes: 0 });
      expect(
        summarizeLocalData({ ...EMPTY_RAW, uploadResumes: '[broken' }),
      ).toMatchObject({ uploadResumes: 0 });
    });

    test('sums tags across sessions and drops empty sessions', () => {
      const raw: LocalDataRaw = {
        ...EMPTY_RAW,
        tags: JSON.stringify({
          version: 1,
          tags: {
            s1: ['a', 'b', 'c'],
            s2: ['a', 'd'],
            empty: ['', '   '],
            bad: 'nope',
          },
        }),
      };
      expect(summarizeLocalData(raw)).toMatchObject({
        taggedSessions: 2,
        tags: 5,
      });
    });

    test('ignores invalid draft and template entries', () => {
      const raw: LocalDataRaw = {
        ...EMPTY_RAW,
        drafts: JSON.stringify({
          version: 1,
          drafts: {
            good: { text: 'hi', updatedAt: 1 },
            empty: { text: '', updatedAt: 2 },
            bad: null,
          },
        }),
        templates: JSON.stringify({
          version: 1,
          templates: [
            { id: 'ok', title: 'T', text: 'body', createdAt: 1, updatedAt: 1 },
            { id: 'noText', title: 'T', text: '', createdAt: 1, updatedAt: 1 },
            { id: '', title: 'T', text: 'body', createdAt: 1, updatedAt: 1 },
            'nope',
          ],
        }),
      };
      expect(summarizeLocalData(raw)).toMatchObject({
        drafts: 1,
        templates: 1,
      });
    });
  });

  describe('readLocalDataSummary', () => {
    test('reads all six keys and aggregates counts', async () => {
      await seedRaw({
        drafts: JSON.stringify({
          version: 1,
          drafts: { s1: { text: 'draft', updatedAt: 1 } },
        }),
        templates: JSON.stringify({
          version: 1,
          templates: [
            { id: 't1', title: 'A', text: 'a', createdAt: 1, updatedAt: 1 },
          ],
        }),
        bookmarks: JSON.stringify(['s1']),
        tags: JSON.stringify({ version: 1, tags: { s1: ['x', 'y'] } }),
        uploadResumes: resumeJson(),
        outbox: JSON.stringify([{ id: 'o1' }, { id: 'o2' }]),
      });
      jest.clearAllMocks();

      await expect(readLocalDataSummary()).resolves.toEqual({
        drafts: 1,
        templates: 1,
        bookmarks: 1,
        taggedSessions: 1,
        tags: 2,
        uploadResumes: 1,
        outbox: 2,
      });
      expect(AsyncStorage.getItem).toHaveBeenCalledTimes(6);
      expect(AsyncStorage.getItem).toHaveBeenCalledWith(SESSION_DRAFTS_KEY);
      expect(AsyncStorage.getItem).toHaveBeenCalledWith(PROMPT_TEMPLATES_KEY);
      expect(AsyncStorage.getItem).toHaveBeenCalledWith(BOOKMARKS_KEY);
      expect(AsyncStorage.getItem).toHaveBeenCalledWith(TAGS_KEY);
      expect(AsyncStorage.getItem).toHaveBeenCalledWith(UPLOAD_RESUME_KEY);
      expect(AsyncStorage.getItem).toHaveBeenCalledWith(OUTBOX_STORAGE_KEY);
    });

    test('returns zeros when no keys are stored', async () => {
      await expect(readLocalDataSummary()).resolves.toEqual({
        drafts: 0,
        templates: 0,
        bookmarks: 0,
        taggedSessions: 0,
        tags: 0,
        uploadResumes: 0,
        outbox: 0,
      });
    });

    test('keeps the readable keys when a single getItem fails', async () => {
      await seedRaw({
        drafts: JSON.stringify({
          version: 1,
          drafts: { s1: { text: 'draft', updatedAt: 1 } },
        }),
        templates: JSON.stringify({
          version: 1,
          templates: [
            { id: 't1', title: 'A', text: 'a', createdAt: 1, updatedAt: 1 },
          ],
        }),
        bookmarks: JSON.stringify(['s1']),
        tags: JSON.stringify({ version: 1, tags: { s1: ['x'] } }),
        uploadResumes: resumeJson(),
        outbox: JSON.stringify([{ id: 'o1' }]),
      });
      jest
        .mocked(AsyncStorage.getItem)
        .mockRejectedValueOnce(new Error('storage unavailable'));
      // 第一次 getItem 对应 drafts，读取失败按 0 处理，其余 key 照常汇总。
      await expect(readLocalDataSummary()).resolves.toEqual({
        drafts: 0,
        templates: 1,
        bookmarks: 1,
        taggedSessions: 1,
        tags: 1,
        uploadResumes: 1,
        outbox: 1,
      });
    });

    test('returns zeros without throwing when every getItem fails', async () => {
      const mockedGet = jest.mocked(AsyncStorage.getItem);
      for (let i = 0; i < 6; i += 1) {
        mockedGet.mockRejectedValueOnce(new Error('storage unavailable'));
      }
      await expect(readLocalDataSummary()).resolves.toEqual({
        drafts: 0,
        templates: 0,
        bookmarks: 0,
        taggedSessions: 0,
        tags: 0,
        uploadResumes: 0,
        outbox: 0,
      });
    });

    test('tolerates corrupted stored values', async () => {
      await seedRaw({
        drafts: '{broken',
        templates: '{broken',
        bookmarks: '{broken',
        tags: '{broken',
        uploadResumes: '{broken',
        outbox: '{broken',
      });
      await expect(readLocalDataSummary()).resolves.toEqual({
        drafts: 0,
        templates: 0,
        bookmarks: 0,
        taggedSessions: 0,
        tags: 0,
        uploadResumes: 0,
        outbox: 0,
      });
    });
  });

  describe('clear functions', () => {
    async function seedAll() {
      await AsyncStorage.setItem(
        SESSION_DRAFTS_KEY,
        JSON.stringify({
          version: 1,
          drafts: { s1: { text: 'draft', updatedAt: 1 } },
        }),
      );
      await AsyncStorage.setItem(
        PROMPT_TEMPLATES_KEY,
        JSON.stringify({ version: 1, templates: [] }),
      );
      await AsyncStorage.setItem(BOOKMARKS_KEY, JSON.stringify(['s1']));
      await AsyncStorage.setItem(
        TAGS_KEY,
        JSON.stringify({ version: 1, tags: { s1: ['x'] } }),
      );
      await AsyncStorage.setItem(UPLOAD_RESUME_KEY, resumeJson());
      await AsyncStorage.setItem(OUTBOX_STORAGE_KEY, JSON.stringify([{ id: 1 }]));
      await AsyncStorage.setItem(CREDENTIAL_KEY, 'secret');
      jest.clearAllMocks();
    }

    test('clearLocalDrafts only removes the drafts key', async () => {
      await seedAll();
      await clearLocalDrafts();
      expect(AsyncStorage.removeItem).toHaveBeenCalledTimes(1);
      expect(AsyncStorage.removeItem).toHaveBeenCalledWith(SESSION_DRAFTS_KEY);
      await expect(AsyncStorage.getItem(SESSION_DRAFTS_KEY)).resolves.toBeNull();
      await expect(AsyncStorage.getItem(PROMPT_TEMPLATES_KEY)).resolves
        .not.toBeNull();
      await expect(AsyncStorage.getItem(BOOKMARKS_KEY)).resolves.not.toBeNull();
      await expect(AsyncStorage.getItem(TAGS_KEY)).resolves.not.toBeNull();
      await expect(AsyncStorage.getItem(OUTBOX_STORAGE_KEY)).resolves
        .not.toBeNull();
      await expect(AsyncStorage.getItem(CREDENTIAL_KEY)).resolves.toBe('secret');
    });

    test('clearLocalPromptTemplates only removes the templates key', async () => {
      await seedAll();
      await clearLocalPromptTemplates();
      expect(AsyncStorage.removeItem).toHaveBeenCalledTimes(1);
      expect(AsyncStorage.removeItem).toHaveBeenCalledWith(PROMPT_TEMPLATES_KEY);
      await expect(AsyncStorage.getItem(PROMPT_TEMPLATES_KEY)).resolves
        .toBeNull();
      await expect(AsyncStorage.getItem(SESSION_DRAFTS_KEY)).resolves
        .not.toBeNull();
      await expect(AsyncStorage.getItem(BOOKMARKS_KEY)).resolves.not.toBeNull();
      await expect(AsyncStorage.getItem(TAGS_KEY)).resolves.not.toBeNull();
      await expect(AsyncStorage.getItem(OUTBOX_STORAGE_KEY)).resolves
        .not.toBeNull();
      await expect(AsyncStorage.getItem(CREDENTIAL_KEY)).resolves.toBe('secret');
    });

    test('clearLocalBookmarksAndTags only removes bookmarks and tags', async () => {
      await seedAll();
      await clearLocalBookmarksAndTags();
      expect(AsyncStorage.removeItem).toHaveBeenCalledTimes(2);
      expect(AsyncStorage.removeItem).toHaveBeenCalledWith(BOOKMARKS_KEY);
      expect(AsyncStorage.removeItem).toHaveBeenCalledWith(TAGS_KEY);
      await expect(AsyncStorage.getItem(BOOKMARKS_KEY)).resolves.toBeNull();
      await expect(AsyncStorage.getItem(TAGS_KEY)).resolves.toBeNull();
      await expect(AsyncStorage.getItem(SESSION_DRAFTS_KEY)).resolves
        .not.toBeNull();
      await expect(AsyncStorage.getItem(PROMPT_TEMPLATES_KEY)).resolves
        .not.toBeNull();
      await expect(AsyncStorage.getItem(OUTBOX_STORAGE_KEY)).resolves
        .not.toBeNull();
      await expect(AsyncStorage.getItem(CREDENTIAL_KEY)).resolves.toBe('secret');
    });

    test('clearAllLocalData removes the five local keys but keeps outbox and credentials', async () => {
      await seedAll();
      await clearAllLocalData();
      expect(AsyncStorage.removeItem).toHaveBeenCalledTimes(5);
      expect(AsyncStorage.removeItem).toHaveBeenCalledWith(SESSION_DRAFTS_KEY);
      expect(AsyncStorage.removeItem).toHaveBeenCalledWith(PROMPT_TEMPLATES_KEY);
      expect(AsyncStorage.removeItem).toHaveBeenCalledWith(BOOKMARKS_KEY);
      expect(AsyncStorage.removeItem).toHaveBeenCalledWith(TAGS_KEY);
      expect(AsyncStorage.removeItem).toHaveBeenCalledWith(UPLOAD_RESUME_KEY);
      await expect(AsyncStorage.getItem(SESSION_DRAFTS_KEY)).resolves.toBeNull();
      await expect(AsyncStorage.getItem(PROMPT_TEMPLATES_KEY)).resolves
        .toBeNull();
      await expect(AsyncStorage.getItem(BOOKMARKS_KEY)).resolves.toBeNull();
      await expect(AsyncStorage.getItem(TAGS_KEY)).resolves.toBeNull();
      await expect(AsyncStorage.getItem(UPLOAD_RESUME_KEY)).resolves.toBeNull();
      await expect(AsyncStorage.getItem(OUTBOX_STORAGE_KEY)).resolves
        .not.toBeNull();
      await expect(AsyncStorage.getItem(CREDENTIAL_KEY)).resolves.toBe('secret');
    });

    test('removeItem errors propagate from each clear function', async () => {
      jest
        .mocked(AsyncStorage.removeItem)
        .mockRejectedValueOnce(new Error('permission denied'));
      await expect(clearLocalDrafts()).rejects.toThrow('permission denied');

      jest
        .mocked(AsyncStorage.removeItem)
        .mockRejectedValueOnce(new Error('permission denied'));
      await expect(clearLocalPromptTemplates()).rejects.toThrow(
        'permission denied',
      );

      jest
        .mocked(AsyncStorage.removeItem)
        .mockRejectedValueOnce(new Error('permission denied'));
      await expect(clearLocalBookmarksAndTags()).rejects.toThrow(
        'permission denied',
      );

      jest
        .mocked(AsyncStorage.removeItem)
        .mockRejectedValueOnce(new Error('permission denied'));
      await expect(clearAllLocalData()).rejects.toThrow('permission denied');
    });
  });
});
