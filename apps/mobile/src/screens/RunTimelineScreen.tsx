import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ApiError } from '../api/client';
import { Badge, EmptyState, GhostButton, PrimaryButton } from '../components/ui';
import type { RootStackParamList } from '../navigation/types';
import { useApp } from '../state/AppContext';
import type {
  RunTimelineRun,
  RunTimelineStatus,
  RunTimelineStep,
  RunTimelineStepState,
} from '../types/api';
import { useTheme, useThemedStyles, type AppTheme, type ThemeColorKey } from '../theme';
import { defaultTranslate, useI18n, type TranslateFn } from '../i18n';

type BadgeTone = React.ComponentProps<typeof Badge>['tone'];

interface StatusMeta {
  labelKey:
    | 'runTimeline.status.running'
    | 'runTimeline.status.done'
    | 'runTimeline.status.partial'
    | 'runTimeline.status.failed'
    | 'runTimeline.status.stopped'
    | 'runTimeline.status.unknown';
  tone: BadgeTone;
  color: ThemeColorKey;
}

const STATUS_META: Record<string, StatusMeta> = {
  running: { labelKey: 'runTimeline.status.running', tone: 'accent', color: 'accent' },
  done: { labelKey: 'runTimeline.status.done', tone: 'success', color: 'success' },
  partial: { labelKey: 'runTimeline.status.partial', tone: 'warning', color: 'warning' },
  failed: { labelKey: 'runTimeline.status.failed', tone: 'danger', color: 'danger' },
  stopped: { labelKey: 'runTimeline.status.stopped', tone: 'neutral', color: 'muted' },
};

const UNKNOWN_STATUS: StatusMeta = {
  labelKey: 'runTimeline.status.unknown',
  tone: 'neutral',
  color: 'muted',
};

const STEP_STATE_META: Record<
  string,
  {
    labelKey:
      | 'runTimeline.step.running'
      | 'runTimeline.step.ok'
      | 'runTimeline.step.error'
      | 'runTimeline.step.stopped';
    color: ThemeColorKey;
  }
> = {
  running: { labelKey: 'runTimeline.step.running', color: 'accent' },
  ok: { labelKey: 'runTimeline.step.ok', color: 'success' },
  error: { labelKey: 'runTimeline.step.error', color: 'danger' },
  stopped: { labelKey: 'runTimeline.step.stopped', color: 'muted' },
};

interface TimelineError {
  code: string | null;
  message: string;
}

function statusMetaOf(status: RunTimelineStatus): StatusMeta {
  return STATUS_META[status] || UNKNOWN_STATUS;
}

function stepStateMetaOf(state?: RunTimelineStepState) {
  if (!state) {
    return null;
  }
  return STEP_STATE_META[state] || null;
}

function errorInfoOf(
  error: unknown,
  t: TranslateFn = defaultTranslate,
): TimelineError {
  if (error instanceof ApiError) {
    return {
      code: error.code || null,
      message: error.message || t('runTimeline.error.api'),
    };
  }
  return { code: null, message: t('runTimeline.error.network') };
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function formatClock(time?: number): string {
  if (typeof time !== 'number' || !Number.isFinite(time)) {
    return '';
  }
  const date = new Date(time);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(
    date.getSeconds(),
  )}`;
}

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) {
    return '0 ms';
  }
  if (ms < 1000) {
    return `${Math.round(ms)} ms`;
  }
  if (ms < 60000) {
    return `${(ms / 1000).toFixed(1)} s`;
  }
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${seconds}s`;
}

export function RunTimelineScreen() {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const { client } = useApp();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'RunTimeline'>>();
  const insets = useSafeAreaInsets();
  const { sessionId, title } = route.params;
  const turn =
    typeof route.params.turn === 'number' ? route.params.turn : undefined;

  const [run, setRun] = useState<RunTimelineRun | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<TimelineError | null>(null);

  const requestSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestSeqRef.current += 1;
    };
  }, []);

  const load = useCallback(async () => {
    if (!client) {
      requestSeqRef.current += 1;
      setLoading(false);
      setRun(null);
      setError({
        code: null,
        message: t('screens.runtimelinescreen.1'),
      });
      return;
    }
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const body = await client.runTimeline(sessionId, turn);
      if (seq !== requestSeqRef.current || !mountedRef.current) {
        return;
      }
      setRun(body.run);
    } catch (err) {
      if (seq !== requestSeqRef.current || !mountedRef.current) {
        return;
      }
      setRun(null);
      setError(errorInfoOf(err, t));
    } finally {
      if (seq === requestSeqRef.current && mountedRef.current) {
        setLoading(false);
      }
    }
  }, [client, sessionId, turn, t]);

  useEffect(() => {
    load();
  }, [load]);

  const backToChat = () => {
    navigation.navigate('Chat', { sessionId, title });
  };

  const steps = run && Array.isArray(run.steps) ? run.steps : [];
  const statusMeta = run ? statusMetaOf(run.status) : null;
  const durationText =
    run &&
    typeof run.startedAt === 'number' &&
    typeof run.endedAt === 'number' &&
    run.endedAt >= run.startedAt
      ? formatDuration(run.endedAt - run.startedAt)
      : '';
  const startedClock =
    run && typeof run.startedAt === 'number' ? formatClock(run.startedAt) : '';

  const renderError = () => {
    if (!error) {
      return null;
    }
    if (error.code === 'run-not-found') {
      return (
        <View>
          <EmptyState
            title={t('screens.runtimelinescreen.2')}
            hint={t('screens.runtimelinescreen.3')}
          />
          <View style={styles.errorActions}>
            <GhostButton
              label={t('screens.agentpresetsscreen.11')}
              onPress={() => navigation.goBack()}
              style={styles.errorButton}
            />
            <PrimaryButton
              label={t('screens.runtimelinescreen.4')}
              onPress={backToChat}
              style={styles.errorButton}
            />
          </View>
        </View>
      );
    }
    if (error.code === 'session-not-found') {
      return (
        <View>
          <EmptyState
            title={t('screens.runtimelinescreen.5')}
            hint={t('screens.runtimelinescreen.3')}
          />
          <View style={styles.errorActions}>
            <GhostButton
              label={t('screens.agentpresetsscreen.11')}
              onPress={() => navigation.goBack()}
              style={styles.errorButton}
            />
            <PrimaryButton
              label={t('screens.runtimelinescreen.4')}
              onPress={backToChat}
              style={styles.errorButton}
            />
          </View>
        </View>
      );
    }
    return (
      <View>
        <EmptyState title={t('screens.runtimelinescreen.6')} hint={error.message} />
        <View style={styles.errorActions}>
          <PrimaryButton
            label={t('components.localimage.5')}
            onPress={() => {
              load();
            }}
            disabled={loading || !client}
            style={styles.errorButton}
          />
          <GhostButton
            label={t('screens.agentpresetsscreen.11')}
            onPress={() => navigation.goBack()}
            style={styles.errorButton}
          />
        </View>
      </View>
    );
  };

  const renderStep = (step: RunTimelineStep, index: number, isLast: boolean) => {
    const stateMeta = stepStateMetaOf(step.state);
    const isError = step.state === 'error';
    const dotColor = isError
      ? colors.danger
      : step.kind === 'tool'
      ? colors.accent
      : colors.faint;
    const lineColor = isError
      ? colors.danger
      : step.kind === 'tool'
      ? colors.accent
      : colors.border;
    const badgeLabel =
      step.kind === 'think' ? t('screens.runtimelinescreen.7') : t('screens.runtimelinescreen.8', { v0: step.tool || t('runTimeline.toolFallback') });
    const badgeTone: BadgeTone = isError
      ? 'danger'
      : step.kind === 'tool'
      ? 'accent'
      : 'neutral';
    const seqText =
      typeof step.seq === 'number'
        ? typeof step.resultSeq === 'number'
          ? `seq ${step.seq} → ${step.resultSeq}`
          : `seq ${step.seq}`
        : typeof step.resultSeq === 'number'
        ? `seq → ${step.resultSeq}`
        : '';
    const atText = typeof step.at === 'number' ? formatClock(step.at) : '';
    return (
      <View key={step.id} style={styles.stepRow}>
        <View style={styles.stepRail}>
          <View
            style={[
              styles.stepDot,
              { backgroundColor: dotColor, borderColor: dotColor },
            ]}
          />
          {isLast ? null : (
            <View style={[styles.stepLine, { backgroundColor: lineColor }]} />
          )}
        </View>
        <View
          style={[styles.stepCard, isError ? styles.stepCardError : null]}
        >
          <View style={styles.stepTop}>
            <Badge label={badgeLabel} tone={badgeTone} />
            {stateMeta ? (
              <Text style={[styles.stepState, { color: colors[stateMeta.color] }]}>
                {t(stateMeta.labelKey)}
              </Text>
            ) : null}
            {typeof step.durationMs === 'number' ? (
              <Text style={styles.stepMeta}>
                {formatDuration(step.durationMs)}
              </Text>
            ) : null}
            {atText ? <Text style={styles.stepMeta}>{atText}</Text> : null}
          </View>
          <Text
            style={[styles.stepTitle, isError ? styles.stepTitleError : null]}
          >
            {step.title || t('screens.runtimelinescreen.9')}
          </Text>
          {seqText || typeof step.index === 'number' ? (
            <View style={styles.stepMetaRow}>
              {seqText ? <Text style={styles.stepMeta}>{seqText}</Text> : null}
              {typeof step.index === 'number' ? (
                <Text style={styles.stepMeta}>#{step.index}</Text>
              ) : null}
            </View>
          ) : null}
        </View>
      </View>
    );
  };

  return (
    <View style={[styles.flex, { paddingTop: insets.top + 6 }]}>
      <View style={styles.header}>
        <GhostButton label={t('screens.agentpresetsscreen.11')} onPress={() => navigation.goBack()} />
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>{t('screens.runtimelinescreen.10')}</Text>
          <Text style={styles.headerSub} numberOfLines={1}>
            {title || sessionId}
          </Text>
        </View>
        <GhostButton
          label={loading ? t('screens.agentpresetsscreen.14') : t('screens.agentpresetsscreen.15')}
          onPress={() => {
            load();
          }}
          disabled={loading || !client}
        />
      </View>

      <ScrollView
        style={styles.flex}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: insets.bottom + 24 },
        ]}
      >
        {loading && !run && !error ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.centerHint}>{t('screens.runtimelinescreen.11')}</Text>
          </View>
        ) : error ? (
          renderError()
        ) : run && statusMeta ? (
          <>
            <View style={styles.overview}>
              <View style={styles.overviewTop}>
                <Text style={styles.overviewTitle} numberOfLines={2}>
                  {run.title || t('screens.runtimelinescreen.12')}
                </Text>
                <Badge label={t(statusMeta.labelKey)} tone={statusMeta.tone} />
              </View>
              <View style={styles.overviewMetaRow}>
                {typeof turn === 'number' ? (
                  <Text style={styles.overviewMeta}>{t('screens.runtimelinescreen.13')} {turn} {t('screens.runtimelinescreen.14')}</Text>
                ) : null}
                <Text style={styles.overviewMeta}>{t('screens.runtimelinescreen.15')} {steps.length} {t('screens.runtimelinescreen.16')}</Text>
                {durationText ? (
                  <Text style={styles.overviewMeta}>{t('screens.runtimelinescreen.17')} {durationText}</Text>
                ) : null}
                {startedClock ? (
                  <Text style={styles.overviewMeta}>
                    {t('screens.jobsscreen.16')} {startedClock}
                  </Text>
                ) : null}
              </View>
            </View>

            {steps.length === 0 ? (
              <EmptyState
                title={t('screens.runtimelinescreen.18')}
                hint={t('screens.runtimelinescreen.19')}
              />
            ) : (
              <View style={styles.timeline}>
                {steps.map((step, index) =>
                  renderStep(step, index, index === steps.length - 1),
                )}
              </View>
            )}

            <PrimaryButton
              label={t('screens.runtimelinescreen.4')}
              onPress={backToChat}
              style={styles.backButton}
            />
          </>
        ) : null}
      </ScrollView>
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
  content: {
    padding: 12,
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
  overview: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.md,
    borderWidth: 1,
    marginBottom: 12,
    padding: 12,
  },
  overviewTop: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'space-between',
  },
  overviewTitle: {
    color: colors.text,
    flex: 1,
    fontSize: 15,
    fontWeight: '700',
    lineHeight: 21,
  },
  overviewMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 8,
  },
  overviewMeta: {
    color: colors.muted,
    fontSize: 12,
  },
  timeline: {
    marginBottom: 4,
  },
  stepRow: {
    flexDirection: 'row',
    gap: 8,
  },
  stepRail: {
    alignItems: 'center',
    width: 16,
  },
  stepDot: {
    borderRadius: radius.pill,
    borderWidth: 2,
    height: 10,
    marginTop: 14,
    width: 10,
  },
  stepLine: {
    flex: 1,
    marginTop: 4,
    width: 2,
  },
  stepCard: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.md,
    borderWidth: 1,
    flex: 1,
    marginBottom: 8,
    padding: 10,
  },
  stepCardError: {
    borderColor: colors.danger,
  },
  stepTop: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  stepState: {
    fontSize: 11,
    fontWeight: '600',
  },
  stepTitle: {
    color: colors.text,
    fontSize: 13,
    lineHeight: 19,
    marginTop: 6,
  },
  stepTitleError: {
    color: colors.danger,
  },
  stepMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 6,
  },
  stepMeta: {
    color: colors.faint,
    fontSize: 11,
  },
  errorActions: {
    flexDirection: 'row',
    gap: 10,
  },
  errorButton: {
    flex: 1,
  },
  backButton: {
    marginTop: 8,
  },
});
};
