import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useI18n } from '../i18n';
import type { RootStackParamList } from '../navigation/types';
import { useApp } from '../state/AppContext';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import type { AnnouncementItem } from '../types/api';
import {
  announcementLevelTone,
  filterAnnouncements,
  isHttpUrl,
} from './settings/announcementsModel';
import { formatLocalDateTime } from './settings/settingsFormat';
import { ThemedButton } from './settings/SettingsControls';

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function levelLabel(
  level: string | undefined,
  t: ReturnType<typeof useI18n>['t'],
): string {
  if (level === 'info') {
    return t('announcements.level.info');
  }
  if (level === 'warning') {
    return t('announcements.level.warning');
  }
  if (level === 'critical') {
    return t('announcements.level.critical');
  }
  return level || '';
}

export function AnnouncementsScreen() {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const insets = useSafeAreaInsets();
  const { client } = useApp();

  const [items, setItems] = useState<AnnouncementItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const seqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      seqRef.current += 1;
    };
  }, []);

  const load = useCallback(async () => {
    const seq = seqRef.current + 1;
    seqRef.current = seq;
    setLinkError(null);
    if (!client) {
      setItems([]);
      setError(t('announcements.error.noHost'));
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const body = await client.announcements();
      if (!mountedRef.current || seqRef.current !== seq) {
        return;
      }
      setItems(filterAnnouncements(body.items, Date.now()));
    } catch (err) {
      if (!mountedRef.current || seqRef.current !== seq) {
        return;
      }
      setItems([]);
      setError(t('announcements.error.loadFailed', { error: describeError(err) }));
    } finally {
      if (mountedRef.current && seqRef.current === seq) {
        setLoading(false);
      }
    }
  }, [client, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const openUrl = useCallback(
    async (url: string) => {
      setLinkError(null);
      if (!isHttpUrl(url)) {
        setLinkError(t('announcements.error.invalidUrl'));
        return;
      }
      try {
        await Linking.openURL(url);
      } catch (err) {
        if (mountedRef.current) {
          setLinkError(
            t('announcements.error.openFailed', { error: describeError(err) }),
          );
        }
      }
    },
    [t],
  );

  return (
    <View style={styles.flex}>
      <ScrollView
        style={styles.flex}
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + 6, paddingBottom: insets.bottom + 32 },
        ]}
      >
        <View style={styles.header}>
          <ThemedButton
            label={t('common.back')}
            tone="ghost"
            onPress={() => navigation.goBack()}
            style={styles.backButton}
          />
          <Text style={styles.title}>{t('announcements.title')}</Text>
          <ThemedButton
            label={t('announcements.refresh')}
            tone="ghost"
            onPress={() => {
              void load();
            }}
            disabled={loading}
            style={styles.smallButton}
          />
        </View>

        <Text style={styles.hint}>{t('announcements.hint')}</Text>

        {error ? (
          <View style={styles.errorBox} testID="announcements-error">
            <Text style={styles.error}>{error}</Text>
            <Pressable
              onPress={() => {
                void load();
              }}
              disabled={loading}
              accessibilityRole="button"
              accessibilityLabel={t('announcements.retryLabel')}
            >
              <Text style={styles.link}>{t('common.retry')}</Text>
            </Pressable>
          </View>
        ) : null}

        {linkError ? (
          <View style={styles.errorBox} testID="announcements-link-error">
            <Text style={styles.error}>{linkError}</Text>
          </View>
        ) : null}

        {loading ? (
          <View style={styles.center} testID="announcements-loading">
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.centerHint}>{t('announcements.loading')}</Text>
          </View>
        ) : null}

        {!loading && !error && items.length === 0 ? (
          <View style={styles.emptyCard} testID="announcements-empty">
            <Text style={styles.emptyTitle}>{t('announcements.empty.title')}</Text>
            <Text style={styles.emptyHint}>{t('announcements.empty.hint')}</Text>
          </View>
        ) : null}

        {!loading && !error
          ? items.map(item => {
              const tone = announcementLevelTone(item.level);
              const badgeLabel = levelLabel(item.level, t);
              return (
                <View
                  key={item.id}
                  style={styles.card}
                  testID={`announcement-${item.id}`}
                >
                  <View style={styles.cardHeader}>
                    <Text style={styles.cardTitle}>{item.title}</Text>
                    {badgeLabel ? (
                      <View
                        style={[
                          styles.badge,
                          tone === 'danger'
                            ? styles.badgeDanger
                            : tone === 'warning'
                              ? styles.badgeWarning
                              : tone === 'accent'
                                ? styles.badgeAccent
                                : styles.badgeNeutral,
                        ]}
                      >
                        <Text
                          style={[
                            styles.badgeText,
                            tone === 'danger'
                              ? styles.badgeTextDanger
                              : tone === 'warning'
                                ? styles.badgeTextWarning
                                : tone === 'accent'
                                  ? styles.badgeTextAccent
                                  : styles.badgeTextNeutral,
                          ]}
                        >
                          {badgeLabel}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  {item.body ? (
                    <Text style={styles.body} selectable>
                      {item.body}
                    </Text>
                  ) : null}
                  <Text style={styles.meta}>
                    {t('announcements.publishedAt', {
                      time: formatLocalDateTime(item.publishedAt),
                    })}
                    {typeof item.expiresAt === 'number'
                      ? t('announcements.expiresAt', {
                          time: formatLocalDateTime(item.expiresAt),
                        })
                      : ''}
                  </Text>
                  {item.url ? (
                    <Pressable
                      onPress={() => {
                        void openUrl(item.url || '');
                      }}
                      accessibilityRole="link"
                      accessibilityLabel={t('announcements.openLinkLabel', {
                        url: item.url,
                      })}
                      testID={`announcement-link-${item.id}`}
                      style={styles.linkButton}
                    >
                      <Text style={styles.linkText} numberOfLines={1}>
                        {t('announcements.openLink')}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              );
            })
          : null}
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
    content: {
      paddingHorizontal: 16,
    },
    header: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 10,
      marginBottom: 10,
    },
    backButton: {
      minHeight: 36,
      paddingHorizontal: 12,
    },
    title: {
      color: colors.text,
      flex: 1,
      fontSize: 22,
      fontWeight: '800',
    },
    smallButton: {
      minHeight: 34,
      paddingHorizontal: 10,
    },
    hint: {
      color: colors.muted,
      fontSize: 12,
      lineHeight: 18,
      marginBottom: 12,
    },
    errorBox: {
      alignItems: 'center',
      backgroundColor: colors.dangerSoft,
      borderRadius: radius.sm,
      flexDirection: 'row',
      gap: 8,
      justifyContent: 'space-between',
      marginBottom: 10,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    error: {
      color: colors.danger,
      flex: 1,
      fontSize: 12,
      lineHeight: 17,
    },
    link: {
      color: colors.accent,
      fontSize: 12,
      fontWeight: '600',
    },
    center: {
      alignItems: 'center',
      gap: 8,
      paddingVertical: 28,
    },
    centerHint: {
      color: colors.muted,
      fontSize: 12,
    },
    emptyCard: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: radius.md,
      borderWidth: 1,
      gap: 6,
      padding: 16,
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
    },
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: radius.md,
      borderWidth: 1,
      marginBottom: 12,
      padding: 14,
    },
    cardHeader: {
      alignItems: 'flex-start',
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
    badge: {
      borderRadius: radius.pill,
      borderWidth: 1,
      paddingHorizontal: 8,
      paddingVertical: 2,
    },
    badgeAccent: {
      backgroundColor: colors.accentSoft,
      borderColor: colors.accent,
    },
    badgeWarning: {
      backgroundColor: colors.surfaceAlt,
      borderColor: colors.warning,
    },
    badgeDanger: {
      backgroundColor: colors.dangerSoft,
      borderColor: colors.danger,
    },
    badgeNeutral: {
      backgroundColor: colors.surfaceAlt,
      borderColor: colors.border,
    },
    badgeText: {
      fontSize: 10,
      fontWeight: '700',
    },
    badgeTextAccent: {
      color: colors.accent,
    },
    badgeTextWarning: {
      color: colors.warning,
    },
    badgeTextDanger: {
      color: colors.danger,
    },
    badgeTextNeutral: {
      color: colors.muted,
    },
    body: {
      color: colors.text,
      fontSize: 13,
      lineHeight: 20,
      marginTop: 8,
    },
    meta: {
      color: colors.faint,
      fontSize: 11,
      marginTop: 8,
    },
    linkButton: {
      marginTop: 8,
    },
    linkText: {
      color: colors.accent,
      fontSize: 12,
      fontWeight: '600',
    },
  });
};
