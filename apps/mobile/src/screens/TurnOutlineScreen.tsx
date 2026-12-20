import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ApiError } from '../api/client';
import { EmptyState, GhostButton, PrimaryButton } from '../components/ui';
import type { RootStackParamList } from '../navigation/types';
import { useApp } from '../state/AppContext';
import type { TurnOutlineTurn } from '../types/api';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import { defaultTranslate, useI18n, type TranslateFn } from '../i18n';

const PAGE_SIZE = 100;
const SEARCH_DEBOUNCE_MS = 300;

function errorText(
  error: unknown,
  t: TranslateFn = defaultTranslate,
): string {
  if (error instanceof ApiError) {
    return error.message || t('turnOutline.loadFailed');
  }
  return error instanceof Error ? error.message : String(error);
}

export function TurnOutlineScreen() {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const { client } = useApp();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'TurnOutline'>>();
  const insets = useSafeAreaInsets();
  const { sessionId, title } = route.params;

  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<TurnOutlineTurn[]>([]);
  const [total, setTotal] = useState(0);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const requestSeqRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestSeqRef.current += 1;
    };
  }, []);

  const loadFirst = useCallback(
    async (search: string) => {
      if (!client) {
        requestSeqRef.current += 1;
        loadingMoreRef.current = false;
        setLoadingMore(false);
        setLoading(false);
        setError(t('screens.turnoutlinescreen.1'));
        return;
      }
      const seq = ++requestSeqRef.current;
      loadingMoreRef.current = false;
      setLoadingMore(false);
      setLoading(true);
      setError(null);
      setItems([]);
      setTotal(0);
      setHasMore(false);
      setNextCursor(null);
      try {
        const body = await client.turnOutline(sessionId, {
          limit: PAGE_SIZE,
          q: search,
        });
        if (seq !== requestSeqRef.current || !mountedRef.current) {
          return;
        }
        setAvailable(body.available === true);
        setTotal(typeof body.total === 'number' ? body.total : 0);
        setItems(Array.isArray(body.turns) ? body.turns : []);
        setHasMore(Boolean(body.hasMore));
        setNextCursor(
          typeof body.nextCursor === 'number' ? body.nextCursor : null,
        );
      } catch (err) {
        if (seq !== requestSeqRef.current || !mountedRef.current) {
          return;
        }
        setError(errorText(err, t));
      } finally {
        if (seq === requestSeqRef.current && mountedRef.current) {
          setLoading(false);
        }
      }
    },
    [client, sessionId, t],
  );

  const loadMore = useCallback(async () => {
    if (
      !client ||
      loadingMoreRef.current ||
      !hasMore ||
      nextCursor === null
    ) {
      return;
    }
    const seq = requestSeqRef.current;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setError(null);
    try {
      const body = await client.turnOutline(sessionId, {
        limit: PAGE_SIZE,
        cursor: nextCursor,
        q: query,
      });
      if (seq !== requestSeqRef.current || !mountedRef.current) {
        return;
      }
      if (body.available === false) {
        setAvailable(false);
        setHasMore(false);
        setNextCursor(null);
        return;
      }
      const incoming = Array.isArray(body.turns) ? body.turns : [];
      setItems(prev => {
        const seen = new Set(prev.map(item => `${item.turn}:${item.seq}`));
        const next = [...prev];
        for (const item of incoming) {
          const key = `${item.turn}:${item.seq}`;
          if (!seen.has(key)) {
            seen.add(key);
            next.push(item);
          }
        }
        return next;
      });
      setTotal(typeof body.total === 'number' ? body.total : 0);
      setHasMore(Boolean(body.hasMore));
      setNextCursor(
        typeof body.nextCursor === 'number' ? body.nextCursor : null,
      );
    } catch (err) {
      if (seq === requestSeqRef.current && mountedRef.current) {
        setError(errorText(err, t));
      }
    } finally {
      if (seq === requestSeqRef.current) {
        loadingMoreRef.current = false;
        if (mountedRef.current) {
          setLoadingMore(false);
        }
      }
    }
  }, [client, sessionId, hasMore, nextCursor, query, t]);

  useEffect(() => {
    loadFirst(query);
  }, [loadFirst, query]);

  useEffect(() => {
    const next = input.trim();
    if (next === query) {
      return undefined;
    }
    const timer = setTimeout(() => setQuery(next), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [input, query]);

  const applySearch = () => {
    const next = input.trim();
    if (next === query) {
      loadFirst(next);
    } else {
      setQuery(next);
    }
  };

  const clearSearch = () => {
    setInput('');
    setQuery('');
  };

  const backToChat = () => {
    navigation.navigate('Chat', { sessionId, title });
  };

  const openTurn = (item: TurnOutlineTurn) => {
    navigation.navigate('Chat', {
      sessionId: route.params.sessionId,
      title: route.params.title,
      atSeq: item.seq,
    });
  };

  const openTimeline = (item: TurnOutlineTurn) => {
    navigation.navigate('RunTimeline', {
      sessionId: route.params.sessionId,
      title: route.params.title,
      turn: item.turn,
    });
  };

  const showList = !loading && available !== false && items.length > 0;

  return (
    <View style={[styles.flex, { paddingTop: insets.top + 6 }]}>
      <View style={styles.header}>
        <GhostButton label={t('screens.agentpresetsscreen.11')} onPress={() => navigation.goBack()} />
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>{t('screens.sessioninfoscreen.19')}</Text>
          <Text style={styles.headerSub} numberOfLines={1}>
            {title || sessionId}
          </Text>
        </View>
        <GhostButton
          label={loading ? t('screens.agentpresetsscreen.14') : t('screens.agentpresetsscreen.15')}
          onPress={() => loadFirst(query)}
          disabled={loading || !client}
        />
      </View>

      <View style={styles.searchArea}>
        <View style={styles.searchRow}>
          <TextInput
            style={styles.searchInput}
            value={input}
            onChangeText={setInput}
            placeholder={t('screens.turnoutlinescreen.2')}
            placeholderTextColor={colors.faint}
            returnKeyType="search"
            onSubmitEditing={applySearch}
            autoCapitalize="none"
            autoCorrect={false}
            editable={available !== false}
          />
          {input.length > 0 ? (
            <GhostButton label={t('screens.filesscreen.31')} onPress={clearSearch} />
          ) : null}
          <GhostButton
            label={t('screens.modelmetascreen.38')}
            onPress={applySearch}
            disabled={available === false}
          />
        </View>
      </View>

      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
          <GhostButton label={t('components.localimage.5')} onPress={() => loadFirst(query)} />
        </View>
      ) : null}

      <ScrollView
        style={styles.flex}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: insets.bottom + 24 },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        {loading && items.length === 0 ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.centerHint}>{t('screens.turnoutlinescreen.3')}</Text>
          </View>
        ) : available === false ? (
          <View>
            <EmptyState
              title={t('screens.turnoutlinescreen.4')}
              hint={t('screens.turnoutlinescreen.5')}
            />
            <PrimaryButton label={t('screens.turnoutlinescreen.6')} onPress={backToChat} />
          </View>
        ) : error && items.length === 0 ? (
          <EmptyState
            title={t('screens.turnoutlinescreen.7')}
            hint={t('screens.turnoutlinescreen.8')}
          />
        ) : items.length === 0 ? (
          <EmptyState
            title={query ? t('screens.turnoutlinescreen.9') : t('screens.turnoutlinescreen.10')}
            hint={
              query
                ? t('screens.turnoutlinescreen.11')
                : t('screens.turnoutlinescreen.12')
            }
          />
        ) : showList ? (
          <>
            <Text style={styles.summaryText}>
              {query
                ? t('screens.turnoutlinescreen.13', { v0: total, v1: items.length })
                : t('screens.turnoutlinescreen.14', { v0: total, v1: items.length })}
            </Text>
            {items.map(item => (
              <Pressable
                key={`${item.turn}-${item.seq}`}
                onPress={() => openTurn(item)}
                style={({ pressed }) => [
                  styles.row,
                  pressed ? styles.rowPressed : null,
                ]}
              >
                <View style={styles.rowHeader}>
                  <Text style={styles.rowTitle}>{t('screens.runtimelinescreen.13')} {item.turn} {t('screens.runtimelinescreen.14')}</Text>
                  <View style={styles.rowHeaderRight}>
                    <Text style={styles.rowSeq}>seq #{item.seq}</Text>
                    <Pressable
                      onPress={event => {
                        event.stopPropagation();
                        openTimeline(item);
                      }}
                      hitSlop={6}
                      style={({ pressed }) => [
                        styles.timelineButton,
                        pressed ? styles.timelineButtonPressed : null,
                      ]}
                    >
                      <Text style={styles.timelineButtonText}>{t('screens.turnoutlinescreen.15')}</Text>
                    </Pressable>
                  </View>
                </View>
                <Text style={styles.promptText} numberOfLines={2}>
                  {t('screens.turnoutlinescreen.16', { v0: item.prompt || t('turnOutline.noPromptPreview') })}
                </Text>
                <Text style={styles.responseText} numberOfLines={3}>
                  {item.response
                    ? t('screens.turnoutlinescreen.17', { v0: item.response })
                    : t('screens.turnoutlinescreen.18')}
                </Text>
              </Pressable>
            ))}
            {hasMore ? (
              <PrimaryButton
                label={t('screens.turnoutlinescreen.19')}
                onPress={() => loadMore()}
                busy={loadingMore}
                disabled={loadingMore || !client}
                style={styles.loadMoreButton}
              />
            ) : (
              <Text style={styles.endText}>{t('screens.turnoutlinescreen.20')}</Text>
            )}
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
  searchArea: {
    paddingHorizontal: 12,
    paddingTop: 10,
  },
  searchRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  searchInput: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    color: colors.text,
    flex: 1,
    fontSize: 13,
    minHeight: 40,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  errorBox: {
    alignItems: 'center',
    backgroundColor: colors.dangerSoft,
    borderRadius: radius.sm,
    flexDirection: 'row',
    gap: 10,
    marginHorizontal: 12,
    marginTop: 8,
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
    padding: 12,
  },
  summaryText: {
    color: colors.muted,
    fontSize: 12,
    marginBottom: 8,
  },
  row: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.md,
    borderWidth: 1,
    marginBottom: 8,
    padding: 12,
  },
  rowPressed: {
    opacity: 0.72,
  },
  rowHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  rowTitle: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '700',
  },
  rowSeq: {
    color: colors.faint,
    fontSize: 11,
  },
  rowHeaderRight: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  timelineButton: {
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  timelineButtonPressed: {
    opacity: 0.6,
  },
  timelineButtonText: {
    color: colors.accent,
    fontSize: 11,
    fontWeight: '600',
  },
  promptText: {
    color: colors.text,
    fontSize: 13,
    lineHeight: 19,
  },
  responseText: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 6,
  },
  loadMoreButton: {
    marginTop: 4,
  },
  endText: {
    color: colors.faint,
    fontSize: 12,
    paddingVertical: 14,
    textAlign: 'center',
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
