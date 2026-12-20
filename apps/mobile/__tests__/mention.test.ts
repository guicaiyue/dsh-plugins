import {
  MENTION_QUERY_MAX_CHARS,
  appendReferenceToken,
  fileReferenceToken,
  normalizeMentionQuery,
  sessionReferenceToken,
} from '../src/core/mention';
import type {
  FileReferenceItem,
  SessionReferenceItem,
} from '../src/types/api';

describe('mention helpers', () => {
  test('appendReferenceToken appends to empty input', () => {
    expect(appendReferenceToken('', '@docs')).toBe('@docs ');
  });

  test('appendReferenceToken inserts a space when input does not end with whitespace', () => {
    expect(appendReferenceToken('hello', '@docs')).toBe('hello @docs ');
  });

  test('appendReferenceToken does not duplicate trailing whitespace', () => {
    expect(appendReferenceToken('hello ', '@docs')).toBe('hello @docs ');
    expect(appendReferenceToken('hello\n', '@docs')).toBe('hello\n@docs ');
    expect(appendReferenceToken('hello\t', '@docs')).toBe('hello\t@docs ');
  });

  test('appendReferenceToken preserves existing content without trimming', () => {
    expect(appendReferenceToken('  indented  ', '@a')).toBe(
      '  indented  @a ',
    );
    expect(appendReferenceToken('line1\nline2', '@a')).toBe(
      'line1\nline2 @a ',
    );
  });

  test('appendReferenceToken returns input unchanged for empty or blank token', () => {
    expect(appendReferenceToken('hello', '')).toBe('hello');
    expect(appendReferenceToken('hello', '   ')).toBe('hello');
    expect(appendReferenceToken('', '')).toBe('');
    expect(appendReferenceToken('hello ', '\n\t')).toBe('hello ');
  });

  test('fileReferenceToken prefixes the path with @', () => {
    const item: FileReferenceItem = {
      path: '/mock/workspace/notes.txt',
      kind: 'file',
    };
    expect(fileReferenceToken(item)).toBe('@/mock/workspace/notes.txt');
    const dir: FileReferenceItem = {
      path: '/mock/workspace/docs',
      kind: 'directory',
    };
    expect(fileReferenceToken(dir)).toBe('@/mock/workspace/docs');
  });

  test('sessionReferenceToken returns mention verbatim', () => {
    const item: SessionReferenceItem = {
      sessionId: 's-1',
      label: 'Mock 会话',
      mention: '@[Mock 会话](dsh-session:s-1)',
      cwd: '/mock/workspace',
      createdAt: 1766000000000,
    };
    expect(sessionReferenceToken(item)).toBe('@[Mock 会话](dsh-session:s-1)');
    // 即使 label / sessionId 与 mention 不一致，也原样返回 mention。
    expect(
      sessionReferenceToken({
        ...item,
        label: '另一个名字',
        mention: '@[自定义](dsh-session:custom)',
      }),
    ).toBe('@[自定义](dsh-session:custom)');
  });

  test('normalizeMentionQuery trims and truncates at 200 chars', () => {
    expect(normalizeMentionQuery('')).toBe('');
    expect(normalizeMentionQuery('  notes  ')).toBe('notes');
    expect(normalizeMentionQuery('   ')).toBe('');
    const long = 'a'.repeat(250);
    const normalized = normalizeMentionQuery(long);
    expect(normalized).toHaveLength(MENTION_QUERY_MAX_CHARS);
    expect(normalized).toBe('a'.repeat(200));
    expect(normalizeMentionQuery(`  ${'b'.repeat(230)}  `)).toHaveLength(200);
  });
});
