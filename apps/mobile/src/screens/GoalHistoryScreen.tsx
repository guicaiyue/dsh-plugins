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

import { Badge, EmptyState, GhostButton } from '../components/ui';
import { errorText } from '../core/errors';
import {
  goalHistoryOperationLabel,
  goalPhaseLabel,
} from './chat/chatModel';
import type { RootStackParamList } from '../navigation/types';
import { useApp } from '../state/AppContext';
import type {
  GoalHistoryClearItem,
  GoalHistoryItem,
  GoalHistorySnapshotItem,
} from '../types/api';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import { useI18n, type TranslateFn } from '../i18n';

const PAGE_LIMIT = 20;

function isClearItem(item: GoalHistoryItem): item is GoalHistoryClearItem {
  return Boolean(item && typeof item === 'object' && 'cleared' in item);
}

function formatHistoryTime(time: number | undefined, t: TranslateFn): string {
  if (!time || !Number.isFinite(time)) {
    return t('goals.history.timeUnknown');
  }
  const date = new Date(time);
  const yyyy = date.getFullYear();
  const mo = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mo}-${dd} ${hh}:${mm}`;
}

function goalPhaseTone(
  phase: string,
): 'neutral' | 'accent' | 'success' | 'warning' | 'danger' {
  switch (phase) {
    case 'active':
      return 'accent';
    case 'paused':
      return 'warning';
    case 'blocked':
      return 'danger';
    case 'complete':
      return 'success';
    default:
      return 'neutral';
  }
}

export function GoalHistoryCard({
  item,
}: {
  item: GoalHistorySnapshotItem | GoalHistoryClearItem;
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(createStyles);
  if (isClearItem(item)) {
    return (
      <View style={styles.card} testID="goal-history-clear">
        <View style={styles.cardHeader}>
          <Badge
            label={goalHistoryOperationLabel(item.operation, t)}
            tone="neutral"
          />
          <Text style={styles.time}>
            {formatHistoryTime(item.clearedAt ?? item.time, t)}
          </Text>
        </View>
        <Text style={styles.cleared}>
          {t('goals.history.cleared', {
            id: item.cleared?.id || '—',
            revision:
              typeof item.cleared?.revision === 'number'
                ? item.cleared.revision
                : '—',
          })}
        </Text>
        <Text style={styles.meta}>
          {t('goals.history.seq', { seq: item.seq })}
        </Text>
      </View>
    );
  }

  const goal = item.goal || {
    id: '',
    revision: 0,
    objective: '',
    phase: 'unknown',
    maxGoalRounds: 0,
  };
  return (
    <View style={styles.card} testID="goal-history-snapshot">
      <View style={styles.cardHeader}>
        <View style={styles.cardHeaderMain}>
          <Badge
            label={goalHistoryOperationLabel(item.operation, t)}
            tone="accent"
          />
          <Badge
            label={goalPhaseLabel(goal.phase, t)}
            tone={goalPhaseTone(goal.phase)}
          />
        </View>
        <Text style={styles.time}>
          {formatHistoryTime(item.updatedAt ?? item.time, t)}
        </Text>
      </View>
      <Text style={styles.objective} numberOfLines={4} selectable>
        {goal.objective || '—'}
      </Text>
      <View style={styles.metaRow}>
        <Text style={styles.meta}>
          {t('goals.history.revision', { revision: goal.revision })}
        </Text>
        <Text style={styles.meta}>
          {t('goals.history.rounds', { count: item.roundsStarted ?? 0 })}
        </Text>
        {typeof goal.maxGoalRounds === 'number' ? (
          <Text style={styles.meta}>
            {t('goals.history.maxRounds', { count: goal.maxGoalRounds })}
          </Text>
        ) : null}
        <Text style={styles.meta}>
          {t('goals.history.seq', { seq: item.seq })}
        </Text>
      </View>
      {goal.blockedReason ? (
        <Text style={styles.blocked}>
          {goal.blockedReason.code}: {goal.blockedReason.message}
        </Text>
      ) : null}
    </View>
  );
}

/** 目标历史页：分页读取 `/session/goal/history`（最新在前），支持刷新/空态/错误/加载更多。 */
export function GoalHistoryScreen() {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { client } = useApp();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'GoalHistory'>>();
  const insets = useSafeAreaInsets();
  const params = route.params;
  const sessionId = typeof params?.sessionId === 'string' ? params.sessionId : '';
  const title = params?.title;

  const [items, setItems] = useState<GoalHistoryItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [nextBeforeSeq, setNextBeforeSeq] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const requestRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadFirstPage = useCallback(async () => {
    if (!client) {
      setLoading(false);
      setError(t('goals.history.noClient'));
      return;
    }
    if (!sessionId) {
      setLoading(false);
      setError(null);
      return;
    }
    const requestId = ++requestRef.current;
    setLoading(true);
    setError(null);
    setLoadMoreError(null);
    try {
      const body = await client.goalHistory(sessionId, { limit: PAGE_LIMIT });
      if (!mountedRef.current || requestId !== requestRef.current) {
        return;
      }
      const page = Array.isArray(body.items) ? body.items : [];
      setItems(page);
      setHasMore(body.hasMore === true);
      setNextBeforeSeq(
        typeof body.nextBeforeSeq === 'number' ? body.nextBeforeSeq : null,
      );
    } catch (err) {
      if (!mountedRef.current || requestId !== requestRef.current) {
        return;
      }
      setError(t('goals.history.error', { message: errorText(err) }));
    } finally {
      if (mountedRef.current && requestId === requestRef.current) {
        setLoading(false);
      }
    }
  }, [client, sessionId, t]);

  const loadMore = useCallback(async () => {
    if (!client || loadingMore || !hasMore || nextBeforeSeq === null) {
      return;
    }
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const body = await client.goalHistory(sessionId, {
        beforeSeq: nextBeforeSeq,
        limit: PAGE_LIMIT,
      });
      if (!mountedRef.current) {
        return;
      }
      const page = Array.isArray(body.items) ? body.items : [];
      setItems(prev => [...prev, ...page]);
      setHasMore(body.hasMore === true);
      setNextBeforeSeq(
        typeof body.nextBeforeSeq === 'number' ? body.nextBeforeSeq : null,
      );
    } catch (err) {
      if (mountedRef.current) {
        setLoadMoreError(
          t('goals.history.loadMoreError', { message: errorText(err) }),
        );
      }
    } finally {
      if (mountedRef.current) {
        setLoadingMore(false);
      }
    }
  }, [client, sessionId, loadingMore, hasMore, nextBeforeSeq, t]);

  useEffect(() => {
    void loadFirstPage();
  }, [loadFirstPage]);

  return (
    <View style={[styles.flex, { paddingTop: insets.top + 6 }]}>
      <View style={styles.header}>
        <GhostButton
          label={t('screens.agentpresetsscreen.11')}
          onPress={() => navigation.goBack()}
        />
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>{t('goals.history.title')}</Text>
          <Text style={styles.headerSub} numberOfLines={1}>
            {title ? `${title} · ` : ''}
            {sessionId || t('goals.history.noSession')}
          </Text>
        </View>
        <GhostButton
          label={loading ? t('screens.agentpresetsscreen.14') : t('goals.history.refresh')}
          onPress={() => void loadFirstPage()}
          disabled={loading || !client || !sessionId}
        />
      </View>

      {!sessionId ? (
        <EmptyState
          title={t('goals.history.noSession')}
          hint={t('goals.history.noSessionHint')}
        />
      ) : (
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
              <GhostButton
                label={t('common.retry')}
                onPress={() => void loadFirstPage()}
              />
            </View>
          ) : null}

          {loading && items.length === 0 && !error ? (
            <View style={styles.center}>
              <ActivityIndicator color={colors.accent} />
              <Text style={styles.centerHint}>{t('common.loading')}</Text>
            </View>
          ) : items.length === 0 && !error ? (
            <EmptyState
              title={t('goals.history.emptyTitle')}
              hint={t('goals.history.emptyHint')}
            />
          ) : (
            <>
              {items.map(item => (
                <GoalHistoryCard
                  key={`${item.seq}:${item.operation}`}
                  item={item}
                />
              ))}
              {loadMoreError ? (
                <View style={styles.errorBox}>
                  <Text style={styles.errorText}>{loadMoreError}</Text>
                  <GhostButton
                    label={t('common.retry')}
                    onPress={() => void loadMore()}
                  />
                </View>
              ) : null}
              {hasMore && nextBeforeSeq !== null ? (
                <View style={styles.footer}>
                  <GhostButton
                    label={
                      loadingMore
                        ? t('goals.history.loadingMore')
                        : t('goals.history.loadMore')
                    }
                    onPress={() => void loadMore()}
                    disabled={loadingMore}
                  />
                  <Text style={styles.meta}>
                    {t('goals.history.cursor', { seq: nextBeforeSeq })}
                  </Text>
                </View>
              ) : (
                <View style={styles.footer}>
                  {loadingMore ? (
                    <ActivityIndicator color={colors.accent} />
                  ) : (
                    <Text style={styles.meta}>{t('goals.history.end')}</Text>
                  )}
                </View>
              )}
            </>
          )}
          <View style={styles.bottomSpace} />
        </ScrollView>
      )}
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
      gap: 8,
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
      borderRadius: radius.sm,
      flexDirection: 'row',
      gap: 8,
      marginBottom: 10,
      padding: 10,
    },
    errorText: {
      color: colors.danger,
      flex: 1,
      fontSize: 12,
      lineHeight: 18,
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
      gap: 6,
      marginBottom: 10,
      padding: 12,
    },
    cardHeader: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 8,
      justifyContent: 'space-between',
    },
    cardHeaderMain: {
      alignItems: 'center',
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
      flex: 1,
    },
    time: {
      color: colors.muted,
      fontSize: 11,
    },
    objective: {
      color: colors.text,
      fontSize: 14,
      fontWeight: '600',
      lineHeight: 20,
    },
    metaRow: {
      alignItems: 'center',
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    meta: {
      color: colors.muted,
      fontSize: 11,
      lineHeight: 16,
    },
    cleared: {
      color: colors.text,
      fontSize: 13,
      lineHeight: 19,
    },
    blocked: {
      color: colors.danger,
      fontSize: 12,
      lineHeight: 18,
    },
    footer: {
      alignItems: 'center',
      gap: 6,
      paddingVertical: 10,
    },
    bottomSpace: {
      height: 24,
    },
  });
};
