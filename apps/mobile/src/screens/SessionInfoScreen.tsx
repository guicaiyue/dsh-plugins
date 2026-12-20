import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Badge, GhostButton, PrimaryButton } from '../components/ui';
import { errorText } from '../core/errors';
import { saveBytesToDownloads } from '../core/fileSave';
import type { RootStackParamList } from '../navigation/types';
import { useApp } from '../state/AppContext';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import { defaultTranslate, useI18n, type TranslateFn } from '../i18n';
import { TeamPanel } from './components/team/TeamPanel';
import { PlanModeSwitch } from './components/goal/PlanModeSwitch';
import {
  planModeErrorText,
  readPlanMode,
  type PlanModeState,
} from './chat/chatModel';

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function num(record: Record<string, unknown>, key: string): number | null {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function formatNumber(value: number): string {
  return String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function formatMs(
  value: number | null,
  t: TranslateFn = defaultTranslate,
): string {
  if (value === null) {
    return '—';
  }
  if (value < 1000) {
    return `${Math.round(value)} ms`;
  }
  if (value < 60_000) {
    return `${(value / 1000).toFixed(1)} s`;
  }
  const minutes = Math.floor(value / 60_000);
  const seconds = Math.round((value % 60_000) / 1000);
  return t('sessionInfo.duration.minSec', { minutes, seconds });
}

function formatPercent(value: number, total: number): string {
  if (!Number.isFinite(total) || total <= 0) {
    return '—';
  }
  return `${((value / total) * 100).toFixed(1)}%`;
}

function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value < 0) {
    return '—';
  }
  if (value < 1024) {
    return `${Math.round(value)} B`;
  }
  if (value < 1024 * 1024) {
    return `${(value / 1024).toFixed(1)} KB`;
  }
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function StatRow({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  const styles = useThemedStyles(createStyles);

  return (
    <View style={styles.statRow}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  );
}

export function SessionInfoScreen() {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const { client } = useApp();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'SessionInfo'>>();
  const insets = useSafeAreaInsets();
  const { sessionId, title } = route.params;

  const [projections, setProjections] = useState<Record<string, unknown>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [teamAvailable, setTeamAvailable] = useState<boolean | null>(null);
  const [planModeLocal, setPlanModeLocal] = useState<PlanModeState | null>(null);
  const [planBusy, setPlanBusy] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [includeDescendants, setIncludeDescendants] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const exportingRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    if (!client) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const body = await client.sessionStats(sessionId);
      setProjections(asRecord(body.projections));
      setPlanModeLocal(null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [client, sessionId]);

  const loadStatus = useCallback(async () => {
    if (!client) {
      return;
    }
    setStatusNote(null);
    try {
      const body = await client.status();
      setTeamAvailable(
        typeof body.teamAvailable === 'boolean' ? body.teamAvailable : null,
      );
    } catch (err) {
      setStatusNote(t('screens.sessioninfoscreen.1', { v0: errorText(err) }));
    }
  }, [client, t]);

  useEffect(() => {
    void load();
    void loadStatus();
  }, [load, loadStatus]);

  const agentTeam = asRecord(projections.agentTeam);
  const teamEnabled = agentTeam.enabled === true;
  const planMode = asRecord(projections.planMode);
  const planModeState = planModeLocal ?? readPlanMode(projections);
  const tokenUsage = asRecord(projections.tokenUsage);
  const sessionStats = asRecord(projections.sessionStats);
  const contextPressure = asRecord(projections.contextPressure);
  const contextBreakdown = asRecord(projections.contextBreakdown);

  const inputTokens = num(tokenUsage, 'uncachedInputTokens');
  const outputTokens = num(tokenUsage, 'outputTokens');
  const cacheRead = num(tokenUsage, 'cacheReadTokens');
  const cacheWrite = num(tokenUsage, 'cacheWriteTokens');
  const tokenTotal =
    inputTokens !== null ||
    outputTokens !== null ||
    cacheRead !== null ||
    cacheWrite !== null
      ? (inputTokens ?? 0) + (outputTokens ?? 0) + (cacheRead ?? 0) + (cacheWrite ?? 0)
      : null;

  const turns = num(sessionStats, 'turns');
  const steps = num(sessionStats, 'steps');
  const llmMs = num(sessionStats, 'llmMs') ?? num(sessionStats, 'decodeMs');
  const toolMs = num(sessionStats, 'toolMs');
  const decodeTokens = num(sessionStats, 'decodeTokens');

  const pressureTokens = num(contextPressure, 'pressureTokens');
  const contextWindow = num(contextPressure, 'contextWindow');
  const pressureRatio =
    pressureTokens !== null && contextWindow !== null && contextWindow > 0
      ? Math.min(1, Math.max(0, pressureTokens / contextWindow))
      : null;

  const systemTokens = num(contextBreakdown, 'systemTokens');
  const toolsTokens = num(contextBreakdown, 'toolsTokens');
  const messageTokens = num(contextBreakdown, 'messageTokens');
  const breakdownTotal =
    systemTokens !== null ||
    toolsTokens !== null ||
    messageTokens !== null
      ? (systemTokens ?? 0) + (toolsTokens ?? 0) + (messageTokens ?? 0)
      : null;

  const togglePlanMode = async (next: boolean) => {
    if (!client || planBusy) {
      return;
    }
    setPlanBusy(true);
    setPlanError(null);
    try {
      const body = await client.setPlanMode(sessionId, next);
      setPlanModeLocal({
        active: typeof body.active === 'boolean' ? body.active : next,
        pending: body.pending === true,
      });
    } catch (err) {
      setPlanError(planModeErrorText(err, t));
    } finally {
      setPlanBusy(false);
    }
  };

  const exportSessionLog = async () => {
    if (!client || exportingRef.current) {
      return;
    }
    exportingRef.current = true;
    setExporting(true);
    setExportError(null);
    setExportNotice(null);
    try {
      const body = await client.sessionLog(sessionId, includeDescendants);
      const fileName = `dsh-session-${sessionId.replace(
        /[^A-Za-z0-9_-]/g,
        '_',
      )}.zip`;
      const saved = await saveBytesToDownloads(
        fileName,
        body.bytes,
        'application/zip',
      );
      const size =
        typeof body.size === 'number' && Number.isFinite(body.size)
          ? body.size
          : body.bytes.byteLength;
      if (mountedRef.current) {
        const destination =
          saved.location === 'documents' ? t('screens.artifactsscreen.38') : t('screens.artifactsscreen.57');
        setExportNotice(
          t('screens.sessioninfoscreen.6', { v0: destination, v1: saved.name, v2: formatBytes(
            size,
          ) }),
        );
      }
    } catch (err) {
      if (mountedRef.current) {
        setExportError(t('screens.sessioninfoscreen.7', { v0: errorText(err) }));
      }
    } finally {
      exportingRef.current = false;
      if (mountedRef.current) {
        setExporting(false);
      }
    }
  };

  return (
    <View style={[styles.flex, { paddingTop: insets.top + 6 }]}>
      <View style={styles.header}>
        <GhostButton label={t('screens.agentpresetsscreen.11')} onPress={() => navigation.goBack()} />
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>{t('screens.sessioninfoscreen.8')}</Text>
          <Text style={styles.headerSub} numberOfLines={1}>
            {title ? `${title} · ${sessionId}` : sessionId}
          </Text>
        </View>
        <GhostButton
          label={loading ? t('screens.agentpresetsscreen.14') : t('screens.agentpresetsscreen.15')}
          onPress={() => {
            void load();
            void loadStatus();
          }}
          disabled={loading}
        />
      </View>

      <ScrollView
        style={styles.flex}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: insets.bottom + 24 },
        ]}
      >
        {error ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
            <GhostButton label={t('components.localimage.5')} onPress={() => void load()} />
          </View>
        ) : null}

        <TeamPanel
          sessionId={sessionId}
          client={client}
          teamAvailable={teamAvailable}
          onChanged={enabled =>
            setProjections(prev => ({
              ...prev,
              agentTeam: { ...asRecord(prev.agentTeam), enabled },
            }))
          }
        />
        {statusNote ? (
          <Text style={styles.cardHint}>{statusNote}</Text>
        ) : null}

        <PlanModeSwitch
          active={planModeState?.active === true}
          pending={planModeState?.pending === true}
          available={planModeState !== null}
          busy={planBusy}
          error={planError}
          onToggle={next => void togglePlanMode(next)}
        />

        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t('goals.history.title')}</Text>
          <Text style={styles.cardHint}>{t('goals.history.cardHint')}</Text>
          <PrimaryButton
            label={t('goals.entry.history')}
            onPress={() =>
              navigation.navigate('GoalHistory', { sessionId, title })
            }
            style={styles.teamButton}
          />
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t('screens.sessioninfoscreen.16')}</Text>
          <Text style={styles.cardHint}>
            {t('screens.sessioninfoscreen.17')} </Text>
          <PrimaryButton
            label={t('screens.sessioninfoscreen.18')}
            onPress={() => navigation.navigate('Files', { sessionId, title })}
            style={styles.teamButton}
          />
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t('screens.sessioninfoscreen.19')}</Text>
          <Text style={styles.cardHint}>
            {t('screens.sessioninfoscreen.20')} </Text>
          <PrimaryButton
            label={t('screens.sessioninfoscreen.21')}
            onPress={() =>
              navigation.navigate('TurnOutline', { sessionId, title })
            }
            style={styles.teamButton}
          />
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t('screens.jobsscreen.9')}</Text>
          <Text style={styles.cardHint}>
            {t('screens.sessioninfoscreen.22')} </Text>
          <PrimaryButton
            label={t('screens.sessioninfoscreen.23')}
            onPress={() => navigation.navigate('Jobs', { sessionId })}
            style={styles.teamButton}
          />
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t('screens.sessioninfoscreen.24')}</Text>
          <Text style={styles.cardHint}>
            {t('screens.sessioninfoscreen.25')} </Text>
          <View style={styles.switchRow}>
            <Text style={styles.switchLabel}>{t('screens.sessioninfoscreen.26')}</Text>
            <Switch
              value={includeDescendants}
              onValueChange={setIncludeDescendants}
              disabled={exporting}
              trackColor={{ false: colors.border, true: colors.accent }}
              thumbColor={colors.white}
            />
          </View>
          <PrimaryButton
            label={exporting ? t('screens.sessioninfoscreen.27') : t('screens.sessioninfoscreen.28')}
            onPress={() => void exportSessionLog()}
            busy={exporting}
            disabled={!client || exporting}
            style={styles.teamButton}
          />
          {exportError ? (
            <View style={styles.inlineErrorBox}>
              <Text style={styles.inlineErrorText}>{exportError}</Text>
              <GhostButton
                label={t('screens.agentpresetsscreen.20')}
                onPress={() => setExportError(null)}
              />
            </View>
          ) : null}
          {exportNotice ? (
            <View style={styles.inlineNoticeBox}>
              <Text style={styles.inlineNoticeText}>{exportNotice}</Text>
              <GhostButton
                label={t('screens.agentpresetsscreen.20')}
                onPress={() => setExportNotice(null)}
              />
            </View>
          ) : null}
        </View>

        {loading && Object.keys(projections).length === 0 ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.centerHint}>{t('screens.sessioninfoscreen.29')}</Text>
          </View>
        ) : (
          <>
            <View style={styles.card}>
              <Text style={styles.cardTitle}>{t('screens.artifactsscreen.16')}</Text>
              <View style={styles.badgeRow}>
                <Badge
                  label={
                    planMode.active === true
                      ? planMode.pending === true
                        ? t('screens.sessioninfoscreen.30')
                        : t('screens.sessioninfoscreen.31')
                      : t('screens.sessioninfoscreen.32')
                  }
                  tone={planMode.active === true ? 'accent' : 'neutral'}
                />
                <Badge
                  label={teamEnabled ? t('screens.sessioninfoscreen.33') : t('screens.sessioninfoscreen.34')}
                  tone={teamEnabled ? 'success' : 'neutral'}
                />
              </View>
              {typeof projections.planMode === 'undefined' &&
              typeof projections.agentTeam === 'undefined' ? (
                <Text style={styles.cardHint}>{t('screens.sessioninfoscreen.35')}</Text>
              ) : null}
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>{t('screens.sessioninfoscreen.36')}</Text>
              {tokenTotal === null ? (
                <Text style={styles.cardHint}>{t('screens.sessioninfoscreen.37')}</Text>
              ) : (
                <>
                  <StatRow
                    label={t('screens.sessioninfoscreen.38')}
                    value={`${formatNumber(tokenTotal)} tokens`}
                  />
                  <StatRow
                    label={t('screens.sessioninfoscreen.39')}
                    value={
                      inputTokens !== null ? formatNumber(inputTokens) : '—'
                    }
                  />
                  <StatRow
                    label={t('screens.sessioninfoscreen.40')}
                    value={
                      outputTokens !== null ? formatNumber(outputTokens) : '—'
                    }
                  />
                  <StatRow
                    label={t('screens.sessioninfoscreen.41')}
                    value={cacheRead !== null ? formatNumber(cacheRead) : '—'}
                  />
                  <StatRow
                    label={t('screens.sessioninfoscreen.42')}
                    value={cacheWrite !== null ? formatNumber(cacheWrite) : '—'}
                  />
                </>
              )}
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>{t('screens.sessioninfoscreen.43')}</Text>
              {turns === null && steps === null && llmMs === null && toolMs === null ? (
                <Text style={styles.cardHint}>{t('screens.sessioninfoscreen.44')}</Text>
              ) : (
                <>
                  <StatRow
                    label={t('screens.sessioninfoscreen.45')}
                    value={turns !== null ? formatNumber(turns) : '—'}
                  />
                  <StatRow
                    label={t('screens.sessioninfoscreen.46')}
                    value={steps !== null ? formatNumber(steps) : '—'}
                  />
                  <StatRow label={t('screens.sessioninfoscreen.47')} value={formatMs(llmMs, t)} />
                  <StatRow label={t('screens.sessioninfoscreen.48')} value={formatMs(toolMs, t)} />
                  {decodeTokens !== null ? (
                    <StatRow
                      label={t('screens.sessioninfoscreen.49')}
                      value={formatNumber(decodeTokens)}
                    />
                  ) : null}
                </>
              )}
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>{t('screens.sessioninfoscreen.50')}</Text>
              {pressureRatio === null && breakdownTotal === null ? (
                <Text style={styles.cardHint}>{t('screens.sessioninfoscreen.51')}</Text>
              ) : (
                <>
                  {pressureRatio !== null &&
                  pressureTokens !== null &&
                  contextWindow !== null ? (
                    <>
                      <Text style={styles.progressLabel}>
                        {formatNumber(pressureTokens)} /{' '}
                        {formatNumber(contextWindow)} tokens（
                        {(pressureRatio * 100).toFixed(1)}%）
                      </Text>
                      <View style={styles.progressTrack}>
                        <View
                          style={[
                            styles.progressFill,
                            {
                              width: `${Math.round(pressureRatio * 100)}%`,
                              backgroundColor:
                                pressureRatio >= 0.85
                                  ? colors.danger
                                  : pressureRatio >= 0.6
                                    ? colors.warning
                                    : colors.accent,
                            },
                          ]}
                        />
                      </View>
                    </>
                  ) : null}
                  {breakdownTotal !== null ? (
                    <>
                      <StatRow
                        label={t('screens.sessioninfoscreen.52')}
                        value={
                          systemTokens !== null
                            ? `${formatNumber(systemTokens)}（${formatPercent(
                                systemTokens,
                                breakdownTotal,
                              )}）`
                            : '—'
                        }
                      />
                      <StatRow
                        label={t('screens.sessioninfoscreen.53')}
                        value={
                          toolsTokens !== null
                            ? `${formatNumber(toolsTokens)}（${formatPercent(
                                toolsTokens,
                                breakdownTotal,
                              )}）`
                            : '—'
                        }
                      />
                      <StatRow
                        label={t('screens.sessioninfoscreen.54')}
                        value={
                          messageTokens !== null
                            ? `${formatNumber(messageTokens)}（${formatPercent(
                                messageTokens,
                                breakdownTotal,
                              )}）`
                            : '—'
                        }
                      />
                    </>
                  ) : null}
                </>
              )}
            </View>
          </>
        )}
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
  errorBox: {
    alignItems: 'center',
    backgroundColor: colors.dangerSoft,
    flexDirection: 'row',
    gap: 10,
    marginBottom: 8,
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
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  noticeText: {
    color: colors.muted,
    flex: 1,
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
    fontSize: 14,
    fontWeight: '700',
  },
  cardHint: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 6,
  },
  badgeRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 8,
  },
  teamButton: {
    marginTop: 10,
  },
  switchRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 10,
  },
  switchLabel: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '500',
  },
  inlineErrorBox: {
    alignItems: 'center',
    backgroundColor: colors.dangerSoft,
    borderRadius: radius.sm,
    flexDirection: 'row',
    gap: 10,
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  inlineErrorText: {
    color: colors.danger,
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
  },
  inlineNoticeBox: {
    alignItems: 'center',
    backgroundColor: colors.surfaceAlt,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 10,
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  inlineNoticeText: {
    color: colors.muted,
    flex: 1,
    fontSize: 12,
  },
  statRow: {
    alignItems: 'center',
    borderBottomColor: colors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 7,
  },
  statLabel: {
    color: colors.muted,
    fontSize: 12,
  },
  statValue: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  progressLabel: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 8,
  },
  progressTrack: {
    backgroundColor: colors.bg,
    borderRadius: radius.pill,
    height: 8,
    marginTop: 6,
    overflow: 'hidden',
  },
  progressFill: {
    borderRadius: radius.pill,
    height: 8,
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
});
};
