import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useState } from 'react';
import {
  KeyboardAvoidingView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PrimaryButton } from '../components/ui';
import type { TranslationKey } from '../i18n';
import { useI18n } from '../i18n';
import type { RootStackParamList } from '../navigation/types';
import {
  classifyConnectError,
  normalizeTailscaleUrl,
  useApp,
  type ConnectErrorInfo,
  type ConnectErrorKind,
} from '../state/AppContext';
import { useLocalRuntime } from '../state/LocalRuntimeContext';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';

const CONNECT_ERROR_KEY: Record<ConnectErrorKind, TranslationKey> = {
  network: 'connect.error.network',
  timeout: 'connect.error.timeout',
  auth: 'connect.error.auth',
  server: 'connect.error.server',
  client: 'connect.error.client',
};

interface TapTargetProps {
  onPress: () => void;
  disabled?: boolean;
  style?: unknown;
  children: React.ReactNode;
}

/** 轻量可点击容器：避免在服务端渲染（SSR/测试）里触发 Pressable 的浏览器快照依赖。 */
function TapTarget({ onPress, disabled, style, children }: TapTargetProps) {
  return (
    <View
      accessible
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled) }}
      style={style as never}
      onStartShouldSetResponder={() => !disabled}
      onResponderRelease={() => {
        if (!disabled) {
          onPress();
        }
      }}
    >
      {children}
    </View>
  );
}

/**
 * Tailscale 直连入口：不再配对、不扫码、不建立 E2EE。
 * 电脑插件「Tailscale 线路」填一次 auth key，手机加入同一 tailnet 后，
 * 在这里填宿主的内置 Tailscale 地址（面板会显示，形如 http://100.x.x.x:48945）。
 */
export function ConnectScreen() {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const app = useApp();
  const { connect, error: appError, clearError } = app;
  const active = app.active ?? null;
  const setBackupBaseUrls = app.setBackupBaseUrls;
  const refreshConnection = app.refreshConnection;
  const local = useLocalRuntime();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const insets = useSafeAreaInsets();
  const [raw, setRaw] = useState('');
  const [backups, setBackups] = useState<string[]>(
    () => active?.backupBaseUrls ?? [],
  );
  const [backupInput, setBackupInput] = useState('');
  const [backupError, setBackupError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [connectError, setConnectError] = useState<ConnectErrorInfo | null>(
    null,
  );
  const [localError, setLocalError] = useState<string | null>(null);

  const localBusy =
    local.phase === 'checking' ||
    local.phase === 'preparing' ||
    local.phase === 'starting';
  const localProgressKey =
    local.phase === 'checking'
      ? 'local.phase.checking'
      : local.phase === 'starting'
        ? 'local.phase.starting'
        : 'local.phase.preparing';

  const launchLocal = async () => {
    if (localBusy) {
      return;
    }
    setLocalError(null);
    const outcome = await local.start();
    if (outcome.ok) {
      const state = navigation.getState();
      if (state.routeNames?.includes('LocalWeb')) {
        navigation.navigate('LocalWeb');
      }
      return;
    }
    if (outcome.error) {
      setLocalError(outcome.error);
    }
  };

  const persistBackups = (next: string[]) => {
    setBackups(next);
    if (active && typeof setBackupBaseUrls === 'function') {
      setBackupBaseUrls(next);
    }
  };

  const addBackup = () => {
    const normalized =
      typeof normalizeTailscaleUrl === 'function'
        ? normalizeTailscaleUrl(backupInput)
        : backupInput.trim();
    if (!normalized) {
      setBackupError(t('connect.backup.invalid'));
      return;
    }
    const primary =
      typeof normalizeTailscaleUrl === 'function'
        ? normalizeTailscaleUrl(raw)
        : raw.trim();
    if (primary && normalized === primary) {
      setBackupError(t('connect.backup.sameAsPrimary'));
      return;
    }
    if (backups.includes(normalized)) {
      setBackupError(t('connect.backup.duplicate'));
      return;
    }
    persistBackups([...backups, normalized]);
    setBackupInput('');
    setBackupError(null);
  };

  const removeBackup = (url: string) => {
    persistBackups(backups.filter(item => item !== url));
    setBackupError(null);
  };

  const refresh = async () => {
    if (refreshing || typeof refreshConnection !== 'function') {
      return;
    }
    setRefreshing(true);
    setBackupError(null);
    try {
      const next = await refreshConnection();
      if (next) {
        setBackups(next.backupBaseUrls);
      }
    } catch (err) {
      setConnectError(
        typeof classifyConnectError === 'function'
          ? classifyConnectError(err)
          : {
              kind: 'network',
              retryable: true,
              message: err instanceof Error ? err.message : String(err),
            },
      );
    } finally {
      setRefreshing(false);
    }
  };

  const submit = async () => {
    if (busy) {
      return;
    }
    if (!raw.trim()) {
      setValidationError(t('screens.connectscreen.1'));
      return;
    }
    setBusy(true);
    setValidationError(null);
    setConnectError(null);
    try {
      await connect(raw, backups);
      const state = navigation.getState();
      if (state.routeNames?.includes('Sessions')) {
        navigation.reset({ index: 0, routes: [{ name: 'Sessions' }] });
      }
    } catch (err) {
      setConnectError(
        typeof classifyConnectError === 'function'
          ? classifyConnectError(err)
          : {
              kind: 'network',
              retryable: true,
              message: err instanceof Error ? err.message : String(err),
            },
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={styles.flex} behavior="padding">
      <ScrollView
        style={styles.flex}
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + 48, paddingBottom: insets.bottom + 32 },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.logo}>
          <Text style={styles.logoText}>AI</Text>
        </View>
        <Text style={styles.title}>AI-HUB</Text>
        <Text style={styles.subtitle}>{t('screens.connectscreen.2')}</Text>

        <View style={styles.localCard}>
          <Text style={styles.localTitle}>{t('local.entry.title')}</Text>
          <Text style={styles.localHint}>{t('local.entry.hint')}</Text>
          {localBusy ? (
            <Text style={styles.localProgress}>{t(localProgressKey)}</Text>
          ) : null}
          {local.phase === 'running' ? (
            <Text style={styles.localProgress}>
              {t('local.entry.running')}
            </Text>
          ) : null}
          {local.version ? (
            <Text style={styles.localVersion}>{local.version}</Text>
          ) : null}
          {localError || local.error ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{localError || local.error}</Text>
              <TapTarget
                onPress={() => void launchLocal()}
                disabled={localBusy}
              >
                <Text style={styles.retry}>{t('local.entry.retry')}</Text>
              </TapTarget>
            </View>
          ) : null}
          <PrimaryButton
            label={
              localBusy
                ? t('local.entry.starting')
                : t('local.entry.start')
            }
            onPress={() => void launchLocal()}
            busy={localBusy}
            disabled={localBusy}
            style={styles.button}
          />
        </View>

        <View style={styles.card}>
          <Text style={styles.label}>{t('screens.connectscreen.3')}</Text>
          <TextInput
            style={styles.input}
            value={raw}
            onChangeText={text => {
              setRaw(text);
              if (validationError) {
                setValidationError(null);
              }
              if (connectError) {
                setConnectError(null);
              }
            }}
            placeholder="http://100.x.x.x:48945"
            placeholderTextColor={colors.faint}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            editable={!busy}
          />
          <Text style={styles.hint}>{t('screens.connectscreen.4')} </Text>

          <View style={styles.backupSection}>
            <Text style={styles.label}>{t('connect.backup.title')}</Text>
            <Text style={styles.hint}>{t('connect.backup.hint')}</Text>
            {backups.length === 0 ? (
              <Text style={styles.backupEmpty}>{t('connect.backup.empty')}</Text>
            ) : (
              backups.map(url => (
                <View key={url} style={styles.backupRow}>
                  <Text style={styles.backupUrl} numberOfLines={1}>
                    {url}
                  </Text>
                  <TapTarget
                    onPress={() => removeBackup(url)}
                    disabled={busy}
                  >
                    <Text style={styles.backupRemove}>
                      {t('connect.backup.remove')}
                    </Text>
                  </TapTarget>
                </View>
              ))
            )}
            <View style={styles.backupAddRow}>
              <TextInput
                style={styles.backupInput}
                value={backupInput}
                onChangeText={text => {
                  setBackupInput(text);
                  if (backupError) {
                    setBackupError(null);
                  }
                }}
                placeholder={t('connect.backup.placeholder')}
                placeholderTextColor={colors.faint}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                editable={!busy}
              />
              <TapTarget
                style={[
                  styles.backupAddButton,
                  busy || !backupInput.trim() ? styles.backupAddButtonOff : null,
                ]}
                onPress={addBackup}
                disabled={busy || !backupInput.trim()}
              >
                <Text style={styles.backupAddText}>
                  {t('connect.backup.add')}
                </Text>
              </TapTarget>
            </View>
            {backupError ? (
              <Text style={styles.backupError}>{backupError}</Text>
            ) : null}
            {active && typeof refreshConnection === 'function' ? (
              <TapTarget
                onPress={() => void refresh()}
                disabled={refreshing || busy}
              >
                <Text style={styles.retry}>
                  {refreshing
                    ? t('connect.candidates.refreshing')
                    : t('connect.candidates.refresh')}
                </Text>
              </TapTarget>
            ) : null}
          </View>

          {validationError || connectError || appError ? (
            <View style={styles.errorBox}>
              {validationError ? (
                <Text style={styles.errorText}>{validationError}</Text>
              ) : null}
              {connectError ? (
                <>
                  <Text style={styles.errorText}>
                    {t(CONNECT_ERROR_KEY[connectError.kind])}
                  </Text>
                  {connectError.message ? (
                    <Text style={styles.errorDetail}>
                      {connectError.message}
                    </Text>
                  ) : null}
                  <Text style={styles.errorHint}>
                    {connectError.retryable
                      ? t('connect.error.retryable')
                      : t('connect.error.nonRetryable')}
                  </Text>
                  {connectError.retryable ? (
                    <TapTarget
                      onPress={() => void submit()}
                      disabled={busy}
                    >
                      <Text style={styles.retry}>{t('connect.retry')}</Text>
                    </TapTarget>
                  ) : null}
                </>
              ) : null}
              {appError ? (
                <>
                  <Text style={styles.errorText}>{appError}</Text>
                  <TapTarget onPress={() => clearError()}>
                    <Text style={styles.retry}>{t('screens.chatscreen.2')}</Text>
                  </TapTarget>
                </>
              ) : null}
            </View>
          ) : null}

          <PrimaryButton
            label={busy ? t('screens.connectscreen.5') : t('screens.connectscreen.6')}
            onPress={() => void submit()}
            busy={busy}
            disabled={busy || !raw.trim()}
            style={styles.button}
          />
        </View>

        <Text style={styles.footer}>
          {t('screens.connectscreen.7')} </Text>
      </ScrollView>
    </KeyboardAvoidingView>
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
      alignItems: 'stretch',
      paddingHorizontal: 20,
    },
    logo: {
      alignItems: 'center',
      alignSelf: 'center',
      backgroundColor: colors.accentSoft,
      borderColor: colors.accent,
      borderRadius: 20,
      borderWidth: 1,
      height: 64,
      justifyContent: 'center',
      marginBottom: 16,
      width: 64,
    },
    logoText: {
      color: colors.accent,
      fontSize: 24,
      fontWeight: '800',
      letterSpacing: 1,
    },
    title: {
      color: colors.text,
      fontSize: 30,
      fontWeight: '800',
      textAlign: 'center',
      letterSpacing: 1,
    },
    subtitle: {
      color: colors.muted,
      fontSize: 14,
      marginTop: 6,
      marginBottom: 32,
      textAlign: 'center',
    },
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: radius.lg,
      borderWidth: 1,
      padding: 16,
    },
    localCard: {
      backgroundColor: colors.surface,
      borderColor: colors.accent,
      borderRadius: radius.lg,
      borderWidth: 1,
      marginBottom: 16,
      padding: 16,
    },
    localTitle: {
      color: colors.text,
      fontSize: 15,
      fontWeight: '700',
    },
    localHint: {
      color: colors.muted,
      fontSize: 12,
      lineHeight: 18,
      marginTop: 8,
    },
    localProgress: {
      color: colors.accent,
      fontSize: 12,
      marginTop: 10,
    },
    localVersion: {
      color: colors.faint,
      fontSize: 11,
      marginTop: 4,
    },
    label: {
      color: colors.text,
      fontSize: 13,
      fontWeight: '600',
      marginBottom: 8,
    },
    input: {
      backgroundColor: colors.bg,
      borderColor: colors.border,
      borderRadius: radius.md,
      borderWidth: 1,
      color: colors.text,
      fontSize: 14,
      minHeight: 44,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    hint: {
      color: colors.muted,
      fontSize: 12,
      lineHeight: 18,
      marginTop: 10,
    },
    backupSection: {
      borderTopColor: colors.border,
      borderTopWidth: 1,
      marginTop: 16,
      paddingTop: 14,
    },
    backupEmpty: {
      color: colors.faint,
      fontSize: 12,
      marginTop: 8,
    },
    backupRow: {
      alignItems: 'center',
      backgroundColor: colors.bg,
      borderColor: colors.border,
      borderRadius: radius.md,
      borderWidth: 1,
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginTop: 8,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    backupUrl: {
      color: colors.text,
      flex: 1,
      fontSize: 12,
      marginRight: 10,
    },
    backupRemove: {
      color: colors.danger,
      fontSize: 12,
    },
    backupAddRow: {
      alignItems: 'center',
      flexDirection: 'row',
      marginTop: 10,
    },
    backupInput: {
      backgroundColor: colors.bg,
      borderColor: colors.border,
      borderRadius: radius.md,
      borderWidth: 1,
      color: colors.text,
      flex: 1,
      fontSize: 13,
      minHeight: 40,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    backupAddButton: {
      backgroundColor: colors.accentSoft,
      borderColor: colors.accent,
      borderRadius: radius.md,
      borderWidth: 1,
      marginLeft: 8,
      paddingHorizontal: 10,
      paddingVertical: 9,
    },
    backupAddButtonOff: {
      opacity: 0.5,
    },
    backupAddText: {
      color: colors.accent,
      fontSize: 12,
      fontWeight: '600',
    },
    backupError: {
      color: colors.danger,
      fontSize: 12,
      marginTop: 6,
    },
    errorBox: {
      backgroundColor: colors.dangerSoft,
      borderColor: colors.danger,
      borderRadius: radius.md,
      borderWidth: 1,
      marginTop: 12,
      padding: 10,
    },
    errorText: {
      color: colors.danger,
      fontSize: 12,
      lineHeight: 17,
    },
    errorDetail: {
      color: colors.muted,
      fontSize: 11,
      lineHeight: 16,
      marginTop: 4,
    },
    errorHint: {
      color: colors.muted,
      fontSize: 11,
      marginTop: 4,
    },
    retry: {
      color: colors.accent,
      fontSize: 12,
      marginTop: 6,
    },
    button: {
      marginTop: 16,
    },
    footer: {
      color: colors.faint,
      fontSize: 12,
      lineHeight: 18,
      marginTop: 20,
      textAlign: 'center',
    },
  });
};
