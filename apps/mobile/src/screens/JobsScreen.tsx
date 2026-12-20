import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Clipboard,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ApiError } from '../api/client';
import { openSse, type SseSubscription } from '../api/sse';
import { Badge, EmptyState, GhostButton } from '../components/ui';
import { createSseFrameDecoder } from '../core/sseFrame';
import { errorText } from '../core/errors';
import type { RootStackParamList } from '../navigation/types';
import { useApp } from '../state/AppContext';
import type { JobEntry } from '../types/api';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import { defaultTranslate, useI18n, type TranslateFn } from '../i18n';
import { JobFollowModal } from './chat/modals/JobFollowModal';

function jobStatusLabel(
  status: string,
  t: TranslateFn = defaultTranslate,
): string {
  switch (status) {
    case 'running':
      return t('jobs.status.running');
    case 'completed':
      return t('jobs.status.completed');
    case 'failed':
      return t('jobs.status.failed');
    case 'cancelled':
    case 'canceled':
      return t('jobs.status.cancelled');
    case 'killed':
      return t('jobs.status.killed');
    case 'stopping':
      return t('jobs.status.stopping');
    case 'pending':
      return t('jobs.status.pending');
    default:
      return status || t('jobs.status.unknown');
  }
}

function jobStatusTone(
  status: string,
): 'neutral' | 'warning' | 'success' | 'danger' {
  switch (status) {
    case 'running':
      return 'warning';
    case 'completed':
      return 'success';
    case 'failed':
      return 'danger';
    default:
      return 'neutral';
  }
}

function jobCancellable(status: string): boolean {
  return status === 'running' || status === 'stopping' || status === 'pending';
}

function cancelledStatus(outcome: string): string {
  const value = typeof outcome === 'string' ? outcome.trim().toLowerCase() : '';
  if (value === 'failed' || value === 'completed' || value === 'killed') {
    return value;
  }
  return 'cancelled';
}

function cancelErrorText(
  error: unknown,
  t: TranslateFn = defaultTranslate,
): string {
  if (error instanceof ApiError) {
    const message = error.message || t('jobs.cancelFailed');
    return error.code
      ? t('jobs.errorWithCode', { message, code: error.code })
      : message;
  }
  return errorText(error);
}

function shortSessionId(sessionId: string): string {
  if (sessionId.length <= 14) {
    return sessionId;
  }
  return `${sessionId.slice(0, 8)}…${sessionId.slice(-4)}`;
}

function formatTime(time?: number): string {
  if (!time || !Number.isFinite(time)) {
    return '';
  }
  const date = new Date(time);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return `${hh}:${mm}`;
  }
  return `${date.getMonth() + 1}/${date.getDate()} ${hh}:${mm}`;
}

function formatClock(time: number | null): string {
  if (!time) {
    return '—';
  }
  const date = new Date(time);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function formatDateTime(time?: number): string {
  if (!time || !Number.isFinite(time)) {
    return '—';
  }
  const date = new Date(time);
  const yyyy = date.getFullYear();
  const mo = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${yyyy}-${mo}-${dd} ${hh}:${mm}:${ss}`;
}

function jobSessionId(job: JobEntry, fallback?: string): string | null {
  const raw = (job as Record<string, unknown>).sessionId;
  if (typeof raw === 'string' && raw.trim()) {
    return raw.trim();
  }
  if (typeof fallback === 'string' && fallback.trim()) {
    return fallback.trim();
  }
  return null;
}

export function JobsScreen() {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const { client } = useApp();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'Jobs'>>();
  const insets = useSafeAreaInsets();
  const { sessionId } = route.params;

  const [jobs, setJobs] = useState<JobEntry[]>([]);
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({});
  const [cancelErrors, setCancelErrors] = useState<Record<string, string>>({});
  const [detailJobId, setDetailJobId] = useState<string | null>(null);
  const [followJob, setFollowJob] = useState<JobEntry | null>(null);

  const mountedRef = useRef(true);
  const busyRef = useRef<Set<string>>(new Set());
  const restartRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!notice) {
      return undefined;
    }
    const timer = setTimeout(() => setNotice(null), 3000);
    return () => clearTimeout(timer);
  }, [notice]);

  // 建立会话事件流：session/jobs 帧驱动任务列表，断线后退避重连。
  useEffect(() => {
    if (!client) {
      restartRef.current = null;
      setLoading(false);
      setConnected(false);
      return undefined;
    }
    let disposed = false;
    let subscription: SseSubscription | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    setConnected(false);
    setLoading(true);
    setError(null);

    const connect = () => {
      if (disposed || !client) {
        return;
      }
      let built;
      try {
        built = client.buildSseRequest(sessionId);
      } catch (err) {
        if (!disposed) {
          setError(errorText(err));
          setLoading(false);
        }
        return;
      }
      const decode = createSseFrameDecoder();
      subscription = openSse(built.url, built.headers, {
        onOpen: () => {
          if (!disposed) {
            setConnected(true);
            setLoading(false);
            attempt = 0;
          }
        },
        onData: data => {
          if (disposed) {
            return;
          }
          try {
            const frame = decode(JSON.parse(data)) as Record<string, unknown>;
            if (frame.type === 'session/heartbeat') {
              setConnected(true);
              setLoading(false);
              return;
            }
            if (frame.type === 'session/jobs') {
              const list = Array.isArray(frame.jobs)
                ? (frame.jobs as JobEntry[])
                : [];
              setJobs(list);
              setLastUpdated(Date.now());
              setLoading(false);
              return;
            }
          } catch (err) {
            console.warn('[jobs] bad SSE frame', err);
          }
        },
        onClose: reason => {
          if (disposed) {
            return;
          }
          setConnected(false);
          setLoading(false);
          if (reason === 'abort') {
            return;
          }
          attempt += 1;
          const delay = Math.min(5000, 1500 + attempt * 500);
          reconnectTimer = setTimeout(connect, delay);
        },
      });
    };

    // 手动刷新：先关掉旧连接与待重连 timer，再用新 ts/nonce 重建事件流。
    const restart = () => {
      if (disposed || !client) {
        return;
      }
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      const previous = subscription;
      subscription = null;
      previous?.close();
      attempt = 0;
      setConnected(false);
      setLoading(true);
      setError(null);
      connect();
    };
    restartRef.current = restart;

    connect();
    return () => {
      disposed = true;
      restartRef.current = null;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
      }
      subscription?.close();
    };
  }, [client, sessionId]);

  const reload = useCallback(() => {
    if (!client) {
      return;
    }
    setError(null);
    setCancelErrors({});
    setNotice(null);
    restartRef.current?.();
  }, [client]);

  const cancelJob = async (job: JobEntry) => {
    if (!client || busyRef.current.has(job.id)) {
      return;
    }
    busyRef.current.add(job.id);
    setBusyIds(prev => ({ ...prev, [job.id]: true }));
    setCancelErrors(prev => {
      if (!(job.id in prev)) {
        return prev;
      }
      const next = { ...prev };
      delete next[job.id];
      return next;
    });
    setNotice(null);
    try {
      const body = await client.jobCancel(sessionId, job.id);
      if (!mountedRef.current) {
        return;
      }
      const nextStatus = cancelledStatus(body.outcome);
      setJobs(prev =>
        prev.map(item =>
          item.id === job.id
            ? {
                ...item,
                status: nextStatus,
                finishedAt:
                  typeof item.finishedAt === 'number'
                    ? item.finishedAt
                    : Date.now(),
              }
            : item,
        ),
      );
      setNotice(t('screens.jobsscreen.1', { v0: job.label || job.id }));
    } catch (err) {
      if (mountedRef.current) {
        setCancelErrors(prev => ({
          ...prev,
          [job.id]: cancelErrorText(err, t),
        }));
      }
    } finally {
      busyRef.current.delete(job.id);
      if (mountedRef.current) {
        setBusyIds(prev => {
          if (!(job.id in prev)) {
            return prev;
          }
          const next = { ...prev };
          delete next[job.id];
          return next;
        });
      }
    }
  };

  const confirmCancel = (job: JobEntry) => {
    if (!client || busyRef.current.has(job.id)) {
      return;
    }
    Alert.alert(t('screens.jobsscreen.2'), t('screens.jobsscreen.3'), [
      { text: t('screens.agentpresetsscreen.8'), style: 'cancel' },
      {
        text: t('screens.chatscreen.70'),
        style: 'destructive',
        onPress: () => {
          cancelJob(job);
        },
      },
    ]);
  };

  const copyJobId = (job: JobEntry) => {
    try {
      Clipboard.setString(job.id);
      setNotice(t('screens.jobsscreen.4'));
    } catch (err) {
      setNotice(t('screens.jobsscreen.5', { v0: errorText(err) }));
    }
  };

  const runningCount = jobs.filter(job => job.status === 'running').length;
  const detailJob = detailJobId
    ? jobs.find(job => job.id === detailJobId) || null
    : null;
  const detailBusy = detailJob ? Boolean(busyIds[detailJob.id]) : false;
  const detailSessionId = detailJob
    ? jobSessionId(detailJob, sessionId)
    : null;
  const connectionText = !client
    ? t('screens.jobsscreen.6')
    : connected
      ? t('screens.jobsscreen.7')
      : loading
        ? t('screens.connectscreen.5')
        : t('screens.jobsscreen.8');

  return (
    <View style={[styles.flex, { paddingTop: insets.top + 6 }]}>
      <View style={styles.header}>
        <GhostButton label={t('screens.agentpresetsscreen.11')} onPress={() => navigation.goBack()} />
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>{t('screens.jobsscreen.9')}</Text>
          <Text style={styles.headerSub} numberOfLines={1}>
            {shortSessionId(sessionId)} · {connectionText}
          </Text>
        </View>
        <GhostButton
          label={loading ? t('screens.agentpresetsscreen.14') : t('screens.agentpresetsscreen.15')}
          onPress={reload}
          disabled={loading || !client}
        />
      </View>

      <View style={styles.overview}>
        <View style={styles.statCell}>
          <Text style={styles.statValue}>{runningCount}</Text>
          <Text style={styles.statLabel}>{t('screens.jobsscreen.10')}</Text>
        </View>
        <View style={styles.statDivider} />
        <View style={styles.statCell}>
          <Text style={styles.statValue}>{jobs.length}</Text>
          <Text style={styles.statLabel}>{t('screens.jobsscreen.11')}</Text>
        </View>
        <View style={styles.statDivider} />
        <View style={styles.statCell}>
          <Text style={styles.statValue}>{formatClock(lastUpdated)}</Text>
          <Text style={styles.statLabel}>{t('screens.deviceprofilescreen.11')}</Text>
        </View>
      </View>

      <View style={styles.startHintBox}>
        <Text style={styles.startHintText}>
          {t('jobs.process.startUnsupported')}
        </Text>
      </View>

      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
          <GhostButton label={t('components.localimage.5')} onPress={reload} />
        </View>
      ) : null}
      {notice ? (
        <View style={styles.noticeBox}>
          <Text style={styles.noticeText}>{notice}</Text>
          <GhostButton label={t('screens.agentpresetsscreen.20')} onPress={() => setNotice(null)} />
        </View>
      ) : null}

      <ScrollView
        style={styles.flex}
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: insets.bottom + 24 },
        ]}
      >
        {loading && jobs.length === 0 ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.centerHint}>{t('screens.jobsscreen.12')}</Text>
          </View>
        ) : jobs.length === 0 ? (
          <EmptyState
            title={t('screens.jobsscreen.13')}
            hint={
              client
                ? t('screens.jobsscreen.14')
                : t('screens.jobsscreen.15')
            }
          />
        ) : (
          jobs.map(job => {
            const busy = Boolean(busyIds[job.id]);
            return (
              <View key={job.id} style={styles.card}>
                <View style={styles.cardHeader}>
                  <Text style={styles.cardTitle} numberOfLines={2}>
                    {job.label || job.id}
                  </Text>
                  <Badge
                    label={jobStatusLabel(job.status, t)}
                    tone={jobStatusTone(job.status)}
                  />
                </View>
                <View style={styles.metaRow}>
                  {job.kind ? (
                    <Badge label={job.kind} tone="neutral" />
                  ) : null}
                  {job.startedAt ? (
                    <Text style={styles.metaText}>
                      {t('screens.jobsscreen.16')} {formatTime(job.startedAt)}
                    </Text>
                  ) : null}
                  {job.finishedAt ? (
                    <Text style={styles.metaText}>
                      {t('screens.jobsscreen.17')} {formatTime(job.finishedAt)}
                    </Text>
                  ) : null}
                </View>
                <Text style={styles.idText} selectable>
                  ID：{job.id}
                </Text>
                {job.detail ? (
                  <Text style={styles.detail} selectable>
                    {job.detail}
                  </Text>
                ) : null}
                {cancelErrors[job.id] ? (
                  <Text style={styles.cancelError}>
                    {cancelErrors[job.id]}
                  </Text>
                ) : null}
                <View style={styles.actions}>
                  <GhostButton
                    label={t('screens.jobsscreen.18')}
                    onPress={() => setDetailJobId(job.id)}
                  />
                  <GhostButton
                    label={t('jobs.process.open')}
                    onPress={() => setFollowJob(job)}
                  />
                  {jobCancellable(job.status) ? (
                    <GhostButton
                      label={busy ? t('screens.jobsscreen.19') : t('screens.agentpresetsscreen.8')}
                      tone="danger"
                      onPress={() => confirmCancel(job)}
                      disabled={busy}
                    />
                  ) : null}
                </View>
              </View>
            );
          })
        )}
        <View style={styles.bottomSpace} />
      </ScrollView>

      <Modal
        visible={detailJob !== null}
        animationType="slide"
        onRequestClose={() => setDetailJobId(null)}
      >
        {detailJob ? (
          <View style={[styles.flex, { paddingTop: insets.top + 6 }]}>
            <View style={styles.header}>
              <View style={styles.headerCenter}>
                <Text style={styles.headerTitle}>{t('screens.jobsscreen.20')}</Text>
                <Text style={styles.headerSub} numberOfLines={1}>
                  {detailJob.label || detailJob.id}
                </Text>
              </View>
              <GhostButton label={t('components.attachmentimage.4')} onPress={() => setDetailJobId(null)} />
            </View>
            <ScrollView
              style={styles.flex}
              contentContainerStyle={[
                styles.detailContent,
                { paddingBottom: insets.bottom + 24 },
              ]}
            >
              {notice ? (
                <View style={[styles.noticeBox, styles.detailNotice]}>
                  <Text style={styles.noticeText}>{notice}</Text>
                  <GhostButton label={t('screens.agentpresetsscreen.20')} onPress={() => setNotice(null)} />
                </View>
              ) : null}
              <View style={styles.detailCard}>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>{t('screens.jobsscreen.21')}</Text>
                  <Text style={styles.detailValue} selectable>
                    {detailJob.id}
                  </Text>
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>{t('screens.filesscreen.32')}</Text>
                  <Text style={styles.detailValue}>
                    {detailJob.kind || '—'}
                  </Text>
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>{t('screens.artifactsscreen.16')}</Text>
                  <Badge
                    label={jobStatusLabel(detailJob.status, t)}
                    tone={jobStatusTone(detailJob.status)}
                  />
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>{t('screens.jobsscreen.22')}</Text>
                  <Text style={styles.detailValue}>
                    {formatDateTime(detailJob.startedAt)}
                  </Text>
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>{t('screens.jobsscreen.23')}</Text>
                  <Text style={styles.detailValue}>
                    {formatDateTime(detailJob.finishedAt)}
                  </Text>
                </View>
                {detailSessionId ? (
                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>{t('screens.jobsscreen.24')}</Text>
                    <Text style={styles.detailValue} selectable>
                      {detailSessionId}
                    </Text>
                  </View>
                ) : null}
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>{t('screens.jobsscreen.25')}</Text>
                  {detailJob.detail ? (
                    <Text style={styles.detailFull} selectable>
                      {detailJob.detail}
                    </Text>
                  ) : (
                    <Text style={styles.detailEmpty}>{t('screens.jobsscreen.26')}</Text>
                  )}
                </View>
              </View>
              {cancelErrors[detailJob.id] ? (
                <Text style={styles.cancelError}>
                  {cancelErrors[detailJob.id]}
                </Text>
              ) : null}
              <View style={styles.detailActions}>
                <GhostButton
                  label={t('screens.jobsscreen.27')}
                  onPress={() => copyJobId(detailJob)}
                />
                <GhostButton
                  label={t('jobs.process.open')}
                  onPress={() => {
                    setDetailJobId(null);
                    setFollowJob(detailJob);
                  }}
                />
                {jobCancellable(detailJob.status) ? (
                  <GhostButton
                    label={detailBusy ? t('screens.jobsscreen.19') : t('screens.jobsscreen.2')}
                    tone="danger"
                    onPress={() => confirmCancel(detailJob)}
                    disabled={detailBusy}
                  />
                ) : null}
                <GhostButton
                  label={t('components.attachmentimage.4')}
                  onPress={() => setDetailJobId(null)}
                />
              </View>
            </ScrollView>
          </View>
        ) : null}
      </Modal>

      <JobFollowModal
        visible={followJob !== null}
        client={client}
        sessionId={sessionId}
        job={followJob}
        onClose={() => setFollowJob(null)}
        onCancelled={(jobId, status) => {
          setJobs(prev =>
            prev.map(item =>
              item.id === jobId
                ? {
                    ...item,
                    status,
                    finishedAt:
                      typeof item.finishedAt === 'number'
                        ? item.finishedAt
                        : Date.now(),
                  }
                : item,
            ),
          );
          setNotice(t('jobs.process.cancelled'));
        }}
      />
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
    flexDirection: 'row',
    gap: 8,
    paddingBottom: 8,
    paddingHorizontal: 16,
    paddingTop: 10,
  },
  headerCenter: {
    flex: 1,
    gap: 2,
  },
  headerTitle: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '800',
  },
  headerSub: {
    color: colors.muted,
    fontSize: 12,
  },
  overview: {
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    marginHorizontal: 16,
    marginTop: 4,
    paddingVertical: 12,
  },
  startHintBox: {
    backgroundColor: colors.surfaceAlt,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    marginHorizontal: 16,
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  startHintText: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 16,
  },
  statCell: {
    alignItems: 'center',
    flex: 1,
    gap: 2,
  },
  statValue: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '700',
  },
  statLabel: {
    color: colors.muted,
    fontSize: 11,
  },
  statDivider: {
    backgroundColor: colors.border,
    height: 28,
    width: StyleSheet.hairlineWidth,
  },
  errorBox: {
    alignItems: 'center',
    backgroundColor: colors.dangerSoft,
    borderColor: colors.danger,
    borderRadius: radius.sm,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 8,
    marginHorizontal: 16,
    marginTop: 10,
    padding: 10,
  },
  errorText: {
    color: colors.danger,
    flex: 1,
    fontSize: 12,
    lineHeight: 18,
  },
  noticeBox: {
    alignItems: 'center',
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
    borderRadius: radius.sm,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 8,
    marginHorizontal: 16,
    marginTop: 10,
    padding: 10,
  },
  noticeText: {
    color: colors.text,
    flex: 1,
    fontSize: 12,
    lineHeight: 18,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 10,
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
  metaRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 6,
  },
  metaText: {
    color: colors.muted,
    fontSize: 12,
  },
  idText: {
    color: colors.faint,
    fontSize: 11,
    marginTop: 6,
  },
  detail: {
    color: colors.text,
    fontSize: 13,
    lineHeight: 19,
    marginTop: 6,
  },
  cancelError: {
    color: colors.danger,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 8,
  },
  actions: {
    alignItems: 'center',
    borderTopColor: colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
    paddingTop: 8,
  },
  detailContent: {
    paddingHorizontal: 16,
    paddingTop: 10,
  },
  detailNotice: {
    marginBottom: 10,
    marginHorizontal: 0,
    marginTop: 0,
  },
  detailCard: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.md,
    borderWidth: 1,
    padding: 12,
  },
  detailRow: {
    borderBottomColor: colors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 4,
    paddingVertical: 8,
  },
  detailLabel: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '600',
  },
  detailValue: {
    color: colors.text,
    fontSize: 13,
    lineHeight: 19,
  },
  detailFull: {
    color: colors.text,
    fontSize: 13,
    lineHeight: 20,
  },
  detailEmpty: {
    color: colors.faint,
    fontSize: 13,
  },
  detailActions: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 12,
  },
  bottomSpace: {
    height: 28,
  },
});
};
