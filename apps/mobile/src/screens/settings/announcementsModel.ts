/** 公告列表的纯逻辑：过期过滤、发布时间排序、链接与级别判定。 */

import type { AnnouncementItem } from '../../types/api';

export function isHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false;
  }
  const text = value.trim();
  return /^https?:\/\/\S+$/i.test(text);
}

/**
 * 客户端侧再过滤一次过期公告（宿主已过滤），按 publishedAt 降序；
 * 丢掉缺少 id/title 的非法条目。
 */
export function filterAnnouncements(
  items: unknown,
  now: number = Date.now(),
): AnnouncementItem[] {
  if (!Array.isArray(items)) {
    return [];
  }
  const out: AnnouncementItem[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') {
      continue;
    }
    const item = raw as Partial<AnnouncementItem>;
    if (typeof item.id !== 'string' || !item.id.trim()) {
      continue;
    }
    if (typeof item.title !== 'string') {
      continue;
    }
    const publishedAt =
      typeof item.publishedAt === 'number' && Number.isFinite(item.publishedAt)
        ? item.publishedAt
        : 0;
    if (
      typeof item.expiresAt === 'number' &&
      Number.isFinite(item.expiresAt) &&
      item.expiresAt <= now
    ) {
      continue;
    }
    const normalized: AnnouncementItem = {
      id: item.id,
      title: item.title,
      body: typeof item.body === 'string' ? item.body : '',
      publishedAt,
    };
    if (isHttpUrl(item.url)) {
      normalized.url = item.url.trim();
    }
    if (
      typeof item.expiresAt === 'number' &&
      Number.isFinite(item.expiresAt)
    ) {
      normalized.expiresAt = item.expiresAt;
    }
    if (typeof item.level === 'string' && item.level) {
      normalized.level = item.level;
    }
    out.push(normalized);
  }
  return out.sort((a, b) => b.publishedAt - a.publishedAt);
}

export type AnnouncementLevelTone = 'danger' | 'warning' | 'accent' | 'neutral';

export function announcementLevelTone(level?: string): AnnouncementLevelTone {
  if (level === 'critical') {
    return 'danger';
  }
  if (level === 'warning') {
    return 'warning';
  }
  if (level === 'info') {
    return 'accent';
  }
  return 'neutral';
}
