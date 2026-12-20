import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  getPermissionService,
  setPermissionAdapter,
  type PermissionId,
  type PermissionResult,
} from '../core/permissions';
import { useI18n } from '../i18n';
import { systemNative } from '../native/system';
import type { RootStackParamList } from '../navigation/types';
import {
  clearAllLocalData,
  clearLocalBookmarksAndTags,
  clearLocalDrafts,
  clearLocalPromptTemplates,
  readLocalDataSummary,
  type LocalDataSummary,
} from '../storage/localData';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import {
  clearFeedbackThreads,
  loadFeedbackThreads,
  type LocalFeedbackThread,
} from './settings/feedbackModel';
import { createNativePermissionAdapter } from './settings/permissionAdapter';
import {
  LOCAL_CLEAR_KINDS,
  canClearLocalData,
  localClearActionKey,
  localClearConfirm,
  localClearSuccessKey,
  localDataSummaryLines,
  type LocalClearKind,
} from './settings/settingsModel';
import {
  permissionGuideKey,
  permissionStatusLabelKey,
  permissionTitleKey,
} from './settings/systemSettingsModel';
import { ThemedButton } from './settings/SettingsControls';

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function PrivacyScreen() {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  useRoute<RouteProp<RootStackParamList, 'Privacy'>>();
  const insets = useSafeAreaInsets();

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const service = useMemo(() => {
    setPermissionAdapter(createNativePermissionAdapter(systemNative));
    return getPermissionService();
  }, []);

  const [permissions, setPermissions] = useState<PermissionResult[]>([]);
  const [permLoading, setPermLoading] = useState(true);
  const [permBusyId, setPermBusyId] = useState<PermissionId | null>(null);
  const [permError, setPermError] = useState<string | null>(null);
  const [permNotice, setPermNotice] = useState<string | null>(null);

  const [localData, setLocalData] = useState<LocalDataSummary | null>(null);
  const [localBusy, setLocalBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [localNotice, setLocalNotice] = useState<string | null>(null);

  const [threads, setThreads] = useState<LocalFeedbackThread[]>([]);
  const [threadsBusy, setThreadsBusy] = useState(false);
  const [threadsError, setThreadsError] = useState<string | null>(null);
  const [threadsNotice, setThreadsNotice] = useState<string | null>(null);

  const loadPermissions = useCallback(async () => {
    setPermLoading(true);
    setPermError(null);
    try {
      const all = await service.getAllStatuses();
      if (mountedRef.current) {
        setPermissions(all);
      }
    } catch (err) {
      if (mountedRef.current) {
        setPermError(
          t('privacy.permissions.loadFailed', {
            error: describeError(err),
          }),
        );
      }
    } finally {
      if (mountedRef.current) {
        setPermLoading(false);
      }
    }
  }, [service, t]);

  useEffect(() => {
    void loadPermissions();
  }, [loadPermissions]);

  const requestPermission = useCallback(
    async (id: PermissionId) => {
      if (permBusyId) {
        return;
      }
      setPermBusyId(id);
      setPermError(null);
      setPermNotice(null);
      try {
        const result = await service.request(id);
        if (!mountedRef.current) {
          return;
        }
        setPermissions(prev => prev.map(item => (item.id === id ? result : item)));
        setPermNotice(
          t('privacy.permissions.requestResult', {
            name: t(permissionTitleKey(id)),
            status: t(permissionStatusLabelKey(result.status)),
          }),
        );
      } catch (err) {
        if (mountedRef.current) {
          setPermError(
            t('privacy.permissions.requestFailed', {
              error: describeError(err),
            }),
          );
        }
      } finally {
        if (mountedRef.current) {
          setPermBusyId(null);
        }
      }
    },
    [permBusyId, service, t],
  );

  const openPermissionSettings = useCallback(
    async (id: PermissionId) => {
      const opened = await service.openSettings(id);
      if (!opened && mountedRef.current) {
        setPermError(t('privacy.permissions.openSettingsFailed'));
      }
    },
    [service, t],
  );

  const loadLocalData = useCallback(async () => {
    setLocalError(null);
    try {
      const summary = await readLocalDataSummary();
      if (mountedRef.current) {
        setLocalData(summary);
      }
    } catch (err) {
      if (mountedRef.current) {
        setLocalData(null);
        setLocalError(
          t('settings.localData.loadFailed', { error: describeError(err) }),
        );
      }
    }
  }, [t]);

  useEffect(() => {
    void loadLocalData();
  }, [loadLocalData]);

  const loadThreads = useCallback(async () => {
    setThreadsError(null);
    try {
      const list = await loadFeedbackThreads();
      if (mountedRef.current) {
        setThreads(list);
      }
    } catch (err) {
      if (mountedRef.current) {
        setThreadsError(
          t('privacy.feedbackThreads.loadFailed', {
            error: describeError(err),
          }),
        );
      }
    }
  }, [t]);

  useEffect(() => {
    void loadThreads();
  }, [loadThreads]);

  const runLocalClear = useCallback(
    async (kind: LocalClearKind) => {
      if (localBusy) {
        return;
      }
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

  const confirmClearThreads = useCallback(() => {
    if (threadsBusy || threads.length === 0) {
      return;
    }
    Alert.alert(
      t('privacy.feedbackThreads.clearConfirmTitle'),
      t('privacy.feedbackThreads.clearConfirmMessage', {
        count: threads.length,
      }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('privacy.feedbackThreads.clearAction'),
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setThreadsBusy(true);
              setThreadsError(null);
              setThreadsNotice(null);
              try {
                await clearFeedbackThreads();
                if (mountedRef.current) {
                  setThreads([]);
                  setThreadsNotice(t('privacy.feedbackThreads.cleared'));
                }
              } catch (err) {
                if (mountedRef.current) {
                  setThreadsError(
                    t('privacy.feedbackThreads.clearFailed', {
                      error: describeError(err),
                    }),
                  );
                }
              } finally {
                if (mountedRef.current) {
                  setThreadsBusy(false);
                }
              }
            })();
          },
        },
      ],
    );
  }, [t, threads.length, threadsBusy]);

  const refreshAll = useCallback(() => {
    void loadPermissions();
    void loadLocalData();
    void loadThreads();
  }, [loadLocalData, loadPermissions, loadThreads]);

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
          <Text style={styles.title}>{t('privacy.title')}</Text>
          <ThemedButton
            label={t('privacy.refresh')}
            tone="ghost"
            onPress={refreshAll}
            style={styles.smallButton}
          />
        </View>

        <View style={styles.card} testID="privacy-permissions">
          <Text style={styles.cardTitle}>{t('privacy.permissions.title')}</Text>
          <Text style={styles.hint}>{t('privacy.permissions.hint')}</Text>
          {permLoading && permissions.length === 0 ? (
            <View style={styles.loadingRow}>
              <ActivityIndicator color={colors.accent} size="small" />
              <Text style={styles.hint}>{t('common.loading')}</Text>
            </View>
          ) : null}
          {permissions.map(result => {
            const busy = permBusyId === result.id;
            const statusLabel = t(permissionStatusLabelKey(result.status));
            const canOpenSettings =
              !result.degraded &&
              result.status !== 'granted' &&
              result.status !== 'not-required' &&
              result.status !== 'unavailable' &&
              (result.id === 'installUnknownApps' ||
                result.id === 'batteryOptimization' ||
                result.status === 'denied');
            return (
              <View
                key={result.id}
                style={styles.permissionRow}
                testID={`privacy-permission-${result.id}`}
              >
                <View style={styles.permissionMain}>
                  <View style={styles.permissionTitleRow}>
                    <Text style={styles.permissionTitle}>
                      {t(permissionTitleKey(result.id))}
                    </Text>
                    <Text
                      style={[
                        styles.statusText,
                        result.status === 'granted' ||
                        result.status === 'not-required'
                          ? styles.statusOk
                          : result.status === 'unavailable'
                            ? styles.statusMuted
                            : styles.statusWarn,
                      ]}
                    >
                      {statusLabel}
                    </Text>
                  </View>
                  <Text style={styles.permissionGuide}>
                    {t(permissionGuideKey(result.id))}
                  </Text>
                  {result.degraded ? (
                    <Text style={styles.warn}>
                      {t('privacy.permissions.degraded', {
                        reason: result.reason || 'native-bridge-unavailable',
                      })}
                    </Text>
                  ) : null}
                  <View style={styles.permissionActions}>
                    {result.canRequest ? (
                      <ThemedButton
                        label={t('privacy.permissions.request')}
                        tone="ghost"
                        onPress={() => {
                          void requestPermission(result.id);
                        }}
                        busy={busy}
                        disabled={Boolean(permBusyId)}
                        style={styles.smallButton}
                      />
                    ) : null}
                    {canOpenSettings ? (
                      <ThemedButton
                        label={t('privacy.permissions.openSettings')}
                        tone="ghost"
                        onPress={() => {
                          void openPermissionSettings(result.id);
                        }}
                        disabled={Boolean(permBusyId)}
                        style={styles.smallButton}
                      />
                    ) : null}
                  </View>
                </View>
              </View>
            );
          })}
          {permError ? (
            <View style={styles.errorRow}>
              <Text style={styles.error}>{permError}</Text>
              <Pressable
                onPress={() => {
                  void loadPermissions();
                }}
                disabled={permLoading}
                accessibilityRole="button"
                accessibilityLabel={t('privacy.permissions.retryLabel')}
              >
                <Text style={styles.link}>{t('common.retry')}</Text>
              </Pressable>
            </View>
          ) : null}
          {permNotice ? (
            <Text style={styles.notice}>{permNotice}</Text>
          ) : null}
        </View>

        <View style={styles.card} testID="privacy-local-data">
          <Text style={styles.cardTitle}>{t('settings.localData.title')}</Text>
          <Text style={styles.hint}>{t('settings.localData.hint')}</Text>
          {localData ? (
            <View style={styles.localSummary}>
              {localDataSummaryLines(localData, t).map((line, index) => (
                <Text
                  key={`privacy-local-summary-${index}`}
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
                <Text style={styles.link}>{t('common.retry')}</Text>
              </Pressable>
            </View>
          ) : null}
          <View style={styles.actions}>
            {LOCAL_CLEAR_KINDS.map(kind => (
              <ThemedButton
                key={kind}
                label={t(localClearActionKey(kind))}
                tone={kind === 'all' ? 'danger' : 'ghost'}
                onPress={() => confirmLocalClear(kind)}
                disabled={
                  localBusy || !localData || !canClearLocalData(kind, localData)
                }
                style={styles.actionButton}
              />
            ))}
          </View>
          {localNotice ? (
            <View style={styles.noticeRow}>
              <Text style={styles.notice}>{localNotice}</Text>
              <Pressable
                onPress={() => setLocalNotice(null)}
                accessibilityRole="button"
                accessibilityLabel={t('settings.localData.dismissLabel')}
              >
                <Text style={styles.link}>{t('common.gotIt')}</Text>
              </Pressable>
            </View>
          ) : null}
        </View>

        <View style={styles.card} testID="privacy-feedback-threads">
          <Text style={styles.cardTitle}>
            {t('privacy.feedbackThreads.title')}
          </Text>
          <Text style={styles.hint}>
            {t('privacy.feedbackThreads.hint')}
          </Text>
          <Text style={styles.threadCount} testID="privacy-thread-count">
            {t('privacy.feedbackThreads.count', { count: threads.length })}
          </Text>
          {threads.length > 0 ? (
            <View style={styles.threadList}>
              {threads.slice(0, 10).map(item => (
                <Text
                  key={item.threadKey}
                  style={styles.threadKey}
                  numberOfLines={1}
                  selectable
                >
                  {item.threadKey}
                </Text>
              ))}
            </View>
          ) : null}
          <View style={styles.actions}>
            <ThemedButton
              label={t('privacy.feedbackThreads.clearAction')}
              tone="danger"
              onPress={confirmClearThreads}
              busy={threadsBusy}
              disabled={threadsBusy || threads.length === 0}
              style={styles.actionButton}
            />
          </View>
          {threadsError ? (
            <Text style={styles.error}>{threadsError}</Text>
          ) : null}
          {threadsNotice ? (
            <Text style={styles.notice}>{threadsNotice}</Text>
          ) : null}
        </View>

        <View style={styles.card} testID="privacy-statement">
          <Text style={styles.cardTitle}>{t('privacy.statement.title')}</Text>
          <Text style={styles.statement}>{t('privacy.statement.local')}</Text>
          <Text style={styles.statement}>{t('privacy.statement.keys')}</Text>
          <Text style={styles.statement}>
            {t('privacy.statement.feedback')}
          </Text>
          <Text style={styles.statement}>
            {t('privacy.statement.permissions')}
          </Text>
        </View>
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
      marginBottom: 16,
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
    },
    hint: {
      color: colors.muted,
      fontSize: 12,
      lineHeight: 18,
      marginBottom: 8,
      marginTop: 4,
    },
    loadingRow: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 8,
      paddingVertical: 8,
    },
    permissionRow: {
      borderTopColor: colors.border,
      borderTopWidth: StyleSheet.hairlineWidth,
      paddingVertical: 10,
    },
    permissionMain: {
      gap: 4,
    },
    permissionTitleRow: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 8,
      justifyContent: 'space-between',
    },
    permissionTitle: {
      color: colors.text,
      fontSize: 13,
      fontWeight: '600',
    },
    statusText: {
      fontSize: 11,
      fontWeight: '700',
    },
    statusOk: {
      color: colors.success,
    },
    statusWarn: {
      color: colors.warning,
    },
    statusMuted: {
      color: colors.muted,
    },
    permissionGuide: {
      color: colors.muted,
      fontSize: 11,
      lineHeight: 16,
    },
    permissionActions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      marginTop: 6,
    },
    warn: {
      color: colors.warning,
      fontSize: 11,
      lineHeight: 16,
    },
    actions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      marginTop: 10,
    },
    actionButton: {
      minHeight: 40,
      paddingHorizontal: 12,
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
    error: {
      color: colors.danger,
      flex: 1,
      fontSize: 11,
      lineHeight: 15,
      marginTop: 6,
    },
    errorRow: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 8,
      justifyContent: 'space-between',
      marginTop: 6,
    },
    link: {
      color: colors.accent,
      fontSize: 12,
      fontWeight: '600',
    },
    notice: {
      color: colors.success,
      flex: 1,
      fontSize: 11,
      lineHeight: 15,
      marginTop: 6,
    },
    noticeRow: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 8,
      justifyContent: 'space-between',
    },
    threadCount: {
      color: colors.text,
      fontSize: 12,
      fontWeight: '600',
      marginTop: 4,
    },
    threadList: {
      gap: 4,
      marginTop: 6,
    },
    threadKey: {
      color: colors.muted,
      fontFamily: 'monospace',
      fontSize: 11,
    },
    statement: {
      color: colors.muted,
      fontSize: 12,
      lineHeight: 18,
      marginTop: 8,
    },
  });
};
