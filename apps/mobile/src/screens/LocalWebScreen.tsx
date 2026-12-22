import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import type {
  ShouldStartLoadRequest,
  WebViewErrorEvent,
  WebViewHttpErrorEvent,
  WebViewNavigation,
} from 'react-native-webview/lib/WebViewTypes';

import { useI18n } from '../i18n';
import type { RootStackParamList } from '../navigation/types';
import {
  displayLocalEngineUrl,
  isLocalEngineUrl,
  sanitizeRuntimeText,
  useLocalRuntime,
} from '../state/LocalRuntimeContext';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';

// Same workaround as BrowserScreen: react-native-webview 14's default generic
// intersects with WebViewProps into never; give it an empty extension object.
type LocalWebViewExtra = { __localWebViewExtra?: never };
type LocalWebView = WebView<LocalWebViewExtra>;

/**
 * Compatibility shims for the WebView shipped with older AOSP images (Chrome
 * 113 on the API 34 emulator). The DSH web client uses these newer platform
 * APIs; without them the shell loads but its connection code throws.
 *
 * Keep this self-contained and synchronous: it runs before the page scripts.
 */
export const LOCAL_WEB_COMPAT_POLYFILL = `(function () {
  if (typeof Promise !== 'undefined' && typeof Promise.withResolvers !== 'function') {
    Promise.withResolvers = function () {
      var resolve;
      var reject;
      var promise = new Promise(function (res, rej) {
        resolve = res;
        reject = rej;
      });
      return { promise: promise, resolve: resolve, reject: reject };
    };
  }
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any !== 'function') {
    AbortSignal.any = function (signals) {
      var controller = new AbortController();
      if (!signals || signals.length === 0) {
        return controller.signal;
      }
      var onAbort = function (event) {
        var source = event && event.target;
        controller.abort(source && 'reason' in source ? source.reason : undefined);
      };
      for (var i = 0; i < signals.length; i += 1) {
        var signal = signals[i];
        if (!signal) continue;
        if (signal.aborted) {
          controller.abort(signal.reason);
          return controller.signal;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }
      return controller.signal;
    };
  }
  if (typeof URL !== 'undefined' && typeof URL.canParse !== 'function') {
    URL.canParse = function (value, base) {
      try {
        new URL(value, base);
        return true;
      } catch (_error) {
        return false;
      }
    };
  }
})();`;

export type LocalWebNavigationDecision = 'allow' | 'external' | 'blocked';

/**
 * Only the local engine origin (loopback) may load inside the WebView.
 * Other http(s) links go to the system browser; every other scheme is blocked.
 */
export function classifyLocalWebNavigation(
  rawUrl: string,
): LocalWebNavigationDecision {
  if (!rawUrl) {
    return 'allow';
  }
  if (/^about:/i.test(rawUrl)) {
    return 'allow';
  }
  if (isLocalEngineUrl(rawUrl)) {
    return 'allow';
  }
  if (/^https?:\/\//i.test(rawUrl)) {
    return 'external';
  }
  return 'blocked';
}

export function LocalWebScreen() {
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets();
  const { phase, url, error, logs, start, stop } = useLocalRuntime();

  const webViewRef = useRef<LocalWebView | null>(null);
  const exitingRef = useRef(false);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  const [canGoBack, setCanGoBack] = useState(false);
  const [loading, setLoading] = useState(false);
  const [webError, setWebError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showLogs, setShowLogs] = useState(false);

  const launch = useCallback(async () => {
    if (busy) {
      return;
    }
    setBusy(true);
    setWebError(null);
    setBanner(null);
    try {
      await start();
    } finally {
      setBusy(false);
    }
  }, [busy, start]);

  const restart = useCallback(async () => {
    if (busy) {
      return;
    }
    setBusy(true);
    setWebError(null);
    setBanner(null);
    setCanGoBack(false);
    try {
      await stop();
      await start();
    } finally {
      setBusy(false);
    }
  }, [busy, start, stop]);

  const exit = useCallback(async () => {
    if (exitingRef.current) {
      return;
    }
    exitingRef.current = true;
    try {
      const current = phaseRef.current;
      if (
        current === 'running' ||
        current === 'starting' ||
        current === 'preparing'
      ) {
        await stop();
      }
    } finally {
      navigation.goBack();
    }
  }, [navigation, stop]);

  const handleBack = useCallback(() => {
    if (canGoBack && webViewRef.current) {
      webViewRef.current.goBack();
      return;
    }
    void exit();
  }, [canGoBack, exit]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        handleBack();
        return true;
      },
    );
    return () => subscription.remove();
  }, [handleBack]);

  useEffect(() => {
    return () => {
      const current = phaseRef.current;
      if (current === 'running' || current === 'starting') {
        void stop();
      }
    };
  }, [stop]);

  const handleShouldStart = useCallback(
    (request: ShouldStartLoadRequest) => {
      const decision = classifyLocalWebNavigation(request.url);
      if (decision === 'allow') {
        return true;
      }
      if (decision === 'external') {
        void Linking.openURL(request.url).catch(err => {
          const detail = sanitizeRuntimeText(
            err instanceof Error ? err.message : String(err),
          );
          setBanner(
            t('local.web.externalFailed', {
              error: detail || t('local.error.unknown'),
            }),
          );
        });
        return false;
      }
      setBanner(t('local.web.blocked'));
      return false;
    },
    [t],
  );

  const handleNavigationStateChange = useCallback(
    (next: WebViewNavigation) => {
      setCanGoBack(Boolean(next.canGoBack));
    },
    [],
  );

  const handleWebError = useCallback(
    (event: WebViewErrorEvent) => {
      setLoading(false);
      const detail = sanitizeRuntimeText(event.nativeEvent.description);
      setWebError(detail || t('local.web.errorHint'));
    },
    [t],
  );

  const handleHttpError = useCallback(
    (event: WebViewHttpErrorEvent) => {
      const status = event.nativeEvent.statusCode;
      if (status >= 400) {
        setWebError(t('local.web.httpError', { status }));
      }
    },
    [t],
  );

  const reload = useCallback(() => {
    setWebError(null);
    setBanner(null);
    setLoading(true);
    webViewRef.current?.reload();
  }, []);

  const busyPhase =
    phase === 'checking' || phase === 'preparing' || phase === 'starting';
  const showWeb = phase === 'running' && Boolean(url) && isLocalEngineUrl(url);
  const displayUrl = displayLocalEngineUrl(url);
  const recentLogs = logs.slice(-30);

  const logsPanel = showLogs ? (
    <View style={styles.logsBox}>
      {recentLogs.length === 0 ? (
        <Text style={styles.logsEmpty}>{t('local.web.logsEmpty')}</Text>
      ) : (
        <ScrollView
          style={styles.logsScroll}
          nestedScrollEnabled
          contentContainerStyle={styles.logsContent}
        >
          {recentLogs.map((line, index) => (
            <Text key={`${index}-${line}`} style={styles.logLine}>
              {line}
            </Text>
          ))}
        </ScrollView>
      )}
    </View>
  ) : null;

  return (
    <View style={[styles.flex, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          onPress={handleBack}
          style={styles.headerButton}
        >
          <Text style={styles.headerBack}>‹ {t('common.back')}</Text>
        </Pressable>
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {t('local.web.title')}
          </Text>
          {displayUrl ? (
            <Text style={styles.headerSubtitle} numberOfLines={1}>
              {displayUrl}
            </Text>
          ) : null}
        </View>
        {showWeb ? (
          <View style={styles.headerActions}>
            <Pressable
              accessibilityRole="button"
              onPress={() => void restart()}
              disabled={busy}
              style={styles.headerAction}
            >
              <Text style={styles.headerActionText}>
                {t('local.web.restart')}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => void stop()}
              disabled={busy}
              style={styles.headerAction}
            >
              <Text style={styles.headerActionText}>
                {t('local.web.stop')}
              </Text>
            </Pressable>
          </View>
        ) : null}
      </View>

      {busyPhase ? (
        <View style={styles.centered}>
          <ActivityIndicator color={colors.accent} size="large" />
          <Text style={styles.progressText}>
            {t(
              phase === 'preparing'
                ? 'local.phase.preparing'
                : phase === 'checking'
                  ? 'local.phase.checking'
                  : 'local.phase.starting',
            )}
          </Text>
        </View>
      ) : phase === 'error' || error ? (
        <ScrollView
          style={styles.flex}
          contentContainerStyle={[
            styles.centered,
            { paddingBottom: insets.bottom + 24 },
          ]}
        >
          <Text style={styles.errorTitle}>{t('local.web.errorTitle')}</Text>
          <Text style={styles.errorText}>
            {error || t('local.web.errorHint')}
          </Text>
          <View style={styles.actionRow}>
            <Pressable
              accessibilityRole="button"
              onPress={() => void launch()}
              disabled={busy}
              style={styles.primaryAction}
            >
              <Text style={styles.primaryActionText}>
                {t('local.web.start')}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => void restart()}
              disabled={busy}
              style={styles.secondaryAction}
            >
              <Text style={styles.secondaryActionText}>
                {t('local.web.restart')}
              </Text>
            </Pressable>
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => setShowLogs(value => !value)}
          >
            <Text style={styles.link}>
              {showLogs ? t('local.web.logsHide') : t('local.web.logs')}
            </Text>
          </Pressable>
          {logsPanel}
        </ScrollView>
      ) : !showWeb ? (
        <ScrollView
          style={styles.flex}
          contentContainerStyle={[
            styles.centered,
            { paddingBottom: insets.bottom + 24 },
          ]}
        >
          <Text style={styles.errorTitle}>{t('local.web.stopped')}</Text>
          <Text style={styles.errorText}>{t('local.web.stoppedHint')}</Text>
          <View style={styles.actionRow}>
            <Pressable
              accessibilityRole="button"
              onPress={() => void launch()}
              disabled={busy}
              style={styles.primaryAction}
            >
              <Text style={styles.primaryActionText}>
                {t('local.web.start')}
              </Text>
            </Pressable>
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => setShowLogs(value => !value)}
          >
            <Text style={styles.link}>
              {showLogs ? t('local.web.logsHide') : t('local.web.logs')}
            </Text>
          </Pressable>
          {logsPanel}
        </ScrollView>
      ) : (
        <View style={styles.flex}>
          {banner ? (
            <View style={styles.banner}>
              <Text style={styles.bannerText}>{banner}</Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => setBanner(null)}
              >
                <Text style={styles.link}>{t('common.close')}</Text>
              </Pressable>
            </View>
          ) : null}
          {webError ? (
            <View style={styles.banner}>
              <Text style={styles.bannerText}>{webError}</Text>
              <View style={styles.bannerActions}>
                <Pressable accessibilityRole="button" onPress={reload}>
                  <Text style={styles.link}>{t('local.web.retry')}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void restart()}
                  disabled={busy}
                >
                  <Text style={styles.link}>{t('local.web.restart')}</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
          <View style={styles.flex}>
            {/* The explicit navigation gate below allows only loopback and
                hands external links to the system browser. */}
            <WebView<LocalWebViewExtra>
              ref={webViewRef}
              source={{ uri: url ?? '' }}
              style={styles.webview}
              originWhitelist={['*']}
              javaScriptEnabled
              injectedJavaScriptBeforeContentLoaded={LOCAL_WEB_COMPAT_POLYFILL}
              domStorageEnabled
              allowsInlineMediaPlayback
              mixedContentMode="never"
              onShouldStartLoadWithRequest={handleShouldStart}
              onNavigationStateChange={handleNavigationStateChange}
              onLoadStart={() => {
                setLoading(true);
                setWebError(null);
              }}
              onLoadEnd={() => setLoading(false)}
              onError={handleWebError}
              onHttpError={handleHttpError}
            />
            {loading ? (
              <View pointerEvents="none" style={styles.loadingOverlay}>
                <ActivityIndicator color={colors.accent} size="large" />
                <Text style={styles.progressText}>
                  {t('local.web.loading')}
                </Text>
              </View>
            ) : null}
          </View>
        </View>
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
      backgroundColor: colors.surface,
      borderBottomColor: colors.border,
      borderBottomWidth: 1,
      flexDirection: 'row',
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    headerButton: {
      paddingHorizontal: 4,
      paddingVertical: 4,
    },
    headerBack: {
      color: colors.accent,
      fontSize: 14,
    },
    headerCenter: {
      flex: 1,
      marginHorizontal: 8,
    },
    headerTitle: {
      color: colors.text,
      fontSize: 15,
      fontWeight: '700',
    },
    headerSubtitle: {
      color: colors.faint,
      fontSize: 11,
      marginTop: 2,
    },
    headerActions: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 10,
    },
    headerAction: {
      paddingHorizontal: 4,
      paddingVertical: 4,
    },
    headerActionText: {
      color: colors.accent,
      fontSize: 12,
    },
    centered: {
      alignItems: 'center',
      flexGrow: 1,
      gap: 12,
      justifyContent: 'center',
      paddingHorizontal: 24,
      paddingVertical: 32,
    },
    progressText: {
      color: colors.muted,
      fontSize: 13,
      textAlign: 'center',
    },
    errorTitle: {
      color: colors.text,
      fontSize: 17,
      fontWeight: '700',
      textAlign: 'center',
    },
    errorText: {
      color: colors.muted,
      fontSize: 13,
      lineHeight: 19,
      textAlign: 'center',
    },
    actionRow: {
      flexDirection: 'row',
      gap: 10,
      marginTop: 4,
    },
    primaryAction: {
      backgroundColor: colors.accent,
      borderRadius: radius.md,
      paddingHorizontal: 16,
      paddingVertical: 10,
    },
    primaryActionText: {
      color: colors.white,
      fontSize: 13,
      fontWeight: '600',
    },
    secondaryAction: {
      backgroundColor: colors.accentSoft,
      borderColor: colors.accent,
      borderRadius: radius.md,
      borderWidth: 1,
      paddingHorizontal: 16,
      paddingVertical: 10,
    },
    secondaryActionText: {
      color: colors.accent,
      fontSize: 13,
      fontWeight: '600',
    },
    link: {
      color: colors.accent,
      fontSize: 12,
    },
    banner: {
      alignItems: 'center',
      backgroundColor: colors.dangerSoft,
      borderBottomColor: colors.danger,
      borderBottomWidth: 1,
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    bannerText: {
      color: colors.danger,
      flex: 1,
      fontSize: 12,
      lineHeight: 17,
      marginRight: 10,
    },
    bannerActions: {
      flexDirection: 'row',
      gap: 12,
    },
    webview: {
      backgroundColor: colors.bg,
      flex: 1,
    },
    loadingOverlay: {
      alignItems: 'center',
      backgroundColor: colors.bg,
      bottom: 0,
      gap: 10,
      justifyContent: 'center',
      left: 0,
      position: 'absolute',
      right: 0,
      top: 0,
    },
    logsBox: {
      alignSelf: 'stretch',
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: radius.md,
      borderWidth: 1,
      maxHeight: 220,
      padding: 10,
    },
    logsScroll: {
      flexGrow: 0,
    },
    logsContent: {
      gap: 4,
    },
    logsEmpty: {
      color: colors.faint,
      fontSize: 12,
    },
    logLine: {
      color: colors.muted,
      fontFamily: 'monospace',
      fontSize: 10,
      lineHeight: 14,
    },
  });
};
