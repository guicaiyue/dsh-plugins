import { Platform } from 'react-native';
import ReactNativeBlobUtil from 'react-native-blob-util';

import { b64Encode } from './bytes';
import { NOTIFICATION_CHANNEL_IDS, systemNative } from '../native/system';

export interface SavedFile {
  /** 最终落盘文件名（已清洗非法字符）。 */
  name: string;
  /** Android 为 MediaStore 的 content:// URI；桌面/其它为 file:// 路径。 */
  uri: string;
  location: 'downloads' | 'documents';
  /** 原生返回的落盘绝对路径（可用时）。 */
  path?: string | null;
  /** 原生返回的字节数（可用时）。 */
  bytes?: number;
}

export type OpenFileErrorCode = 'E_NO_VIEWER' | 'E_UNSUPPORTED' | 'E_OPEN';

/** 打开本地文件失败：`E_NO_VIEWER` 表示系统没有能处理该类型的应用。 */
export class FileOpenError extends Error {
  code: OpenFileErrorCode;
  cause?: unknown;

  constructor(code: OpenFileErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = 'FileOpenError';
    this.code = code;
    this.cause = cause;
  }
}

export function safeFileName(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f]/gu, '_').trim();
  return cleaned || `download-${Date.now()}.bin`;
}

const EXTENSION_BY_MIME: Record<string, string> = {
  'text/plain': '.txt',
  'text/markdown': '.md',
  'application/json': '.json',
  'application/pdf': '.pdf',
  'application/zip': '.zip',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
};

/** 确保缓存文件名带扩展名，部分应用与 FileProvider 依赖它识别类型。 */
export function withExtension(fileName: string, mime: string): string {
  if (fileName.includes('.')) {
    return fileName;
  }
  return `${fileName}${EXTENSION_BY_MIME[mime] ?? '.bin'}`;
}

/** 把字节写到缓存临时文件，再通过 MediaStore 存进系统「下载」目录（iOS 存 Document 目录）。 */
export async function saveBytesToDownloads(
  name: string,
  bytes: Uint8Array,
  mime = 'application/octet-stream',
): Promise<SavedFile> {
  const fileName = safeFileName(name);
  const temp = `${ReactNativeBlobUtil.fs.dirs.CacheDir}/${Date.now()}-${fileName}`;
  await ReactNativeBlobUtil.fs.writeFile(temp, b64Encode(bytes), 'base64');
  try {
    if (Platform.OS === 'android') {
      const uri = await ReactNativeBlobUtil.media.copyToMediaStore(
        { name: fileName, parentFolder: '', mime },
        'Download',
        temp,
      );
      return { name: fileName, uri, location: 'downloads' };
    }
    const dest = `${ReactNativeBlobUtil.fs.dirs.DocumentDir}/${fileName}`;
    await ReactNativeBlobUtil.fs.cp(temp, dest);
    return { name: fileName, uri: `file://${dest}`, location: 'documents' };
  } finally {
    try {
      await ReactNativeBlobUtil.fs.unlink(temp);
    } catch {
      // 临时文件清理失败不影响已保存的结果
    }
  }
}

export interface SaveLocalFileOptions {
  /** iOS 保存完成后补发本地通知（Android downloader 会自动发完成通知）。 */
  notify?: { title: string; body: string };
}

/**
 * 把已经流式下载到缓存的文件保存到系统下载目录。
 *
 * 优先走 T3 原生 `downloader.saveUriToDownloads`（Android MediaStore / iOS Documents/Downloads，
 * Android 完成后自动发 `dsh_downloads` 渠道通知）；无原生模块时退回 blob-util 拷贝。
 */
export async function saveLocalFileToDownloads(
  localPath: string,
  name: string,
  mime = 'application/octet-stream',
  options: SaveLocalFileOptions = {},
): Promise<SavedFile> {
  const normalizedMime = mime.trim() || 'application/octet-stream';
  const fileName = withExtension(safeFileName(name), normalizedMime);

  if (Platform.OS === 'android') {
    try {
      const state = await systemNative.permissions.getState('storage');
      if (state !== 'granted') {
        const next = await systemNative.permissions.request('storage');
        if (next !== 'granted') {
          const denied = new Error('storage permission denied') as Error & { code: string };
          denied.code = 'E_STORAGE_PERMISSION';
          throw denied;
        }
      }
    } catch (error) {
      if (error instanceof Error && (error as { code?: string }).code === 'E_STORAGE_PERMISSION') {
        throw error;
      }
      // 权限桥不可用时交给原生保存步骤自己判断。
    }
  }

  if (systemNative.available) {
    const uri = localPath.startsWith('file://') ? localPath : `file://${localPath}`;
    const result = await systemNative.downloader.saveUriToDownloads({
      uri,
      fileName,
      mimeType: normalizedMime,
    });
    const savedName = result.fileName || fileName;
    if (Platform.OS === 'ios' && options.notify) {
      try {
        await systemNative.notifications.show({
          channelId: NOTIFICATION_CHANNEL_IDS.downloads,
          title: options.notify.title,
          body: options.notify.body,
          silent: true,
          autoCancel: true,
          data: {
            type: 'download',
            fileName: savedName,
            uri: result.uri,
          },
        });
      } catch {
        // 通知失败不影响已保存的结果。
      }
    }
    return {
      name: savedName,
      uri: result.uri,
      location: Platform.OS === 'android' ? 'downloads' : 'documents',
      path: result.path ?? null,
      bytes: result.bytes,
    };
  }

  if (Platform.OS === 'android') {
    const uri = await ReactNativeBlobUtil.media.copyToMediaStore(
      { name: fileName, parentFolder: '', mime: normalizedMime },
      'Download',
      localPath,
    );
    return { name: fileName, uri, location: 'downloads', path: null };
  }
  const dest = `${ReactNativeBlobUtil.fs.dirs.DocumentDir}/${fileName}`;
  if (dest !== localPath) {
    await ReactNativeBlobUtil.fs.cp(localPath, dest);
  }
  return { name: fileName, uri: `file://${dest}`, location: 'documents', path: dest };
}

/**
 * 把字节写到缓存临时文件，再通过系统「打开方式」选择器交给其它应用打开。
 * 临时文件不删除：FileProvider 在打开期间需要它，缓存目录由系统回收。
 */
export async function openBytesWithOtherApp(
  name: string,
  bytes: Uint8Array,
  mime = 'application/octet-stream',
): Promise<void> {
  if (Platform.OS !== 'android') {
    throw new Error('当前平台不支持用其他应用打开');
  }
  const normalizedMime = mime.trim() || 'application/octet-stream';
  const fileName = withExtension(safeFileName(name), normalizedMime);
  const temp = `${ReactNativeBlobUtil.fs.dirs.CacheDir}/${Date.now()}-${fileName}`;
  await ReactNativeBlobUtil.fs.writeFile(temp, b64Encode(bytes), 'base64');
  await ReactNativeBlobUtil.android.actionViewIntent(
    temp,
    normalizedMime,
    '用其他应用打开',
  );
}

/**
 * 用系统查看器/打开方式打开缓存里的本地文件：
 * - Android：ACTION_VIEW intent（带 chooser 标题）；
 * - iOS：UIDocumentInteractionController 的「用其他应用打开」菜单；
 * - 无可用应用时抛 `FileOpenError('E_NO_VIEWER')`。
 */
export async function openLocalFileWithSystem(
  localPath: string,
  mime = 'application/octet-stream',
  title?: string,
): Promise<void> {
  const normalizedMime = mime.trim() || 'application/octet-stream';
  if (Platform.OS === 'android') {
    try {
      await ReactNativeBlobUtil.android.actionViewIntent(
        localPath,
        normalizedMime,
        title ?? '',
      );
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/no activity|activitynotfound|no app|not found|enoapp/i.test(message)) {
        throw new FileOpenError('E_NO_VIEWER', message, error);
      }
      throw new FileOpenError('E_OPEN', message, error);
    }
  }
  if (Platform.OS === 'ios') {
    try {
      const iosApi = ReactNativeBlobUtil.ios as unknown as {
        presentOpenInMenu?: (path: string) => Promise<void>;
        openDocument?: (path: string) => Promise<void>;
      };
      if (typeof iosApi.presentOpenInMenu === 'function') {
        await iosApi.presentOpenInMenu(localPath);
      } else if (typeof iosApi.openDocument === 'function') {
        await iosApi.openDocument(localPath);
      } else {
        throw new Error('no document interaction api');
      }
      return;
    } catch (error) {
      if (systemNative.share.isAvailable) {
        try {
          await systemNative.share.shareFile({
            path: localPath,
            mimeType: normalizedMime,
            title,
          });
          return;
        } catch (fallbackError) {
          const fallbackMessage =
            fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
          if (/no activity|activitynotfound|no app|not found|enoapp/i.test(fallbackMessage)) {
            throw new FileOpenError('E_NO_VIEWER', fallbackMessage, fallbackError);
          }
          throw new FileOpenError('E_OPEN', fallbackMessage, fallbackError);
        }
      }
      const message = error instanceof Error ? error.message : String(error);
      if (/no activity|activitynotfound|no app|not found|enoapp/i.test(message)) {
        throw new FileOpenError('E_NO_VIEWER', message, error);
      }
      throw new FileOpenError('E_OPEN', message, error);
    }
  }
  throw new FileOpenError('E_UNSUPPORTED', 'unsupported platform');
}

/** 读取本地临时文件文本；超出 maxChars 时截断并标记 truncated。 */
export async function readLocalTextFile(
  localPath: string,
  maxChars?: number,
): Promise<{ text: string; truncated: boolean }> {
  const raw = await ReactNativeBlobUtil.fs.readFile(localPath, 'utf8');
  let text = typeof raw === 'string' ? raw : String(raw);
  if (text.startsWith('\uFEFF')) {
    text = text.slice(1);
  }
  if (maxChars !== undefined && text.length > maxChars) {
    return { text: text.slice(0, maxChars), truncated: true };
  }
  return { text, truncated: false };
}

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/** 与服务端 `dsh-artifacts-<时间戳>.zip` 同风格的文件名。 */
export function archiveFileName(nowMs: number = Date.now()): string {
  const date = new Date(nowMs);
  return `dsh-artifacts-${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(
    date.getDate(),
  )}-${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}.zip`;
}
