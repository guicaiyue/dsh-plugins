import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useNavigation } from '@react-navigation/native';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Badge, GhostButton } from '../components/ui';
import { errorText } from '../core/errors';
import type { RootStackParamList } from '../navigation/types';
import { useApp } from '../state/AppContext';
import type {
  StatsDayPoint,
  StatsKpi,
  StatsOverview,
  StatsRange,
} from '../types/api';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import { defaultTranslate, useI18n, type TranslateFn } from '../i18n';

const RANGE_OPTIONS: Array<{
  key: StatsRange;
  labelKey:
    | 'stats.range.today'
    | 'stats.range.yesterday'
    | 'stats.range.3d'
    | 'stats.range.7d'
    | 'stats.range.30d'
    | 'stats.range.all';
}> = [
  { key: 'today', labelKey: 'stats.range.today' },
  { key: 'yesterday', labelKey: 'stats.range.yesterday' },
  { key: '3d', labelKey: 'stats.range.3d' },
  { key: '7d', labelKey: 'stats.range.7d' },
  { key: '30d', labelKey: 'stats.range.30d' },
  { key: 'all', labelKey: 'stats.range.all' },
];

function formatNumber(value: number): string {
  return String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function formatCompact(value: number): string {
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1)}M`;
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(1)}k`;
  }
  return String(Math.round(value));
}

function formatMs(
  value: number,
  t: TranslateFn = defaultTranslate,
): string {
  if (!Number.isFinite(value) || value <= 0) {
    return '0 s';
  }
  if (value < 1000) {
    return `${Math.round(value)} ms`;
  }
  if (value < 60_000) {
    return `${(value / 1000).toFixed(1)} s`;
  }
  if (value < 3_600_000) {
    return t('stats.duration.minSec', {
      minutes: Math.floor(value / 60_000),
      seconds: Math.round((value % 60_000) / 1000),
    });
  }
  return t('stats.duration.hourMin', {
    hours: Math.floor(value / 3_600_000),
    minutes: Math.round((value % 3_600_000) / 60_000),
  });
}

function formatDateTime(ms: number | undefined): string {
  if (!ms || !Number.isFinite(ms)) {
    return '—';
  }
  const date = new Date(ms);
  const pad = (n: number) => (n < 10 ? `0${n}` : String(n));
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function shortDay(day: string): string {
  return day.length >= 10 ? day.slice(5) : day;
}

function billedOfKpi(kpi: StatsKpi): number {
  return (
    (kpi.uncachedInputTokens ?? 0) +
    (kpi.cacheReadTokens ?? 0) +
    (kpi.cacheWriteTokens ?? 0) +
    (kpi.outputTokens ?? 0)
  );
}

function billedOfDay(point: StatsDayPoint): number {
  return (
    (point.uncachedInputTokens ?? 0) +
    (point.cacheReadTokens ?? 0) +
    (point.cacheWriteTokens ?? 0) +
    (point.outputTokens ?? 0)
  );
}

function heatColor(
  tokens: number,
  max: number,
  colors: ReturnType<typeof useTheme>['colors'],
): string {
  if (tokens <= 0 || max <= 0) {
    return colors.surfaceAlt;
  }
  const ratio = tokens / max;
  if (ratio >= 0.75) {
    return colors.accent;
  }
  if (ratio >= 0.5) {
    return `${colors.accent}AA`;
  }
  if (ratio >= 0.25) {
    return `${colors.accent}55`;
  }
  return colors.accentSoft;
}

function StatTile({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  const styles = useThemedStyles(createStyles);

  return (
    <View style={styles.tile}>
      <Text style={styles.tileLabel}>{label}</Text>
      <Text style={styles.tileValue}>{value}</Text>
      {hint ? <Text style={styles.tileHint}>{hint}</Text> : null}
    </View>
  );
}

function StatRow({ label, value }: { label: string; value: string }) {
  const styles = useThemedStyles(createStyles);

  return (
    <View style={styles.statRow}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  );
}

export function StatsScreen() {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const { client } = useApp();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const insets = useSafeAreaInsets();

  const [range, setRange] = useState<StatsRange>('7d');
  const [ranges, setRanges] = useState<Partial<Record<StatsRange, StatsOverview>>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (target: StatsRange, fresh = false) => {
      if (!client) {
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const body = await client.statsOverview(target, { fresh });
        setRanges(prev => ({
          ...prev,
          ...(body.ranges || {}),
          [target]: body.overview,
        }));
      } catch (err) {
        setError(errorText(err));
      } finally {
        setLoading(false);
      }
    },
    [client],
  );

  useEffect(() => {
    void load('7d');
  }, [load]);

  const current = ranges[range];

  const selectRange = (next: StatsRange) => {
    setRange(next);
    if (!ranges[next]) {
      void load(next);
    }
  };

  const tokens = current ? billedOfKpi(current.kpi) : 0;

  const dailyPoints = current ? current.days.slice(-14) : [];
  const dailyMax = dailyPoints.reduce(
    (max, point) => Math.max(max, billedOfDay(point)),
    0,
  );

  const heatCells = current ? current.heatmap.slice(-56) : [];
  const heatMax = heatCells.reduce((max, cell) => Math.max(max, cell.tokens), 0);

  const composition = current?.composition;
  const compositionTotal = composition
    ? composition.systemTokens + composition.toolsTokens + composition.messageTokens
    : 0;

  return (
    <View style={[styles.flex, { paddingTop: insets.top + 6 }]}>
      <View style={styles.header}>
        <GhostButton label={t('screens.agentpresetsscreen.11')} onPress={() => navigation.goBack()} />
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>{t('screens.statsscreen.1')}</Text>
          <Text style={styles.headerSub}>{t('screens.statsscreen.2')}</Text>
        </View>
        <GhostButton
          label={loading ? t('screens.agentpresetsscreen.14') : t('screens.agentpresetsscreen.15')}
          onPress={() => void load(range, true)}
          disabled={loading}
        />
      </View>

      <View style={styles.rangeRow}>
        {RANGE_OPTIONS.map(option => (
          <Pressable
            key={option.key}
            onPress={() => selectRange(option.key)}
            style={[
              styles.chip,
              range === option.key ? styles.chipActive : null,
            ]}
          >
            <Text
              style={[
                styles.chipText,
                range === option.key ? styles.chipTextActive : null,
              ]}
            >
              {t(option.labelKey)}
            </Text>
          </Pressable>
        ))}
      </View>

      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
          <GhostButton label={t('components.localimage.5')} onPress={() => void load(range)} />
        </View>
      ) : null}

      <ScrollView
        style={styles.flex}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: insets.bottom + 24 },
        ]}
      >
        {loading && !current ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.centerHint}>{t('screens.statsscreen.3')}</Text>
          </View>
        ) : !current ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>{t('screens.statsscreen.4')}</Text>
            <Text style={styles.emptyHint}>{t('screens.statsscreen.5')}</Text>
          </View>
        ) : (
          <>
            {loading ? (
              <Text style={styles.refreshing}>{t('screens.statsscreen.6')}</Text>
            ) : null}
            <View style={styles.tileGrid}>
              <StatTile
                label={t('screens.statsscreen.7')}
                value={formatNumber(current.kpi.sessions)}
              />
              <StatTile
                label={t('screens.statsscreen.8')}
                value={formatCompact(tokens)}
                hint={formatNumber(tokens)}
              />
              <StatTile
                label={t('screens.sessioninfoscreen.45')}
                value={formatNumber(current.kpi.turns)}
              />
              <StatTile
                label={t('screens.sessioninfoscreen.46')}
                value={formatNumber(current.kpi.steps)}
              />
              <StatTile
                label={t('screens.statsscreen.9')}
                value={formatMs(current.kpi.activeMs, t)}
                hint={t('screens.statsscreen.10', { v0: formatMs(current.kpi.llmMs, t), v1: formatMs(current.kpi.toolMs, t) })}
              />
              <StatTile
                label={t('screens.statsscreen.11')}
                value={formatNumber(current.kpi.days)}
              />
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>{t('screens.statsscreen.12')}</Text>
              <StatRow
                label={t('screens.sessioninfoscreen.39')}
                value={formatNumber(current.kpi.uncachedInputTokens)}
              />
              <StatRow
                label={t('screens.sessioninfoscreen.41')}
                value={formatNumber(current.kpi.cacheReadTokens)}
              />
              <StatRow
                label={t('screens.sessioninfoscreen.42')}
                value={formatNumber(current.kpi.cacheWriteTokens)}
              />
              <StatRow
                label={t('screens.sessioninfoscreen.40')}
                value={formatNumber(current.kpi.outputTokens)}
              />
              {(current.untrackedBilled ?? 0) > 0 ? (
                <StatRow
                  label={t('screens.statsscreen.13')}
                  value={formatNumber(current.untrackedBilled ?? 0)}
                />
              ) : null}
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>{t('screens.statsscreen.14')}</Text>
              {dailyPoints.length === 0 || dailyMax <= 0 ? (
                <Text style={styles.cardHint}>{t('screens.statsscreen.15')}</Text>
              ) : (
                <>
                  <View style={styles.barRow}>
                    {dailyPoints.map(point => {
                      const value = billedOfDay(point);
                      const height = Math.max(
                        2,
                        Math.round((value / dailyMax) * 56),
                      );
                      return (
                        <View key={point.day} style={styles.barCell}>
                          <View
                            style={[
                              styles.bar,
                              {
                                height,
                                backgroundColor:
                                  value > 0 ? colors.accent : colors.surfaceAlt,
                              },
                            ]}
                          />
                        </View>
                      );
                    })}
                  </View>
                  <View style={styles.barLabels}>
                    <Text style={styles.barLabel}>
                      {shortDay(dailyPoints[0].day)}
                    </Text>
                    <Text style={styles.barLabel}>
                      {t('screens.statsscreen.16')} {formatCompact(dailyMax)} {t('screens.statsscreen.17')}{' '}
                      {shortDay(dailyPoints[dailyPoints.length - 1].day)}
                    </Text>
                  </View>
                </>
              )}
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>{t('screens.statsscreen.18')}</Text>
              {heatMax <= 0 ? (
                <Text style={styles.cardHint}>{t('screens.statsscreen.19')}</Text>
              ) : (
                <>
                  <View style={styles.heatGrid}>
                    {heatCells.map(cell => (
                      <View
                        key={cell.day}
                        style={[
                          styles.heatCell,
                          {
                            backgroundColor: heatColor(cell.tokens, heatMax, colors),
                          },
                        ]}
                      />
                    ))}
                  </View>
                  <View style={styles.heatFooter}>
                    <Text style={styles.cardHint}>{t('screens.statsscreen.20')}</Text>
                    <View style={styles.legend}>
                      {[0, 1, 2, 3, 4].map(level => (
                        <View
                          key={level}
                          style={[
                            styles.heatLegendCell,
                            {
                              backgroundColor: heatColor(
                                level === 0 ? 0 : (level / 4) * heatMax,
                                heatMax,
                                colors,
                              ),
                            },
                          ]}
                        />
                      ))}
                    </View>
                    <Text style={styles.cardHint}>{t('screens.statsscreen.21')}</Text>
                    <Text style={styles.heatRange}>
                      {heatCells[0]?.day} ~ {heatCells[heatCells.length - 1]?.day}
                    </Text>
                  </View>
                </>
              )}
            </View>

            {composition && compositionTotal > 0 ? (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>{t('screens.statsscreen.22')}</Text>
                {current.compositionAt ? (
                  <Text style={styles.cardHint}>
                    {t('screens.statsscreen.23')} {formatDateTime(current.compositionAt)}
                  </Text>
                ) : null}
                <StatRow
                  label={t('screens.sessioninfoscreen.52')}
                  value={`${formatNumber(composition.systemTokens)}（${(
                    (composition.systemTokens / compositionTotal) *
                    100
                  ).toFixed(1)}%）`}
                />
                <StatRow
                  label={t('screens.sessioninfoscreen.53')}
                  value={`${formatNumber(composition.toolsTokens)}（${(
                    (composition.toolsTokens / compositionTotal) *
                    100
                  ).toFixed(1)}%）`}
                />
                <StatRow
                  label={t('screens.sessioninfoscreen.54')}
                  value={`${formatNumber(composition.messageTokens)}（${(
                    (composition.messageTokens / compositionTotal) *
                    100
                  ).toFixed(1)}%）`}
                />
              </View>
            ) : null}

            <View style={styles.card}>
              <Text style={styles.cardTitle}>{t('screens.statsscreen.24')}</Text>
              {current.models.length === 0 ? (
                <Text style={styles.cardHint}>{t('screens.statsscreen.25')}</Text>
              ) : (
                current.models.slice(0, 10).map(model => (
                  <View
                    key={`${model.provider}-${model.model}`}
                    style={styles.listRow}
                  >
                    <View style={styles.listMain}>
                      <Text style={styles.listTitle} numberOfLines={1}>
                        {model.modelName || model.model || t('screens.statsscreen.26')}
                      </Text>
                      <Text style={styles.listSub} numberOfLines={1}>
                        {model.providerName || model.provider || t('screens.statsscreen.27')}
                        {model.vendor ? ` · ${model.vendor}` : ''}
                      </Text>
                      <Text style={styles.listSub}>
                        {formatNumber(model.billedTokens)} tokens ·{' '}
                        {formatNumber(model.turns)} {t('screens.statsscreen.28')}{' '}
                        {formatNumber(model.requests)} {t('screens.statsscreen.29')} </Text>
                    </View>
                    <Badge
                      label={formatCompact(model.billedTokens)}
                      tone="accent"
                    />
                  </View>
                ))
              )}
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>{t('screens.statsscreen.30')}</Text>
              {current.sessions.length === 0 ? (
                <Text style={styles.cardHint}>{t('screens.statsscreen.31')}</Text>
              ) : (
                current.sessions.slice(0, 12).map(session => (
                  <View key={session.sessionId} style={styles.listRow}>
                    <View style={styles.listMain}>
                      <Text style={styles.listTitle} numberOfLines={1}>
                        {session.title || session.sessionId}
                        {session.gone ? t('screens.statsscreen.32') : ''}
                      </Text>
                      <Text style={styles.listSub} numberOfLines={1}>
                        {session.workspaceName || session.sessionId}
                      </Text>
                      <Text style={styles.listSub}>
                        {formatNumber(session.billedTokens)} tokens ·{' '}
                        {formatNumber(session.turns)} {t('screens.statsscreen.28')}{' '}
                        {formatDateTime(session.lastAt)}
                      </Text>
                    </View>
                  </View>
                ))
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
  rangeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  chip: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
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
  content: {
    paddingHorizontal: 12,
  },
  refreshing: {
    color: colors.muted,
    fontSize: 11,
    marginBottom: 6,
    textAlign: 'right',
  },
  tileGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  tile: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.md,
    borderWidth: 1,
    flexBasis: '31%',
    flexGrow: 1,
    padding: 10,
  },
  tileLabel: {
    color: colors.muted,
    fontSize: 11,
  },
  tileValue: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '700',
    marginTop: 4,
  },
  tileHint: {
    color: colors.faint,
    fontSize: 10,
    marginTop: 2,
  },
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.md,
    borderWidth: 1,
    marginBottom: 10,
    padding: 12,
  },
  cardTitle: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 4,
  },
  cardHint: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 4,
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
  barRow: {
    alignItems: 'flex-end',
    flexDirection: 'row',
    gap: 4,
    height: 64,
    marginTop: 8,
  },
  barCell: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  bar: {
    borderRadius: 2,
    width: '100%',
  },
  barLabels: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  barLabel: {
    color: colors.faint,
    fontSize: 10,
  },
  heatGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 3,
    marginTop: 8,
  },
  heatCell: {
    borderRadius: 2,
    height: 11,
    width: 11,
  },
  heatFooter: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
    marginTop: 8,
  },
  legend: {
    flexDirection: 'row',
    gap: 2,
    marginHorizontal: 2,
  },
  heatLegendCell: {
    borderRadius: 2,
    height: 9,
    width: 9,
  },
  heatRange: {
    color: colors.faint,
    fontSize: 10,
    marginLeft: 'auto',
  },
  listRow: {
    alignItems: 'center',
    borderBottomColor: colors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 8,
  },
  listMain: {
    flex: 1,
  },
  listTitle: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  listSub: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 2,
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
});
};
