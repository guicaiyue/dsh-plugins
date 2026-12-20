import {
  MAX_PHOTO_BYTES,
  normalizePhotoPick,
  type PickedPhoto,
} from '../src/core/photoPick';

function asset(overrides: Record<string, unknown> = {}) {
  return {
    base64: 'aGVsbG8=',
    fileName: 'photo.png',
    type: 'image/png',
    width: 640,
    height: 480,
    fileSize: 2048,
    ...overrides,
  };
}

function resultWith(overrides: Record<string, unknown> = {}) {
  return { assets: [asset()], ...overrides };
}

describe('normalizePhotoPick', () => {
  test('returns cancelled for didCancel', () => {
    expect(normalizePhotoPick({ didCancel: true })).toEqual({
      ok: false,
      cancelled: true,
    });
    expect(
      normalizePhotoPick({ didCancel: true, errorCode: 'others' }),
    ).toEqual({ ok: false, cancelled: true });
  });

  test('maps errorCode with and without errorMessage', () => {
    expect(
      normalizePhotoPick({ errorCode: 'permission', errorMessage: '无相册权限' }),
    ).toEqual({
      ok: false,
      cancelled: false,
      message: '选择照片失败：无相册权限',
    });
    expect(normalizePhotoPick({ errorCode: 'camera_unavailable' })).toEqual({
      ok: false,
      cancelled: false,
      message: '选择照片失败：camera_unavailable',
    });
    expect(
      normalizePhotoPick({ errorCode: 'others', errorMessage: '   ' }),
    ).toEqual({
      ok: false,
      cancelled: false,
      message: '选择照片失败：others',
    });
    expect(normalizePhotoPick({ errorCode: '' })).toEqual({
      ok: false,
      cancelled: false,
      message: '没有读到图片数据，请重试',
    });
  });

  test('rejects missing or empty assets', () => {
    const noData = {
      ok: false,
      cancelled: false,
      message: '没有读到图片数据，请重试',
    };
    expect(normalizePhotoPick({})).toEqual(noData);
    expect(normalizePhotoPick({ assets: [] })).toEqual(noData);
    expect(normalizePhotoPick({ assets: 'nope' })).toEqual(noData);
    expect(normalizePhotoPick({ assets: [null] })).toEqual(noData);
  });

  test('rejects missing or empty base64', () => {
    const noData = {
      ok: false,
      cancelled: false,
      message: '没有读到图片数据，请重试',
    };
    expect(
      normalizePhotoPick({ assets: [asset({ base64: undefined })] }),
    ).toEqual(noData);
    expect(normalizePhotoPick({ assets: [asset({ base64: '' })] })).toEqual(
      noData,
    );
    expect(normalizePhotoPick({ assets: [asset({ base64: 123 })] })).toEqual(
      noData,
    );
  });

  test('rejects unsupported types case-insensitively', () => {
    const unsupported = {
      ok: false,
      cancelled: false,
      message: '仅支持 PNG / JPEG / WebP / GIF 图片',
    };
    for (const type of [
      'image/bmp',
      'image/svg+xml',
      'IMAGE/BMP',
      'text/plain',
      'application/pdf',
      42,
    ]) {
      expect(
        normalizePhotoPick({ assets: [asset({ type })] }),
      ).toEqual(unsupported);
    }
  });

  test('accepts supported types in any case and defaults missing type to jpeg', () => {
    const upper = normalizePhotoPick({
      assets: [asset({ type: 'IMAGE/PNG' })],
    });
    expect(upper.ok && upper.photo.mediaType).toBe('image/png');

    const webp = normalizePhotoPick({
      assets: [asset({ type: 'Image/WebP' })],
    });
    expect(webp.ok && webp.photo.mediaType).toBe('image/webp');

    const gif = normalizePhotoPick({
      assets: [asset({ type: 'image/gif' })],
    });
    expect(gif.ok && gif.photo.mediaType).toBe('image/gif');

    for (const type of [undefined, null, '', '   ']) {
      const normalized = normalizePhotoPick({
        assets: [asset({ type })],
      });
      expect(normalized.ok).toBe(true);
      if (normalized.ok) {
        expect(normalized.photo.mediaType).toBe('image/jpeg');
      }
    }
  });

  test('normalizes image/jpg to image/jpeg', () => {
    const normalized = normalizePhotoPick({
      assets: [asset({ type: 'image/jpg', fileName: 'camera.JPG' })],
    });
    expect(normalized.ok).toBe(true);
    if (normalized.ok) {
      expect(normalized.photo.mediaType).toBe('image/jpeg');
      expect(normalized.photo.name).toBe('camera.JPG');
    }
  });

  test('rejects photos over 4.5MB using fileSize', () => {
    expect(MAX_PHOTO_BYTES).toBe(4718592);
    expect(
      normalizePhotoPick({
        assets: [asset({ fileSize: MAX_PHOTO_BYTES + 1 })],
      }),
    ).toEqual({
      ok: false,
      cancelled: false,
      message: '图片过大（超过约 4.5MB），请选择更小的图片',
    });
    const atLimit = normalizePhotoPick({
      assets: [asset({ fileSize: MAX_PHOTO_BYTES })],
    });
    expect(atLimit.ok).toBe(true);
    if (atLimit.ok) {
      expect(atLimit.photo.size).toBe(MAX_PHOTO_BYTES);
    }
  });

  test('rejects photos over 4.5MB by base64 estimation when fileSize is missing or invalid', () => {
    const tooLong = 'A'.repeat(Math.ceil((MAX_PHOTO_BYTES * 4) / 3) + 4);
    for (const fileSize of [undefined, 0, -1, NaN, Infinity, '2048']) {
      expect(
        normalizePhotoPick({
          assets: [asset({ base64: tooLong, fileSize })],
        }),
      ).toEqual({
        ok: false,
        cancelled: false,
        message: '图片过大（超过约 4.5MB），请选择更小的图片',
      });
    }
  });

  test('estimates size from base64 after stripping data URI prefix and whitespace', () => {
    const normalized = normalizePhotoPick({
      assets: [
        asset({
          fileSize: undefined,
          base64: 'data:image/png;base64, aGVs\nbG8=  ',
        }),
      ],
    });
    expect(normalized.ok).toBe(true);
    if (normalized.ok) {
      // 去掉前缀与空白后为 aGVsbG8=（8 个字符）→ floor(8 * 3 / 4) = 6
      expect(normalized.photo.size).toBe(6);
      expect(normalized.photo.data).toBe('data:image/png;base64, aGVs\nbG8=  ');
    }
  });

  test('prefers valid fileSize over the base64 estimate', () => {
    const normalized = normalizePhotoPick({
      assets: [asset({ fileSize: 4096 })],
    });
    expect(normalized.ok).toBe(true);
    if (normalized.ok) {
      expect(normalized.photo.size).toBe(4096);
    }
  });

  test('returns all normalized fields on success', () => {
    const input = resultWith();
    const snapshot = JSON.stringify(input);
    const normalized = normalizePhotoPick(input);
    expect(normalized).toEqual({
      ok: true,
      photo: {
        name: 'photo.png',
        mediaType: 'image/png',
        data: 'aGVsbG8=',
        width: 640,
        height: 480,
        size: 2048,
      },
    });
    expect(JSON.stringify(input)).toBe(snapshot);
  });

  test('drops invalid width and height', () => {
    for (const invalid of [undefined, 0, -10, NaN, Infinity, '640']) {
      const normalized = normalizePhotoPick({
        assets: [asset({ width: invalid, height: invalid })],
      });
      expect(normalized.ok).toBe(true);
      if (normalized.ok) {
        expect(normalized.photo).not.toHaveProperty('width');
        expect(normalized.photo).not.toHaveProperty('height');
      }
    }
  });

  test('falls back to a timestamped name with extension matching mediaType', () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1700000000000);
    try {
      const cases: [string, string][] = [
        ['image/png', 'photo-1700000000000.png'],
        ['image/jpeg', 'photo-1700000000000.jpg'],
        ['image/jpg', 'photo-1700000000000.jpg'],
        [undefined as unknown as string, 'photo-1700000000000.jpg'],
        ['image/webp', 'photo-1700000000000.webp'],
        ['image/gif', 'photo-1700000000000.gif'],
      ];
      for (const [type, expected] of cases) {
        const normalized = normalizePhotoPick({
          assets: [asset({ type, fileName: '' })],
        });
        expect(normalized.ok).toBe(true);
        if (normalized.ok) {
          expect(normalized.photo.name).toBe(expected);
        }
      }
    } finally {
      now.mockRestore();
    }
  });

  test('does not crash on malformed inputs', () => {
    const noData = {
      ok: false,
      cancelled: false,
      message: '没有读到图片数据，请重试',
    };
    expect(normalizePhotoPick(null)).toEqual(noData);
    expect(normalizePhotoPick(undefined)).toEqual(noData);
    expect(normalizePhotoPick('bad')).toEqual(noData);
    expect(normalizePhotoPick(42)).toEqual(noData);
    expect(normalizePhotoPick([])).toEqual(noData);
    expect(normalizePhotoPick({ assets: [{}] })).toEqual(noData);
  });

  test('accepts PickedPhoto shape at runtime', () => {
    const normalized = normalizePhotoPick(resultWith());
    expect(normalized.ok).toBe(true);
    if (normalized.ok) {
      const photo: PickedPhoto = normalized.photo;
      expect(photo.name).toBe('photo.png');
    }
  });
});
