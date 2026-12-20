import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useI18n } from '../i18n';
import {
  NOTIFICATION_CHANNEL_IDS,
  systemNative,
} from '../native/system';
import type { SystemPermissionState, WidgetData } from '../native/types';
import type { RootStackParamList } from '../navigation/types';
import { useApp } from '../state/AppContext';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import { formatLocalDateTime } from './settings/settingsFormat';
import {
  NOTIFICATION_CHANNEL_DEFS,
  loadNotificationPrefs,
  loadWidgetConfig,
  normalizeNotificationPrefs,
  normalizeWidgetConfig,
  saveNotificationPrefs,
  saveWidgetConfig,
  widgetDataFromConfig,
  type NotificationChannelKey,
  type NotificationPrefs,
  type WidgetConfig,
} from './settings/systemSettingsModel';
import { ThemedBadge, ThemedButton } from './settings/SettingsControls';

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function notificationPermissionState(
  value: string,
): SystemPermissionState {
  if (
    value === 'granted' ||
    value === 'denied' ||
    value === 'prompt' ||
    value === 'unavailable'
  ) {
    return value;
  }
  return 'unavailable';
}

function notificationPermissionLabelKey(
  state: SystemPermissionState,
): 'permissions.status.granted' | 'permissions.status.denied' | 'notifySettings.permission.prompt' | 'permissions.status.unavailable' {
  if (state === 'granted') {
    return 'permissions.status.granted';
  }
  if (state === 'denied') {
    return 'permissions.status.denied';
  }
  if (state === 'prompt') {
    return 'notifySettings.permission.prompt';
  }
  return 'permissions.status.unavailable';
}

function errorCode(error: unknown): string {
  if (error && typeof error === 'object') {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string') {
      return code;
    }
  }
  return '';
}

export function NotificationSettingsScreen() {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route =
    useRoute<RouteProp<RootStackParamList, 'NotificationSettings'>>();
  const insets = useSafeAreaInsets();
  const { active } = useApp();
  const section = route.params?.section;
  const showNotifications = !section || section === 'notifications';
  const showKeepAlive = !section || section === 'keepalive';
  const showWidget = !section || section === 'widget';

  const mountedRef = useRef(true);

  const [prefs, setPrefs] = useState<NotificationPrefs | null>(null);
  const [prefsBusy, setPrefsBusy] = useState(false);
  const [prefsError, setPrefsError] = useState<string | null>(null);

  const [permStatus, setPermStatus] =
    useState<SystemPermissionState | null>(null);
  const [permLoading, setPermLoading] = useState(true);
  const [permBusy, setPermBusy] = useState(false);
  const [permError, setPermError] = useState<string | null>(null);

  const [testBusy, setTestBusy] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);
  const [testNotice, setTestNotice] = useState<string | null>(null);

  const [keepRunning, setKeepRunning] = useState<boolean | null>(null);
  const [keepBusy, setKeepBusy] = useState(false);
  const [keepError, setKeepError] = useState<string | null>(null);
  const [keepNotice, setKeepNotice] = useState<string | null>(null);

  const widgetSupported = systemNative.widget.isSupported;
  const [widgetConfig, setWidgetConfig] = useState<WidgetConfig>({
    host: '',
    session: '',
    status: '',
    offline: false,
  });
  const [widgetData, setWidgetData] = useState<WidgetData | null>(null);
  const [widgetBusy, setWidgetBusy] = useState(false);
  const [widgetError, setWidgetError] = useState<string | null>(null);
  const [widgetNotice, setWidgetNotice] = useState<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadPrefs = useCallback(async () => {
    const loaded = await loadNotificationPrefs();
    if (mountedRef.current) {
      setPrefs(loaded);
    }
  }, []);

  useEffect(() => {
    void loadPrefs();
  }, [loadPrefs]);

  const loadPermission = useCallback(async () => {
    setPermLoading(true);
    setPermError(null);
    try {
      const [state, notifStatus] = await Promise.all([
        systemNative.permissions.getState('notifications'),
        systemNative.notifications.getPermissionStatus(),
      ]);
      if (!mountedRef.current) {
        return;
      }
      const mapped = notificationPermissionState(state);
      setPermStatus(
        mapped === 'unavailable'
          ? notificationPermissionState(notifStatus)
          : mapped,
      );
    } catch (err) {
      if (mountedRef.current) {
        setPermError(
          t('notifySettings.permission.loadFailed', {
            error: describeError(err),
          }),
        );
      }
    } finally {
      if (mountedRef.current) {
        setPermLoading(false);
      }
    }
  }, [t]);

  useEffect(() => {
    void loadPermission();
  }, [loadPermission]);

  const requestPermission = useCallback(async () => {
    if (permBusy) {
      return;
    }
    setPermBusy(true);
    setPermError(null);
    try {
      const state = await systemNative.permissions.request('notifications');
      if (!mountedRef.current) {
        return;
      }
      setPermStatus(notificationPermissionState(state));
    } catch (err) {
      if (mountedRef.current) {
        setPermError(
          t('notifySettings.permission.requestFailed', {
            error: describeError(err),
          }),
        );
      }
    } finally {
      if (mountedRef.current) {
        setPermBusy(false);
      }
    }
  }, [permBusy, t]);

  const openSystemSettings = useCallback(async () => {
    try {
      await Linking.openSettings();
    } catch (err) {
      if (mountedRef.current) {
        setPermError(
          t('notifySettings.permission.openSettingsFailed', {
            error: describeError(err),
          }),
        );
      }
    }
  }, [t]);

  const updatePrefs = useCallback(
    async (next: NotificationPrefs) => {
      if (prefsBusy) {
        return;
      }
      setPrefsBusy(true);
      setPrefsError(null);
      try {
        const normalized = normalizeNotificationPrefs(next);
        await saveNotificationPrefs(normalized);
        if (mountedRef.current) {
          setPrefs(normalized);
        }
      } catch (err) {
        if (mountedRef.current) {
          setPrefsError(
            t('notifySettings.prefs.saveFailed', {
              error: describeError(err),
            }),
          );
        }
      } finally {
        if (mountedRef.current) {
          setPrefsBusy(false);
        }
      }
    },
    [prefsBusy, t],
  );

  const toggleChannel = useCallback(
    (channel: NotificationChannelKey, value: boolean) => {
      if (!prefs || prefsBusy) {
        return;
      }
      void updatePrefs({
        ...prefs,
        channels: { ...prefs.channels, [channel]: value },
      });
    },
    [prefs, prefsBusy, updatePrefs],
  );

  const sendTestNotification = useCallback(async () => {
    if (testBusy || !prefs?.enabled) {
      return;
    }
    setTestBusy(true);
    setTestError(null);
    setTestNotice(null);
    try {
      const id = await systemNative.notifications.show({
        title: t('notifySettings.test.title'),
        body: t('notifySettings.test.body'),
        channelId: NOTIFICATION_CHANNEL_IDS.default,
        data: { type: 'test' },
      });
      if (mountedRef.current) {
        setTestNotice(t('notifySettings.test.sent', { id }));
      }
    } catch (err) {
      if (mountedRef.current) {
        setTestError(
          errorCode(err) === 'E_UNSUPPORTED'
            ? t('notifySettings.test.unsupported')
            : t('notifySettings.test.failed', {
                error: describeError(err),
              }),
        );
      }
    } finally {
      if (mountedRef.current) {
        setTestBusy(false);
      }
    }
  }, [prefs, t, testBusy]);

  const loadKeepAlive = useCallback(async () => {
    setKeepError(null);
    try {
      const running = await systemNative.keepAlive.isRunning();
      if (mountedRef.current) {
        setKeepRunning(Boolean(running));
      }
    } catch (err) {
      if (mountedRef.current) {
        setKeepRunning(false);
        setKeepError(
          t('keepAlive.loadFailed', { error: describeError(err) }),
        );
      }
    }
  }, [t]);

  useEffect(() => {
    void loadKeepAlive();
  }, [loadKeepAlive]);

  const toggleKeepAlive = useCallback(
    async (next: boolean) => {
      if (keepBusy || keepRunning === null) {
        return;
      }
      setKeepBusy(true);
      setKeepError(null);
      setKeepNotice(null);
      try {
        if (next) {
          const started = await systemNative.keepAlive.start({
            title: t('keepAlive.notification.title'),
            body: t('keepAlive.notification.body'),
          });
          if (!mountedRef.current) {
            return;
          }
          setKeepRunning(Boolean(started));
          setKeepNotice(
            started
              ? t('keepAlive.started')
              : t('keepAlive.startUnsupported'),
          );
        } else {
          await systemNative.keepAlive.stop();
          if (!mountedRef.current) {
            return;
          }
          setKeepRunning(false);
          setKeepNotice(t('keepAlive.stopped'));
        }
      } catch (err) {
        if (mountedRef.current) {
          setKeepError(
            t('keepAlive.toggleFailed', { error: describeError(err) }),
          );
        }
      } finally {
        if (mountedRef.current) {
          setKeepBusy(false);
        }
      }
    },
    [keepBusy, keepRunning, t],
  );

  const loadWidget = useCallback(async () => {
    const loaded = await loadWidgetConfig();
    const initial: WidgetConfig =
      !loaded.host && active
        ? { ...loaded, host: active.hostName || active.baseUrl }
        : loaded;
    if (mountedRef.current) {
      setWidgetConfig(initial);
    }
    try {
      const data = await systemNative.widget.getData();
      if (mountedRef.current) {
        setWidgetData(data);
      }
    } catch {
      if (mountedRef.current) {
        setWidgetData(null);
      }
    }
  }, [active]);

  useEffect(() => {
    void loadWidget();
  }, [loadWidget]);

  const patchWidgetConfig = useCallback((patch: Partial<WidgetConfig>) => {
    setWidgetConfig(prev => ({ ...prev, ...patch }));
  }, []);

  const saveWidget = useCallback(async () => {
    if (widgetBusy) {
      return;
    }
    setWidgetBusy(true);
    setWidgetError(null);
    setWidgetNotice(null);
    try {
      const config = normalizeWidgetConfig(widgetConfig);
      await saveWidgetConfig(config);
      if (!systemNative.widget.isSupported) {
        if (mountedRef.current) {
          setWidgetNotice(t('widgetSettings.savedUnsupported'));
        }
        return;
      }
      await systemNative.widget.update(widgetDataFromConfig(config));
      await systemNative.widget.refresh();
      const data = await systemNative.widget.getData();
      if (mountedRef.current) {
        setWidgetData(data);
        setWidgetNotice(t('widgetSettings.saved'));
      }
    } catch (err) {
      if (mountedRef.current) {
        setWidgetError(
          t('widgetSettings.saveFailed', { error: describeError(err) }),
        );
      }
    } finally {
      if (mountedRef.current) {
        setWidgetBusy(false);
      }
    }
  }, [t, widgetBusy, widgetConfig]);

  const refreshWidget = useCallback(async () => {
    if (widgetBusy) {
      return;
    }
    if (!systemNative.widget.isSupported) {
      setWidgetNotice(t('widgetSettings.unsupported'));
      return;
    }
    setWidgetBusy(true);
    setWidgetError(null);
    setWidgetNotice(null);
    try {
      await systemNative.widget.refresh();
      const data = await systemNative.widget.getData();
      if (mountedRef.current) {
        setWidgetData(data);
        setWidgetNotice(t('widgetSettings.refreshed'));
      }
    } catch (err) {
      if (mountedRef.current) {
        setWidgetError(
          t('widgetSettings.refreshFailed', { error: describeError(err) }),
        );
      }
    } finally {
      if (mountedRef.current) {
        setWidgetBusy(false);
      }
    }
  }, [t, widgetBusy]);

  const permissionLabel = permLoading
    ? t('common.loading')
    : permStatus
      ? t(notificationPermissionLabelKey(permStatus))
      : t('permissions.status.unknown');

  return (
    <View style={styles.flex}>
      <ScrollView
        style={styles.flex}
        keyboardShouldPersistTaps="handled"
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
          <Text style={styles.title}>{t('notifySettings.title')}</Text>
        </View>

        {showNotifications ? (
          <View style={styles.card} testID="notify-settings-notifications">
            <Text style={styles.cardTitle}>
              {t('notifySettings.notifications.title')}
            </Text>
            <Text style={styles.hint}>
              {t('notifySettings.notifications.hint')}
            </Text>

            <View style={styles.row}>
              <View style={styles.rowInfo}>
                <Text style={styles.rowLabel}>
                  {t('notifySettings.permission.title')}
                </Text>
                <Text style={styles.rowHint} testID="notify-permission-status">
                  {permissionLabel}
                </Text>
              </View>
              {permStatus !== 'granted' ? (
                <ThemedButton
                  label={t('notifySettings.permission.request')}
                  tone="ghost"
                  onPress={() => {
                    void requestPermission();
                  }}
                  busy={permBusy}
                  disabled={permLoading || permBusy}
                  style={styles.smallButton}
                />
              ) : null}
            </View>

            {permStatus === 'denied' ? (
              <View style={styles.warnBox}>
                <Text style={styles.warn}>
                  {t('notifySettings.permission.deniedGuide')}
                </Text>
                <Pressable
                  onPress={() => {
                    void openSystemSettings();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={t(
                    'notifySettings.permission.openSettings',
                  )}
                >
                  <Text style={styles.link}>
                    {t('notifySettings.permission.openSettings')}
                  </Text>
                </Pressable>
              </View>
            ) : null}
            {permStatus === 'unavailable' ? (
              <Text style={styles.warn}>
                {t('notifySettings.permission.unavailableGuide')}
              </Text>
            ) : null}
            {permError ? (
              <View style={styles.errorRow}>
                <Text style={styles.error}>{permError}</Text>
                <Pressable
                  onPress={() => {
                    void loadPermission();
                  }}
                  disabled={permBusy || permLoading}
                  accessibilityRole="button"
                  accessibilityLabel={t('notifySettings.permission.retryLabel')}
                >
                  <Text style={styles.link}>{t('common.retry')}</Text>
                </Pressable>
              </View>
            ) : null}

            {prefs ? (
              <>
                <View style={styles.row}>
                  <View style={styles.rowInfo}>
                    <Text style={styles.rowLabel}>
                      {t('notifySettings.master.label')}
                    </Text>
                    <Text style={styles.rowHint}>
                      {prefs.enabled
                        ? t('notifySettings.master.on')
                        : t('notifySettings.master.off')}
                    </Text>
                  </View>
                  <Switch
                    value={prefs.enabled}
                    onValueChange={value => {
                      void updatePrefs({ ...prefs, enabled: value });
                    }}
                    disabled={prefsBusy}
                    accessibilityLabel={t('notifySettings.master.label')}
                    trackColor={{ false: colors.border, true: colors.accent }}
                    thumbColor={colors.white}
                  />
                </View>

                <Text style={styles.subTitle}>
                  {t('notifySettings.channels.title')}
                </Text>
                {NOTIFICATION_CHANNEL_DEFS.map(channel => (
                  <View key={channel.key} style={styles.row}>
                    <View style={styles.rowInfo}>
                      <Text style={styles.rowLabel}>
                        {t(channel.labelKey)}
                      </Text>
                      <Text style={styles.rowHint}>
                        {t(channel.hintKey)} · {channel.channelId}
                      </Text>
                    </View>
                    <Switch
                      value={prefs.enabled && prefs.channels[channel.key]}
                      onValueChange={value =>
                        toggleChannel(channel.key, value)
                      }
                      disabled={prefsBusy || !prefs.enabled}
                      accessibilityLabel={t(channel.labelKey)}
                      trackColor={{
                        false: colors.border,
                        true: colors.accent,
                      }}
                      thumbColor={colors.white}
                    />
                  </View>
                ))}

                <View style={styles.row}>
                  <View style={styles.rowInfo}>
                    <Text style={styles.rowLabel}>
                      {t('notifySettings.test.label')}
                    </Text>
                    <Text style={styles.rowHint}>
                      {!prefs.enabled
                        ? t('notifySettings.test.masterOff')
                        : permStatus !== 'granted'
                          ? t('notifySettings.test.permissionNeeded')
                          : t('notifySettings.test.hint')}
                    </Text>
                  </View>
                  <ThemedButton
                    label={t('notifySettings.test.action')}
                    tone="ghost"
                    onPress={() => {
                      void sendTestNotification();
                    }}
                    busy={testBusy}
                    disabled={
                      prefsBusy ||
                      testBusy ||
                      !prefs.enabled ||
                      permStatus !== 'granted'
                    }
                    style={styles.smallButton}
                  />
                </View>
                {testError ? (
                  <Text style={styles.error}>{testError}</Text>
                ) : null}
                {testNotice ? (
                  <Text style={styles.notice}>{testNotice}</Text>
                ) : null}
              </>
            ) : (
              <View style={styles.loadingRow}>
                <ActivityIndicator color={colors.accent} size="small" />
                <Text style={styles.rowHint}>{t('common.loading')}</Text>
              </View>
            )}
            {prefsError ? (
              <View style={styles.errorRow}>
                <Text style={styles.error}>{prefsError}</Text>
                <Pressable
                  onPress={() => {
                    void loadPrefs();
                  }}
                  disabled={prefsBusy}
                  accessibilityRole="button"
                  accessibilityLabel={t('notifySettings.prefs.retryLabel')}
                >
                  <Text style={styles.link}>{t('common.retry')}</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        ) : null}

        {showKeepAlive ? (
          <View style={styles.card} testID="notify-settings-keepalive">
            <Text style={styles.cardTitle}>{t('keepAlive.title')}</Text>
            <Text style={styles.hint}>{t('keepAlive.hint')}</Text>
            <Text style={styles.warn}>{t('keepAlive.androidLimit')}</Text>
            <Text style={styles.hint}>{t('keepAlive.iosDegrade')}</Text>
            <View style={styles.row}>
              <View style={styles.rowInfo}>
                <Text style={styles.rowLabel}>{t('keepAlive.toggleLabel')}</Text>
                <Text style={styles.rowHint} testID="keepalive-status">
                  {keepRunning === null
                    ? t('common.loading')
                    : keepRunning
                      ? t('keepAlive.running')
                      : t('keepAlive.stoppedState')}
                </Text>
              </View>
              <Switch
                value={keepRunning === true}
                onValueChange={value => {
                  void toggleKeepAlive(value);
                }}
                disabled={keepBusy || keepRunning === null}
                accessibilityLabel={t('keepAlive.toggleLabel')}
                trackColor={{ false: colors.border, true: colors.accent }}
                thumbColor={colors.white}
              />
            </View>
            {keepError ? (
              <View style={styles.errorRow}>
                <Text style={styles.error}>{keepError}</Text>
                <Pressable
                  onPress={() => {
                    void loadKeepAlive();
                  }}
                  disabled={keepBusy}
                  accessibilityRole="button"
                  accessibilityLabel={t('keepAlive.retryLabel')}
                >
                  <Text style={styles.link}>{t('common.retry')}</Text>
                </Pressable>
              </View>
            ) : null}
            {keepNotice ? (
              <Text style={styles.notice}>{keepNotice}</Text>
            ) : null}
          </View>
        ) : null}

        {showWidget ? (
          <View style={styles.card} testID="notify-settings-widget">
            <View style={styles.cardHeader}>
              <Text style={styles.cardTitle}>{t('widgetSettings.title')}</Text>
              <ThemedBadge
                label={
                  widgetSupported
                    ? t('widgetSettings.supported')
                    : t('widgetSettings.unsupportedBadge')
                }
                tone={widgetSupported ? 'accent' : 'neutral'}
              />
            </View>
            <Text style={styles.hint}>{t('widgetSettings.hint')}</Text>
            {!widgetSupported ? (
              <Text style={styles.warn}>
                {t('widgetSettings.unsupported')}
              </Text>
            ) : null}

            <Text style={styles.fieldLabel}>{t('widgetSettings.host')}</Text>
            <TextInput
              style={styles.input}
              value={widgetConfig.host}
              onChangeText={value => patchWidgetConfig({ host: value })}
              placeholder={t('widgetSettings.hostPlaceholder')}
              placeholderTextColor={colors.faint}
              editable={!widgetBusy}
              accessibilityLabel={t('widgetSettings.host')}
            />
            <Text style={styles.fieldLabel}>
              {t('widgetSettings.session')}
            </Text>
            <TextInput
              style={styles.input}
              value={widgetConfig.session}
              onChangeText={value => patchWidgetConfig({ session: value })}
              placeholder={t('widgetSettings.sessionPlaceholder')}
              placeholderTextColor={colors.faint}
              editable={!widgetBusy}
              accessibilityLabel={t('widgetSettings.session')}
            />
            <Text style={styles.fieldLabel}>
              {t('widgetSettings.status')}
            </Text>
            <TextInput
              style={styles.input}
              value={widgetConfig.status}
              onChangeText={value => patchWidgetConfig({ status: value })}
              placeholder={t('widgetSettings.statusPlaceholder')}
              placeholderTextColor={colors.faint}
              editable={!widgetBusy}
              accessibilityLabel={t('widgetSettings.status')}
            />
            <View style={styles.row}>
              <View style={styles.rowInfo}>
                <Text style={styles.rowLabel}>
                  {t('widgetSettings.offline')}
                </Text>
                <Text style={styles.rowHint}>
                  {t('widgetSettings.offlineHint')}
                </Text>
              </View>
              <Switch
                value={widgetConfig.offline}
                onValueChange={value =>
                  patchWidgetConfig({ offline: value })
                }
                disabled={widgetBusy}
                accessibilityLabel={t('widgetSettings.offline')}
                trackColor={{ false: colors.border, true: colors.accent }}
                thumbColor={colors.white}
              />
            </View>
            <View style={styles.actions}>
              <ThemedButton
                label={t('widgetSettings.save')}
                onPress={() => {
                  void saveWidget();
                }}
                busy={widgetBusy}
                disabled={widgetBusy}
                style={styles.actionButton}
              />
              <ThemedButton
                label={t('widgetSettings.refresh')}
                tone="ghost"
                onPress={() => {
                  void refreshWidget();
                }}
                disabled={widgetBusy}
                style={styles.actionButton}
              />
            </View>
            {widgetData ? (
              <Text style={styles.widgetData} testID="widget-current-data">
                {t('widgetSettings.currentData', {
                  host: widgetData.host || '-',
                  session: widgetData.session || '-',
                  status: widgetData.status || '-',
                  time: formatLocalDateTime(widgetData.updatedAt),
                })}
              </Text>
            ) : (
              <Text style={styles.rowHint}>
                {t('widgetSettings.noData')}
              </Text>
            )}
            {widgetError ? (
              <Text style={styles.error}>{widgetError}</Text>
            ) : null}
            {widgetNotice ? (
              <Text style={styles.notice}>{widgetNotice}</Text>
            ) : null}
          </View>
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
      flex: 1,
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
    cardHeader: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 8,
      justifyContent: 'space-between',
    },
    cardTitle: {
      color: colors.text,
      flexShrink: 1,
      fontSize: 14,
      fontWeight: '700',
    },
    subTitle: {
      color: colors.muted,
      fontSize: 12,
      fontWeight: '700',
      marginTop: 10,
    },
    hint: {
      color: colors.muted,
      fontSize: 12,
      lineHeight: 18,
      marginBottom: 8,
      marginTop: 4,
    },
    warn: {
      color: colors.warning,
      fontSize: 11,
      lineHeight: 16,
      marginBottom: 6,
    },
    warnBox: {
      backgroundColor: colors.surfaceAlt,
      borderRadius: radius.sm,
      marginTop: 6,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    row: {
      alignItems: 'center',
      borderTopColor: colors.border,
      borderTopWidth: StyleSheet.hairlineWidth,
      flexDirection: 'row',
      gap: 12,
      justifyContent: 'space-between',
      paddingVertical: 10,
    },
    rowInfo: {
      flex: 1,
      gap: 2,
    },
    rowLabel: {
      color: colors.text,
      fontSize: 13,
      fontWeight: '600',
    },
    rowHint: {
      color: colors.muted,
      fontSize: 11,
      lineHeight: 15,
    },
    smallButton: {
      minHeight: 34,
      paddingHorizontal: 10,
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
    fieldLabel: {
      color: colors.text,
      fontSize: 12,
      fontWeight: '600',
      marginTop: 8,
    },
    input: {
      backgroundColor: colors.surfaceAlt,
      borderColor: colors.border,
      borderRadius: radius.sm,
      borderWidth: 1,
      color: colors.text,
      fontSize: 13,
      marginTop: 4,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    error: {
      color: colors.danger,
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
      fontSize: 11,
      lineHeight: 15,
      marginTop: 6,
    },
    loadingRow: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 8,
      paddingVertical: 8,
    },
    widgetData: {
      color: colors.muted,
      fontSize: 11,
      lineHeight: 16,
      marginTop: 8,
    },
  });
};
