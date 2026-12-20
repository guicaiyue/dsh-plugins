// Host-side announcements.json list wire DTOs (GET /announcements).

export interface AnnouncementItem {
  id: string;
  title: string;
  body: string;
  url?: string;
  /** Epoch milliseconds. */
  publishedAt: number;
  /** Epoch milliseconds; expired items are filtered by the host. */
  expiresAt?: number;
  level?: 'info' | 'warning' | 'critical' | string;
}

export interface AnnouncementsBody {
  ok: true;
  items: AnnouncementItem[];
}
