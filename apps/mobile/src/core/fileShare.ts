import { Platform, Share } from 'react-native';

import { systemNative } from '../native/system';

export type FileShareErrorCategory = 'invalid' | 'unavailable' | 'failed';

export class FileShareError extends Error {
  category: FileShareErrorCategory;
  code: string;
  cause?: unknown;

  constructor(category: FileShareErrorCategory, message: string, code?: string, cause?: unknown) {
    super(message);
    this.name = 'FileShareError';
    this.category = category;
    this.code = code ?? `E_SHARE_${category.toUpperCase()}`;
    this.cause = cause;
  }
}

export interface ShareFileInput {
  /** 本地绝对路径（与 uri 二选一）。 */
  path?: string;
  /** file:// / content:// URI（与 path 二选一）。 */
  uri?: string;
  mimeType?: string;
  title?: string;
}

export interface ShareFilesInput {
  paths?: string[];
  uris?: string[];
  mimeType?: string;
  title?: string;
}

export interface ShareTextInput {
  text: string;
  title?: string;
}

export type FileShareDeps = {
  nativeShare?: typeof systemNative.share;
  platform?: string;
  rnShare?: Pick<typeof Share, 'share'>;
};

export interface ShareResult {
  via: 'native' | 'system';
}

function toFileUri(value: string): string {
  const text = value.trim();
  if (text.startsWith('file://') || text.startsWith('content://')) {
    return text;
  }
  return `file://${text}`;
}

function wrapShareError(error: unknown): FileShareError {
  if (error instanceof FileShareError) {
    return error;
  }
  const record =
    error && typeof error === 'object'
      ? (error as { code?: unknown; message?: unknown })
      : null;
  const code = typeof record?.code === 'string' ? record.code : '';
  const message =
    error instanceof Error ? error.message : String(error ?? 'share failed');
  if (code === 'E_UNSUPPORTED') {
    return new FileShareError('unavailable', message, code, error);
  }
  if (code === 'E_INVALID') {
    return new FileShareError('invalid', message, code, error);
  }
  return new FileShareError('failed', message, code || undefined, error);
}

/**
 * 文件级系统分享：优先 T3 `share.shareFile`（Android FileProvider / iOS
 * UIActivityViewController）；原生不可用时 iOS 退回 React Native `Share` 的 url 分享。
 */
export async function shareLocalFile(
  input: ShareFileInput,
  deps: FileShareDeps = {},
): Promise<ShareResult> {
  const platform = deps.platform ?? Platform.OS;
  const nativeShare = deps.nativeShare ?? systemNative.share;
  const rnShare = deps.rnShare ?? Share;
  const path = input.path?.trim();
  const uri = input.uri?.trim();
  if (!path && !uri) {
    throw new FileShareError('invalid', 'missing file path or uri');
  }
  const mimeType = input.mimeType?.trim() || 'application/octet-stream';
  const title = input.title;

  if (nativeShare.isAvailable) {
    try {
      await nativeShare.shareFile({
        ...(path ? { path } : {}),
        ...(uri ? { uri } : {}),
        mimeType,
        title,
      });
      return { via: 'native' };
    } catch (error) {
      throw wrapShareError(error);
    }
  }

  if (platform === 'ios') {
    const url = uri ? toFileUri(uri) : toFileUri(path as string);
    try {
      await rnShare.share({
        ...(title ? { title } : {}),
        url,
      });
      return { via: 'system' };
    } catch (error) {
      throw wrapShareError(error);
    }
  }

  throw new FileShareError(
    'unavailable',
    'native file share is unavailable',
    'E_UNSUPPORTED',
  );
}

/** 多文件系统分享：优先 T3 `share.shareFiles`；无原生时仅 iOS 单文件可降级。 */
export async function shareLocalFiles(
  input: ShareFilesInput,
  deps: FileShareDeps = {},
): Promise<ShareResult> {
  const platform = deps.platform ?? Platform.OS;
  const nativeShare = deps.nativeShare ?? systemNative.share;
  const items = [...(input.paths ?? []), ...(input.uris ?? [])]
    .map(item => item.trim())
    .filter(Boolean);
  if (items.length === 0) {
    throw new FileShareError('invalid', 'no files to share');
  }
  const mimeType = input.mimeType?.trim() || 'application/octet-stream';
  const title = input.title;

  if (nativeShare.isAvailable) {
    try {
      await nativeShare.shareFiles({
        uris: items.map(toFileUri),
        mimeType,
        title,
      });
      return { via: 'native' };
    } catch (error) {
      throw wrapShareError(error);
    }
  }

  if (platform === 'ios' && items.length === 1) {
    return shareLocalFile(
      { uri: items[0], mimeType, title },
      { ...deps, platform, nativeShare },
    );
  }
  if (platform === 'ios') {
    throw new FileShareError(
      'unavailable',
      'multiple file share is unavailable',
      'E_UNSUPPORTED',
    );
  }
  throw new FileShareError(
    'unavailable',
    'native file share is unavailable',
    'E_UNSUPPORTED',
  );
}

/** 文本分享：优先 T3 `share.shareText`，否则 React Native `Share`（保留既有行为）。 */
export async function shareText(
  input: ShareTextInput,
  deps: FileShareDeps = {},
): Promise<ShareResult> {
  const nativeShare = deps.nativeShare ?? systemNative.share;
  const rnShare = deps.rnShare ?? Share;
  const text = input.text ?? '';
  if (!text) {
    throw new FileShareError('invalid', 'no text to share');
  }
  if (nativeShare.isAvailable) {
    try {
      await nativeShare.shareText({
        text,
        ...(input.title ? { title: input.title } : {}),
      });
      return { via: 'native' };
    } catch (error) {
      throw wrapShareError(error);
    }
  }
  try {
    await rnShare.share({
      ...(input.title ? { title: input.title } : {}),
      message: text,
    });
    return { via: 'system' };
  } catch (error) {
    throw wrapShareError(error);
  }
}
