import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useNavigation } from '@react-navigation/native';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Badge, GhostButton } from '../components/ui';
import { errorText } from '../core/errors';
import type { RootStackParamList } from '../navigation/types';
import { useApp } from '../state/AppContext';
import type { InboxStatusBody } from '../types/api';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import { defaultTranslate, useI18n, type TranslateFn } from '../i18n';
import { SharedInboxCard } from './components/upload/SharedInboxCard';

function formatBytes(value: number | undefined): string {
  const bytes = Math.max(0, Number(value) || 0);
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTime(
  value: number | null | undefined,
  t: TranslateFn = defaultTranslate,
): string {
  if (!value) {
    return t('inbox.oldestNone');
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return String(value);
  }
  const pad = (n: number) => (n < 10 ? `0${n}` : String(n));
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function InboxScreen() {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const { client } = useApp();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const insets = useSafeAreaInsets();

  const [status, setStatus] = useState<InboxStatusBody | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<'auto' | 'clear' | null>(null);

  const load = useCallback(
    async (showSpinner = true) => {
      if (!client) {
        return;
      }
      if (showSpinner) {
        setLoading(true);
      }
      setError(null);
      try {
        setStatus(await client.inboxStatus());
      } catch (err) {
        setError(errorText(err));
      } finally {
        setLoading(false);
      }
    },
    [client],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const toggleAuto = async (enabled: boolean) => {
    if (!client || busy) {
      return;
    }
    setBusy('auto');
    setError(null);
    setNotice(null);
    try {
      const result = await client.inboxAuto(enabled);
      setStatus(prev =>
        prev ? { ...prev, autoClear: result.autoClear } : prev,
      );
      setNotice(result.autoClear ? t('screens.inboxscreen.1') : t('screens.inboxscreen.2'));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const doClear = async () => {
    if (!client || busy) {
      return;
    }
    setBusy('clear');
    setError(null);
    setNotice(null);
    try {
      const result = await client.inboxClear();
      setNotice(
        t('screens.inboxscreen.3', { v0: result.deletedFiles, v1: formatBytes(
          result.freedBytes,
        ), v2: result.failedFiles > 0 ? t('screens.inboxscreen.39', { v0: result.failedFiles }) : '' }),
      );
      await load(false);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const confirmClear = () => {
    if (!status || busy || status.deletableFiles === 0) {
      return;
    }
    Alert.alert(
      t('screens.inboxscreen.4'),
      t('screens.inboxscreen.5', { v0: status.deletableFiles, v1: formatBytes(
        status.deletableBytes,
      ) }),
      [
        { text: t('screens.inboxscreen.6'), style: 'cancel' },
        { text: t('screens.inboxscreen.7'), style: 'destructive', onPress: () => void doClear() },
      ],
    );
  };

  return (
    <View style={[styles.flex, { paddingTop: insets.top + 6 }]}>
      <View style={styles.header}>
        <GhostButton label={t('screens.inboxscreen.8')} onPress={() => navigation.goBack()} />
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>{t('screens.inboxscreen.9')}</Text>
          <Text style={styles.headerSub}>{t('screens.inboxscreen.10')}</Text>
        </View>
        <GhostButton
          label={loading ? t('screens.inboxscreen.11') : t('screens.inboxscreen.12')}
          onPress={() => void load()}
          disabled={loading}
        />
      </View>

      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
          <GhostButton label={t('screens.inboxscreen.13')} onPress={() => void load()} />
        </View>
      ) : null}
      {notice ? (
        <View style={styles.noticeBox}>
          <Text style={styles.noticeText}>{notice}</Text>
          <Pressable onPress={() => setNotice(null)}>
            <Text style={styles.noticeDismiss}>{t('screens.inboxscreen.14')}</Text>
          </Pressable>
        </View>
      ) : null}

      <ScrollView
        style={styles.flex}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: insets.bottom + 24 },
        ]}
      >
        <SharedInboxCard onOpenUpload={() => navigation.navigate('Upload')} />

        {loading && !status ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.centerHint}>{t('screens.inboxscreen.15')}</Text>
          </View>
        ) : null}

        {status ? (
          <>
            <View style={styles.card}>
              <View style={styles.cardHeader}>
                <Text style={styles.cardTitle}>{t('screens.inboxscreen.16')}</Text>
                <Badge
                  label={
                    status.deletableFiles > 0
                      ? t('screens.inboxscreen.17', { v0: status.deletableFiles })
                      : t('screens.inboxscreen.18')
                  }
                  tone={status.deletableFiles > 0 ? 'warning' : 'success'}
                />
              </View>
              <Text style={styles.root} numberOfLines={2}>
                {status.root || t('screens.inboxscreen.19')}
              </Text>
              <View style={styles.statRow}>
                <Text style={styles.statLabel}>{t('screens.inboxscreen.20')}</Text>
                <Text style={styles.statValue}>{status.files} {t('screens.inboxscreen.21')}</Text>
              </View>
              <View style={styles.statRow}>
                <Text style={styles.statLabel}>{t('screens.inboxscreen.22')}</Text>
                <Text style={styles.statValue}>{formatBytes(status.bytes)}</Text>
              </View>
              <View style={styles.statRow}>
                <Text style={styles.statLabel}>{t('screens.inboxscreen.23')}</Text>
                <Text style={styles.statValue}>
                  {status.deletableFiles} {t('screens.inboxscreen.24')} {formatBytes(status.deletableBytes)}
                </Text>
              </View>
              <View style={styles.statRow}>
                <Text style={styles.statLabel}>{t('screens.inboxscreen.25')}</Text>
                <Text style={styles.statValue}>
                  {status.stagingFiles} {t('screens.inboxscreen.24')} {formatBytes(status.stagingBytes)}
                </Text>
              </View>
              <View style={styles.statRow}>
                <Text style={styles.statLabel}>{t('screens.inboxscreen.26')}</Text>
                <Text style={styles.statValue}>{formatTime(status.oldestAt, t)}</Text>
              </View>
              <View style={styles.statRow}>
                <Text style={styles.statLabel}>{t('screens.inboxscreen.27')}</Text>
                <Text style={styles.statValue}>{status.keepHours} {t('screens.inboxscreen.28')}</Text>
              </View>
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>{t('screens.inboxscreen.29')}</Text>
              <Text style={styles.cardHint}>
                {t('screens.inboxscreen.30')} </Text>
              <GhostButton
                label={t('screens.inboxscreen.29')}
                onPress={() => navigation.navigate('Upload')}
                style={styles.clearButton}
              />
            </View>

            <View style={styles.card}>
              <View style={styles.switchRow}>
                <View style={styles.switchMain}>
                  <Text style={styles.cardTitle}>{t('screens.inboxscreen.31')}</Text>
                  <Text style={styles.cardHint}>
                    {t('screens.inboxscreen.32')} {status.keepHours} {t('screens.inboxscreen.33')} </Text>
                </View>
                <Switch
                  value={status.autoClear}
                  onValueChange={value => void toggleAuto(value)}
                  disabled={busy !== null}
                  trackColor={{ false: colors.border, true: colors.accent }}
                  thumbColor={colors.white}
                />
              </View>
              {busy === 'auto' ? (
                <Text style={styles.busyHint}>{t('screens.inboxscreen.34')}</Text>
              ) : null}
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>{t('screens.inboxscreen.4')}</Text>
              <Text style={styles.cardHint}>
                {t('screens.inboxscreen.35')} </Text>
              <GhostButton
                label={
                  busy === 'clear'
                    ? t('screens.inboxscreen.36')
                    : status.deletableFiles === 0
                      ? t('screens.inboxscreen.37')
                      : t('screens.inboxscreen.38', { v0: status.deletableFiles })
                }
                onPress={confirmClear}
                disabled={busy !== null || status.deletableFiles === 0}
                style={styles.clearButton}
              />
            </View>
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
  errorBox: {
    alignItems: 'center',
    backgroundColor: colors.dangerSoft,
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
  noticeBox: {
    alignItems: 'center',
    backgroundColor: colors.accentSoft,
    flexDirection: 'row',
    gap: 10,
    marginHorizontal: 12,
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  noticeText: {
    color: colors.text,
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
  },
  noticeDismiss: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '600',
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
  root: {
    color: colors.faint,
    fontFamily: 'monospace',
    fontSize: 11,
    lineHeight: 16,
    marginBottom: 8,
    marginTop: 6,
  },
  statRow: {
    alignItems: 'center',
    borderTopColor: colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'space-between',
    paddingVertical: 8,
  },
  statLabel: {
    color: colors.muted,
    fontSize: 12,
  },
  statValue: {
    color: colors.text,
    flexShrink: 1,
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'right',
  },
  switchRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
  },
  switchMain: {
    flex: 1,
  },
  busyHint: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 8,
  },
  clearButton: {
    marginTop: 12,
  },
});
};
