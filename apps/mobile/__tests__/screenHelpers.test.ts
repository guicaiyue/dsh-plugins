import { ApiError } from '../src/api/client';
import { b64Encode, utf8Encode } from '../src/core/bytes';
import type { SessionRow } from '../src/types/api';
import {
  MAX_PREVIEW_CHARS as EXT_MAX_PREVIEW_CHARS,
  decodeDevPreview,
  decodePreview as decodeExtensionPreview,
  formatCapabilities,
  formatDetailValue,
  hasBinaryExtension,
  summarizeValue,
} from '../src/screens/components/extensionHelpers';
import {
  MAX_PREVIEW_CHARS,
  baseName,
  decodePreview,
  describeError,
  extensionOf,
  formatBytes,
  formatTime,
  isImagePreview,
  isTextPreview,
  joinName,
  mimeForSave,
  normalizeContentType,
  validateName,
} from '../src/screens/components/fileHelpers';
import {
  badgesOf,
  formatReadTime,
  readPositionOf,
  readPositionText,
  unreadKind,
} from '../src/screens/components/sessionHelpers';

const sessionRow = (extra: Partial<SessionRow> = {}): SessionRow => ({
  sessionId: 's1',
  title: '会话',
  running: false,
  ...extra,
});

describe('fileHelpers', () => {
  test('validateName rejects empty, dot segments and separators', () => {
    expect(validateName('')).toBe('文件名不能为空');
    expect(validateName('   ')).toBe('文件名不能为空');
    expect(validateName('.')).not.toBeNull();
    expect(validateName('..')).not.toBeNull();
    expect(validateName('a/b')).not.toBeNull();
    expect(validateName('a\\b')).not.toBeNull();
    expect(validateName(' ok.txt ')).toBeNull();
  });

  test('path and content type helpers normalize input', () => {
    expect(baseName('/a/b/c.txt')).toBe('c.txt');
    expect(baseName('plain')).toBe('plain');
    expect(joinName('/a', 'b')).toBe('/a/b');
    expect(joinName('/a/', 'b')).toBe('/a/b');
    expect(extensionOf('Report.TXT')).toBe('txt');
    expect(extensionOf('noext')).toBe('');
    expect(normalizeContentType(' Text/Plain ; charset=utf-8')).toBe(
      'text/plain',
    );
    expect(normalizeContentType(undefined)).toBe('');
  });

  test('formatBytes and formatTime format values', () => {
    expect(formatBytes(undefined)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB');
    expect(formatTime(undefined)).toBe('');
    expect(formatTime(Number.NaN)).toBe('');
    const stamp = new Date(2024, 0, 2, 3, 4).getTime();
    expect(formatTime(stamp)).toBe('2024-01-02 03:04');
  });

  test('mime and preview classifiers prefer contentType then extension', () => {
    expect(mimeForSave('a.json', 'application/json; charset=utf-8')).toBe(
      'application/json',
    );
    expect(mimeForSave('a.json', '')).toBe('application/json');
    expect(mimeForSave('a.unknown', undefined)).toBe(
      'application/octet-stream',
    );
    expect(isImagePreview('a.png', undefined)).toBe(true);
    expect(isImagePreview('a.svg', undefined)).toBe(false);
    expect(isImagePreview('a.bin', 'image/png')).toBe(true);
    expect(isImagePreview('a.svg', 'image/svg+xml')).toBe(false);
    expect(isTextPreview('a.md', undefined)).toBe(true);
    expect(isTextPreview('a.bin', undefined)).toBe(false);
    expect(isTextPreview('a.bin', 'application/json')).toBe(true);
    expect(isTextPreview('a.json', 'application/octet-stream')).toBe(false);
  });

  test('decodePreview distinguishes empty, image, binary and text', () => {
    expect(decodePreview(new Uint8Array(), 'a.txt', undefined)).toEqual({
      kind: 'empty',
      text: '',
      truncated: false,
    });
    expect(decodePreview(utf8Encode('hi'), 'a.png', undefined)).toEqual({
      kind: 'image',
      text: '',
      truncated: false,
    });
    expect(decodePreview(utf8Encode('hi'), 'a.bin', undefined)).toEqual({
      kind: 'binary',
      text: '',
      truncated: false,
    });
    const withBom = decodePreview(
      utf8Encode('\uFEFFhello'),
      'a.txt',
      undefined,
    );
    expect(withBom).toEqual({
      kind: 'text',
      text: 'hello',
      truncated: false,
    });
    const long = decodePreview(
      utf8Encode('x'.repeat(MAX_PREVIEW_CHARS + 5)),
      'a.txt',
      undefined,
    );
    expect(long.kind).toBe('text');
    expect(long.truncated).toBe(true);
    expect(long.text).toHaveLength(MAX_PREVIEW_CHARS);
  });

  test('describeError maps known ApiError codes and falls back', () => {
    expect(
      describeError(new ApiError(409, 'file-exists', '目标文件名已存在')),
    ).toBe('目标文件名已存在（file-exists）');
    expect(describeError(new ApiError(400, 'unknown-code', '未知错误'))).toBe(
      '未知错误',
    );
    expect(describeError(new Error('boom'))).toBe('boom');
    expect(describeError('plain')).toBe('plain');
  });
});

describe('extensionHelpers', () => {
  test('summarizeValue and formatCapabilities shrink unknown values', () => {
    expect(summarizeValue(null)).toBe('—');
    expect(summarizeValue('  ')).toBe('—');
    expect(summarizeValue([])).toBe('无');
    expect(summarizeValue(['a', { b: 1 }])).toBe('a、{"b":1}');
    expect(summarizeValue({ a: 1 })).toBe('{"a":1}');
    expect(summarizeValue(42)).toBe('42');
    expect(formatCapabilities('x'.repeat(200))).toBe(
      `${'x'.repeat(160)}…`,
    );
  });

  test('formatDetailValue keeps readable shapes', () => {
    expect(formatDetailValue(undefined)).toBe('—');
    expect(formatDetailValue('   ')).toBe('—');
    expect(formatDetailValue(['a', 'b'])).toBe('a、b');
    expect(formatDetailValue([])).toBe('—');
    expect(formatDetailValue({ a: 1 })).toBe('{\n  "a": 1\n}');
  });

  test('base64 preview decoding and binary extension detection', () => {
    const encoded = b64Encode(utf8Encode('hello'));
    expect(hasBinaryExtension('dir/IMAGE.PNG')).toBe(true);
    expect(hasBinaryExtension('dir/notes.txt')).toBe(false);
    expect(decodeExtensionPreview(encoded)).toEqual({
      binary: false,
      text: 'hello',
      truncated: false,
    });
    expect(decodeExtensionPreview('')).toEqual({
      binary: false,
      text: '',
      truncated: false,
    });
    expect(decodeExtensionPreview('!!!')).toEqual({
      binary: true,
      text: '',
      truncated: false,
    });
    expect(decodeDevPreview('a.png', encoded)).toEqual({
      binary: true,
      text: '',
      truncated: false,
    });
    expect(decodeDevPreview('a.txt', encoded)).toEqual({
      binary: false,
      text: 'hello',
      truncated: false,
    });
    expect(EXT_MAX_PREVIEW_CHARS).toBe(20000);
  });
});

describe('sessionHelpers', () => {
  test('unreadKind prioritizes lastTurnError over completed', () => {
    expect(unreadKind(sessionRow())).toBeNull();
    expect(unreadKind(sessionRow({ completed: true }))).toBe('success');
    expect(unreadKind(sessionRow({ lastTurnError: 'boom' }))).toBe('failure');
    expect(
      unreadKind(sessionRow({ completed: true, lastTurnError: 'boom' })),
    ).toBe('failure');
  });

  test('readPositionOf validates lastTurn fields', () => {
    expect(readPositionOf(sessionRow())).toBeNull();
    expect(readPositionOf(sessionRow({ lastTurn: { turn: 'x' } }))).toBeNull();
    expect(
      readPositionOf(
        sessionRow({
          lastTurn: {
            turn: 3,
            status: 'failed',
            endedAt: 1700000000000,
            message: ' 错误 ',
          },
        }),
      ),
    ).toEqual({
      turn: 3,
      status: 'failed',
      endedAt: 1700000000000,
      message: '错误',
    });
  });

  test('readPositionText joins turn, status and time', () => {
    const today = new Date();
    today.setHours(10, 5, 0, 0);
    expect(
      readPositionText(
        sessionRow({
          lastTurn: {
            turn: 2,
            status: 'completed',
            endedAt: today.getTime(),
          },
        }),
      ),
    ).toBe('第 2 轮 · 已完成 · 10:05');
    expect(
      readPositionText(sessionRow({ lastTurn: { message: '只有消息' } })),
    ).toBe('');
  });

  test('formatReadTime returns empty for invalid timestamps', () => {
    expect(formatReadTime(Number.NaN)).toBe('');
    const past = new Date(2024, 0, 2, 9, 7).getTime();
    expect(formatReadTime(past)).toBe('01-02 09:07');
  });

  test('badgesOf orders badges and caps at five', () => {
    expect(
      badgesOf(sessionRow({ completed: true, pinned: true }), false, true).map(
        badge => badge.label,
      ),
    ).toEqual(['书签', '未读', '已完成', '置顶']);

    const archived = badgesOf(
      sessionRow({ pinned: true, completed: true }),
      true,
    ).map(badge => badge.label);
    expect(archived).not.toContain('置顶');
    expect(archived).toContain('已归档');

    const many = badgesOf(
      sessionRow({
        running: true,
        pendingInteraction: { kind: 'question' },
        lastTurnError: 'boom',
        pinned: true,
        scheduled: true,
        origin: 'subagent',
      }),
      false,
    );
    expect(many).toHaveLength(5);
    expect(many.map(badge => badge.label)).toEqual([
      '未读',
      '运行中',
      '待处理',
      '失败',
      '置顶',
    ]);
  });
});
