import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useI18n } from '../i18n';
import type { RootStackParamList } from '../navigation/types';
import { useApp } from '../state/AppContext';
import {
  clearAllLocalData,
  clearLocalBookmarksAndTags,
  clearLocalDrafts,
  clearLocalPromptTemplates,
  readLocalDataSummary,
  type LocalDataSummary,
} from '../storage/localData';
import type { Locale, ThemeMode } from '../storage/preferences';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import { APP_BUILD_NUMBER, APP_VERSION } from '../version';
import {
  ChoiceChip,
  SettingsRow,
  ThemedButton,
} from './settings/SettingsControls';
import {
  LOCAL_CLEAR_KINDS,
  SETTINGS_LANGUAGE_OPTIONS,
  SETTINGS_LINK_GROUPS,
  SETTINGS_THEME_OPTIONS,
  canClearLocalData,
  localClearActionKey,
  localClearConfirm,
  localClearSuccessKey,
  localDataSummaryLines,
  type LocalClearKind,
} from './settings/settingsModel';

function describeError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function InfoRow({ label, value }: { label: string; value: string }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.infoRow}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue} selectable>
        {value}
      </Text>
    </View>
  );
}

export function SettingsScreen() {
  const { active, client, removeSession } = useApp();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const insets = useSafeAreaInsets();
  const { colors, preference, setPreference } = useTheme();
  const { t, locale, setLocale } = useI18n();
  const styles = useThemedStyles(createStyles);

  const [hostApiVersion, setHostApiVersion] = useState<string>('');
  const [statusError, setStatusError] = useState<string | null>(null);
  const [narrationEnabled, setNarrationEnabled] = useState<boolean | null>(
    null,
  );
  const [narrationBusy, setNarrationBusy] = useState(false);
  const [narrationError, setNarrationError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [localData, setLocalData] = useState<LocalDataSummary | null>(null);
  const [localBusy, setLocalBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [localNotice, setLocalNotice] = useState<string | null>(null);
  const [themeError, setThemeError] = useState<string | null>(null);
  const [languageError, setLanguageError] = useState<string | null>(null);
  const [prefBusy, setPrefBusy] = useState(false);
  const narrationSeq = useRef(0);
  const localSeq = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    let alive = true;
    if (!client) {
      return undefined;
    }
    client
      .status()
      .then(body => {
        if (alive) {
          setHostApiVersion(
            typeof body.apiVersion === 'string' ? body.apiVersion : '',
          );
        }
      })
      .catch(err => {
        if (alive) {
          setStatusError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      alive = false;
    };
  }, [client]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      narrationSeq.current += 1;
    };
  }, []);

  const loadNarration = useCallback(async () => {
    if (!client) {
      return;
    }
    const seq = narrationSeq.current + 1;
    narrationSeq.current = seq;
    setNarrationEnabled(null);
    setNarrationError(null);
    try {
      const body = await client.narration();
      if (!mountedRef.current || narrationSeq.current !== seq) {
        return;
      }
      setNarrationEnabled(Boolean(body.enabled));
    } catch (err) {
      if (!mountedRef.current || narrationSeq.current !== seq) {
        return;
      }
      setNarrationEnabled(null);
      setNarrationError(
        t('settings.narration.loadFailed', { error: describeError(err) }),
      );
    }
  }, [client, t]);

  useEffect(() => {
    void loadNarration();
    return () => {
      narrationSeq.current += 1;
    };
  }, [loadNarration]);

  const loadLocalData = useCallback(async () => {
    const seq = localSeq.current + 1;
    localSeq.current = seq;
    setLocalError(null);
    try {
      const summary = await readLocalDataSummary();
      if (!mountedRef.current || localSeq.current !== seq) {
        return;
      }
      setLocalData(summary);
    } catch (err) {
      if (!mountedRef.current || localSeq.current !== seq) {
        return;
      }
      setLocalData(null);
      setLocalError(
        t('settings.localData.loadFailed', { error: describeError(err) }),
      );
    }
  }, [t]);

  useEffect(() => {
    void loadLocalData();
    return () => {
      localSeq.current += 1;
    };
  }, [loadLocalData]);

  const runLocalClear = useCallback(
    async (kind: LocalClearKind) => {
      if (localBusy) {
        return;
      }
      // 作废任何还在途的读取，避免旧回包覆盖清理后的统计。
      localSeq.current += 1;
      setLocalBusy(true);
      setLocalError(null);
      setLocalNotice(null);
      try {
        if (kind === 'drafts') {
          await clearLocalDrafts();
        } else if (kind === 'templates') {
          await clearLocalPromptTemplates();
        } else if (kind === 'bookmarks') {
          await clearLocalBookmarksAndTags();
        } else {
          await clearAllLocalData();
        }
        const summary = await readLocalDataSummary();
        if (!mountedRef.current) {
          return;
        }
        setLocalData(summary);
        setLocalNotice(t(localClearSuccessKey(kind)));
      } catch (err) {
        if (mountedRef.current) {
          setLocalError(
            t('settings.localData.clearFailed', {
              error: describeError(err),
            }),
          );
        }
      } finally {
        if (mountedRef.current) {
          setLocalBusy(false);
        }
      }
    },
    [localBusy, t],
  );

  const confirmLocalClear = useCallback(
    (kind: LocalClearKind) => {
      if (!localData || localBusy) {
        return;
      }
      const confirm = localClearConfirm(kind, localData);
      Alert.alert(
        t(confirm.titleKey),
        t(confirm.messageKey, confirm.params),
        [
          { text: t('common.cancel'), style: 'cancel' },
          {
            text: t('settings.localData.cleanupAction'),
            style: 'destructive',
            onPress: () => {
              void runLocalClear(kind);
            },
          },
        ],
      );
    },
    [localBusy, localData, runLocalClear, t],
  );

  const toggleNarration = useCallback(
    async (nextEnabled: boolean) => {
      if (
        !client ||
        narrationBusy ||
        narrationEnabled === null ||
        Boolean(narrationError)
      ) {
        return;
      }
      // 作废任何还在途的读取，避免旧回包把刚切好的值覆盖回去。
      narrationSeq.current += 1;
      setNarrationBusy(true);
      setNarrationError(null);
      try {
        const body = await client.setNarration(nextEnabled);
        if (!mountedRef.current) {
          return;
        }
        setNarrationEnabled(Boolean(body.enabled));
        setNotice(
          body.enabled
            ? t('settings.narration.enabledNotice')
            : t('settings.narration.disabledNotice'),
        );
      } catch (err) {
        if (mountedRef.current) {
          setNarrationError(
            t('settings.narration.toggleFailed', {
              error: describeError(err),
            }),
          );
        }
      } finally {
        if (mountedRef.current) {
          setNarrationBusy(false);
        }
      }
    },
    [client, narrationBusy, narrationEnabled, narrationError, t],
  );

  const changeTheme = useCallback(
    async (mode: ThemeMode) => {
      if (prefBusy || mode === preference) {
        return;
      }
      setPrefBusy(true);
      setThemeError(null);
      try {
        await setPreference(mode);
      } catch (err) {
        if (mountedRef.current) {
          setThemeError(
            t('settings.appearance.saveFailed', {
              error: describeError(err),
            }),
          );
        }
      } finally {
        if (mountedRef.current) {
          setPrefBusy(false);
        }
      }
    },
    [prefBusy, preference, setPreference, t],
  );

  const changeLocale = useCallback(
    async (next: Locale) => {
      if (prefBusy || next === locale) {
        return;
      }
      setPrefBusy(true);
      setLanguageError(null);
      try {
        await setLocale(next);
      } catch (err) {
        if (mountedRef.current) {
          setLanguageError(
            t('settings.language.saveFailed', {
              error: describeError(err),
            }),
          );
        }
      } finally {
        if (mountedRef.current) {
          setPrefBusy(false);
        }
      }
    },
    [locale, prefBusy, setLocale, t],
  );

  const openRoute = useCallback(
    (route: keyof RootStackParamList, params?: object) => {
      const navigate = navigation.navigate as unknown as (
        name: string,
        routeParams?: object,
      ) => void;
      navigate(route, params);
    },
    [navigation],
  );

  if (!active) {
    return (
      <View style={styles.flex}>
        <View style={[styles.header, { paddingTop: insets.top + 6 }]}>
          <ThemedButton
            label={t('common.back')}
            tone="ghost"
            onPress={() => navigation.goBack()}
            style={styles.backButton}
          />
          <Text style={styles.title}>{t('settings.title')}</Text>
        </View>
        <Text style={styles.empty}>{t('settings.noHost')}</Text>
      </View>
    );
  }

  const confirmRemove = () => {
    Alert.alert(
      t('settings.disconnectTitle'),
      t('settings.disconnectMessage', { host: active.hostName }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('settings.disconnectAction'),
          style: 'destructive',
          onPress: () => {
            void removeSession(active.instanceId).then(() => {
              navigation.reset({ index: 0, routes: [{ name: 'Sessions' }] });
            });
          },
        },
      ],
    );
  };

  const renderLocalData = () => (
    <View style={styles.localSection} testID="settings-local-data">
      <Text style={styles.localTitle}>{t('settings.localData.title')}</Text>
      <Text style={styles.hint}>{t('settings.localData.hint')}</Text>
      {localData ? (
        <View style={styles.localSummary}>
          {localDataSummaryLines(localData, t).map((line, index) => (
            <Text
              key={`local-summary-${index}`}
              style={styles.localSummaryText}
            >
              {line}
            </Text>
          ))}
        </View>
      ) : localError ? null : (
        <Text style={styles.hint}>{t('settings.localData.loading')}</Text>
      )}
      {localError ? (
        <View style={styles.errorRow}>
          <Text style={styles.error}>{localError}</Text>
          <Pressable
            onPress={() => {
              void loadLocalData();
            }}
            disabled={localBusy}
            accessibilityRole="button"
            accessibilityLabel={t('settings.localData.retryLabel')}
          >
            <Text style={styles.retry}>{t('common.retry')}</Text>
          </Pressable>
        </View>
      ) : null}
      <View style={styles.localActions}>
        {LOCAL_CLEAR_KINDS.map(kind => (
          <ThemedButton
            key={kind}
            label={t(localClearActionKey(kind))}
            tone={kind === 'all' ? 'danger' : 'ghost'}
            onPress={() => confirmLocalClear(kind)}
            disabled={
              localBusy || !localData || !canClearLocalData(kind, localData)
            }
            style={styles.localButton}
          />
        ))}
      </View>
      {localNotice ? (
        <View style={styles.noticeRow}>
          <Text style={styles.noticeText}>{localNotice}</Text>
          <Pressable
            onPress={() => setLocalNotice(null)}
            accessibilityRole="button"
            accessibilityLabel={t('settings.localData.dismissLabel')}
          >
            <Text style={styles.retry}>{t('common.gotIt')}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );

  return (
    <View style={styles.flex}>
      <ScrollView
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
          <Text style={styles.title}>{t('settings.title')}</Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t('settings.host.title')}</Text>
          <InfoRow label={t('settings.host.name')} value={active.hostName} />
          <InfoRow
            label={t('settings.host.instanceId')}
            value={active.instanceId}
          />
          <InfoRow
            label={t('settings.host.baseUrl')}
            value={active.baseUrl}
          />
          <InfoRow
            label={t('settings.host.backupUrls')}
            value={
              active.backupBaseUrls.length > 0
                ? t('settings.host.backupUrlsValue', {
                    count: active.backupBaseUrls.length,
                  })
                : t('settings.host.none')
            }
          />
          <InfoRow
            label={t('settings.host.platform')}
            value={active.hostPlatform || t('settings.host.platformMissing')}
          />
          <InfoRow
            label={t('settings.host.protocol')}
            value={t('settings.host.protocolValue')}
          />
          <InfoRow
            label={t('settings.host.apiVersion')}
            value={
              hostApiVersion ||
              (statusError
                ? t('settings.host.apiVersionError', { error: statusError })
                : '…')
            }
          />
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>
            {t('settings.host.tailscaleTitle')}
          </Text>
          <InfoRow
            label={t('settings.host.authMethod')}
            value={t('settings.host.authMethodValue')}
          />
          <InfoRow
            label={t('settings.host.pairing')}
            value={t('settings.host.pairingValue')}
          />
        </View>

        <View style={styles.card} testID="settings-appearance">
          <Text style={styles.cardTitle}>
            {t('settings.section.appearance')}
          </Text>
          <Text style={styles.hint}>{t('settings.appearance.hint')}</Text>
          <View style={styles.chips}>
            {SETTINGS_THEME_OPTIONS.map(option => (
              <ChoiceChip
                key={option.mode}
                label={t(option.labelKey)}
                selected={preference === option.mode}
                disabled={prefBusy}
                onPress={() => {
                  void changeTheme(option.mode);
                }}
                testID={`settings-theme-${option.mode}`}
              />
            ))}
          </View>
          {themeError ? (
            <View style={styles.errorRow}>
              <Text style={styles.error}>{themeError}</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.card} testID="settings-language">
          <Text style={styles.cardTitle}>{t('settings.section.language')}</Text>
          <Text style={styles.hint}>{t('settings.language.hint')}</Text>
          <View style={styles.chips}>
            {SETTINGS_LANGUAGE_OPTIONS.map(option => (
              <ChoiceChip
                key={option.locale}
                label={t(option.labelKey)}
                selected={locale === option.locale}
                disabled={prefBusy}
                onPress={() => {
                  void changeLocale(option.locale);
                }}
                testID={`settings-locale-${option.locale}`}
              />
            ))}
          </View>
          {languageError ? (
            <View style={styles.errorRow}>
              <Text style={styles.error}>{languageError}</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t('settings.narration.title')}</Text>
          <Text style={styles.hint}>{t('settings.narration.hint')}</Text>
          <View style={styles.switchRow}>
            <View style={styles.switchInfo}>
              <Text style={styles.switchLabel}>
                {t('settings.narration.label')}
              </Text>
              <Text style={styles.switchHint}>
                {narrationEnabled === true
                  ? t('settings.narration.on')
                  : narrationEnabled === false
                    ? t('settings.narration.off')
                    : narrationError
                      ? t('settings.narration.unavailable')
                      : t('settings.narration.loading')}
              </Text>
            </View>
            <Switch
              value={narrationEnabled === true}
              onValueChange={value => {
                void toggleNarration(value);
              }}
              disabled={
                !client ||
                narrationBusy ||
                narrationEnabled === null ||
                Boolean(narrationError)
              }
              accessibilityLabel={t('settings.narration.label')}
              trackColor={{ false: colors.border, true: colors.accent }}
              thumbColor={colors.white}
            />
          </View>
          {narrationError ? (
            <View style={styles.errorRow}>
              <Text style={styles.error}>{narrationError}</Text>
              <Pressable
                onPress={() => {
                  void loadNarration();
                }}
                disabled={narrationBusy}
                accessibilityRole="button"
                accessibilityLabel={t('settings.narration.retryLabel')}
              >
                <Text style={styles.retry}>{t('common.retry')}</Text>
              </Pressable>
            </View>
          ) : null}
          {notice ? (
            <View style={styles.noticeRow}>
              <Text style={styles.noticeText}>{notice}</Text>
              <Pressable
                onPress={() => setNotice(null)}
                accessibilityRole="button"
                accessibilityLabel={t('settings.narration.dismissLabel')}
              >
                <Text style={styles.retry}>{t('common.gotIt')}</Text>
              </Pressable>
            </View>
          ) : null}
        </View>

        {SETTINGS_LINK_GROUPS.map(group => (
          <View
            key={group.key}
            style={styles.card}
            testID={`settings-group-${group.key}`}
          >
            <Text style={styles.cardTitle}>{t(group.titleKey)}</Text>
            {group.entries.map(entry => (
              <SettingsRow
                key={entry.key}
                title={t(entry.titleKey)}
                hint={entry.hintKey ? t(entry.hintKey) : undefined}
                onPress={() => openRoute(entry.route, entry.params)}
                testID={`settings-entry-${entry.key}`}
              />
            ))}
            {group.key === 'privacy' ? renderLocalData() : null}
          </View>
        ))}

        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t('settings.about.title')}</Text>
          <InfoRow label={t('settings.about.app')} value="AI-HUB" />
          <InfoRow
            label={t('settings.about.version')}
            value={`${APP_VERSION} (${APP_BUILD_NUMBER})`}
          />
          <InfoRow
            label={t('settings.about.desc')}
            value={t('settings.about.descValue')}
          />
        </View>

        <ThemedButton
          label={t('settings.disconnect')}
          tone="danger"
          onPress={confirmRemove}
          style={styles.dangerAction}
        />
      </ScrollView>
    </View>
  );
}

const createStyles = (theme: AppTheme) => {
  const { colors, radius } = theme;
  return StyleSheet.create({
    flex: {
      flex: 1,
      backgroundColor: colors.bg,
    },
    content: {
      paddingHorizontal: 16,
    },
    header: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 12,
      marginBottom: 16,
    },
    backButton: {
      minHeight: 36,
      paddingHorizontal: 12,
    },
    title: {
      color: colors.text,
      fontSize: 22,
      fontWeight: '800',
    },
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: radius.md,
      borderWidth: 1,
      marginBottom: 12,
      padding: 14,
    },
    cardTitle: {
      color: colors.text,
      fontSize: 14,
      fontWeight: '700',
      marginBottom: 10,
    },
    infoRow: {
      borderTopColor: colors.border,
      borderTopWidth: StyleSheet.hairlineWidth,
      flexDirection: 'row',
      gap: 12,
      paddingVertical: 9,
    },
    infoLabel: {
      color: colors.muted,
      fontSize: 12,
      width: 78,
    },
    infoValue: {
      color: colors.text,
      flex: 1,
      fontSize: 12,
      lineHeight: 18,
    },
    hint: {
      color: colors.muted,
      fontSize: 12,
      lineHeight: 18,
      marginBottom: 10,
    },
    chips: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    switchRow: {
      alignItems: 'center',
      borderTopColor: colors.border,
      borderTopWidth: StyleSheet.hairlineWidth,
      flexDirection: 'row',
      gap: 12,
      justifyContent: 'space-between',
      paddingVertical: 9,
    },
    switchInfo: {
      flex: 1,
      gap: 2,
    },
    switchLabel: {
      color: colors.text,
      fontSize: 13,
      fontWeight: '600',
    },
    switchHint: {
      color: colors.muted,
      fontSize: 11,
      lineHeight: 15,
    },
    errorRow: {
      alignItems: 'center',
      borderTopColor: colors.border,
      borderTopWidth: StyleSheet.hairlineWidth,
      flexDirection: 'row',
      gap: 8,
      justifyContent: 'space-between',
      paddingVertical: 8,
    },
    error: {
      color: colors.danger,
      flex: 1,
      fontSize: 11,
      lineHeight: 15,
    },
    retry: {
      color: colors.accent,
      fontSize: 12,
      fontWeight: '600',
    },
    noticeRow: {
      alignItems: 'center',
      backgroundColor: colors.surfaceAlt,
      borderRadius: radius.sm,
      flexDirection: 'row',
      gap: 8,
      marginTop: 4,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    noticeText: {
      color: colors.text,
      flex: 1,
      fontSize: 12,
      lineHeight: 17,
    },
    localSection: {
      borderTopColor: colors.border,
      borderTopWidth: StyleSheet.hairlineWidth,
      marginTop: 4,
      paddingTop: 12,
    },
    localTitle: {
      color: colors.text,
      fontSize: 13,
      fontWeight: '700',
      marginBottom: 8,
    },
    localSummary: {
      gap: 4,
      paddingTop: 2,
    },
    localSummaryText: {
      color: colors.text,
      fontSize: 12,
      lineHeight: 18,
    },
    localActions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      marginTop: 10,
    },
    localButton: {
      minHeight: 40,
      paddingHorizontal: 12,
    },
    dangerAction: {
      marginTop: 4,
      minHeight: 46,
    },
    empty: {
      color: colors.muted,
      fontSize: 13,
      padding: 24,
      textAlign: 'center',
    },
  });
};
