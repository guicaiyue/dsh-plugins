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
  MAX_PROMPT_TEMPLATES,
  MAX_TEMPLATE_TEXT,
  MAX_TEMPLATE_TITLE,
  PROMPT_TEMPLATES_KEY,
  addTemplate,
  findTemplate,
  makeTemplate,
  parseTemplates,
  readPromptTemplates,
  removeTemplate,
  serializeTemplates,
  templateTitleFromText,
  writePromptTemplates,
  type PromptTemplate,
} from '../src/storage/promptTemplates';

function tpl(
  id: string,
  overrides: Partial<PromptTemplate> = {},
): PromptTemplate {
  return {
    id,
    title: `标题-${id}`,
    text: `正文-${id}`,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

describe('prompt templates store', () => {
  beforeEach(async () => {
    await AsyncStorage.removeItem(PROMPT_TEMPLATES_KEY);
    jest.clearAllMocks();
  });

  describe('parseTemplates', () => {
    test('returns empty array for null, empty, malformed and wrong shapes', () => {
      expect(parseTemplates(null)).toEqual([]);
      expect(parseTemplates('')).toEqual([]);
      expect(parseTemplates('not json')).toEqual([]);
      expect(parseTemplates('"text"')).toEqual([]);
      expect(parseTemplates('42')).toEqual([]);
      expect(parseTemplates('{}')).toEqual([]);
      expect(parseTemplates('{"version":1,"templates":{}}')).toEqual([]);
      expect(parseTemplates('{"version":1,"templates":"nope"}')).toEqual([]);
    });

    test('accepts a bare array as well as the versioned envelope', () => {
      const one = tpl('a');
      expect(parseTemplates(JSON.stringify([one]))).toEqual([one]);
      expect(
        parseTemplates(JSON.stringify({ version: 1, templates: [one] })),
      ).toEqual([one]);
    });

    test('drops bad entries and normalizes numeric fields', () => {
      const raw = JSON.stringify({
        version: 1,
        templates: [
          { id: 'good', title: ' 你好 ', text: ' 内容 ', createdAt: 5, updatedAt: 6 },
          { id: '', title: 'x', text: 'y' },
          { id: '   ', title: 'x', text: 'y' },
          { id: 42, title: 'x', text: 'y' },
          { title: 'x', text: 'y' },
          { id: 'noTitle', text: 'y' },
          { id: 'blankTitle', title: '   ', text: 'y' },
          { id: 'noText', title: 'x' },
          { id: 'blankText', title: 'x', text: '  \n ' },
          { id: 'badDate', title: 'x', text: 'y', createdAt: 'later', updatedAt: null },
          null,
          'oops',
          [],
          // eslint-disable-next-line no-sparse-arrays
        ],
      });
      expect(parseTemplates(raw)).toEqual([
        { id: 'good', title: '你好', text: '内容', createdAt: 5, updatedAt: 6 },
        { id: 'badDate', title: 'x', text: 'y', createdAt: 0, updatedAt: 0 },
      ]);
    });

    test('truncates title to 40 and text to 4000', () => {
      const raw = JSON.stringify({
        version: 1,
        templates: [
          {
            id: 'long',
            title: 'a'.repeat(MAX_TEMPLATE_TITLE + 10),
            text: 'b'.repeat(MAX_TEMPLATE_TEXT + 20),
          },
        ],
      });
      const [parsed] = parseTemplates(raw);
      expect(parsed.title).toHaveLength(MAX_TEMPLATE_TITLE);
      expect(parsed.text).toHaveLength(MAX_TEMPLATE_TEXT);
      expect(parsed.title).toBe('a'.repeat(MAX_TEMPLATE_TITLE));
      expect(parsed.text).toBe('b'.repeat(MAX_TEMPLATE_TEXT));
    });

    test('keeps the first occurrence of duplicate ids', () => {
      const raw = JSON.stringify({
        version: 1,
        templates: [
          tpl('dup', { title: 'first', text: 'one' }),
          tpl('dup', { title: 'second', text: 'two' }),
          tpl('other'),
        ],
      });
      const parsed = parseTemplates(raw);
      expect(parsed.map(item => item.id)).toEqual(['dup', 'other']);
      expect(parsed[0]).toMatchObject({ title: 'first', text: 'one' });
    });

    test('keeps at most 30 entries (first 30 in array order)', () => {
      const templates = Array.from({ length: MAX_PROMPT_TEMPLATES + 5 }, (_, i) =>
        tpl(`t-${i}`, { createdAt: i, updatedAt: i }),
      );
      const parsed = parseTemplates(
        JSON.stringify({ version: 1, templates }),
      );
      expect(parsed).toHaveLength(MAX_PROMPT_TEMPLATES);
      expect(parsed[0].id).toBe('t-0');
      expect(parsed[MAX_PROMPT_TEMPLATES - 1].id).toBe(
        `t-${MAX_PROMPT_TEMPLATES - 1}`,
      );
    });
  });

  describe('makeTemplate', () => {
    test('trims fields and uses now for both timestamps', () => {
      expect(makeTemplate(' id ', ' 标题 ', ' 正文 ', 123)).toEqual({
        id: 'id',
        title: '标题',
        text: '正文',
        createdAt: 123,
        updatedAt: 123,
      });
    });

    test('returns null for empty id/title/text', () => {
      expect(makeTemplate('', '标题', '正文')).toBeNull();
      expect(makeTemplate('   ', '标题', '正文')).toBeNull();
      expect(makeTemplate('id', '', '正文')).toBeNull();
      expect(makeTemplate('id', '  ', '正文')).toBeNull();
      expect(makeTemplate('id', '标题', '')).toBeNull();
      expect(makeTemplate('id', '标题', ' \n ')).toBeNull();
    });

    test('clamps oversized title and text', () => {
      const made = makeTemplate(
        'id',
        'a'.repeat(MAX_TEMPLATE_TITLE + 1),
        'b'.repeat(MAX_TEMPLATE_TEXT + 1),
        7,
      );
      expect(made).not.toBeNull();
      expect(made?.title).toBe('a'.repeat(MAX_TEMPLATE_TITLE));
      expect(made?.text).toBe('b'.repeat(MAX_TEMPLATE_TEXT));
    });
  });

  describe('addTemplate', () => {
    test('prepends the new template without mutating input', () => {
      const base: PromptTemplate[] = [tpl('old', { createdAt: 1 })];
      const next = addTemplate(base, { id: 'new', title: '新', text: '内容' }, 10);
      expect(next.map(item => item.id)).toEqual(['new', 'old']);
      expect(next[0]).toMatchObject({
        id: 'new',
        title: '新',
        text: '内容',
        createdAt: 10,
        updatedAt: 10,
      });
      expect(base).toEqual([tpl('old', { createdAt: 1 })]);
      expect(next).not.toBe(base);
    });

    test('returns a fresh copy for invalid input without changing list', () => {
      const base: PromptTemplate[] = [tpl('a')];
      const next = addTemplate(base, { id: 'x', title: '  ', text: '正文' }, 10);
      expect(next).toEqual(base);
      expect(next).not.toBe(base);
      expect(
        addTemplate(base, { id: '', title: '标题', text: '正文' }, 10),
      ).toEqual(base);
      expect(
        addTemplate(base, { id: 'x', title: '标题', text: '' }, 10),
      ).toEqual(base);
    });

    test('replaces an existing id instead of duplicating it', () => {
      const base: PromptTemplate[] = [
        tpl('a', { title: '旧标题' }),
        tpl('b'),
      ];
      const next = addTemplate(base, { id: 'a', title: '新标题', text: '新正文' }, 20);
      expect(next.map(item => item.id)).toEqual(['a', 'b']);
      expect(next[0].title).toBe('新标题');
      expect(next[0].createdAt).toBe(20);
    });

    test('keeps at most 30 templates and evicts the oldest createdAt', () => {
      let list: PromptTemplate[] = [];
      for (let i = 0; i < MAX_PROMPT_TEMPLATES; i += 1) {
        list.push(tpl(`t-${i}`, { createdAt: i, updatedAt: i }));
      }
      const before = [...list];
      const next = addTemplate(
        list,
        { id: 'fresh', title: '最新', text: '最新正文' },
        1000,
      );
      expect(next).toHaveLength(MAX_PROMPT_TEMPLATES);
      expect(next[0].id).toBe('fresh');
      expect(findTemplate(next, 't-0')).toBeNull();
      expect(findTemplate(next, 't-1')).not.toBeNull();
      expect(list).toEqual(before);
    });

    test('evicts the later entry among equal createdAt timestamps', () => {
      let list: PromptTemplate[] = [];
      for (let i = 0; i < MAX_PROMPT_TEMPLATES; i += 1) {
        list.push(tpl(`t-${i}`, { createdAt: 5, updatedAt: 5 }));
      }
      const next = addTemplate(
        list,
        { id: 'fresh', title: '最新', text: '最新正文' },
        5,
      );
      expect(next).toHaveLength(MAX_PROMPT_TEMPLATES);
      expect(next[0].id).toBe('fresh');
      expect(findTemplate(next, 't-0')).not.toBeNull();
      expect(findTemplate(next, `t-${MAX_PROMPT_TEMPLATES - 1}`)).toBeNull();
    });
  });

  describe('removeTemplate / findTemplate', () => {
    const list: PromptTemplate[] = [tpl('a'), tpl('b', { title: '乙' })];

    test('removes by id without mutating the input', () => {
      const next = removeTemplate(list, 'a');
      expect(next.map(item => item.id)).toEqual(['b']);
      expect(list.map(item => item.id)).toEqual(['a', 'b']);
      expect(removeTemplate(list, 'missing')).toEqual(list);
      expect(removeTemplate(list, 'missing')).not.toBe(list);
    });

    test('finds by id and returns null when missing', () => {
      expect(findTemplate(list, 'b')).toEqual(tpl('b', { title: '乙' }));
      expect(findTemplate(list, 'missing')).toBeNull();
    });
  });

  describe('templateTitleFromText', () => {
    test('uses the first non-empty trimmed line', () => {
      expect(templateTitleFromText('第一行\n第二行')).toBe('第一行');
      expect(templateTitleFromText('   \n\n  真正的首行  \n后续')).toBe(
        '真正的首行',
      );
      expect(templateTitleFromText('  前后空白  ')).toBe('前后空白');
    });

    test('truncates to 40 characters', () => {
      expect(templateTitleFromText('字'.repeat(MAX_TEMPLATE_TITLE + 5))).toBe(
        '字'.repeat(MAX_TEMPLATE_TITLE),
      );
    });

    test('returns empty string for empty or whitespace-only text', () => {
      expect(templateTitleFromText('')).toBe('');
      expect(templateTitleFromText('  \n\t  ')).toBe('');
    });
  });

  describe('serializeTemplates', () => {
    test('serializes with version 1 and round-trips idempotently', () => {
      const list: PromptTemplate[] = [
        tpl('a', { title: '你好', text: '写了点什么', createdAt: 1, updatedAt: 2 }),
        tpl('b', { title: 'B', text: 'body', createdAt: 3, updatedAt: 4 }),
      ];
      const raw = serializeTemplates(list);
      expect(JSON.parse(raw)).toEqual({ version: 1, templates: list });
      expect(parseTemplates(raw)).toEqual(list);
      expect(parseTemplates(serializeTemplates(parseTemplates(raw)))).toEqual(
        list,
      );
      expect(parseTemplates(serializeTemplates([]))).toEqual([]);
    });
  });

  describe('readPromptTemplates', () => {
    test('returns empty array when nothing is stored', async () => {
      await expect(readPromptTemplates()).resolves.toEqual([]);
      expect(AsyncStorage.getItem).toHaveBeenCalledWith(PROMPT_TEMPLATES_KEY);
    });

    test('returns stored templates', async () => {
      const list = [tpl('a')];
      await AsyncStorage.setItem(PROMPT_TEMPLATES_KEY, serializeTemplates(list));
      await expect(readPromptTemplates()).resolves.toEqual(list);
    });

    test('returns empty array when getItem throws or data is corrupted', async () => {
      jest
        .mocked(AsyncStorage.getItem)
        .mockRejectedValueOnce(new Error('storage unavailable'));
      await expect(readPromptTemplates()).resolves.toEqual([]);

      await AsyncStorage.setItem(PROMPT_TEMPLATES_KEY, '{broken');
      await expect(readPromptTemplates()).resolves.toEqual([]);
    });
  });

  describe('writePromptTemplates', () => {
    test('writes and reads back a list', async () => {
      const list = [tpl('a')];
      await writePromptTemplates(list);
      expect(AsyncStorage.setItem).toHaveBeenCalledWith(
        PROMPT_TEMPLATES_KEY,
        expect.any(String),
      );
      await expect(readPromptTemplates()).resolves.toEqual(list);
    });

    test('removes the key when writing an empty list', async () => {
      await writePromptTemplates([tpl('a')]);
      await writePromptTemplates([]);
      expect(AsyncStorage.removeItem).toHaveBeenCalledWith(PROMPT_TEMPLATES_KEY);
      await expect(readPromptTemplates()).resolves.toEqual([]);
    });

    test('propagates setItem and removeItem errors to the caller', async () => {
      jest
        .mocked(AsyncStorage.setItem)
        .mockRejectedValueOnce(new Error('disk full'));
      await expect(writePromptTemplates([tpl('a')])).rejects.toThrow(
        'disk full',
      );

      jest
        .mocked(AsyncStorage.removeItem)
        .mockRejectedValueOnce(new Error('permission denied'));
      await expect(writePromptTemplates([])).rejects.toThrow(
        'permission denied',
      );
    });
  });
});
