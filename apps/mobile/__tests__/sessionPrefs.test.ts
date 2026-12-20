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
  BOOKMARKS_KEY,
  MAX_TAG_LENGTH,
  MAX_TAGS_PER_SESSION,
  TAGS_KEY,
  addTag,
  allTags,
  parseBookmarks,
  parseTags,
  readBookmarks,
  readTags,
  removeTag,
  serializeBookmarks,
  serializeTags,
  toggleBookmark,
  withTags,
  writeBookmarks,
  writeTags,
} from '../src/storage/sessionPrefs';

describe('sessionPrefs pure functions', () => {
  test('parseBookmarks tolerates bad input, drops empties and dedupes', () => {
    expect(parseBookmarks(null)).toEqual([]);
    expect(parseBookmarks('')).toEqual([]);
    expect(parseBookmarks('{broken')).toEqual([]);
    expect(parseBookmarks('{"a":1}')).toEqual([]);
    expect(
      parseBookmarks(JSON.stringify(['s1', 1, null, '', '   ', 's2', 's1'])),
    ).toEqual(['s1', 's2']);
  });

  test('serializeBookmarks and parseBookmarks round trip', () => {
    const ids = ['s1', 's2'];
    expect(serializeBookmarks(ids)).toBe('["s1","s2"]');
    expect(parseBookmarks(serializeBookmarks(ids))).toEqual(ids);
  });

  test('toggleBookmark adds, removes and never mutates the input', () => {
    const input = ['s1'];
    const added = toggleBookmark(input, 's2');
    expect(added).toEqual(['s1', 's2']);
    expect(input).toEqual(['s1']);
    expect(added).not.toBe(input);

    const removed = toggleBookmark(added, 's1');
    expect(removed).toEqual(['s2']);
    expect(added).toEqual(['s1', 's2']);

    expect(toggleBookmark(['s1', 's1'], 's1')).toEqual([]);
    expect(toggleBookmark(['s1'], '')).toEqual(['s1']);
  });

  test('parseTags tolerates bad input and cleans entries', () => {
    expect(parseTags(null)).toEqual({});
    expect(parseTags('')).toEqual({});
    expect(parseTags('{broken')).toEqual({});
    expect(parseTags('[]')).toEqual({});
    expect(parseTags(JSON.stringify({ version: 1, tags: [] }))).toEqual({});
    expect(parseTags(JSON.stringify({ tags: { s1: ['工作'] } }))).toEqual({
      s1: ['工作'],
    });

    const long = 'x'.repeat(MAX_TAG_LENGTH + 5);
    const raw = JSON.stringify({
      version: 1,
      tags: {
        s1: ['  工作  ', '工作', '', '   ', 12, null, long, 'alpha', 'beta'],
        s2: [],
        s3: 'not-an-array',
        s4: ['ok'],
        ['__proto__']: ['bad'],
      },
    });
    const parsed = parseTags(raw);
    expect(parsed.s1).toEqual([
      '工作',
      'x'.repeat(MAX_TAG_LENGTH),
      'alpha',
      'beta',
    ]);
    expect(parsed.s2).toBeUndefined();
    expect(parsed.s3).toBeUndefined();
    expect(parsed.s4).toEqual(['ok']);
    expect(Object.prototype.hasOwnProperty.call(parsed, '__proto__')).toBe(
      false,
    );
  });

  test('parseTags caps tags per session and removes empty sessions', () => {
    const raw = JSON.stringify({
      version: 1,
      tags: {
        s1: Array.from({ length: 12 }, (_, i) => `t${i}`),
        empty: [],
      },
    });
    const parsed = parseTags(raw);
    expect(parsed.s1).toHaveLength(MAX_TAGS_PER_SESSION);
    expect(parsed.s1).toEqual(
      Array.from({ length: MAX_TAGS_PER_SESSION }, (_, i) => `t${i}`),
    );
    expect(parsed.empty).toBeUndefined();
  });

  test('serializeTags and parseTags round trip', () => {
    const map = { s1: ['工作', '紧急'], s2: ['个人'] };
    expect(JSON.parse(serializeTags(map))).toEqual({ version: 1, tags: map });
    expect(parseTags(serializeTags(map))).toEqual(map);
  });

  test('addTag trims, dedupes, clamps and respects limits without mutation', () => {
    const original = { s1: ['工作'] };
    const added = addTag(original, 's1', '  紧急  ');
    expect(added).toEqual({ s1: ['工作', '紧急'] });
    expect(original).toEqual({ s1: ['工作'] });
    expect(added).not.toBe(original);
    expect(addTag(added, 's1', '工作')).toEqual(added);

    const long = addTag({}, 's1', `  ${'字'.repeat(MAX_TAG_LENGTH + 5)}  `);
    expect(long.s1).toEqual(['字'.repeat(MAX_TAG_LENGTH)]);

    expect(addTag({}, 's1', '')).toEqual({});
    expect(addTag({}, 's1', '   ')).toEqual({});
    expect(addTag({ s1: ['a'] }, '', 'b')).toEqual({ s1: ['a'] });

    const ten = Array.from(
      { length: MAX_TAGS_PER_SESSION },
      (_, i) => `t${i}`,
    );
    const originalFull = { s1: ten };
    const full = addTag(originalFull, 's1', 'extra');
    expect(full).toEqual({ s1: ten });
    expect(originalFull.s1).toHaveLength(MAX_TAGS_PER_SESSION);
  });

  test('removeTag removes one tag, prunes empty sessions and does not mutate', () => {
    const original = { s1: ['工作', '紧急'], s2: ['个人'] };
    const removed = removeTag(original, 's1', '工作');
    expect(removed).toEqual({ s1: ['紧急'], s2: ['个人'] });
    expect(original).toEqual({ s1: ['工作', '紧急'], s2: ['个人'] });

    expect(removeTag({ s1: ['工作'] }, 's1', '工作')).toEqual({});
    expect(removeTag(original, 's1', '不存在')).toEqual(original);
    expect(removeTag(original, 'missing', '工作')).toEqual(original);
    expect(removeTag(original, 's1', ' 工作 ')).toEqual({
      s1: ['紧急'],
      s2: ['个人'],
    });
  });

  test('withTags replaces tags and deletes empty sessions', () => {
    const original = { s1: ['a'], s2: ['b'] };
    expect(withTags(original, 's1', [' c ', 'c', 'd'])).toEqual({
      s1: ['c', 'd'],
      s2: ['b'],
    });
    expect(withTags(original, 's1', [])).toEqual({ s2: ['b'] });
    expect(original).toEqual({ s1: ['a'], s2: ['b'] });
  });

  test('allTags dedupes and sorts with localeCompare', () => {
    const map = { s1: ['beta', 'alpha'], s2: ['gamma', 'alpha'] };
    expect(allTags(map)).toEqual(['alpha', 'beta', 'gamma']);
    expect(allTags({})).toEqual([]);

    const mixed = { s1: ['工作', '紧急'], s2: ['工作'] };
    const list = allTags(mixed);
    expect(list).toHaveLength(2);
    expect([...list].sort((a, b) => a.localeCompare(b))).toEqual(list);
  });
});

describe('sessionPrefs storage', () => {
  beforeEach(async () => {
    await AsyncStorage.removeItem(BOOKMARKS_KEY);
    await AsyncStorage.removeItem(TAGS_KEY);
    jest.clearAllMocks();
  });

  test('writeBookmarks/readBookmarks round trip and clear on empty', async () => {
    await writeBookmarks(['s1', 's2', 's1', '', '  ']);
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(
      BOOKMARKS_KEY,
      '["s1","s2"]',
    );
    await expect(readBookmarks()).resolves.toEqual(['s1', 's2']);

    await writeBookmarks([]);
    expect(AsyncStorage.removeItem).toHaveBeenCalledWith(BOOKMARKS_KEY);
    await expect(readBookmarks()).resolves.toEqual([]);
  });

  test('writeTags/readTags round trip and clear on empty', async () => {
    const map = { s1: ['工作', '紧急'], s2: ['个人'] };
    await writeTags(map);
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(
      TAGS_KEY,
      serializeTags(map),
    );
    await expect(readTags()).resolves.toEqual(map);

    await writeTags({ s1: [] });
    expect(AsyncStorage.removeItem).toHaveBeenCalledWith(TAGS_KEY);
    await expect(readTags()).resolves.toEqual({});
  });

  test('read errors resolve to empty defaults', async () => {
    jest
      .mocked(AsyncStorage.getItem)
      .mockRejectedValueOnce(new Error('storage unavailable'));
    await expect(readBookmarks()).resolves.toEqual([]);

    jest
      .mocked(AsyncStorage.getItem)
      .mockRejectedValueOnce(new Error('storage unavailable'));
    await expect(readTags()).resolves.toEqual({});
  });

  test('write and clear errors propagate to the caller', async () => {
    jest
      .mocked(AsyncStorage.setItem)
      .mockRejectedValueOnce(new Error('disk full'));
    await expect(writeBookmarks(['s1'])).rejects.toThrow('disk full');

    jest
      .mocked(AsyncStorage.setItem)
      .mockRejectedValueOnce(new Error('disk full'));
    await expect(writeTags({ s1: ['工作'] })).rejects.toThrow('disk full');

    jest
      .mocked(AsyncStorage.removeItem)
      .mockRejectedValueOnce(new Error('permission denied'));
    await expect(writeBookmarks([])).rejects.toThrow('permission denied');
  });

  test('malformed stored data reads back as empty', async () => {
    await AsyncStorage.setItem(BOOKMARKS_KEY, '{broken');
    await AsyncStorage.setItem(TAGS_KEY, JSON.stringify(['bad']));
    await expect(readBookmarks()).resolves.toEqual([]);
    await expect(readTags()).resolves.toEqual({});
  });

  test('bookmarks and tags use separate keys and do not affect each other', async () => {
    await writeBookmarks(['s1']);
    await writeTags({ s1: ['工作'] });
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(
      BOOKMARKS_KEY,
      '["s1"]',
    );
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(
      TAGS_KEY,
      serializeTags({ s1: ['工作'] }),
    );

    await writeBookmarks([]);
    await expect(readBookmarks()).resolves.toEqual([]);
    await expect(readTags()).resolves.toEqual({ s1: ['工作'] });

    await writeTags({});
    await writeBookmarks(['s2']);
    await expect(readBookmarks()).resolves.toEqual(['s2']);
    await expect(readTags()).resolves.toEqual({});
  });
});
