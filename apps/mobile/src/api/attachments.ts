/**
 * 图片附件缓存：按 (instanceId, sessionId, attachmentId) 去重下载并保存 data URL。
 * 会话消息里的图片默认只带 attachmentId（引用模式），显示时再按需取字节。
 */

import type { MobileClient } from './client';

export interface AttachmentData {
  mediaType: string;
  data: string;
  uri: string;
}

const MAX_CACHED = 80;
const cache = new Map<string, AttachmentData>();
const inflight = new Map<string, Promise<AttachmentData>>();

function keyOf(client: MobileClient, sessionId: string, attachmentId: string): string {
  return `${client.getSession().instanceId}:${sessionId}:${attachmentId}`;
}

export function cachedAttachment(
  client: MobileClient,
  sessionId: string,
  attachmentId: string,
): AttachmentData | null {
  return cache.get(keyOf(client, sessionId, attachmentId)) ?? null;
}

export function loadAttachment(
  client: MobileClient,
  sessionId: string,
  attachmentId: string,
): Promise<AttachmentData> {
  const key = keyOf(client, sessionId, attachmentId);
  const cached = cache.get(key);
  if (cached) {
    return Promise.resolve(cached);
  }
  const pending = inflight.get(key);
  if (pending) {
    return pending;
  }
  const request = client
    .attachment(sessionId, attachmentId)
    .then(body => {
      const mediaType =
        typeof body.mediaType === 'string' && body.mediaType
          ? body.mediaType
          : 'image/png';
      const data: AttachmentData = {
        mediaType,
        data: body.data,
        uri: `data:${mediaType};base64,${body.data}`,
      };
      cache.set(key, data);
      while (cache.size > MAX_CACHED) {
        const oldest = cache.keys().next().value;
        if (oldest === undefined) {
          break;
        }
        cache.delete(oldest);
      }
      return data;
    })
    .finally(() => {
      inflight.delete(key);
    });
  inflight.set(key, request);
  return request;
}

export function clearAttachmentCache(): void {
  cache.clear();
  inflight.clear();
}
