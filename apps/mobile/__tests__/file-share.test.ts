import {
  FileShareError,
  shareLocalFile,
  shareLocalFiles,
  shareText,
} from '../src/core/fileShare';

function deps(overrides: {
  available?: boolean;
  platform?: string;
  share?: {
    share?: jest.Mock;
  };
} = {}): {
  nativeShare: {
    isAvailable: boolean;
    shareFile: jest.Mock;
    shareFiles: jest.Mock;
    shareText: jest.Mock;
    getShareableUri: jest.Mock;
  };
  rnShare: { share: jest.Mock };
  platform: string;
} {
  const shareFile = jest.fn(async () => undefined);
  const shareFiles = jest.fn(async () => undefined);
  const shareTextMock = jest.fn(async () => undefined);
  const getShareableUri = jest.fn(async (path: string) => `file://${path}`);
  const rnShare = { share: overrides.share?.share ?? jest.fn(async () => ({ action: 'sharedAction' })) };
  return {
    nativeShare: {
      isAvailable: overrides.available ?? true,
      shareFile,
      shareFiles,
      shareText: shareTextMock,
      getShareableUri,
    },
    rnShare,
    platform: overrides.platform ?? 'ios',
  };
}

describe('shareLocalFile', () => {
  test('uses T3 native shareFile when available', async () => {
    const d = deps();
    const result = await shareLocalFile(
      { path: '/cache/demo.pdf', mimeType: 'application/pdf', title: 'demo.pdf' },
      d,
    );
    expect(result).toEqual({ via: 'native' });
    expect(d.nativeShare.shareFile).toHaveBeenCalledWith({
      path: '/cache/demo.pdf',
      mimeType: 'application/pdf',
      title: 'demo.pdf',
    });
    expect(d.rnShare.share).not.toHaveBeenCalled();
  });

  test('falls back to React Native Share url on iOS when native is unavailable', async () => {
    const d = deps({ available: false, platform: 'ios' });
    const result = await shareLocalFile(
      { path: '/cache/photo.png', mimeType: 'image/png', title: 'photo.png' },
      d,
    );
    expect(result).toEqual({ via: 'system' });
    expect(d.rnShare.share).toHaveBeenCalledWith({
      title: 'photo.png',
      url: 'file:///cache/photo.png',
    });
  });

  test('accepts a file uri and keeps it intact on iOS fallback', async () => {
    const d = deps({ available: false, platform: 'ios' });
    await shareLocalFile({ uri: 'file:///cache/archive.zip', mimeType: 'application/zip' }, d);
    expect(d.rnShare.share).toHaveBeenCalledWith({ url: 'file:///cache/archive.zip' });
  });

  test('rejects with unavailable on Android when native share is missing', async () => {
    const d = deps({ available: false, platform: 'android' });
    await expect(
      shareLocalFile({ path: '/cache/demo.pdf', mimeType: 'application/pdf' }, d),
    ).rejects.toMatchObject({
      category: 'unavailable',
      code: 'E_UNSUPPORTED',
    });
  });

  test('rejects when neither path nor uri is provided', async () => {
    const d = deps();
    await expect(shareLocalFile({ mimeType: 'application/pdf' }, d)).rejects.toBeInstanceOf(
      FileShareError,
    );
    await expect(shareLocalFile({ mimeType: 'application/pdf' }, d)).rejects.toMatchObject({
      category: 'invalid',
    });
  });

  test('maps native E_UNSUPPORTED / E_INVALID / other errors', async () => {
    const unsupported = deps();
    unsupported.nativeShare.shareFile.mockRejectedValueOnce(
      Object.assign(new Error('no'), { code: 'E_UNSUPPORTED' }),
    );
    await expect(shareLocalFile({ path: '/a' }, unsupported)).rejects.toMatchObject({
      category: 'unavailable',
      code: 'E_UNSUPPORTED',
    });

    const invalid = deps();
    invalid.nativeShare.shareFile.mockRejectedValueOnce(
      Object.assign(new Error('bad'), { code: 'E_INVALID' }),
    );
    await expect(shareLocalFile({ path: '/a' }, invalid)).rejects.toMatchObject({
      category: 'invalid',
      code: 'E_INVALID',
    });

    const failed = deps();
    failed.nativeShare.shareFile.mockRejectedValueOnce(new Error('boom'));
    await expect(shareLocalFile({ path: '/a' }, failed)).rejects.toMatchObject({
      category: 'failed',
    });
  });
});

describe('shareLocalFiles', () => {
  test('passes normalized uris to T3 shareFiles', async () => {
    const d = deps();
    const result = await shareLocalFiles(
      {
        paths: ['/cache/a.png'],
        uris: ['file:///cache/b.png', 'content://media/2'],
        mimeType: 'image/png',
        title: 'photos',
      },
      d,
    );
    expect(result).toEqual({ via: 'native' });
    expect(d.nativeShare.shareFiles).toHaveBeenCalledWith({
      uris: ['file:///cache/a.png', 'file:///cache/b.png', 'content://media/2'],
      mimeType: 'image/png',
      title: 'photos',
    });
  });

  test('falls back to single-file iOS share and rejects multiple files', async () => {
    const single = deps({ available: false, platform: 'ios' });
    await expect(
      shareLocalFiles({ paths: ['/cache/one.pdf'], mimeType: 'application/pdf' }, single),
    ).resolves.toEqual({ via: 'system' });
    expect(single.rnShare.share).toHaveBeenCalledWith({ url: 'file:///cache/one.pdf' });

    const multiple = deps({ available: false, platform: 'ios' });
    await expect(
      shareLocalFiles({ paths: ['/cache/a.pdf', '/cache/b.pdf'] }, multiple),
    ).rejects.toMatchObject({ category: 'unavailable' });

    const empty = deps();
    await expect(shareLocalFiles({ paths: [] }, empty)).rejects.toMatchObject({
      category: 'invalid',
    });
  });
});

describe('shareText', () => {
  test('uses T3 shareText when available', async () => {
    const d = deps();
    const result = await shareText({ text: 'hello', title: 'note.txt' }, d);
    expect(result).toEqual({ via: 'native' });
    expect(d.nativeShare.shareText).toHaveBeenCalledWith({ text: 'hello', title: 'note.txt' });
    expect(d.rnShare.share).not.toHaveBeenCalled();
  });

  test('falls back to React Native Share message', async () => {
    const d = deps({ available: false });
    const result = await shareText({ text: 'hello', title: 'note.txt' }, d);
    expect(result).toEqual({ via: 'system' });
    expect(d.rnShare.share).toHaveBeenCalledWith({ title: 'note.txt', message: 'hello' });
  });

  test('rejects empty text', async () => {
    await expect(shareText({ text: '' }, deps())).rejects.toMatchObject({
      category: 'invalid',
    });
  });
});
