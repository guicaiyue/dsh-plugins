/**
 * 上传断点续传记录的本地持久化（AsyncStorage）。
 *
 * 数据形状：与旧版 UploadScreen 内联实现逐字段兼容的单个 JSON 对象
 * { uploadId, name, size, nextIndex, receivedBytes, chunkSize, maxChunkSize?,
 *   wire?, destPath?, localUri, fileHash, source?, sharedId?, updatedAt }。
 * 存放在固定 key `dsh.upload-resume.v1`；纯 parse 函数做容错与 7 天过期判定，
 * 读失败按「无记录」兜底并清理损坏/过期记录，写/清理失败不阻断上传流程。
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

export const UPLOAD_RESUME_KEY = 'dsh.upload-resume.v1';
export const UPLOAD_RESUME_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** 断点续传记录：与 AsyncStorage 中的 JSON 结构一一对应。 */
export interface UploadResumeRecord {
  uploadId: string;
  name: string;
  size: number;
  nextIndex: number;
  receivedBytes: number;
  chunkSize: number;
  maxChunkSize?: number;
  wire?: 'json' | 'bin';
  destPath?: string;
  localUri: string;
  fileHash: string;
  /** 文件来源：手动选择或系统分享（缺省按手动选择处理）。 */
  source?: 'picker' | 'shared';
  /** 分享队列条目 id（仅 source=shared 时有值）。 */
  sharedId?: string;
  updatedAt: number;
}

/**
 * 解析存储中的原始字符串。字段校验与旧版 UploadScreen 的 parseResumeRecord
 * 保持一致；损坏、字段缺失或超过 TTL 的记录返回 null。
 */
export function parseUploadResume(raw: unknown): UploadResumeRecord | null {
  if (typeof raw !== 'string' || !raw) {
    return null;
  }
  let data: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    data = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  if (typeof data.uploadId !== 'string' || !data.uploadId) {
    return null;
  }
  if (typeof data.name !== 'string' || !data.name) {
    return null;
  }
  if (
    typeof data.size !== 'number' ||
    !Number.isFinite(data.size) ||
    data.size < 0
  ) {
    return null;
  }
  if (
    typeof data.nextIndex !== 'number' ||
    !Number.isInteger(data.nextIndex) ||
    data.nextIndex < 0
  ) {
    return null;
  }
  if (
    typeof data.receivedBytes !== 'number' ||
    !Number.isFinite(data.receivedBytes) ||
    data.receivedBytes < 0
  ) {
    return null;
  }
  if (
    typeof data.chunkSize !== 'number' ||
    !Number.isFinite(data.chunkSize) ||
    data.chunkSize <= 0
  ) {
    return null;
  }
  if (typeof data.localUri !== 'string' || !data.localUri) {
    return null;
  }
  if (typeof data.updatedAt !== 'number' || !Number.isFinite(data.updatedAt)) {
    return null;
  }
  if (Date.now() - data.updatedAt >= UPLOAD_RESUME_TTL_MS) {
    return null;
  }
  const wire =
    data.wire === 'bin'
      ? 'bin'
      : data.wire === 'json' || data.wire === undefined
        ? 'json'
        : null;
  if (wire === null) {
    return null;
  }
  const record: UploadResumeRecord = {
    uploadId: data.uploadId,
    name: data.name,
    size: data.size,
    nextIndex: data.nextIndex,
    receivedBytes: data.receivedBytes,
    chunkSize: data.chunkSize,
    maxChunkSize:
      typeof data.maxChunkSize === 'number' &&
      Number.isFinite(data.maxChunkSize) &&
      data.maxChunkSize > 0
        ? data.maxChunkSize
        : undefined,
    wire,
    destPath: typeof data.destPath === 'string' ? data.destPath : undefined,
    localUri: data.localUri,
    fileHash: typeof data.fileHash === 'string' ? data.fileHash : '',
    updatedAt: data.updatedAt,
  };
  if (data.source === 'picker' || data.source === 'shared') {
    record.source = data.source;
  }
  if (typeof data.sharedId === 'string' && data.sharedId) {
    record.sharedId = data.sharedId;
  }
  return record;
}

/** 序列化为存储字符串（保留旧版字段与可选字段省略规则）。 */
export function serializeUploadResume(record: UploadResumeRecord): string {
  return JSON.stringify(record);
}

/** 读取续传记录；损坏/过期记录会顺手清掉，读取失败返回 null。 */
export async function readUploadResume(): Promise<UploadResumeRecord | null> {
  try {
    const raw = await AsyncStorage.getItem(UPLOAD_RESUME_KEY);
    const record = parseUploadResume(raw);
    if (raw && !record) {
      // 过期或损坏的记录清掉，避免下次继续读到死凭据
      await AsyncStorage.removeItem(UPLOAD_RESUME_KEY).catch(() => undefined);
    }
    return record;
  } catch {
    return null;
  }
}

/** 写入续传记录；写入失败不阻断上传。 */
export async function writeUploadResume(
  record: UploadResumeRecord,
): Promise<void> {
  try {
    await AsyncStorage.setItem(
      UPLOAD_RESUME_KEY,
      serializeUploadResume(record),
    );
  } catch {
    // 续传记录写入失败不阻断上传
  }
}

/** 清理续传记录；清理失败忽略。 */
export async function clearUploadResume(): Promise<void> {
  try {
    await AsyncStorage.removeItem(UPLOAD_RESUME_KEY);
  } catch {
    // 清理失败忽略
  }
}
