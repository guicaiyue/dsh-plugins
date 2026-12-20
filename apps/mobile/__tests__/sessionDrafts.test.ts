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
  MAX_SESSION_DRAFTS,
  SESSION_DRAFTS_KEY,
  getDraft,
  parseDrafts,
  readSessionDraft,
  serializeDrafts,
  withDraft,
  withoutDraft,
  writeSessionDraft,
  type DraftMap,
} from '../src/storage/sessionDrafts';

describe('session drafts store', () => {
  beforeEach(async () => {
    await AsyncStorage.removeItem(SESSION_DRAFTS_KEY);
    jest.clearAllMocks();
  });

  describe('parseDrafts', () => {
    test('returns empty map for null, empty, malformed and wrong shapes', () => {
      expect(parseDrafts(null)).toEqual({});
      expect(parseDrafts('')).toEqual({});
      expect(parseDrafts('not json')).toEqual({});
      expect(parseDrafts('[]')).toEqual({});
      expect(parseDrafts('"text"')).toEqual({});
      expect(parseDrafts('{"version":1}')).toEqual({});
      expect(parseDrafts('{"version":1,"drafts":[]}')).toEqual({});
      expect(parseDrafts('{"version":1,"drafts":"nope"}')).toEqual({});
    });

    test('ignores bad entries and keeps valid ones regardless of version', () => {
      const raw = JSON.stringify({
        version: 'whatever',
        drafts: {
          good: { text: 'hello', updatedAt: 123 },
          noText: { updatedAt: 1 },
          emptyText: { text: '', updatedAt: 2 },
          badText: { text: 42, updatedAt: 3 },
          nullEntry: null,
          stringEntry: 'oops',
          badUpdatedAt: { text: 'still ok', updatedAt: 'later' },
        },
      });
      expect(parseDrafts(raw)).toEqual({
        good: { text: 'hello', updatedAt: 123 },
        badUpdatedAt: { text: 'still ok', updatedAt: 0 },
      });
    });

    test('caps oversized data to newest entries', () => {
      const drafts: DraftMap = {};
      for (let i = 0; i < MAX_SESSION_DRAFTS + 3; i += 1) {
        drafts[`s-${i}`] = { text: `t-${i}`, updatedAt: i };
      }
      const parsed = parseDrafts(
        JSON.stringify({ version: 1, drafts }),
      );
      expect(Object.keys(parsed)).toHaveLength(MAX_SESSION_DRAFTS);
      expect(parsed['s-0']).toBeUndefined();
      expect(parsed['s-2']).toBeUndefined();
      expect(parsed['s-3']).toEqual({ text: 't-3', updatedAt: 3 });
      expect(parsed[`s-${MAX_SESSION_DRAFTS + 2}`]).toEqual({
        text: `t-${MAX_SESSION_DRAFTS + 2}`,
        updatedAt: MAX_SESSION_DRAFTS + 2,
      });
    });
  });

  describe('getDraft', () => {
    const map: DraftMap = {
      hit: { text: 'draft text', updatedAt: 10 },
      empty: { text: '', updatedAt: 11 },
    };

    test('returns text on hit and null on miss', () => {
      expect(getDraft(map, 'hit')).toBe('draft text');
      expect(getDraft(map, 'missing')).toBeNull();
      expect(getDraft(map, 'empty')).toBeNull();
      expect(getDraft(map, 'toString')).toBeNull();
    });
  });

  describe('withDraft / withoutDraft', () => {
    test('writes a new draft without mutating the input', () => {
      const base: DraftMap = { a: { text: 'old', updatedAt: 1 } };
      const next = withDraft(base, 'b', 'new text', 100);
      expect(next).toEqual({
        a: { text: 'old', updatedAt: 1 },
        b: { text: 'new text', updatedAt: 100 },
      });
      expect(base).toEqual({ a: { text: 'old', updatedAt: 1 } });
      expect(next).not.toBe(base);
    });

    test('overwrites an existing draft and updates updatedAt', () => {
      const base: DraftMap = { a: { text: 'old', updatedAt: 1 } };
      const next = withDraft(base, 'a', 'updated', 50);
      expect(next).toEqual({ a: { text: 'updated', updatedAt: 50 } });
      expect(base.a).toEqual({ text: 'old', updatedAt: 1 });
    });

    test('empty text removes the session draft without mutating input', () => {
      const base: DraftMap = {
        a: { text: 'keep', updatedAt: 1 },
        b: { text: 'drop', updatedAt: 2 },
      };
      const next = withDraft(base, 'b', '', 3);
      expect(next).toEqual({ a: { text: 'keep', updatedAt: 1 } });
      expect(base).toEqual({
        a: { text: 'keep', updatedAt: 1 },
        b: { text: 'drop', updatedAt: 2 },
      });
      expect(getDraft(next, 'b')).toBeNull();
    });

    test('withoutDraft removes a key and leaves the input untouched', () => {
      const base: DraftMap = {
        a: { text: '1', updatedAt: 1 },
        b: { text: '2', updatedAt: 2 },
      };
      const next = withoutDraft(base, 'a');
      expect(next).toEqual({ b: { text: '2', updatedAt: 2 } });
      expect(base).toEqual({
        a: { text: '1', updatedAt: 1 },
        b: { text: '2', updatedAt: 2 },
      });
      expect(withoutDraft(base, 'missing')).toEqual(base);
    });

    test('keeps at most 50 drafts and evicts the oldest by updatedAt', () => {
      let map: DraftMap = {};
      for (let i = 0; i < MAX_SESSION_DRAFTS; i += 1) {
        map = withDraft(map, `s-${i}`, `text-${i}`, i);
      }
      expect(Object.keys(map)).toHaveLength(MAX_SESSION_DRAFTS);
      expect(map['s-0']).toBeDefined();

      map = withDraft(map, 'newest', 'fresh', 1000);
      const keys = Object.keys(map);
      expect(keys).toHaveLength(MAX_SESSION_DRAFTS);
      expect(map['s-0']).toBeUndefined();
      expect(map.newest).toEqual({ text: 'fresh', updatedAt: 1000 });
      expect(map['s-1']).toBeDefined();
    });

    test('evicts stably among equal updatedAt timestamps', () => {
      let map: DraftMap = {};
      for (let i = 0; i < MAX_SESSION_DRAFTS; i += 1) {
        map = withDraft(map, `s-${i}`, `text-${i}`, 10);
      }
      map = withDraft(map, 'newest', 'fresh', 10);
      const keys = Object.keys(map);
      expect(keys).toHaveLength(MAX_SESSION_DRAFTS);
      // 同时间戳按插入顺序淘汰最旧的 s-0，保留新写入的 newest。
      expect(map['s-0']).toBeUndefined();
      expect(map['s-1']).toBeDefined();
      expect(map.newest).toBeDefined();
    });

    test('overwriting an old draft refreshes it so it is not evicted', () => {
      let map: DraftMap = {};
      for (let i = 0; i < MAX_SESSION_DRAFTS; i += 1) {
        map = withDraft(map, `s-${i}`, `text-${i}`, i);
      }
      map = withDraft(map, 's-0', 'refreshed', 999);
      map = withDraft(map, 'newest', 'fresh', 1000);
      expect(Object.keys(map)).toHaveLength(MAX_SESSION_DRAFTS);
      expect(map['s-0']).toEqual({ text: 'refreshed', updatedAt: 999 });
      expect(map['s-1']).toBeUndefined();
    });
  });

  describe('serializeDrafts', () => {
    test('serializes with version 1 and round-trips through parseDrafts', () => {
      const map: DraftMap = {
        a: { text: 'hello', updatedAt: 1 },
        b: { text: '你好', updatedAt: 2 },
      };
      const raw = serializeDrafts(map);
      expect(JSON.parse(raw)).toEqual({ version: 1, drafts: map });
      expect(parseDrafts(raw)).toEqual(map);
      expect(parseDrafts(serializeDrafts(parseDrafts(raw)))).toEqual(map);
      expect(parseDrafts(serializeDrafts({}))).toEqual({});
    });
  });

  describe('readSessionDraft', () => {
    test('returns null when no draft is stored', async () => {
      await expect(readSessionDraft('s-1')).resolves.toBeNull();
      expect(AsyncStorage.getItem).toHaveBeenCalledWith(SESSION_DRAFTS_KEY);
    });

    test('returns the stored draft text', async () => {
      await AsyncStorage.setItem(
        SESSION_DRAFTS_KEY,
        serializeDrafts({ 's-1': { text: 'saved draft', updatedAt: 1 } }),
      );
      await expect(readSessionDraft('s-1')).resolves.toBe('saved draft');
      await expect(readSessionDraft('s-2')).resolves.toBeNull();
    });

    test('returns null when getItem throws', async () => {
      jest
        .mocked(AsyncStorage.getItem)
        .mockRejectedValueOnce(new Error('storage unavailable'));
      await expect(readSessionDraft('s-1')).resolves.toBeNull();
    });

    test('returns null for corrupted raw data', async () => {
      await AsyncStorage.setItem(SESSION_DRAFTS_KEY, '{broken');
      await expect(readSessionDraft('s-1')).resolves.toBeNull();
    });
  });

  describe('writeSessionDraft', () => {
    test('writes and reads back a draft', async () => {
      await writeSessionDraft('s-1', 'hello draft');
      expect(AsyncStorage.setItem).toHaveBeenCalledWith(
        SESSION_DRAFTS_KEY,
        expect.any(String),
      );
      await expect(readSessionDraft('s-1')).resolves.toBe('hello draft');
    });

    test('clearing text removes the key when the map becomes empty', async () => {
      await writeSessionDraft('s-1', 'hello draft');
      await writeSessionDraft('s-1', '');
      expect(AsyncStorage.removeItem).toHaveBeenCalledWith(SESSION_DRAFTS_KEY);
      await expect(readSessionDraft('s-1')).resolves.toBeNull();
    });

    test('keeps other sessions and updates the map when clearing one', async () => {
      await writeSessionDraft('s-1', 'one');
      await writeSessionDraft('s-2', 'two');
      await writeSessionDraft('s-1', '');
      await expect(readSessionDraft('s-1')).resolves.toBeNull();
      await expect(readSessionDraft('s-2')).resolves.toBe('two');
      expect(AsyncStorage.setItem).toHaveBeenLastCalledWith(
        SESSION_DRAFTS_KEY,
        expect.any(String),
      );
    });

    test('propagates setItem errors to the caller', async () => {
      jest
        .mocked(AsyncStorage.setItem)
        .mockRejectedValueOnce(new Error('disk full'));
      await expect(writeSessionDraft('s-1', 'x')).rejects.toThrow('disk full');
    });

    test('propagates getItem errors to the caller', async () => {
      jest
        .mocked(AsyncStorage.getItem)
        .mockRejectedValueOnce(new Error('storage unavailable'));
      await expect(writeSessionDraft('s-1', 'x')).rejects.toThrow(
        'storage unavailable',
      );
    });

    test('different session ids do not interfere', async () => {
      await writeSessionDraft('s-1', 'first');
      await writeSessionDraft('s-2', 'second');
      await writeSessionDraft('s-1', 'first updated');
      await expect(readSessionDraft('s-1')).resolves.toBe('first updated');
      await expect(readSessionDraft('s-2')).resolves.toBe('second');
      await expect(readSessionDraft('s-3')).resolves.toBeNull();
    });
  });
});
