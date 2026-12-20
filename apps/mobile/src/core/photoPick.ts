/**
 * 相册选图结果的校验与规范化：不依赖 React Native，可在 Node/jest 中直接测试。
 */

export interface PickedPhoto {
  name: string;
  mediaType: string;
  data: string;
  width?: number;
  height?: number;
  size: number;
}

export type PhotoPickResult =
  | { ok: true; photo: PickedPhoto }
  | { ok: false; cancelled: true }
  | { ok: false; cancelled: false; message: string };

/** 单张照片允许的最大字节数（约 4.5MB）。 */
export const MAX_PHOTO_BYTES = Math.floor(4.5 * 1024 * 1024);

const NO_DATA_MESSAGE = '没有读到图片数据，请重试';
const UNSUPPORTED_TYPE_MESSAGE = '仅支持 PNG / JPEG / WebP / GIF 图片';
const TOO_LARGE_MESSAGE = '图片过大（超过约 4.5MB），请选择更小的图片';

const EXTENSION_BY_MEDIA_TYPE: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isPositiveFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * 归一化图片 MIME：大小写不敏感，image/jpg 归并为 image/jpeg；
 * type 缺省（undefined/null/空串）按 image/jpeg 处理，其它一律拒绝。
 */
function normalizeMediaType(raw: unknown): string | null {
  if (raw === undefined || raw === null) {
    return 'image/jpeg';
  }
  if (typeof raw !== 'string') {
    return null;
  }
  const value = raw.trim().toLowerCase();
  if (!value) {
    return 'image/jpeg';
  }
  if (value === 'image/jpg' || value === 'image/jpeg') {
    return 'image/jpeg';
  }
  if (
    value === 'image/png' ||
    value === 'image/webp' ||
    value === 'image/gif'
  ) {
    return value;
  }
  return null;
}

/** 去掉 data URI 前缀与空白后按 base64 长度估算原始字节数。 */
function estimateBytes(base64: string): number {
  const payload = base64.replace(/^data:[^,]*,/i, '').replace(/\s+/g, '');
  return Math.floor((payload.length * 3) / 4);
}

function failure(message: string): PhotoPickResult {
  return { ok: false, cancelled: false, message };
}

/**
 * 把 react-native-image-picker 的返回结果转换为 PickedPhoto。
 * 不修改入参；取消返回 cancelled:true，失败带中文 message。
 */
export function normalizePhotoPick(result: unknown): PhotoPickResult {
  if (!isRecord(result)) {
    return failure(NO_DATA_MESSAGE);
  }
  if (result.didCancel === true) {
    return { ok: false, cancelled: true };
  }
  const errorCode = isNonEmptyString(result.errorCode)
    ? result.errorCode.trim()
    : '';
  if (errorCode) {
    const errorMessage = isNonEmptyString(result.errorMessage)
      ? result.errorMessage.trim()
      : '';
    return failure(`选择照片失败：${errorMessage || errorCode}`);
  }
  if (!Array.isArray(result.assets) || result.assets.length === 0) {
    return failure(NO_DATA_MESSAGE);
  }
  const asset = result.assets[0];
  if (!isRecord(asset)) {
    return failure(NO_DATA_MESSAGE);
  }
  if (!isNonEmptyString(asset.base64)) {
    return failure(NO_DATA_MESSAGE);
  }
  const base64 = asset.base64;

  const mediaType = normalizeMediaType(asset.type);
  if (!mediaType) {
    return failure(UNSUPPORTED_TYPE_MESSAGE);
  }

  const size = isPositiveFinite(asset.fileSize)
    ? asset.fileSize
    : estimateBytes(base64);
  if (size > MAX_PHOTO_BYTES) {
    return failure(TOO_LARGE_MESSAGE);
  }

  const name = isNonEmptyString(asset.fileName)
    ? asset.fileName.trim()
    : `photo-${Date.now()}.${EXTENSION_BY_MEDIA_TYPE[mediaType]}`;
  const photo: PickedPhoto = {
    name,
    mediaType,
    data: base64,
    size,
  };
  if (isPositiveFinite(asset.width)) {
    photo.width = asset.width;
  }
  if (isPositiveFinite(asset.height)) {
    photo.height = asset.height;
  }
  return { ok: true, photo };
}
