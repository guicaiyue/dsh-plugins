/**
 * 离线发送队列（Outbox）持久化：消息先落盘，再尝试发送；网络失败时保留并自动重试，
 * 成功后移除。clientMessageId 由宿主做幂等去重，重试不会让同一条消息出现两次。
 *
 * 说明：原版 App 的 outbox 在原生模块 DSHOutbox 里；这里是等价的 JS 实现，
 * 使用 AsyncStorage 保存，字段与语义按 Chat 发送流程需要裁剪。
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

import type { OutgoingImage } from '../types/api';

export type OutboxStatus = 'sending' | 'pending' | 'failed';

export interface OutboxEntry {
  id: string;
  clientMessageId: string;
  sessionId: string;
  instanceId?: string;
  text: string;
  images?: OutgoingImage[];
  createdAt: number;
  attempts: number;
  status: OutboxStatus;
  lastError?: string;
  nextAttemptAt?: number;
}

const STORAGE_KEY = '@dsh/mobile/outbox/v1';

export function normalizeOutbox(value: unknown): OutboxEntry[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const entries: OutboxEntry[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const row = item as Record<string, unknown>;
    if (
      typeof row.id !== 'string' ||
      typeof row.clientMessageId !== 'string' ||
      typeof row.sessionId !== 'string'
    ) {
      continue;
    }
    const rawStatus = row.status;
    // 上一次进程在发送途中被杀时，sending 视为 pending 重新进入可重试状态。
    const status: OutboxStatus =
      rawStatus === 'failed'
        ? 'failed'
        : rawStatus === 'pending' || rawStatus === 'sending'
          ? 'pending'
          : 'pending';
    const images = Array.isArray(row.images)
      ? (row.images.filter(
          image =>
            image &&
            typeof image === 'object' &&
            typeof (image as Record<string, unknown>).mediaType === 'string' &&
            typeof (image as Record<string, unknown>).data === 'string',
        ) as OutgoingImage[])
      : undefined;
    entries.push({
      id: row.id,
      clientMessageId: row.clientMessageId,
      sessionId: row.sessionId,
      ...(typeof row.instanceId === 'string'
        ? { instanceId: row.instanceId }
        : {}),
      text: typeof row.text === 'string' ? row.text : '',
      ...(images && images.length > 0 ? { images } : {}),
      createdAt:
        typeof row.createdAt === 'number' && Number.isFinite(row.createdAt)
          ? row.createdAt
          : Date.now(),
      attempts:
        typeof row.attempts === 'number' && Number.isFinite(row.attempts)
          ? Math.max(0, Math.floor(row.attempts))
          : 0,
      status,
      ...(typeof row.lastError === 'string'
        ? { lastError: row.lastError }
        : {}),
      ...(typeof row.nextAttemptAt === 'number' &&
      Number.isFinite(row.nextAttemptAt)
        ? { nextAttemptAt: row.nextAttemptAt }
        : {}),
    });
  }
  return entries;
}

export async function loadOutbox(): Promise<OutboxEntry[]> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return [];
    }
    return normalizeOutbox(JSON.parse(raw));
  } catch {
    return [];
  }
}

export async function saveOutbox(entries: OutboxEntry[]): Promise<void> {
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // 存储失败不阻断发送流程；内存态仍然可用。
  }
}

export async function clearOutbox(): Promise<void> {
  try {
    await AsyncStorage.removeItem(STORAGE_KEY);
  } catch {
    // 忽略清理失败
  }
}
