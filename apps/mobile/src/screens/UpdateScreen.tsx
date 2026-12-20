import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useI18n, type TranslationKey, type TranslationParams } from '../i18n';
import { systemNative } from '../native/system';
import type {
  ApkDownloadResult,
  ApkVerifyResult,
  InstallerStatus,
} from '../native/types';
import type { RootStackParamList } from '../navigation/types';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import { APP_BUILD_NUMBER, APP_VERSION } from '../version';
import {
  DEFAULT_UPDATE_MANIFEST_URL,
  evaluateUpdateManifest,
  formatBytes,
  loadUpdateManifestUrl,
  otaErrorInfo,
  parseUpdateManifest,
  parseVersionCode,
  progressPercent,
  safeApkFileName,
  saveUpdateManifestUrl,
  validateApkVerify,
  type UpdateManifest,
} from './settings/otaModel';
import { ThemedButton } from './settings/SettingsControls';

type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'no-update'
  | 'available'
  | 'downloading'
  | 'verifying'
  | 'ready'
  | 'installing'
  | 'installer'
  | 'error';

interface MessageState {
  key: TranslationKey;
  params?: TranslationParams;
}

export function UpdateScreen() {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const insets = useSafeAreaInsets();

  const isAndroid = Platform.OS === 'android';
  const nativeAvailable = systemNative.available === true;
  const canInstallNative = isAndroid && nativeAvailable;

  const [manifestUrl, setManifestUrl] = useState(DEFAULT_UPDATE_MANIFEST_URL);
  const [phase, setPhase] = useState<UpdatePhase>('idle');
  const [manifest, setManifest] = useState<UpdateManifest | null>(null);
  const [errorInfo, setErrorInfo] = useState<MessageState | null>(null);
  const [notice, setNotice] = useState<MessageState | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ bytes?: number; total?: number }>(
    {},
  );
  const [taskId, setTaskId] = useState<string | null>(null);
  const [downloaded, setDownloaded] = useState<ApkDownloadResult | null>(null);
  const [verified, setVerified] = useState<ApkVerifyResult | null>(null);
  const [installer, setInstaller] = useState<InstallerStatus | null>(null);

  const mountedRef = useRef(true);
  const activeTaskRef = useRef<string | null>(null);
  const downloadTokenRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    void loadUpdateManifestUrl().then(url => {
      if (mountedRef.current) {
        setManifestUrl(url);
      }
    });
    return () => {
      mountedRef.current = false;
      downloadTokenRef.current += 1;
    };
  }, []);

  useEffect(() => {
    const unsubscribe = systemNative.ota.onProgress(event => {
      if (!mountedRef.current) {
        return;
      }
      if (event.phase !== 'start' && event.phase !== 'progress') {
        return;
      }
      const current = activeTaskRef.current;
      if (current && event.taskId !== current) {
        return;
      }
      if (!current) {
        activeTaskRef.current = event.taskId;
        setTaskId(event.taskId);
      }
      setProgress(prev => ({
        bytes: event.bytes ?? prev.bytes,
        total: event.total ?? prev.total,
      }));
    });
    return unsubscribe;
  }, []);

  const resetDownloadState = useCallback(() => {
    activeTaskRef.current = null;
    setTaskId(null);
    setProgress({});
    setDownloaded(null);
    setVerified(null);
    setInstaller(null);
  }, []);

  const checkUpdate = useCallback(async () => {
    if (busy) {
      return;
    }
    const url = manifestUrl.trim();
    if (!/^https?:\/\/\S+$/i.test(url)) {
      setPhase('error');
      setManifest(null);
      setErrorInfo({ key: 'ota.error.invalidUrl' });
      setNotice(null);
      return;
    }
    setBusy(true);
    setPhase('checking');
    setErrorInfo(null);
    setNotice(null);
    setManifest(null);
    resetDownloadState();
    try {
      await saveUpdateManifestUrl(url).catch(() => undefined);
    } catch {
      // 地址保存失败不影响本次检查。
    }
    const controller =
      typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => controller?.abort(), 15000);
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller?.signal,
      });
      if (!mountedRef.current) {
        return;
      }
      if (!response.ok) {
        setPhase('error');
        setErrorInfo({
          key: 'ota.error.httpStatus',
          params: { status: response.status },
        });
        return;
      }
      let json: unknown;
      try {
        json = await response.json();
      } catch {
        if (mountedRef.current) {
          setPhase('error');
          setErrorInfo({ key: 'ota.error.invalidManifest' });
        }
        return;
      }
      const parsed = parseUpdateManifest(json);
      if (!parsed.ok) {
        if (mountedRef.current) {
          setPhase('error');
          setErrorInfo({ key: parsed.key });
        }
        return;
      }
      const evaluation = evaluateUpdateManifest(
        parsed.manifest,
        parseVersionCode(APP_BUILD_NUMBER),
      );
      if (!mountedRef.current) {
        return;
      }
      if (evaluation.kind === 'up-to-date') {
        setManifest(parsed.manifest);
        setPhase('no-update');
        setNotice({
          key: 'ota.upToDate',
          params: { versionName: APP_VERSION },
        });
        return;
      }
      if (evaluation.kind === 'incompatible') {
        setPhase('error');
        setErrorInfo({
          key: 'ota.error.incompatible',
          params: { minVersionCode: evaluation.minVersionCode },
        });
        return;
      }
      setManifest(parsed.manifest);
      setPhase('available');
      if (!isAndroid) {
        setNotice({ key: 'ota.iosNotice' });
      } else if (!nativeAvailable) {
        setNotice({ key: 'ota.nativeUnavailable' });
      }
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }
      setPhase('error');
      if (err instanceof Error && err.name === 'AbortError') {
        setErrorInfo({ key: 'ota.error.timeout' });
      } else {
        const info = otaErrorInfo(err);
        setErrorInfo({ key: info.key });
      }
    } finally {
      clearTimeout(timer);
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  }, [busy, isAndroid, manifestUrl, nativeAvailable, resetDownloadState]);

  const startDownload = useCallback(async () => {
    if (!manifest || busy) {
      return;
    }
    if (!canInstallNative) {
      setNotice({ key: isAndroid ? 'ota.nativeUnavailable' : 'ota.iosNotice' });
      return;
    }
    setBusy(true);
    setPhase('downloading');
    setErrorInfo(null);
    setNotice(null);
    resetDownloadState();
    setProgress({ bytes: 0, total: manifest.size });
    const token = downloadTokenRef.current + 1;
    downloadTokenRef.current = token;
    try {
      const result = await systemNative.ota.downloadApk({
        url: manifest.apkUrl,
        fileName: safeApkFileName(manifest.versionName),
        expectedSha256: manifest.sha256,
      });
      if (!mountedRef.current || downloadTokenRef.current !== token) {
        return;
      }
      setDownloaded(result);
      setTaskId(result.taskId || null);
      activeTaskRef.current = null;
      setPhase('verifying');
      let verifyResult: ApkVerifyResult;
      try {
        verifyResult = await systemNative.ota.verifyApk({
          path: result.path,
          expectedSha256: manifest.sha256,
          ...(manifest.certSha256
            ? { expectedCertSha256: manifest.certSha256 }
            : {}),
        });
      } catch (err) {
        if (!mountedRef.current || downloadTokenRef.current !== token) {
          return;
        }
        const info = otaErrorInfo(err);
        setPhase('error');
        setErrorInfo({ key: info.key });
        return;
      }
      if (!mountedRef.current || downloadTokenRef.current !== token) {
        return;
      }
      setVerified(verifyResult);
      const validation = validateApkVerify(verifyResult, manifest);
      if (!validation.ok) {
        setPhase('error');
        setErrorInfo({ key: validation.key });
        return;
      }
      setPhase('ready');
      setNotice({ key: 'ota.ready' });
    } catch (err) {
      if (!mountedRef.current || downloadTokenRef.current !== token) {
        return;
      }
      const info = otaErrorInfo(err);
      if (info.cancelled) {
        setPhase('available');
        setNotice({ key: 'ota.download.cancelled' });
      } else {
        setPhase('error');
        setErrorInfo({ key: info.key });
      }
    } finally {
      if (mountedRef.current) {
        activeTaskRef.current = null;
        setTaskId(null);
        setBusy(false);
      }
    }
  }, [busy, canInstallNative, isAndroid, manifest, resetDownloadState]);

  const cancelDownload = useCallback(async () => {
    const id = activeTaskRef.current || taskId;
    downloadTokenRef.current += 1;
    activeTaskRef.current = null;
    setTaskId(null);
    setBusy(false);
    setPhase('available');
    setNotice({ key: 'ota.download.cancelled' });
    setProgress({});
    if (id) {
      try {
        await systemNative.ota.cancelDownload(id);
      } catch {
        // 取消失败时保持已取消的 UI 状态，原生下载最终会被后续检查覆盖。
      }
    }
  }, [taskId]);

  const installUpdate = useCallback(async () => {
    if (!manifest || !downloaded || !verified || busy) {
      return;
    }
    if (!isAndroid) {
      setNotice({ key: 'ota.iosNotice' });
      return;
    }
    if (!nativeAvailable) {
      setPhase('error');
      setErrorInfo({ key: 'ota.error.unsupported' });
      return;
    }
    setBusy(true);
    setErrorInfo(null);
    setNotice(null);
    try {
      const status = await systemNative.ota.getInstallerStatus();
      if (!mountedRef.current) {
        return;
      }
      setInstaller(status);
      if (!status.unknownSourcesAllowed || !status.canInstall) {
        setNotice({ key: 'ota.install.unknownSources' });
        return;
      }
      setPhase('installing');
      const result = await systemNative.ota.installApk({
        path: downloaded.path,
        expectedSha256: manifest.sha256,
        ...(manifest.certSha256
          ? { expectedCertSha256: manifest.certSha256 }
          : {}),
      });
      if (!mountedRef.current) {
        return;
      }
      if (result.started) {
        setPhase('installer');
        setNotice({ key: 'ota.installerOpened' });
      } else {
        setPhase('ready');
        setErrorInfo({ key: 'ota.error.installNotStarted' });
      }
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }
      const info = otaErrorInfo(err);
      if (info.key === 'ota.error.unknownSources') {
        setPhase('ready');
        setNotice({ key: 'ota.install.unknownSources' });
      } else {
        setPhase('error');
        setErrorInfo({ key: info.key });
      }
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  }, [busy, downloaded, isAndroid, manifest, nativeAvailable, verified]);

  const openUnknownSources = useCallback(async () => {
    try {
      await systemNative.ota.openUnknownSourcesSettings();
      if (mountedRef.current) {
        setNotice({ key: 'ota.install.openSettingsDone' });
      }
    } catch (err) {
      if (mountedRef.current) {
        const info = otaErrorInfo(err);
        setErrorInfo({ key: info.key });
      }
    }
  }, []);

  const checking = phase === 'checking';
  const downloading = phase === 'downloading';
  const verifying = phase === 'verifying';
  const installing = phase === 'installing';
  const percent = progressPercent(
    progress.bytes,
    progress.total ?? manifest?.size,
  );
  const needsUnknownSources =
    installer !== null &&
    (!installer.unknownSourcesAllowed || !installer.canInstall);

  const renderPhase = () => {
    if (phase === 'idle') {
      return (
        <Text style={styles.hint} testID="update-phase">
          {t('ota.idle')}
        </Text>
      );
    }
    if (phase === 'checking') {
      return (
        <View style={styles.loadingRow} testID="update-phase">
          <ActivityIndicator color={colors.accent} size="small" />
          <Text style={styles.hint}>{t('ota.checking')}</Text>
        </View>
      );
    }
    if (phase === 'no-update') {
      return (
        <Text style={styles.success} testID="update-phase">
          {t('ota.noUpdate')}
        </Text>
      );
    }
    if (phase === 'available') {
      return (
        <Text style={styles.hint} testID="update-phase">
          {t('ota.available')}
        </Text>
      );
    }
    if (phase === 'downloading') {
      return (
        <View testID="update-phase">
          <Text style={styles.hint}>
            {percent !== null
              ? t('ota.download.progress', {
                  percent,
                  bytes: formatBytes(progress.bytes),
                  total: formatBytes(progress.total ?? manifest?.size),
                })
              : t('ota.download.progressUnknown')}
          </Text>
          <View style={styles.progressTrack}>
            <View
              style={[
                styles.progressFill,
                { width: `${percent ?? 0}%` },
              ]}
            />
          </View>
        </View>
      );
    }
    if (phase === 'verifying') {
      return (
        <View style={styles.loadingRow} testID="update-phase">
          <ActivityIndicator color={colors.accent} size="small" />
          <Text style={styles.hint}>{t('ota.verifying')}</Text>
        </View>
      );
    }
    if (phase === 'ready') {
      return (
        <Text style={styles.success} testID="update-phase">
          {t('ota.ready')}
        </Text>
      );
    }
    if (phase === 'installing') {
      return (
        <View style={styles.loadingRow} testID="update-phase">
          <ActivityIndicator color={colors.accent} size="small" />
          <Text style={styles.hint}>{t('ota.installing')}</Text>
        </View>
      );
    }
    if (phase === 'installer') {
      return (
        <Text style={styles.success} testID="update-phase">
          {t('ota.installerOpened')}
        </Text>
      );
    }
    return (
      <Text style={styles.error} testID="update-phase">
        {errorInfo ? t(errorInfo.key, errorInfo.params) : t('ota.error.failed')}
      </Text>
    );
  };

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
          <Text style={styles.title}>{t('ota.title')}</Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t('ota.current.title')}</Text>
          <Text style={styles.infoLine}>
            {t('ota.current.version', {
              version: APP_VERSION,
              build: APP_BUILD_NUMBER,
            })}
          </Text>
          {!isAndroid ? (
            <Text style={styles.warn} testID="update-ios-notice">
              {t('ota.iosNotice')}
            </Text>
          ) : null}
          {isAndroid && !nativeAvailable ? (
            <Text style={styles.warn} testID="update-native-notice">
              {t('ota.nativeUnavailable')}
            </Text>
          ) : null}
        </View>

        <View style={styles.card} testID="update-check-card">
          <Text style={styles.cardTitle}>{t('ota.manifest.title')}</Text>
          <Text style={styles.hint}>{t('ota.manifest.hint')}</Text>
          <TextInput
            style={styles.input}
            value={manifestUrl}
            onChangeText={value => {
              setManifestUrl(value);
              if (errorInfo) {
                setErrorInfo(null);
              }
            }}
            placeholder={DEFAULT_UPDATE_MANIFEST_URL}
            placeholderTextColor={colors.faint}
            autoCapitalize="none"
            autoCorrect={false}
            editable={!busy && !downloading && !verifying && !installing}
            accessibilityLabel={t('ota.manifest.urlLabel')}
            testID="update-manifest-url"
          />
          <ThemedButton
            label={t('ota.check')}
            onPress={() => {
              void checkUpdate();
            }}
            busy={checking}
            disabled={busy || downloading || verifying || installing}
            style={styles.actionButton}
          />
        </View>

        <View style={styles.card} testID="update-status-card">
          <Text style={styles.cardTitle}>{t('ota.status.title')}</Text>
          {renderPhase()}
          {errorInfo && phase !== 'error' ? (
            <Text style={styles.error} testID="update-error">
              {t(errorInfo.key, errorInfo.params)}
            </Text>
          ) : null}
          {notice ? (
            <Text style={styles.notice} testID="update-notice">
              {t(notice.key, notice.params)}
            </Text>
          ) : null}

          {manifest &&
          (phase === 'available' ||
            phase === 'downloading' ||
            phase === 'verifying' ||
            phase === 'ready' ||
            phase === 'installing' ||
            phase === 'installer' ||
            phase === 'error') ? (
            <View style={styles.manifestBox} testID="update-manifest-info">
              <Text style={styles.manifestTitle}>
                {t('ota.manifest.version', {
                  version: manifest.versionName,
                  code: manifest.versionCode,
                })}
              </Text>
              {typeof manifest.size === 'number' ? (
                <Text style={styles.meta}>
                  {t('ota.manifest.size', {
                    size: formatBytes(manifest.size),
                  })}
                </Text>
              ) : null}
              {manifest.channel ? (
                <Text style={styles.meta}>
                  {t('ota.manifest.channel', { channel: manifest.channel })}
                </Text>
              ) : null}
              <Text style={styles.meta} selectable>
                {t('ota.manifest.sha256', { sha256: manifest.sha256 })}
              </Text>
              {downloaded ? (
                <Text style={styles.meta} selectable>
                  {t('ota.manifest.downloaded', {
                    path: downloaded.path,
                    size: formatBytes(downloaded.size),
                  })}
                </Text>
              ) : null}
              {verified ? (
                <Text style={styles.meta} selectable>
                  {t('ota.manifest.verified', {
                    signer:
                      verified.signerSha256.join(', ') ||
                      t('ota.manifest.noSigner'),
                  })}
                </Text>
              ) : null}
            </View>
          ) : null}

          <View style={styles.actions}>
            {phase === 'available' && canInstallNative ? (
              <ThemedButton
                label={t('ota.download.action')}
                onPress={() => {
                  void startDownload();
                }}
                disabled={busy}
                style={styles.actionButton}
              />
            ) : null}
            {downloading ? (
              <ThemedButton
                label={t('ota.download.cancel')}
                tone="danger"
                onPress={() => {
                  void cancelDownload();
                }}
                disabled={!taskId}
                style={styles.actionButton}
              />
            ) : null}
            {phase === 'ready' &&
            manifest &&
            downloaded &&
            verified &&
            canInstallNative ? (
              <ThemedButton
                label={t('ota.install.action')}
                onPress={() => {
                  void installUpdate();
                }}
                busy={installing}
                disabled={busy}
                style={styles.actionButton}
              />
            ) : null}
            {needsUnknownSources && phase === 'ready' ? (
              <ThemedButton
                label={t('ota.install.openSettings')}
                tone="ghost"
                onPress={() => {
                  void openUnknownSources();
                }}
                style={styles.actionButton}
              />
            ) : null}
          </View>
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
    infoLine: {
      color: colors.text,
      fontSize: 12,
      lineHeight: 18,
      marginTop: 6,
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
    actionButton: {
      marginTop: 10,
      minHeight: 42,
      paddingHorizontal: 14,
    },
    actions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    loadingRow: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 8,
      paddingVertical: 6,
    },
    success: {
      color: colors.success,
      fontSize: 12,
      fontWeight: '600',
      lineHeight: 18,
      marginTop: 4,
    },
    warn: {
      color: colors.warning,
      fontSize: 11,
      lineHeight: 16,
      marginTop: 6,
    },
    error: {
      color: colors.danger,
      fontSize: 12,
      lineHeight: 17,
      marginTop: 6,
    },
    notice: {
      color: colors.text,
      backgroundColor: colors.accentSoft,
      borderRadius: radius.sm,
      fontSize: 12,
      lineHeight: 17,
      marginTop: 8,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    progressTrack: {
      backgroundColor: colors.surfaceAlt,
      borderRadius: radius.pill,
      height: 6,
      marginTop: 4,
      overflow: 'hidden',
    },
    progressFill: {
      backgroundColor: colors.accent,
      height: 6,
    },
    manifestBox: {
      borderTopColor: colors.border,
      borderTopWidth: StyleSheet.hairlineWidth,
      gap: 3,
      marginTop: 10,
      paddingTop: 10,
    },
    manifestTitle: {
      color: colors.text,
      fontSize: 13,
      fontWeight: '700',
    },
    meta: {
      color: colors.muted,
      fontSize: 11,
      lineHeight: 16,
    },
  });
};
