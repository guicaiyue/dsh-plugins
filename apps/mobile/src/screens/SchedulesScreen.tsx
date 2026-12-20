import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Badge, GhostButton, PrimaryButton } from '../components/ui';
import { errorText } from '../core/errors';
import type { RootStackParamList } from '../navigation/types';
import { useApp } from '../state/AppContext';
import type {
  ScheduleDeliveryRecord,
  ScheduleKind,
  ScheduleRecord,
  ScheduleTarget,
  ScheduleTiming,
} from '../types/api';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import { defaultTranslate, useI18n, type TranslateFn } from '../i18n';

const KIND_OPTIONS: Array<{
  kind: ScheduleKind;
  labelKey:
    | 'schedules.kind.every'
    | 'schedules.kind.after'
    | 'schedules.kind.daily'
    | 'schedules.kind.weekly'
    | 'schedules.kind.cron'
    | 'schedules.kind.at'
    | 'schedules.kind.rrule';
}> = [
  { kind: 'every', labelKey: 'schedules.kind.every' },
  { kind: 'after', labelKey: 'schedules.kind.after' },
  { kind: 'daily', labelKey: 'schedules.kind.daily' },
  { kind: 'weekly', labelKey: 'schedules.kind.weekly' },
  { kind: 'cron', labelKey: 'schedules.kind.cron' },
  { kind: 'at', labelKey: 'schedules.kind.at' },
  { kind: 'rrule', labelKey: 'schedules.kind.rrule' },
];

const WEEKDAY_OPTIONS: Array<{
  day: number;
  labelKey:
    | 'schedules.weekday.1'
    | 'schedules.weekday.2'
    | 'schedules.weekday.3'
    | 'schedules.weekday.4'
    | 'schedules.weekday.5'
    | 'schedules.weekday.6'
    | 'schedules.weekday.7';
}> = [
  { day: 1, labelKey: 'schedules.weekday.1' },
  { day: 2, labelKey: 'schedules.weekday.2' },
  { day: 3, labelKey: 'schedules.weekday.3' },
  { day: 4, labelKey: 'schedules.weekday.4' },
  { day: 5, labelKey: 'schedules.weekday.5' },
  { day: 6, labelKey: 'schedules.weekday.6' },
  { day: 7, labelKey: 'schedules.weekday.7' },
];

const DEFAULT_RRULE =
  'DTSTART;TZID=Asia/Shanghai:20260101T090000\nRRULE:FREQ=DAILY';

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

function dateInput(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function clockInput(value: string | undefined): string {
  if (!value) {
    return '09:00';
  }
  const match = /^(\d{1,2}):(\d{2})/.exec(value);
  return match ? `${pad2(Number(match[1]))}:${match[2]}` : '09:00';
}

/** 规范化成宿主 time 字段的 HH:mm:ss.SSS；非法返回 null。 */
function normalizeClock(raw: string): string | null {
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.(\d{1,3}))?$/.exec(
    raw.trim(),
  );
  if (!match) {
    return null;
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3] ?? '0');
  const millis = (match[4] ?? '0').padEnd(3, '0');
  if (hours > 23 || minutes > 59 || seconds > 59) {
    return null;
  }
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}.${millis}`;
}

function formatDateTime(value: string | undefined): string {
  if (!value) {
    return '—';
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    return value;
  }
  const date = new Date(ms);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(
    date.getDate(),
  )} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function relativeText(
  value: string | undefined,
  serverNow: number,
  t: TranslateFn = defaultTranslate,
): string {
  if (!value) {
    return '';
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    return '';
  }
  const diff = ms - serverNow;
  if (diff <= 0) {
    return t('schedules.summary.expired');
  }
  if (diff < 60_000) {
    return t('schedules.summary.inSeconds', {
      value: Math.max(1, Math.round(diff / 1000)),
    });
  }
  if (diff < 3_600_000) {
    return t('schedules.summary.inMinutes', {
      value: Math.round(diff / 60_000),
    });
  }
  if (diff < 86_400_000) {
    return t('schedules.summary.inHours', {
      value: (diff / 3_600_000).toFixed(1),
    });
  }
  return t('schedules.summary.inDays', {
    value: Math.round(diff / 86_400_000),
  });
}

function kindLabel(
  kind: ScheduleKind,
  t: TranslateFn = defaultTranslate,
): string {
  const option = KIND_OPTIONS.find(item => item.kind === kind);
  return option ? t(option.labelKey) : kind;
}

function stateBadge(
  record: ScheduleRecord,
  t: TranslateFn = defaultTranslate,
): {
  label: string;
  tone: 'success' | 'warning' | 'neutral' | 'danger';
} {
  if (record.state === 'active') {
    return { label: t('schedules.state.active'), tone: 'success' };
  }
  if (record.status === 'ended') {
    return { label: t('schedules.state.ended'), tone: 'neutral' };
  }
  if (record.status === 'paused') {
    return { label: t('schedules.state.paused'), tone: 'warning' };
  }
  return { label: t('schedules.state.disabled'), tone: 'neutral' };
}

function weekdayLabels(
  weekdays: number[] | undefined,
  t: TranslateFn = defaultTranslate,
): string {
  if (!Array.isArray(weekdays) || weekdays.length === 0) {
    return t('schedules.weekday.unspecified');
  }
  return weekdays
    .map(day => {
      const option = WEEKDAY_OPTIONS.find(item => item.day === day);
      return option ? t(option.labelKey) : String(day);
    })
    .join(t('schedules.weekday.separator'));
}

function scheduleSummary(
  record: ScheduleRecord,
  t: TranslateFn = defaultTranslate,
): string {
  const zone = record.timeZone || t('schedules.summary.noTimezone');
  switch (record.kind) {
    case 'after':
      return t('schedules.summary.after', {
        seconds: record.afterSeconds ?? '?',
      });
    case 'every':
      return t('schedules.summary.every', {
        seconds: record.everySeconds ?? '?',
      });
    case 'at':
      return t('schedules.summary.at', {
        at: record.scheduledAt || t('schedules.summary.unscheduled'),
      });
    case 'daily':
      return t('schedules.summary.daily', {
        time: record.time || '?',
        zone,
      });
    case 'weekly':
      return t('schedules.summary.weekly', {
        weekdays: weekdayLabels(record.weekdays, t),
        time: record.time || '?',
        zone,
      });
    case 'cron':
      return t('schedules.summary.cron', {
        expr: record.expression || '?',
        zone,
      });
    case 'rrule':
      return `RRULE ${record.rrule?.replace(/\s+/g, ' ') || '?'}`;
    default:
      return String(record.kind);
  }
}

function targetSummary(
  record: ScheduleRecord,
  t: TranslateFn = defaultTranslate,
): string {
  const target = record.target;
  if (!target) {
    return record.sessionId
      ? t('schedules.target.session', { id: record.sessionId })
      : t('schedules.target.default');
  }
  if (target.kind === 'session') {
    return t('schedules.target.session', {
      id: target.sessionId || record.sessionId || '?',
    });
  }
  if (target.kind === 'new') {
    return t('schedules.target.newEach');
  }
  return t('schedules.target.newOnce');
}

function historyLine(
  record: ScheduleDeliveryRecord,
  t: TranslateFn = defaultTranslate,
): string {
  const when =
    record.deliveredAt ||
    record.scheduledAt ||
    t('schedules.history.unknownTime');
  const prompt = record.prompt ? ` · ${record.prompt.slice(0, 40)}` : '';
  return `${formatDateTime(when)}${prompt}`;
}

export function SchedulesScreen() {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const { client } = useApp();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'Schedules'>>();
  const insets = useSafeAreaInsets();
  const initialSessionId =
    (route.params && 'sessionId' in route.params && route.params.sessionId) ||
    '';

  const [records, setRecords] = useState<ScheduleRecord[]>([]);
  const [serverNow, setServerNow] = useState<number>(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [busyId, setBusyId] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ScheduleRecord | null>(null);
  const [formTitle, setFormTitle] = useState('');
  const [formPrompt, setFormPrompt] = useState('');
  const [formKind, setFormKind] = useState<ScheduleKind>('every');
  const [secondsText, setSecondsText] = useState('60');
  const [clockText, setClockText] = useState('09:00');
  const [zoneText, setZoneText] = useState('Asia/Shanghai');
  const [weekdays, setWeekdays] = useState<number[]>([1]);
  const [cronText, setCronText] = useState('0 9 * * *');
  const [rruleText, setRruleText] = useState(DEFAULT_RRULE);
  const [atDate, setAtDate] = useState(() => dateInput(new Date(Date.now() + 3_600_000)));
  const [atTime, setAtTime] = useState('09:00');
  const [targetKind, setTargetKind] = useState<'new_once' | 'new' | 'session'>(
    initialSessionId ? 'session' : 'new_once',
  );
  const [targetSessionId, setTargetSessionId] = useState(initialSessionId);
  const [formBusy, setFormBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [historyRecord, setHistoryRecord] = useState<ScheduleRecord | null>(null);
  const [historyItems, setHistoryItems] = useState<ScheduleDeliveryRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyMoreLoading, setHistoryMoreLoading] = useState(false);
  const [historyNextBefore, setHistoryNextBefore] = useState<string | null>(null);
  const [historyNote, setHistoryNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!client) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const body = await client.scheduleCatalog();
      setRecords(Array.isArray(body.records) ? body.records : []);
      setServerNow(
        typeof body.serverNow === 'number' ? body.serverNow : Date.now(),
      );
    } catch (err) {
      const message = errorText(err);
      setError(
        message.includes(t('screens.schedulesscreen.1'))
          ? t('screens.schedulesscreen.2')
          : message,
      );
    } finally {
      setLoading(false);
    }
  }, [client, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = records.filter(record =>
    filter === 'all' ? true : record.state === filter,
  );
  const activeCount = records.filter(record => record.state === 'active').length;

  const resetForm = () => {
    setEditing(null);
    setFormTitle('');
    setFormPrompt('');
    setFormKind('every');
    setSecondsText('60');
    setClockText('09:00');
    setZoneText('Asia/Shanghai');
    setWeekdays([1]);
    setCronText('0 9 * * *');
    setRruleText(DEFAULT_RRULE);
    setAtDate(dateInput(new Date(Date.now() + 3_600_000)));
    setAtTime('09:00');
    setTargetKind(initialSessionId ? 'session' : 'new_once');
    setTargetSessionId(initialSessionId);
    setFormError(null);
  };

  const openCreate = () => {
    resetForm();
    setFormOpen(true);
  };

  const openEdit = (record: ScheduleRecord) => {
    setEditing(record);
    setFormTitle(record.title || '');
    setFormPrompt(record.prompt || '');
    setFormKind(record.kind);
    setSecondsText(String(record.everySeconds ?? record.afterSeconds ?? 60));
    setClockText(clockInput(record.time));
    setZoneText(record.timeZone || 'Asia/Shanghai');
    setWeekdays(
      Array.isArray(record.weekdays) && record.weekdays.length > 0
        ? record.weekdays
        : [1],
    );
    setCronText(record.expression || '0 9 * * *');
    setRruleText(record.rrule || DEFAULT_RRULE);
    const scheduled = record.scheduledAt ? new Date(record.scheduledAt) : null;
    if (scheduled && !Number.isNaN(scheduled.getTime())) {
      setAtDate(dateInput(scheduled));
      setAtTime(
        `${pad2(scheduled.getHours())}:${pad2(scheduled.getMinutes())}`,
      );
    } else {
      setAtDate(dateInput(new Date(Date.now() + 3_600_000)));
      setAtTime('09:00');
    }
    const target = record.target;
    if (target && target.kind === 'session') {
      setTargetKind('session');
      setTargetSessionId(target.sessionId || record.sessionId || '');
    } else if (target && target.kind === 'new') {
      setTargetKind('new');
      setTargetSessionId('');
    } else {
      setTargetKind('new_once');
      setTargetSessionId('');
    }
    setFormError(null);
    setFormOpen(true);
  };

  const buildTiming = ():
    | { timing: ScheduleTiming }
    | { error: string } => {
    if (formKind === 'every' || formKind === 'after') {
      const seconds = Number(secondsText.trim());
      if (!Number.isFinite(seconds) || seconds <= 0) {
        return { error: t('screens.schedulesscreen.3') };
      }
      return {
        timing:
          formKind === 'every'
            ? { kind: 'every', every_seconds: seconds }
            : { kind: 'after', after_seconds: seconds },
      };
    }
    if (formKind === 'daily' || formKind === 'weekly') {
      const time = normalizeClock(clockText);
      if (!time) {
        return { error: t('screens.schedulesscreen.4') };
      }
      const zone = zoneText.trim();
      if (!zone) {
        return { error: t('screens.schedulesscreen.5') };
      }
      if (formKind === 'daily') {
        return { timing: { kind: 'daily', daily: { time, time_zone: zone } } };
      }
      if (weekdays.length === 0) {
        return { error: t('screens.schedulesscreen.6') };
      }
      return {
        timing: {
          kind: 'weekly',
          weekly: {
            time,
            time_zone: zone,
            weekdays: [...weekdays].sort((a, b) => a - b),
          },
        },
      };
    }
    if (formKind === 'cron') {
      const expression = cronText.trim();
      if (!expression) {
        return { error: t('screens.schedulesscreen.7') };
      }
      const zone = zoneText.trim();
      if (!zone) {
        return { error: t('screens.schedulesscreen.5') };
      }
      return {
        timing: {
          kind: 'cron',
          cron: { expression, time_zone: zone },
        },
      };
    }
    if (formKind === 'at') {
      const date = atDate.trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return { error: t('screens.schedulesscreen.8') };
      }
      const time = normalizeClock(atTime);
      if (!time) {
        return { error: t('screens.schedulesscreen.9') };
      }
      const zone = zoneText.trim();
      if (!zone) {
        return { error: t('screens.schedulesscreen.5') };
      }
      return {
        timing: {
          kind: 'at',
          at: { date, time, time_zone: zone },
        },
      };
    }
    const rrule = rruleText.trim();
    if (!rrule) {
      return { error: t('screens.schedulesscreen.10') };
    }
    return { timing: { kind: 'rrule', rrule } };
  };

  const toggleWeekday = (day: number) => {
    setWeekdays(prev =>
      prev.includes(day)
        ? prev.filter(item => item !== day)
        : [...prev, day].sort((a, b) => a - b),
    );
  };

  const submitForm = async () => {
    if (!client || formBusy) {
      return;
    }
    const title = formTitle.trim();
    if (!title) {
      setFormError(t('screens.chatscreen.22'));
      return;
    }
    if (!formPrompt.trim()) {
      setFormError(t('screens.schedulesscreen.11'));
      return;
    }
    const built = buildTiming();
    if ('error' in built) {
      setFormError(built.error);
      return;
    }
    let target: ScheduleTarget;
    if (targetKind === 'session') {
      const sessionId = targetSessionId.trim();
      if (!sessionId) {
        setFormError(t('screens.schedulesscreen.12'));
        return;
      }
      target = { kind: 'session', sessionId };
    } else {
      target = { kind: targetKind };
    }
    setFormBusy(true);
    setFormError(null);
    try {
      if (editing) {
        await client.scheduleUpdate({
          id: editing.id,
          patch: {
            title,
            prompt: formPrompt,
            timing: built.timing,
            target,
          },
          ...(editing.updatedAt
            ? { expectedUpdatedAt: editing.updatedAt }
            : { expectedUpdatedAt: null }),
        });
        setNotice(t('screens.schedulesscreen.13'));
      } else {
        await client.scheduleCreate({
          ...(target.kind === 'session' && target.sessionId
            ? { sessionId: target.sessionId }
            : {}),
          title,
          prompt: formPrompt,
          timing: built.timing,
          target,
        });
        setNotice(t('screens.schedulesscreen.14'));
      }
      setFormOpen(false);
      await load();
    } catch (err) {
      setFormError(errorText(err));
    } finally {
      setFormBusy(false);
    }
  };

  const togglePause = async (record: ScheduleRecord) => {
    if (!client || busyId) {
      return;
    }
    setBusyId(record.id);
    setError(null);
    setNotice(null);
    try {
      if (record.state === 'active') {
        await client.schedulePause(record.id, record.updatedAt ?? null);
        setNotice(t('screens.schedulesscreen.15', { v0: record.title }));
      } else {
        await client.scheduleResume(record.id, record.updatedAt ?? null);
        setNotice(t('screens.schedulesscreen.16', { v0: record.title }));
      }
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusyId(null);
    }
  };

  const runNow = async (record: ScheduleRecord) => {
    if (!client || busyId) {
      return;
    }
    setBusyId(record.id);
    setError(null);
    setNotice(null);
    try {
      const body = await client.scheduleRun(record.id);
      if (body.ran === false && body.code === 'schedule_execution_pending') {
        setNotice(t('screens.schedulesscreen.17', { v0: record.title }));
      } else {
        setNotice(t('screens.schedulesscreen.18', { v0: record.title }));
      }
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusyId(null);
    }
  };

  const removeRecord = (record: ScheduleRecord) => {
    Alert.alert(t('screens.schedulesscreen.19'), t('screens.schedulesscreen.20', { v0: record.title }), [
      { text: t('screens.agentpresetsscreen.8'), style: 'cancel' },
      {
        text: t('screens.agentpresetsscreen.9'),
        style: 'destructive',
        onPress: () => {
          if (!client || busyId) {
            return;
          }
          setBusyId(record.id);
          setError(null);
          setNotice(null);
          void client
            .scheduleDelete(record.id, record.sessionId, record.updatedAt ?? null)
            .then(async () => {
              setNotice(t('screens.agentpresetsscreen.10', { v0: record.title }));
              await load();
            })
            .catch(err => setError(errorText(err)))
            .finally(() => setBusyId(null));
        },
      },
    ]);
  };

  const loadHistory = useCallback(
    async (
      record: ScheduleRecord,
      options: { before?: string; append?: boolean } = {},
    ) => {
      if (!client) {
        return;
      }
      if (options.append) {
        setHistoryMoreLoading(true);
      } else {
        setHistoryLoading(true);
        setHistoryItems([]);
        setHistoryNextBefore(null);
        setHistoryNote(null);
      }
      setHistoryError(null);
      try {
        const body = await client.scheduleHistory(record.id, {
          sessionId: record.sessionId,
          limit: 20,
          ...(options.before ? { before: options.before } : {}),
        });
        setHistoryItems(prev =>
          options.append
            ? [...prev, ...(body.records || [])]
            : body.records || [],
        );
        setHistoryNextBefore(body.nextBefore || null);
        const parts: string[] = [];
        if (body.earlierRecordsUnavailable) {
          parts.push(t('screens.schedulesscreen.21'));
        }
        if (body.earlierRecordsPruned) {
          parts.push(t('screens.schedulesscreen.22'));
        }
        if (body.retention) {
          parts.push(
            t('screens.schedulesscreen.23', { v0: body.retention.records, v1: body.retention.days }),
          );
        }
        setHistoryNote(parts.length > 0 ? parts.join('；') : null);
      } catch (err) {
        setHistoryError(errorText(err));
      } finally {
        setHistoryLoading(false);
        setHistoryMoreLoading(false);
      }
    },
    [client, t],
  );

  const openHistory = (record: ScheduleRecord) => {
    setHistoryRecord(record);
    void loadHistory(record);
  };

  const closeForm = () => {
    if (!formBusy) {
      setFormOpen(false);
    }
  };

  const renderForm = () => (
    <Modal
      visible={formOpen}
      animationType="slide"
      transparent={false}
      onRequestClose={closeForm}
    >
      <View style={[styles.flex, { paddingTop: insets.top + 6 }]}>
        <View style={styles.header}>
          <GhostButton label={t('screens.agentpresetsscreen.8')} onPress={closeForm} disabled={formBusy} />
          <View style={styles.headerCenter}>
            <Text style={styles.headerTitle}>
              {editing ? t('screens.schedulesscreen.24') : t('screens.schedulesscreen.25')}
            </Text>
            <Text style={styles.headerSub}>{t('screens.schedulesscreen.26')}</Text>
          </View>
          <PrimaryButton
            label={formBusy ? t('screens.chatscreen.83') : t('screens.artifactsscreen.38')}
            onPress={() => void submitForm()}
            busy={formBusy}
            style={styles.headerSave}
          />
        </View>
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.formContent}
          keyboardShouldPersistTaps="handled"
        >
          {formError ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{formError}</Text>
            </View>
          ) : null}
          <Text style={styles.label}>{t('screens.schedulesscreen.27')}</Text>
          <TextInput
            style={styles.input}
            value={formTitle}
            onChangeText={setFormTitle}
            placeholder={t('screens.schedulesscreen.28')}
            placeholderTextColor={colors.faint}
            editable={!formBusy}
          />
          <Text style={styles.label}>{t('screens.schedulesscreen.29')}</Text>
          <TextInput
            style={[styles.input, styles.promptInput]}
            value={formPrompt}
            onChangeText={setFormPrompt}
            placeholder={t('screens.schedulesscreen.30')}
            placeholderTextColor={colors.faint}
            multiline
            textAlignVertical="top"
            editable={!formBusy}
          />

          <Text style={styles.label}>{t('screens.schedulesscreen.31')}</Text>
          <View style={styles.chipRow}>
            {KIND_OPTIONS.map(option => (
              <Pressable
                key={option.kind}
                onPress={() => setFormKind(option.kind)}
                style={[
                  styles.chip,
                  formKind === option.kind ? styles.chipActive : null,
                ]}
              >
                <Text
                  style={[
                    styles.chipText,
                    formKind === option.kind ? styles.chipTextActive : null,
                  ]}
                >
                  {t(option.labelKey)}
                </Text>
              </Pressable>
            ))}
          </View>

          {formKind === 'every' || formKind === 'after' ? (
            <>
              <Text style={styles.label}>
                {formKind === 'every' ? t('screens.schedulesscreen.32') : t('screens.schedulesscreen.33')}
              </Text>
              <TextInput
                style={styles.input}
                value={secondsText}
                onChangeText={setSecondsText}
                keyboardType="number-pad"
                placeholder="60"
                placeholderTextColor={colors.faint}
                editable={!formBusy}
              />
            </>
          ) : null}

          {formKind === 'daily' || formKind === 'weekly' ? (
            <>
              <Text style={styles.label}>{t('screens.schedulesscreen.34')}</Text>
              <TextInput
                style={styles.input}
                value={clockText}
                onChangeText={setClockText}
                placeholder="09:00"
                placeholderTextColor={colors.faint}
                editable={!formBusy}
              />
              {formKind === 'weekly' ? (
                <>
                  <Text style={styles.label}>{t('screens.schedulesscreen.35')}</Text>
                  <View style={styles.chipRow}>
                    {WEEKDAY_OPTIONS.map(option => (
                      <Pressable
                        key={option.day}
                        onPress={() => toggleWeekday(option.day)}
                        style={[
                          styles.chip,
                          styles.weekdayChip,
                          weekdays.includes(option.day)
                            ? styles.chipActive
                            : null,
                        ]}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            weekdays.includes(option.day)
                              ? styles.chipTextActive
                              : null,
                          ]}
                        >
                          {t('screens.schedulesscreen.36')}{t(option.labelKey)}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </>
              ) : null}
            </>
          ) : null}

          {formKind === 'cron' ? (
            <>
              <Text style={styles.label}>{t('screens.schedulesscreen.37')}</Text>
              <TextInput
                style={styles.input}
                value={cronText}
                onChangeText={setCronText}
                placeholder="0 9 * * *"
                placeholderTextColor={colors.faint}
                autoCapitalize="none"
                editable={!formBusy}
              />
            </>
          ) : null}

          {formKind === 'at' ? (
            <>
              <Text style={styles.label}>{t('screens.schedulesscreen.38')}</Text>
              <TextInput
                style={styles.input}
                value={atDate}
                onChangeText={setAtDate}
                placeholder="2026-01-01"
                placeholderTextColor={colors.faint}
                editable={!formBusy}
              />
              <Text style={styles.label}>{t('screens.schedulesscreen.34')}</Text>
              <TextInput
                style={styles.input}
                value={atTime}
                onChangeText={setAtTime}
                placeholder="09:00"
                placeholderTextColor={colors.faint}
                editable={!formBusy}
              />
            </>
          ) : null}

          {formKind === 'rrule' ? (
            <>
              <Text style={styles.label}>{t('screens.schedulesscreen.39')}</Text>
              <TextInput
                style={[styles.input, styles.promptInput]}
                value={rruleText}
                onChangeText={setRruleText}
                multiline
                autoCapitalize="characters"
                editable={!formBusy}
              />
            </>
          ) : null}

          {formKind !== 'rrule' ? (
            <>
              <Text style={styles.label}>{t('screens.schedulesscreen.40')}</Text>
              <TextInput
                style={styles.input}
                value={zoneText}
                onChangeText={setZoneText}
                placeholder="Asia/Shanghai"
                placeholderTextColor={colors.faint}
                autoCapitalize="none"
                editable={!formBusy}
              />
            </>
          ) : null}

          <Text style={styles.label}>{t('screens.schedulesscreen.41')}</Text>
          <View style={styles.chipRow}>
            {(
              [
                { key: 'new_once', label: t('screens.schedulesscreen.42') },
                { key: 'new', label: t('screens.schedulesscreen.43') },
                { key: 'session', label: t('screens.schedulesscreen.44') },
              ] as const
            ).map(option => (
              <Pressable
                key={option.key}
                onPress={() => setTargetKind(option.key)}
                style={[
                  styles.chip,
                  targetKind === option.key ? styles.chipActive : null,
                ]}
              >
                <Text
                  style={[
                    styles.chipText,
                    targetKind === option.key ? styles.chipTextActive : null,
                  ]}
                >
                  {option.label}
                </Text>
              </Pressable>
            ))}
          </View>
          {targetKind === 'session' ? (
            <>
              <Text style={styles.label}>{t('screens.jobsscreen.24')}</Text>
              <TextInput
                style={styles.input}
                value={targetSessionId}
                onChangeText={setTargetSessionId}
                placeholder="s-1"
                placeholderTextColor={colors.faint}
                autoCapitalize="none"
                editable={!formBusy}
              />
            </>
          ) : null}
          <View style={styles.formFooterSpace} />
        </ScrollView>
      </View>
    </Modal>
  );

  return (
    <View style={[styles.flex, { paddingTop: insets.top + 6 }]}>
      <View style={styles.header}>
        <GhostButton label={t('screens.agentpresetsscreen.11')} onPress={() => navigation.goBack()} />
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>{t('screens.schedulesscreen.45')}</Text>
          <Text style={styles.headerSub}>
            {loading ? t('screens.schedulesscreen.46') : t('screens.schedulesscreen.47', { v0: activeCount, v1: records.length })}
          </Text>
        </View>
        <GhostButton
          label={loading ? t('screens.agentpresetsscreen.14') : t('screens.agentpresetsscreen.15')}
          onPress={() => void load()}
          disabled={loading}
        />
      </View>

      <View style={styles.toolbar}>
        <View style={styles.filterRow}>
          {(
            [
              { key: 'all', label: t('screens.schedulesscreen.48', { v0: records.length }) },
              { key: 'active', label: t('screens.schedulesscreen.49', { v0: activeCount }) },
              {
                key: 'inactive',
                label: t('screens.schedulesscreen.50', { v0: records.length - activeCount }),
              },
            ] as const
          ).map(option => (
            <Pressable
              key={option.key}
              onPress={() => setFilter(option.key)}
              style={[
                styles.chip,
                filter === option.key ? styles.chipActive : null,
              ]}
            >
              <Text
                style={[
                  styles.chipText,
                  filter === option.key ? styles.chipTextActive : null,
                ]}
              >
                {option.label}
              </Text>
            </Pressable>
          ))}
        </View>
        <GhostButton
          label={t('screens.schedulesscreen.51')}
          onPress={openCreate}
          style={styles.addButton}
        />
      </View>

      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
          <GhostButton label={t('components.localimage.5')} onPress={() => void load()} />
        </View>
      ) : null}
      {notice ? (
        <View style={styles.noticeBox}>
          <Text style={styles.noticeText}>{notice}</Text>
          <GhostButton label={t('screens.agentpresetsscreen.20')} onPress={() => setNotice(null)} />
        </View>
      ) : null}

      {loading && records.length === 0 ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.centerHint}>{t('screens.schedulesscreen.52')}</Text>
        </View>
      ) : (
        <ScrollView
          style={styles.flex}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: insets.bottom + 24 },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          {filtered.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyTitle}>
                {records.length === 0 ? t('screens.schedulesscreen.53') : t('screens.schedulesscreen.54')}
              </Text>
              <Text style={styles.emptyHint}>
                {t('screens.schedulesscreen.55')} </Text>
            </View>
          ) : (
            filtered.map(record => {
              const badge = stateBadge(record, t);
              const active = record.state === 'active';
              const rel = relativeText(record.scheduledAt, serverNow, t);
              return (
                <View key={record.id} style={styles.card}>
                  <View style={styles.cardHeader}>
                    <Text style={styles.cardTitle} numberOfLines={2}>
                      {record.title}
                    </Text>
                    <Badge label={badge.label} tone={badge.tone} />
                  </View>
                  <View style={styles.badgeRow}>
                    <Badge label={kindLabel(record.kind, t)} tone="accent" />
                    {record.executionActive ? (
                      <Badge label={t('screens.schedulesscreen.56')} tone="warning" />
                    ) : null}
                    <Text style={styles.idText}>{record.id}</Text>
                  </View>
                  {record.prompt ? (
                    <Text style={styles.promptText} numberOfLines={3}>
                      {record.prompt}
                    </Text>
                  ) : null}
                  <Text style={styles.metaText}>
                    {t('screens.schedulesscreen.57')}{scheduleSummary(record, t)}
                  </Text>
                  <Text style={styles.metaText}>
                    {t('screens.schedulesscreen.58')}{targetSummary(record, t)}
                  </Text>
                  <Text style={styles.metaText}>
                    {record.scheduledAt
                      ? t('screens.schedulesscreen.59', { v0: formatDateTime(record.scheduledAt), v1: rel ? t('schedules.relativeWrap', { value: rel }) : '' })
                      : t('screens.schedulesscreen.60')}
                    {record.updatedAt
                      ? t('screens.schedulesscreen.61', { v0: formatDateTime(record.updatedAt) })
                      : ''}
                  </Text>
                  {record.lastDelivery?.deliveredAt ? (
                    <Text style={styles.metaText}>
                      {t('screens.schedulesscreen.62')}{formatDateTime(record.lastDelivery.deliveredAt)}
                    </Text>
                  ) : null}
                  <View style={styles.actions}>
                    <GhostButton
                      label={active ? t('screens.chatscreen.68') : t('screens.schedulesscreen.63')}
                      onPress={() => void togglePause(record)}
                      disabled={busyId !== null}
                    />
                    <GhostButton
                      label={busyId === record.id ? t('screens.schedulesscreen.56') : t('screens.schedulesscreen.64')}
                      onPress={() => void runNow(record)}
                      disabled={busyId !== null}
                    />
                    <GhostButton
                      label={t('screens.channelsscreen.20')}
                      onPress={() => openEdit(record)}
                      disabled={busyId !== null}
                    />
                    <GhostButton
                      label={t('screens.schedulesscreen.65')}
                      onPress={() => openHistory(record)}
                      disabled={busyId !== null}
                    />
                    <GhostButton
                      label={t('screens.agentpresetsscreen.9')}
                      tone="danger"
                      onPress={() => removeRecord(record)}
                      disabled={busyId !== null}
                    />
                  </View>
                </View>
              );
            })
          )}
          <View style={styles.bottomSpace} />
        </ScrollView>
      )}

      {renderForm()}

      <Modal
        visible={historyRecord !== null}
        animationType="slide"
        transparent={false}
        onRequestClose={() => setHistoryRecord(null)}
      >
        <View style={[styles.flex, { paddingTop: insets.top + 6 }]}>
          <View style={styles.header}>
            <GhostButton
              label={t('components.attachmentimage.4')}
              onPress={() => setHistoryRecord(null)}
            />
            <View style={styles.headerCenter}>
              <Text style={styles.headerTitle}>{t('screens.schedulesscreen.66')}</Text>
              <Text style={styles.headerSub} numberOfLines={1}>
                {historyRecord?.title || ''}
              </Text>
            </View>
            <GhostButton
              label={t('screens.agentpresetsscreen.15')}
              onPress={() => {
                if (historyRecord) {
                  void loadHistory(historyRecord);
                }
              }}
              disabled={historyLoading}
            />
          </View>
          <ScrollView
            style={styles.flex}
            contentContainerStyle={[
              styles.listContent,
              { paddingBottom: insets.bottom + 24 },
            ]}
          >
            {historyRecord ? (
              <Text style={styles.historyMeta}>
                {scheduleSummary(historyRecord, t)} · {targetSummary(historyRecord, t)}
              </Text>
            ) : null}
            {historyNote ? (
              <Text style={styles.historyMeta}>{historyNote}</Text>
            ) : null}
            {historyError ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{historyError}</Text>
                {historyRecord ? (
                  <GhostButton
                    label={t('components.localimage.5')}
                    onPress={() => void loadHistory(historyRecord)}
                  />
                ) : null}
              </View>
            ) : null}
            {historyLoading ? (
              <View style={styles.center}>
                <ActivityIndicator color={colors.accent} />
                <Text style={styles.centerHint}>{t('screens.schedulesscreen.67')}</Text>
              </View>
            ) : historyItems.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyTitle}>{t('screens.schedulesscreen.68')}</Text>
                <Text style={styles.emptyHint}>
                  {t('screens.schedulesscreen.69')} </Text>
              </View>
            ) : (
              historyItems.map((item, index) => (
                <View
                  key={`${item.messageId}-${index}`}
                  style={styles.historyCard}
                >
                  <Text style={styles.historyWhen}>
                    {historyLine(item, t)}
                  </Text>
                  <Text style={styles.historyMeta}>
                    {t('screens.schedulesscreen.70')}{formatDateTime(item.deliveredAt)}
                    {item.scheduledAt
                      ? t('screens.schedulesscreen.71', { v0: formatDateTime(item.scheduledAt) })
                      : ''}
                  </Text>
                  {item.targetSessionId ? (
                    <Text style={styles.historyMeta}>
                      {t('screens.schedulesscreen.72')}{item.targetSessionId}
                    </Text>
                  ) : null}
                  <Text style={styles.historyMeta}>
                    messageId：{item.messageId}
                  </Text>
                </View>
              ))
            )}
            {historyNextBefore && historyRecord ? (
              <GhostButton
                label={historyMoreLoading ? t('screens.schedulesscreen.73') : t('screens.schedulesscreen.74')}
                onPress={() => {
                  if (historyRecord && historyNextBefore && !historyMoreLoading) {
                    void loadHistory(historyRecord, {
                      before: historyNextBefore,
                      append: true,
                    });
                  }
                }}
                disabled={historyMoreLoading}
              />
            ) : null}
            <View style={styles.bottomSpace} />
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

const createStyles = (theme: AppTheme) => {
  const { colors, radius } = theme;
  return StyleSheet.create({
  flex: {
    backgroundColor: colors.bg,
    flex: 1,
  },
  header: {
    alignItems: 'center',
    borderBottomColor: colors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    paddingBottom: 8,
    paddingHorizontal: 12,
  },
  headerCenter: {
    alignItems: 'center',
    flex: 1,
  },
  headerTitle: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '700',
  },
  headerSub: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 1,
  },
  headerSave: {
    minHeight: 36,
    paddingHorizontal: 14,
  },
  toolbar: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  filterRow: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  addButton: {
    minHeight: 34,
    paddingHorizontal: 10,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 4,
  },
  chip: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  chipActive: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  chipText: {
    color: colors.muted,
    fontSize: 12,
  },
  chipTextActive: {
    color: colors.accent,
    fontWeight: '700',
  },
  weekdayChip: {
    minWidth: 40,
  },
  errorBox: {
    alignItems: 'center',
    backgroundColor: colors.dangerSoft,
    flexDirection: 'row',
    gap: 10,
    marginBottom: 8,
    marginHorizontal: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  errorText: {
    color: colors.danger,
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
  },
  noticeBox: {
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 10,
    marginBottom: 8,
    marginHorizontal: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  noticeText: {
    color: colors.muted,
    flex: 1,
    fontSize: 12,
  },
  listContent: {
    paddingHorizontal: 12,
  },
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.md,
    borderWidth: 1,
    marginBottom: 10,
    padding: 12,
  },
  cardHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'space-between',
  },
  cardTitle: {
    color: colors.text,
    flex: 1,
    fontSize: 15,
    fontWeight: '700',
  },
  badgeRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 6,
  },
  idText: {
    color: colors.faint,
    fontSize: 10,
  },
  promptText: {
    color: colors.text,
    fontSize: 13,
    lineHeight: 19,
    marginTop: 8,
  },
  metaText: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 4,
  },
  actions: {
    alignItems: 'center',
    borderTopColor: colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 10,
    paddingTop: 8,
  },
  center: {
    alignItems: 'center',
    gap: 10,
    paddingVertical: 36,
  },
  centerHint: {
    color: colors.muted,
    fontSize: 12,
  },
  emptyBox: {
    alignItems: 'center',
    borderColor: colors.border,
    borderRadius: radius.md,
    borderStyle: 'dashed',
    borderWidth: 1,
    marginTop: 12,
    paddingHorizontal: 20,
    paddingVertical: 32,
  },
  emptyTitle: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '700',
  },
  emptyHint: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 6,
    textAlign: 'center',
  },
  formContent: {
    padding: 14,
  },
  label: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 6,
    marginTop: 10,
  },
  input: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    color: colors.text,
    fontSize: 14,
    minHeight: 40,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  promptInput: {
    minHeight: 88,
  },
  formFooterSpace: {
    height: 40,
  },
  bottomSpace: {
    height: 28,
  },
  historyMeta: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginBottom: 6,
  },
  historyCard: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    marginBottom: 8,
    padding: 10,
  },
  historyWhen: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 4,
  },
});
};
