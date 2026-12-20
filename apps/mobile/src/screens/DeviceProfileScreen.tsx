import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useNavigation } from '@react-navigation/native';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GhostButton } from '../components/ui';
import { errorText } from '../core/errors';
import type { RootStackParamList } from '../navigation/types';
import { useApp } from '../state/AppContext';
import type { DeviceProfile } from '../types/api';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import { defaultTranslate, useI18n, type TranslateFn } from '../i18n';

function formatTime(
  value: number | undefined,
  t: TranslateFn = defaultTranslate,
): string {
  if (!value) {
    return t('deviceProfile.timeNever');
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

function studyErrorText(
  code: string,
  t: TranslateFn = defaultTranslate,
): string {
  switch (code) {
    case 'learning-disabled':
      return t('deviceProfile.study.learningDisabled');
    case 'no-channel':
      return t('deviceProfile.study.noChannel');
    case 'summary-failed':
      return t('deviceProfile.study.summaryFailed');
    default:
      return t('deviceProfile.study.failedWithCode', { code });
  }
}

export function DeviceProfileScreen() {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const { client } = useApp();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const insets = useSafeAreaInsets();

  const [profile, setProfile] = useState<DeviceProfile | null>(null);
  const [passiveEnabled, setPassiveEnabled] = useState(true);
  const [modelEnabled, setModelEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!client) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [profileBody, switchesBody] = await Promise.all([
        client.deviceProfile(),
        client.learningSwitches(),
      ]);
      setProfile(profileBody.profile);
      setPassiveEnabled(Boolean(switchesBody.passiveEnabled));
      setModelEnabled(Boolean(switchesBody.modelEnabled));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    void load();
  }, [load]);

  const refreshProfile = async () => {
    if (!client || busy) {
      return;
    }
    setBusy('refresh');
    setError(null);
    setNotice(null);
    try {
      const body = await client.deviceProfileRefresh();
      setProfile(body.profile);
      setNotice(t('screens.deviceprofilescreen.1'));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const studyProfile = async () => {
    if (!client || busy) {
      return;
    }
    setBusy('study');
    setError(null);
    setNotice(null);
    try {
      const body = await client.deviceProfileStudy();
      if (body.ok) {
        setProfile(body.profile);
        setNotice(t('screens.deviceprofilescreen.2'));
      } else {
        setError(studyErrorText(body.error?.code || 'summary-failed', t));
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const toggleSwitch = async (
    key: 'passiveEnabled' | 'modelEnabled',
    value: boolean,
  ) => {
    if (!client || busy) {
      return;
    }
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      const body = await client.setLearningSwitches({ [key]: value });
      setPassiveEnabled(Boolean(body.passiveEnabled));
      setModelEnabled(Boolean(body.modelEnabled));
      setNotice(
        t('screens.deviceprofilescreen.3', { v0: key === 'passiveEnabled' ? t('deviceProfile.learning.passive') : t('deviceProfile.learning.model'), v1: value ? t('deviceProfile.learning.on') : t('deviceProfile.learning.off') }),
      );
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={[styles.flex, { paddingTop: insets.top + 6 }]}>
      <View style={styles.header}>
        <GhostButton label={t('screens.agentpresetsscreen.11')} onPress={() => navigation.goBack()} />
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>{t('screens.deviceprofilescreen.4')}</Text>
          <Text style={styles.headerSub} numberOfLines={1}>
            {t('screens.deviceprofilescreen.5')} </Text>
        </View>
        <GhostButton
          label={loading ? t('screens.agentpresetsscreen.14') : t('screens.agentpresetsscreen.15')}
          onPress={() => void load()}
          disabled={loading}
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
          <Pressable onPress={() => setNotice(null)}>
            <Text style={styles.noticeDismiss}>{t('screens.agentpresetsscreen.20')}</Text>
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
        {loading && !profile ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.centerHint}>{t('screens.deviceprofilescreen.6')}</Text>
          </View>
        ) : null}

        {profile ? (
          <>
            <View style={styles.card}>
              <Text style={styles.cardTitle}>{t('screens.deviceprofilescreen.7')}</Text>
              <View style={styles.row}>
                <Text style={styles.label}>{t('screens.deviceprofilescreen.8')}</Text>
                <Text style={styles.value}>{profile.name || t('screens.deviceprofilescreen.9')}</Text>
              </View>
              <View style={styles.row}>
                <Text style={styles.label}>{t('screens.deviceprofilescreen.10')}</Text>
                <Text style={styles.value}>{profile.platform || t('screens.deviceprofilescreen.9')}</Text>
              </View>
              <View style={styles.row}>
                <Text style={styles.label}>{t('screens.deviceprofilescreen.11')}</Text>
                <Text style={styles.value}>
                  {formatTime(profile.updatedAt, t)}
                </Text>
              </View>
              <View style={styles.row}>
                <Text style={styles.label}>{t('screens.deviceprofilescreen.12')}</Text>
                <Text style={styles.valueMono} numberOfLines={1}>
                  {profile.revision || '—'}
                </Text>
              </View>
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>{t('screens.deviceprofilescreen.13')}</Text>
              {profile.note ? (
                <Text style={styles.note} selectable>
                  {profile.note}
                </Text>
              ) : (
                <Text style={styles.cardHint}>
                  {t('screens.deviceprofilescreen.14')} </Text>
              )}
              <View style={styles.actions}>
                <GhostButton
                  label={busy === 'refresh' ? t('screens.deviceprofilescreen.15') : t('screens.deviceprofilescreen.16')}
                  onPress={() => void refreshProfile()}
                  disabled={busy !== null}
                />
                <GhostButton
                  label={busy === 'study' ? t('screens.deviceprofilescreen.17') : t('screens.deviceprofilescreen.18')}
                  onPress={() => void studyProfile()}
                  disabled={busy !== null}
                />
              </View>
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>
                {t('screens.deviceprofilescreen.19')}{profile.workspaces?.length || 0}）
              </Text>
              {profile.workspaces && profile.workspaces.length > 0 ? (
                profile.workspaces.map((name, index) => (
                  <Text
                    key={`${name}-${index}`}
                    style={styles.listItem}
                    numberOfLines={1}
                  >
                    · {name}
                  </Text>
                ))
              ) : (
                <Text style={styles.cardHint}>{t('screens.deviceprofilescreen.20')}</Text>
              )}
              <Text style={[styles.cardTitle, styles.subTitle]}>
                {t('screens.deviceprofilescreen.21')}{profile.recentTitles?.length || 0}）
              </Text>
              {profile.recentTitles && profile.recentTitles.length > 0 ? (
                profile.recentTitles.map((title, index) => (
                  <Text
                    key={`${title}-${index}`}
                    style={styles.listItem}
                    numberOfLines={2}
                  >
                    · {title}
                  </Text>
                ))
              ) : (
                <Text style={styles.cardHint}>{t('screens.deviceprofilescreen.22')}</Text>
              )}
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>{t('screens.deviceprofilescreen.23')}</Text>
              <View style={styles.switchRow}>
                <View style={styles.switchMain}>
                  <Text style={styles.switchLabel}>{t('screens.deviceprofilescreen.24')}</Text>
                  <Text style={styles.switchHint}>
                    {t('screens.deviceprofilescreen.25')} </Text>
                </View>
                <Switch
                  value={passiveEnabled}
                  onValueChange={value =>
                    void toggleSwitch('passiveEnabled', value)
                  }
                  disabled={busy !== null}
                  trackColor={{
                    false: colors.border,
                    true: colors.accentSoft,
                  }}
                  thumbColor={passiveEnabled ? colors.accent : colors.faint}
                />
              </View>
              <View style={styles.switchRow}>
                <View style={styles.switchMain}>
                  <Text style={styles.switchLabel}>{t('screens.deviceprofilescreen.26')}</Text>
                  <Text style={styles.switchHint}>
                    {t('screens.deviceprofilescreen.27')} </Text>
                </View>
                <Switch
                  value={modelEnabled}
                  onValueChange={value =>
                    void toggleSwitch('modelEnabled', value)
                  }
                  disabled={busy !== null}
                  trackColor={{
                    false: colors.border,
                    true: colors.accentSoft,
                  }}
                  thumbColor={modelEnabled ? colors.accent : colors.faint}
                />
              </View>
            </View>

            <Text style={styles.footnote}>
              {t('screens.deviceprofilescreen.28')} </Text>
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
  cardTitle: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '700',
  },
  subTitle: {
    marginTop: 12,
  },
  cardHint: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 6,
  },
  row: {
    alignItems: 'center',
    borderTopColor: colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'space-between',
    marginTop: 8,
    paddingTop: 8,
  },
  label: {
    color: colors.muted,
    fontSize: 12,
  },
  value: {
    color: colors.text,
    flexShrink: 1,
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'right',
  },
  valueMono: {
    color: colors.muted,
    flexShrink: 1,
    fontFamily: 'monospace',
    fontSize: 11,
    textAlign: 'right',
  },
  note: {
    color: colors.text,
    fontSize: 13,
    lineHeight: 20,
    marginTop: 8,
  },
  actions: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
  },
  listItem: {
    color: colors.text,
    fontSize: 12,
    lineHeight: 19,
    marginTop: 4,
  },
  switchRow: {
    alignItems: 'center',
    borderTopColor: colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    marginTop: 10,
    paddingTop: 10,
  },
  switchMain: {
    flex: 1,
  },
  switchLabel: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  switchHint: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 2,
  },
  footnote: {
    color: colors.faint,
    fontSize: 10,
    lineHeight: 15,
    marginTop: 4,
    textAlign: 'center',
  },
});
};
