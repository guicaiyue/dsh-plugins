// Scheduled task record, timing, history and run types.

export type ScheduleKind =
  | 'after'
  | 'at'
  | 'every'
  | 'daily'
  | 'weekly'
  | 'cron'
  | 'rrule';

export interface ScheduleTarget {
  kind: 'session' | 'new_once' | 'new';
  sessionId?: string;
  create?: { cwd?: string; agentPreset?: string };
  [key: string]: unknown;
}

export interface ScheduleLastDelivery {
  scheduledAt?: string;
  deliveredAt?: string;
  prompt?: string;
  targetSessionId?: string;
  [key: string]: unknown;
}

export interface ScheduleRecord {
  id: string;
  sessionId?: string;
  kind: ScheduleKind;
  title: string;
  prompt?: string;
  state: 'active' | 'inactive';
  status?: 'active' | 'paused' | 'ended' | 'inactive' | string;
  involvedSessionIds?: string[];
  target?: ScheduleTarget;
  targetSessionId?: string;
  createdAt?: string;
  updatedAt?: string;
  scheduledAt?: string;
  executionActive?: boolean;
  afterSeconds?: number;
  everySeconds?: number;
  rrule?: string;
  timeZone?: string;
  time?: string;
  weekdays?: number[];
  expression?: string;
  lastDelivery?: ScheduleLastDelivery;
  deliveryFloorEndsAt?: string;
  [key: string]: unknown;
}

export interface ScheduleCatalogBody {
  ok: true;
  records: ScheduleRecord[];
  serverNow: number;
}

export interface ScheduleSingleBody {
  ok: true;
  record: ScheduleRecord;
  serverNow?: number;
}

export type ScheduleTiming =
  | { kind: 'after'; after_seconds: number }
  | { kind: 'every'; every_seconds: number }
  | {
      kind: 'at';
      at: string | { date: string; time: string; time_zone: string };
    }
  | { kind: 'daily'; daily: { time: string; time_zone: string } }
  | {
      kind: 'weekly';
      weekly: { time: string; time_zone: string; weekdays: number[] };
    }
  | { kind: 'cron'; cron: { expression: string; time_zone: string } }
  | { kind: 'rrule'; rrule: string };

export interface ScheduleDeliveryRecord {
  messageId: string;
  scheduledAt?: string;
  deliveredAt?: string;
  prompt?: string;
  targetSessionId?: string;
  [key: string]: unknown;
}

export interface ScheduleHistoryBody {
  ok: true;
  id: string;
  records: ScheduleDeliveryRecord[];
  earlierRecordsUnavailable?: boolean;
  earlierRecordsPruned?: boolean;
  retention?: { days: number; records: number };
  nextBefore?: string;
}

export interface ScheduleRunBody {
  ok: true;
  id: string;
  ran: boolean;
  code?: string;
  record?: ScheduleRecord;
}
