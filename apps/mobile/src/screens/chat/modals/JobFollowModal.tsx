import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { ApiError, type MobileClient } from '../../../api/client';
import { Badge, GhostButton } from '../../../components/ui';
import { errorText } from '../../../core/errors';
import {
  applyJobFollowFrame,
  initialJobFollowState,
  jobCancellable,
  jobFollowErrorText,
  jobFollowReconnectDelay,
  jobFollowShouldReconnect,
  jobFollowTerminal,
  jobStatusLabel,
  type JobEntry,
  type JobFollowState,
} from '../chatModel';
import { useThemedStyles, type AppTheme } from '../../../theme';
import { useI18n, type TranslateFn } from '../../../i18n';

const MAX_RECONNECT_ATTEMPTS = 5;

export interface JobReconnectInfo {
  attempt: number;
  from: number;
}

function cancelledStatus(outcome: string): string {
  const value = typeof outcome === 'string' ? outcome.trim().toLowerCase() : '';
  if (value === 'failed' || value === 'completed' || value === 'killed') {
    return value;
  }
  return 'cancelled';
}

function jobCancelErrorText(
  error: unknown,
  t: TranslateFn,
): string {
  if (error instanceof ApiError) {
    if (error.code === 'job-not-found') {
      return t('jobs.process.errorNotFound');
    }
    if (error.code === 'jobs-unavailable') {
      return t('jobs.process.errorUnavailable');
    }
    return error.message
      ? t('jobs.process.errorWithCode', {
          message: error.message,
          code: error.code,
        })
      : t('jobs.process.errorFailed');
  }
  return errorText(error);
}

/** 任务过程视图（纯展示，供容器与测试直接渲染）。 */
export function JobFollowView({
  state,
  connected,
  reconnect,
  reconnectExhausted,
  cancelBusy,
  cancelError,
  cancellable,
  onCancel,
  onReconnect,
  onClose,
}: {
  state: JobFollowState;
  connected: boolean;
  reconnect: JobReconnectInfo | null;
  reconnectExhausted: boolean;
  cancelBusy: boolean;
  cancelError: string | null;
  cancellable: boolean;
  onCancel: () => void;
  onReconnect: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(createStyles);

  const status = state.status || state.job?.status || '';
  const terminal = state.terminal || jobFollowTerminal(status);
  const connectionText = reconnectExhausted
    ? t('jobs.process.reconnectExhausted')
    : connected
      ? t('jobs.process.connected')
      : reconnect
        ? t('jobs.process.reconnectingAttempt', {
            attempt: reconnect.attempt,
            offset: reconnect.from,
          })
        : t('jobs.process.connecting');

  return (
    <View style={styles.content}>
      <View style={styles.statusRow}>
        <Badge
          label={status ? jobStatusLabel(status, t) : t('jobs.status.unknown')}
          tone={
            status === 'running'
              ? 'warning'
              : status === 'completed'
                ? 'success'
                : status === 'failed'
                  ? 'danger'
                  : 'neutral'
          }
        />
        {status ? (
          <Badge
            label={
              terminal
                ? t('jobs.process.terminal', { status })
                : t('jobs.process.notTerminal', { status })
            }
            tone={terminal ? 'neutral' : 'accent'}
          />
        ) : null}
      </View>
      <Text style={styles.connection}>{connectionText}</Text>
      <Text style={styles.meta}>
        {t('jobs.process.fromOffset', { offset: state.from })} ·{' '}
        {t('jobs.process.nextOffset', { offset: state.next })}
      </Text>
      {state.job?.detail ? (
        <Text style={styles.meta} selectable>
          {state.job.detail}
        </Text>
      ) : null}

      {state.lossy ? (
        <Text style={styles.warn}>
          {t('jobs.process.lossy', { offset: state.next })}
        </Text>
      ) : null}

      <View style={styles.outputBox}>
        {state.chunks.length === 0 ? (
          <Text style={styles.emptyOutput}>{t('jobs.process.emptyOutput')}</Text>
        ) : (
          <ScrollView style={styles.outputScroll}>
            {state.chunks.map((chunk, index) => (
              <View key={`${chunk.at}:${index}`}>
                {chunk.gapBefore ? (
                  <Text style={styles.gap}>{t('jobs.process.gap')}</Text>
                ) : null}
                <Text style={styles.outputText} selectable>
                  {typeof chunk.text === 'string' ? chunk.text : ''}
                </Text>
              </View>
            ))}
          </ScrollView>
        )}
      </View>

      {state.error ? (
        <Text style={styles.error}>
          {t('jobs.process.error', {
            message: jobFollowErrorText(state.error, t),
          })}
        </Text>
      ) : null}
      {cancelError ? <Text style={styles.error}>{cancelError}</Text> : null}

      <View style={styles.actions}>
        {cancellable ? (
          <GhostButton
            label={
              cancelBusy ? t('jobs.process.cancelling') : t('jobs.process.cancel')
            }
            tone="danger"
            onPress={onCancel}
            disabled={cancelBusy}
          />
        ) : null}
        {reconnectExhausted ? (
          <GhostButton
            label={t('jobs.process.reconnect')}
            onPress={onReconnect}
          />
        ) : null}
        <GhostButton label={t('jobs.process.close')} onPress={onClose} />
      </View>
      {connected && !terminal && !state.error ? (
        <View style={styles.liveRow}>
          <ActivityIndicator size="small" />
          <Text style={styles.meta}>{t('jobs.process.live')}</Text>
        </View>
      ) : null}
    </View>
  );
}

/**
 * 任务过程弹层：订阅 `/jobs/follow`（SSE），按帧累积输出，断线后从 `state.next`
 * 续传（终态/error 帧不再自动重连），并支持取消运行中的任务。
 */
export function JobFollowModal({
  visible,
  client,
  sessionId,
  job,
  onClose,
  onCancelled,
}: {
  visible: boolean;
  client: MobileClient | null;
  sessionId: string;
  job: JobEntry | null;
  onClose: () => void;
  onCancelled?: (jobId: string, status: string) => void;
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(createStyles);
  const jobId = job?.id ?? '';

  const [state, setState] = useState<JobFollowState>(() =>
    initialJobFollowState(0),
  );
  const [connected, setConnected] = useState(false);
  const [reconnect, setReconnect] = useState<JobReconnectInfo | null>(null);
  const [reconnectExhausted, setReconnectExhausted] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const stateRef = useRef(state);
  stateRef.current = state;
  const mountedRef = useRef(true);
  const reconnectRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      reconnectRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!visible || !client || !jobId) {
      setConnected(false);
      setReconnect(null);
      reconnectRef.current = null;
      return undefined;
    }

    let disposed = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let subscription: { close: () => void } | null = null;

    const fresh = initialJobFollowState(0);
    stateRef.current = fresh;
    setState(fresh);
    setConnected(false);
    setReconnect(null);
    setReconnectExhausted(false);
    setCancelError(null);

    const start = (from: number) => {
      if (disposed) {
        return;
      }
      subscription = client.jobsFollow(jobId, {
        sessionId,
        from,
        onOpen: () => {
          if (disposed) {
            return;
          }
          attempt = 0;
          setConnected(true);
          setReconnect(null);
        },
        onFrame: frame => {
          if (disposed) {
            return;
          }
          const next = applyJobFollowFrame(stateRef.current, frame);
          stateRef.current = next;
          setState(next);
        },
        onClose: reason => {
          if (disposed) {
            return;
          }
          setConnected(false);
          if (reason === 'abort') {
            return;
          }
          const current = stateRef.current;
          if (!jobFollowShouldReconnect(current)) {
            return;
          }
          if (attempt >= MAX_RECONNECT_ATTEMPTS) {
            setReconnect(null);
            setReconnectExhausted(true);
            return;
          }
          attempt += 1;
          const nextFrom = current.next || current.from;
          setReconnect({ attempt, from: nextFrom });
          timer = setTimeout(() => {
            timer = null;
            start(nextFrom);
          }, jobFollowReconnectDelay(attempt));
        },
      });
    };

    reconnectRef.current = () => {
      if (disposed) {
        return;
      }
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      subscription?.close();
      subscription = null;
      attempt = 0;
      setReconnectExhausted(false);
      setReconnect(null);
      start(stateRef.current.next || stateRef.current.from);
    };

    start(0);

    return () => {
      disposed = true;
      if (timer) {
        clearTimeout(timer);
      }
      subscription?.close();
      reconnectRef.current = null;
    };
  }, [visible, client, sessionId, jobId]);

  const cancel = useCallback(async () => {
    if (!client || !job || cancelBusy) {
      return;
    }
    setCancelBusy(true);
    setCancelError(null);
    try {
      const body = await client.jobCancel(sessionId, job.id);
      if (!mountedRef.current) {
        return;
      }
      const status = cancelledStatus(body.outcome);
      const current = stateRef.current;
      const fallbackJob = current.job || {
        id: job.id,
        kind: job.kind,
        label: job.label,
        status,
        ...(job.startedAt !== undefined ? { startedAt: job.startedAt } : {}),
      };
      const next = applyJobFollowFrame(current, {
        type: 'status',
        sessionId,
        jobId: job.id,
        job: { ...fallbackJob, status },
      });
      stateRef.current = next;
      setState(next);
      onCancelled?.(job.id, status);
    } catch (err) {
      if (mountedRef.current) {
        setCancelError(jobCancelErrorText(err, t));
      }
    } finally {
      if (mountedRef.current) {
        setCancelBusy(false);
      }
    }
  }, [client, job, cancelBusy, sessionId, onCancelled, t]);

  const status = state.status || state.job?.status || job?.status || '';
  const cancellable = jobCancellable(status);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={styles.flex}>
        <View style={styles.header}>
          <View style={styles.headerMain}>
            <Text style={styles.title}>{t('jobs.process.title')}</Text>
            <Text style={styles.subtitle} numberOfLines={1}>
              {job?.label || jobId}
            </Text>
          </View>
          <GhostButton label={t('jobs.process.close')} onPress={onClose} />
        </View>
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <JobFollowView
            state={state}
            connected={connected}
            reconnect={reconnect}
            reconnectExhausted={reconnectExhausted}
            cancelBusy={cancelBusy}
            cancelError={cancelError}
            cancellable={cancellable}
            onCancel={() => void cancel()}
            onReconnect={() => reconnectRef.current?.()}
            onClose={onClose}
          />
        </ScrollView>
      </View>
    </Modal>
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
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    headerMain: {
      flex: 1,
      gap: 2,
    },
    title: {
      color: colors.text,
      fontSize: 16,
      fontWeight: '700',
    },
    subtitle: {
      color: colors.muted,
      fontSize: 12,
    },
    scrollContent: {
      padding: 12,
      paddingBottom: 32,
    },
    content: {
      gap: 8,
    },
    statusRow: {
      alignItems: 'center',
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    connection: {
      color: colors.muted,
      fontSize: 12,
    },
    meta: {
      color: colors.muted,
      fontSize: 11,
      lineHeight: 16,
    },
    warn: {
      color: colors.warning,
      fontSize: 12,
      lineHeight: 18,
    },
    error: {
      color: colors.danger,
      fontSize: 12,
      lineHeight: 18,
    },
    outputBox: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: radius.md,
      borderWidth: 1,
      minHeight: 120,
      padding: 10,
    },
    outputScroll: {
      maxHeight: 360,
    },
    outputText: {
      color: colors.text,
      fontSize: 12,
      lineHeight: 18,
    },
    gap: {
      color: colors.warning,
      fontSize: 11,
      fontStyle: 'italic',
      marginBottom: 4,
    },
    emptyOutput: {
      color: colors.faint,
      fontSize: 12,
    },
    actions: {
      alignItems: 'center',
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      marginTop: 4,
    },
    liveRow: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 6,
    },
  });
};
