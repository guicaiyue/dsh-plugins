/**
 * 系统分享文件队列（T5，内存态）。
 *
 * 原生收到的分享 payload 在 `sharedFileEntries` 里展开为逐个文件条目，
 * 由 `shareIntake` 放进这里；UploadScreen 展示/选择，InboxScreen 展示「来自分享」入口。
 */

import type { SharedFile, SharedPayload } from '../../../native/types';

export interface SharedUploadEntry {
  /** 队列内唯一 id（payloadId + 文件序号 + uri/path）。 */
  id: string;
  payloadId: string;
  name: string;
  mimeType: string;
  /** 原生分享的原始 URI（content:// 等）。 */
  uri: string;
  /** 原生复制到应用缓存后的真实路径；失败时为 null。 */
  localPath: string | null;
  size?: number;
  receivedAt: number;
  source: string;
}

function entryId(
  payload: SharedPayload,
  file: SharedFile,
  index: number,
): string {
  const payloadId =
    payload.id || `${payload.receivedAt || 0}:${payload.source || 'share'}`;
  const suffix = file.uri || file.localPath || file.name || `file-${index}`;
  return `${payloadId}:${index}:${suffix}`;
}

/** 把原生分享 payload 展开成可上传的文件条目；纯文本分享返回空数组。 */
export function sharedFileEntries(
  payloads: SharedPayload[],
): SharedUploadEntry[] {
  const entries: SharedUploadEntry[] = [];
  for (const payload of Array.isArray(payloads) ? payloads : []) {
    if (!payload || typeof payload !== 'object') {
      continue;
    }
    const files = Array.isArray(payload.files) ? payload.files : [];
    files.forEach((file, index) => {
      if (!file || typeof file !== 'object') {
        return;
      }
      const uri = typeof file.uri === 'string' ? file.uri : '';
      const localPath =
        typeof file.localPath === 'string' && file.localPath
          ? file.localPath
          : null;
      if (!uri && !localPath) {
        return;
      }
      const rawName = typeof file.name === 'string' ? file.name.trim() : '';
      const entry: SharedUploadEntry = {
        id: entryId(payload, file, index),
        payloadId: typeof payload.id === 'string' ? payload.id : '',
        name: rawName || `shared-${index + 1}`,
        mimeType:
          (typeof file.mimeType === 'string' && file.mimeType) ||
          (typeof payload.mimeType === 'string' && payload.mimeType) ||
          'application/octet-stream',
        uri,
        localPath,
        receivedAt:
          typeof payload.receivedAt === 'number' &&
          Number.isFinite(payload.receivedAt)
            ? payload.receivedAt
            : Date.now(),
        source:
          typeof payload.source === 'string' && payload.source
            ? payload.source
            : 'intent',
      };
      if (
        typeof file.size === 'number' &&
        Number.isFinite(file.size) &&
        file.size >= 0
      ) {
        entry.size = Math.floor(file.size);
      }
      entries.push(entry);
    });
  }
  return entries;
}

let queue: SharedUploadEntry[] = [];
const listeners = new Set<() => void>();

function emitChange(): void {
  for (const listener of Array.from(listeners)) {
    try {
      listener();
    } catch {
      // 监听器异常不影响其它订阅者
    }
  }
}

export function getSharedQueue(): SharedUploadEntry[] {
  return queue;
}

export function subscribeSharedQueue(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 追加分享条目（按 id 去重），返回最新队列。 */
export function addSharedEntries(
  entries: SharedUploadEntry[],
): SharedUploadEntry[] {
  if (!entries || entries.length === 0) {
    return queue;
  }
  const seen = new Set(queue.map(entry => entry.id));
  const next = queue.slice();
  let changed = false;
  for (const entry of entries) {
    if (!entry || seen.has(entry.id)) {
      continue;
    }
    seen.add(entry.id);
    next.push(entry);
    changed = true;
  }
  if (changed) {
    queue = next;
    emitChange();
  }
  return queue;
}

export function removeSharedEntry(id: string): void {
  if (!id) {
    return;
  }
  const next = queue.filter(entry => entry.id !== id);
  if (next.length !== queue.length) {
    queue = next;
    emitChange();
  }
}

function comparablePath(value: string): string {
  return String(value ?? '').replace(/^file:\/\//, '');
}

/** 按本地路径或原始 URI 移除队列条目（上传完成/取消后的清理）。 */
export function removeSharedEntriesByPath(uriOrPath: string): void {
  const target = comparablePath(uriOrPath);
  if (!target) {
    return;
  }
  const next = queue.filter(entry => {
    const local = entry.localPath ? comparablePath(entry.localPath) : '';
    const uri = entry.uri ? comparablePath(entry.uri) : '';
    return local !== target && uri !== target;
  });
  if (next.length !== queue.length) {
    queue = next;
    emitChange();
  }
}

export function clearSharedQueue(): void {
  if (queue.length === 0) {
    return;
  }
  queue = [];
  emitChange();
}
