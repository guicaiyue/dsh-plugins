import {
  filterFileEntries,
  findTextMatches,
  sortFileEntries,
  splitHighlightedText,
  type FileViewEntry,
} from '../src/core/fileView';

const entries: FileViewEntry[] = [
  { name: 'README.md', hidden: false, kind: 'file', size: 2048, modified: 300 },
  { name: '.env', hidden: true, kind: 'file', size: 120, modified: 100 },
  { name: 'src', hidden: false, kind: 'folder', modified: 500 },
  { name: 'Assets', hidden: false, kind: 'folder', modified: 200 },
  { name: 'notes.txt', hidden: false, kind: 'file', size: 64, modified: 400 },
  { name: 'img', hidden: true, kind: 'folder', modified: 50 },
];

describe('fileView filterFileEntries', () => {
  const snapshot = JSON.stringify(entries);

  test('filters hidden entries according to showHidden', () => {
    const shown = filterFileEntries(entries, {
      query: '',
      kind: 'all',
      showHidden: false,
    });
    expect(shown.map(entry => entry.name)).toEqual([
      'README.md',
      'src',
      'Assets',
      'notes.txt',
    ]);

    const all = filterFileEntries(entries, {
      query: '',
      kind: 'all',
      showHidden: true,
    });
    expect(all).toHaveLength(6);
  });

  test('filters by kind dir/file/all without mutating input', () => {
    const dirs = filterFileEntries(entries, {
      query: '',
      kind: 'dir',
      showHidden: false,
    });
    expect(dirs.map(entry => entry.name)).toEqual(['src', 'Assets']);

    const files = filterFileEntries(entries, {
      query: '',
      kind: 'file',
      showHidden: true,
    });
    expect(files.map(entry => entry.name)).toEqual([
      'README.md',
      '.env',
      'notes.txt',
    ]);

    expect(JSON.stringify(entries)).toBe(snapshot);
  });

  test('matches name case-insensitively and handles Chinese queries', () => {
    const upper = filterFileEntries(entries, {
      query: 'README',
      kind: 'all',
      showHidden: false,
    });
    expect(upper.map(entry => entry.name)).toEqual(['README.md']);

    const lower = filterFileEntries(entries, {
      query: 'readme',
      kind: 'all',
      showHidden: false,
    });
    expect(lower.map(entry => entry.name)).toEqual(['README.md']);

    const chineseEntries: FileViewEntry[] = [
      { name: '项目说明.md', hidden: false, kind: 'file' },
      { name: '数据目录', hidden: false, kind: 'folder' },
    ];
    const chinese = filterFileEntries(chineseEntries, {
      query: '  说明 ',
      kind: 'all',
      showHidden: false,
    });
    expect(chinese.map(entry => entry.name)).toEqual(['项目说明.md']);
  });

  test('empty query and empty list behave as no filter', () => {
    expect(
      filterFileEntries(entries, {
        query: '   ',
        kind: 'all',
        showHidden: false,
      }),
    ).toHaveLength(4);
    expect(
      filterFileEntries([], { query: 'x', kind: 'all', showHidden: true }),
    ).toEqual([]);
  });

  test('combines hidden, kind and query filters', () => {
    const result = filterFileEntries(entries, {
      query: 'e',
      kind: 'file',
      showHidden: false,
    });
    expect(result.map(entry => entry.name)).toEqual(['README.md', 'notes.txt']);
  });
});

describe('fileView sortFileEntries', () => {
  const snapshot = JSON.stringify(entries);

  test('keeps folders first in both name directions', () => {
    const asc = sortFileEntries(entries, 'name', 'asc');
    expect(asc.map(entry => entry.name)).toEqual([
      'Assets',
      'img',
      'src',
      '.env',
      'notes.txt',
      'README.md',
    ]);

    const desc = sortFileEntries(entries, 'name', 'desc');
    expect(desc.map(entry => entry.name)).toEqual([
      'src',
      'img',
      'Assets',
      'README.md',
      'notes.txt',
      '.env',
    ]);
  });

  test('sorts by size with missing size as zero and name tie-break', () => {
    const items: FileViewEntry[] = [
      { name: 'big', hidden: false, kind: 'file', size: 300 },
      { name: 'missing', hidden: false, kind: 'file' },
      { name: 'small-b', hidden: false, kind: 'file', size: 100 },
      { name: 'small-a', hidden: false, kind: 'file', size: 100 },
      { name: 'folder', hidden: false, kind: 'folder' },
    ];
    const asc = sortFileEntries(items, 'size', 'asc');
    expect(asc.map(entry => entry.name)).toEqual([
      'folder',
      'missing',
      'small-a',
      'small-b',
      'big',
    ]);

    const desc = sortFileEntries(items, 'size', 'desc');
    expect(desc.map(entry => entry.name)).toEqual([
      'folder',
      'big',
      'small-a',
      'small-b',
      'missing',
    ]);
  });

  test('sorts by modified with missing modified as zero and name tie-break', () => {
    const items: FileViewEntry[] = [
      { name: 'new', hidden: false, kind: 'file', modified: 900 },
      { name: 'none', hidden: false, kind: 'file' },
      { name: 'old-b', hidden: false, kind: 'file', modified: 100 },
      { name: 'old-a', hidden: false, kind: 'file', modified: 100 },
      { name: 'dir-none', hidden: false, kind: 'folder' },
      { name: 'dir-new', hidden: false, kind: 'folder', modified: 800 },
    ];
    const asc = sortFileEntries(items, 'modified', 'asc');
    expect(asc.map(entry => entry.name)).toEqual([
      'dir-none',
      'dir-new',
      'none',
      'old-a',
      'old-b',
      'new',
    ]);

    const desc = sortFileEntries(items, 'modified', 'desc');
    expect(desc.map(entry => entry.name)).toEqual([
      'dir-new',
      'dir-none',
      'new',
      'old-a',
      'old-b',
      'none',
    ]);
  });

  test('returns a new array and leaves input untouched', () => {
    const result = sortFileEntries(entries, 'name', 'asc');
    expect(result).not.toBe(entries);
    expect(JSON.stringify(entries)).toBe(snapshot);
  });

  test('handles empty list', () => {
    expect(sortFileEntries([], 'size', 'desc')).toEqual([]);
  });
});

describe('fileView findTextMatches', () => {
  test('finds case-insensitive non-overlapping matches with positions', () => {
    const result = findTextMatches('Hello hello HELLO', 'hello');
    expect(result).toEqual({ count: 3, positions: [0, 6, 12] });

    expect(findTextMatches('aaaa', 'aa')).toEqual({
      count: 2,
      positions: [0, 2],
    });
  });

  test('handles Chinese and partial queries', () => {
    expect(findTextMatches('文件浏览与文件预览', '文件')).toEqual({
      count: 2,
      positions: [0, 5],
    });
  });

  test('treats regex special characters literally', () => {
    const text = 'a.b a+b [x] (y) a*b? c^d$ e|f g\\h';
    expect(findTextMatches(text, 'a.b')).toEqual({ count: 1, positions: [0] });
    expect(findTextMatches(text, 'a+b')).toEqual({ count: 1, positions: [4] });
    expect(findTextMatches(text, '[x]')).toEqual({ count: 1, positions: [8] });
    expect(findTextMatches(text, 'a*b?')).toEqual({
      count: 1,
      positions: [16],
    });
    expect(findTextMatches(text, 'g\\h')).toEqual({
      count: 1,
      positions: [30],
    });
    expect(findTextMatches(text, '.*')).toEqual({ count: 0, positions: [] });
  });

  test('returns empty result for empty query or empty text', () => {
    expect(findTextMatches('abc', '')).toEqual({ count: 0, positions: [] });
    expect(findTextMatches('abc', '   ')).toEqual({
      count: 0,
      positions: [],
    });
    expect(findTextMatches('', 'a')).toEqual({ count: 0, positions: [] });
  });
});

describe('fileView splitHighlightedText', () => {
  test('returns a single non-matching segment for empty query', () => {
    expect(splitHighlightedText('hello', '')).toEqual([
      { text: 'hello', match: false },
    ]);
    expect(splitHighlightedText('', '')).toEqual([
      { text: '', match: false },
    ]);
  });

  test('highlights matches and preserves all characters', () => {
    const text = 'Hello hello HELLO!';
    const segments = splitHighlightedText(text, 'hello');
    expect(segments).toEqual([
      { text: 'Hello', match: true },
      { text: ' ', match: false },
      { text: 'hello', match: true },
      { text: ' ', match: false },
      { text: 'HELLO', match: true },
      { text: '!', match: false },
    ]);
    expect(segments.map(segment => segment.text).join('')).toBe(text);
  });

  test('handles matches at both edges without empty segments', () => {
    expect(splitHighlightedText('abcabc', 'abc')).toEqual([
      { text: 'abc', match: true },
      { text: 'abc', match: true },
    ]);
    expect(splitHighlightedText('abcxyz', 'abc')).toEqual([
      { text: 'abc', match: true },
      { text: 'xyz', match: false },
    ]);
    expect(splitHighlightedText('xyzabc', 'abc')).toEqual([
      { text: 'xyz', match: false },
      { text: 'abc', match: true },
    ]);
  });

  test('handles Chinese and regex special characters without losing text', () => {
    const text = '查看文件.txt，再查看文件.md';
    const segments = splitHighlightedText(text, '文件.');
    expect(segments.map(segment => segment.text).join('')).toBe(text);
    expect(segments.filter(segment => segment.match).map(s => s.text)).toEqual([
      '文件.',
      '文件.',
    ]);

    const regexText = 'x [a] y [a] z';
    const regexSegments = splitHighlightedText(regexText, '[a]');
    expect(regexSegments.map(segment => segment.text).join('')).toBe(regexText);
    expect(regexSegments.filter(segment => segment.match)).toHaveLength(2);
  });

  test('returns a single non-matching segment when there are no matches', () => {
    expect(splitHighlightedText('abcdef', 'zzz')).toEqual([
      { text: 'abcdef', match: false },
    ]);
    expect(splitHighlightedText('', 'x')).toEqual([
      { text: '', match: false },
    ]);
  });
});
