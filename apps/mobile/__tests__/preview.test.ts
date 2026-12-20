import { looksBinary, safeJson } from '../src/core/preview';

describe('safeJson', () => {
  test('serializes plain JSON values', () => {
    expect(safeJson({ a: 1, b: ['x', null] })).toBe(
      '{"a":1,"b":["x",null]}',
    );
    expect(safeJson([1, 2])).toBe('[1,2]');
    expect(safeJson('hi')).toBe('"hi"');
    expect(safeJson(0)).toBe('0');
    expect(safeJson(null)).toBe('null');
    expect(safeJson(false)).toBe('false');
  });

  test('matches JSON.stringify special numeric and object behavior', () => {
    expect(safeJson(NaN)).toBe('null');
    expect(safeJson(Infinity)).toBe('null');
    expect(safeJson(new Map([['a', 1]]))).toBe('{}');
  });

  test('falls back to String when JSON.stringify returns undefined', () => {
    const fn = function named() {};
    expect(safeJson(undefined)).toBe('undefined');
    expect(safeJson(() => 1)).toBe('() => 1');
    expect(safeJson(Symbol('s'))).toBe('Symbol(s)');
    expect(safeJson(fn)).toBe(String(fn));
    expect(safeJson({ toJSON: () => undefined })).toBe('[object Object]');
  });

  test('falls back to String when JSON.stringify throws', () => {
    expect(safeJson(10n)).toBe('10');
    const circular: { self?: unknown } = {};
    circular.self = circular;
    expect(safeJson(circular)).toBe('[object Object]');
    const throwing = {
      toJSON: () => {
        throw new Error('nope');
      },
    };
    expect(safeJson(throwing)).toBe('[object Object]');
  });
});

describe('looksBinary', () => {
  const bytes = (values: number[]) => Uint8Array.from(values);

  test('treats empty input and plain ASCII text as text', () => {
    expect(looksBinary(bytes([]), '')).toBe(false);
    expect(looksBinary(bytes([0x68, 0x65, 0x6c, 0x6c, 0x6f]), 'hello')).toBe(
      false,
    );
  });

  test('allows tab, newline, carriage return, form feed and space', () => {
    expect(
      looksBinary(
        bytes([0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0x41]),
        'line\ttext\r\n',
      ),
    ).toBe(false);
  });

  test('treats decoded replacement characters as binary', () => {
    expect(looksBinary(bytes([]), '\uFFFD')).toBe(true);
    expect(looksBinary(bytes([0x41, 0x42]), 'A\uFFFDB')).toBe(true);
  });

  test('treats NUL as binary regardless of its share', () => {
    expect(looksBinary(bytes([0x00]), '')).toBe(true);
    const withNul = bytes([0x41, 0x42, 0x00, 0x43, 0x44]);
    expect(looksBinary(withNul, 'AB')).toBe(true);
  });

  test('counts control bytes and DEL but not high bytes', () => {
    expect(looksBinary(bytes([0x01, 0x41, 0x42]), 'AB')).toBe(true);
    expect(looksBinary(bytes([0x08, 0x41, 0x42, 0x43, 0x44]), 'ABCD')).toBe(
      true,
    );
    expect(looksBinary(bytes([0x7f, 0x41, 0x42]), 'AB')).toBe(true);
    expect(looksBinary(bytes([0x1f, 0x41, 0x42]), 'AB')).toBe(true);
    expect(looksBinary(bytes([0xff, 0xfe, 0x80]), '')).toBe(false);
  });

  test('applies the strict greater-than-10% control ratio threshold', () => {
    // 1 control / 10 bytes = 10% -> not binary
    expect(
      looksBinary(bytes([0x01, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41]), 'A'.repeat(9)),
    ).toBe(false);
    // 1 control / 9 bytes > 10% -> binary
    expect(
      looksBinary(bytes([0x01, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41]), 'A'.repeat(8)),
    ).toBe(true);
    // 2 controls / 20 bytes = 10% -> not binary
    expect(
      looksBinary(
        bytes([0x01, 0x02, ...new Array(18).fill(0x41)]),
        'A'.repeat(18),
      ),
    ).toBe(false);
  });
});
