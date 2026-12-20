import type { SessionRow } from '../../types/api';
import { darkColors, type ThemeColors } from '../../theme';
import { defaultTranslate, type TranslateFn } from '../../i18n';

export interface BadgeInfo {
  label: string;
  color: string;
  bg: string;
}

export type UnreadKind = 'success' | 'failure';

// 未读判定：lastTurnError 优先，其次 completed。
export function unreadKind(row: SessionRow): UnreadKind | null {
  if (row.lastTurnError) {
    return 'failure';
  }
  if (row.completed) {
    return 'success';
  }
  return null;
}

export interface ReadPosition {
  turn: number | null;
  status: 'completed' | 'failed' | 'running' | null;
  endedAt: number | null;
  message: string | null;
}

const TURN_STATUS_KEYS: Record<string, 'session.status.completed' | 'session.status.failed' | 'session.status.running'> = {
  completed: 'session.status.completed',
  failed: 'session.status.failed',
  running: 'session.status.running',
};

export function readPositionOf(row: SessionRow): ReadPosition | null {
  const raw = row.lastTurn;
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const turn =
    typeof raw.turn === 'number' && Number.isFinite(raw.turn)
      ? raw.turn
      : null;
  const status =
    typeof raw.status === 'string' && raw.status in TURN_STATUS_KEYS
      ? (raw.status as ReadPosition['status'])
      : null;
  const endedAt =
    typeof raw.endedAt === 'number' &&
    Number.isFinite(raw.endedAt) &&
    raw.endedAt > 0 &&
    !Number.isNaN(new Date(raw.endedAt).getTime())
      ? raw.endedAt
      : null;
  const message =
    typeof raw.message === 'string' && raw.message.trim()
      ? raw.message.trim()
      : null;
  if (turn === null && status === null && endedAt === null && message === null) {
    return null;
  }
  return { turn, status, endedAt, message };
}

export function formatReadTime(ms: number): string {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const pad = (value: number) => String(value).padStart(2, '0');
  const hhmm = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  return sameDay
    ? hhmm
    : `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${hhmm}`;
}

export function readPositionText(
  row: SessionRow,
  t: TranslateFn = defaultTranslate,
): string {
  const pos = readPositionOf(row);
  if (!pos) {
    return '';
  }
  const parts: string[] = [];
  if (pos.turn !== null) {
    parts.push(t('session.position.turn', { turn: pos.turn }));
  }
  if (pos.status !== null) {
    parts.push(t(TURN_STATUS_KEYS[pos.status]));
  }
  if (pos.endedAt !== null) {
    const time = formatReadTime(pos.endedAt);
    if (time) {
      parts.push(time);
    }
  }
  return parts.join(' · ');
}

export function badgesOf(
  row: SessionRow,
  archivedView: boolean,
  bookmarked = false,
  colors: ThemeColors = darkColors,
  t: TranslateFn = defaultTranslate,
): BadgeInfo[] {
  const list: BadgeInfo[] = [];
  if (bookmarked) {
    list.push({ label: t('session.badge.bookmarked'), color: colors.warning, bg: colors.surfaceAlt });
  }
  const unread = unreadKind(row);
  if (unread === 'failure') {
    list.push({ label: t('session.badge.unread'), color: colors.danger, bg: colors.dangerSoft });
  } else if (unread === 'success') {
    list.push({ label: t('session.badge.unread'), color: colors.accent, bg: colors.accentSoft });
  }
  if (row.running) {
    list.push({ label: t('session.badge.running'), color: colors.success, bg: colors.surfaceAlt });
  }
  if (row.pendingInteraction) {
    list.push({ label: t('session.badge.pending'), color: colors.warning, bg: colors.surfaceAlt });
  }
  if (row.lastTurnError) {
    list.push({ label: t('session.badge.failed'), color: colors.danger, bg: colors.dangerSoft });
  } else if (row.completed) {
    list.push({ label: t('session.badge.completed'), color: colors.accent, bg: colors.accentSoft });
  }
  if (row.pinned && !archivedView) {
    list.push({ label: t('session.badge.pinned'), color: colors.accent, bg: colors.accentSoft });
  }
  if (row.scheduled) {
    list.push({ label: t('session.badge.scheduled'), color: colors.muted, bg: colors.surfaceAlt });
  }
  if (row.origin === 'subagent') {
    list.push({ label: t('session.badge.subagent'), color: colors.muted, bg: colors.surfaceAlt });
  }
  if (archivedView) {
    list.push({ label: t('session.badge.archived'), color: colors.muted, bg: colors.surfaceAlt });
  }
  return list.slice(0, 5);
}
