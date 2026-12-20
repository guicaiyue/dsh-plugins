import { ApiError } from '../src/api/client';
import { errorText } from '../src/core/errors';

describe('errorText', () => {
  test('returns the message of an Error', () => {
    expect(errorText(new Error('boom'))).toBe('boom');
    expect(errorText(new TypeError('bad type'))).toBe('bad type');
  });

  test('keeps an empty Error message as-is', () => {
    expect(errorText(new Error(''))).toBe('');
  });

  test('returns the message of an ApiError', () => {
    const apiError = new ApiError(404, 'not_found', '找不到资源');
    expect(errorText(apiError)).toBe('找不到资源');
  });

  test('falls back to String for non-Error values', () => {
    expect(errorText('plain text')).toBe('plain text');
    expect(errorText('')).toBe('');
    expect(errorText(null)).toBe('null');
    expect(errorText(undefined)).toBe('undefined');
    expect(errorText(0)).toBe('0');
    expect(errorText(42)).toBe('42');
    expect(errorText(true)).toBe('true');
    expect(errorText({ code: 1 })).toBe('[object Object]');
    expect(errorText(['a', 'b'])).toBe('a,b');
  });

  test('uses custom toString for non-Error objects', () => {
    expect(errorText({ toString: () => 'custom' })).toBe('custom');
  });

  test('does not unwrap message-like properties on plain objects', () => {
    expect(errorText({ message: 'not an Error' })).toBe('[object Object]');
  });
});
