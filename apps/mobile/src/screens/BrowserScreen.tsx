import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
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
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import type {
  ShouldStartLoadRequest,
  WebViewErrorEvent,
  WebViewHttpErrorEvent,
  WebViewNavigation,
  WebViewOpenWindowEvent,
} from 'react-native-webview/lib/WebViewTypes';

import {
  PreviewError,
  PreviewSessionController,
  buildLocalUrl,
  classifyBrowserNavigation,
  displayAddressFor,
  isAllowedPreviewHost,
  parsePreviewUrl,
  pathFromUrl,
  type PreviewSessionState,
} from '../core/previewClient';
import { useI18n, type TranslateFn } from '../i18n';
import { browserBridgeSupport, browserNative } from '../native/browser';
import type { RootStackParamList } from '../navigation/types';
import { useApp } from '../state/AppContext';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import { ThemedButton } from './settings/SettingsControls';

// react-native-webview 14.0.1 的声明里 WebView<P = undefined> 默认与 WebViewProps 相交成 never；
// 显式给一个空扩展对象，让 JSX props 恢复为 WebViewProps。
type BrowserWebViewExtra = { __browserWebViewExtra?: never };
type BrowserWebView = WebView<BrowserWebViewExtra>;

export function browserErrorText(
  error: PreviewError,
  t: TranslateFn,
): string {
  switch (error.code) {
    case 'unsupported':
      return t('browser.error.unsupported');
    case 'no-client':
      return t('browser.error.noClient');
    case 'host-web-unavailable':
      return error.reason
        ? t('browser.error.hostWebUnavailableReason', { reason: error.reason })
        : t('browser.error.hostWebUnavailable');
    case 'host-web-failed':
      return t('browser.error.hostWebFailed');
    case 'invalid-preview-url':
      return t('browser.error.invalidUrl');
    case 'host-not-allowed':
      return t('browser.error.hostNotAllowed');
    case 'bridge-start-failed':
      return t('browser.error.bridgeFailed');
    case 'unauthorized':
      return t('browser.error.unauthorized');
    case 'bridge-upgrade-failed':
      return error.status
        ? t('browser.error.bridgeUpgrade', { status: error.status })
        : t('browser.error.bridgeFailed');
    case 'bridge-error':
      return t('browser.error.bridgeFailed');
    case 'token-refresh-exhausted':
      return t('browser.error.tokenRefresh');
    case 'cancelled':
      return t('browser.error.cancelled');
    case 'http-status':
      return t('browser.httpError', { status: error.status ?? 0 });
    case 'webview-error':
      return t('browser.webviewError', { message: error.message });
    case 'external-open-failed':
      return t('browser.error.openExternalFailed');
    case 'subresource':
      return t('browser.error.subresource');
    default:
      return t('browser.error.unknown', { message: error.message });
  }
}

/**
 * T6a 内置浏览器（Android）：WebView + 原生回环桥。
 *
 * - `mode=webapp`：client.hostWeb() 取端口与一次性令牌，经回环桥打开
 *   `http://127.0.0.1:<localPort>/connect?token=...` 完成宿主网页版登录；
 * - 其他本机/私网链接：经回环桥把原始 HTTP/WS 字节转发到宿主 `/api/mobile/v1/preview`；
 * - 页面内导航：同目标绝对地址改写到回环桥，其他本地目标切换预览会话，公网链接交给系统浏览器；
 * - token 过期（WS 升级 401 或宿主网页 401）自动重新 hostWeb() 并重启回环桥；
 * - HTTPS：目标为 https 时由宿主侧发起 TLS（自签按宿主策略），WebView 不忽略 SSL 错误。
 * - iOS：T6b 明确降级——没有本机回环桥时在请求宿主前快速失败，直接显示平台限制说明。
 */
export function BrowserScreen() {
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'Browser'>>();
  const params = route.params ?? {};
  const { client } = useApp();
  const { t } = useI18n();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useThemedStyles(createStyles);

  const tRef = useRef(t);
  tRef.current = t;

  const webViewRef = useRef<BrowserWebView | null>(null);
  const controllerRef = useRef<PreviewSessionController | null>(null);
  const openRef = useRef<() => void>(() => {});
  const pendingAppliedRef = useRef(false);
  const loadFailedRef = useRef(false);

  const [session, setSession] = useState<PreviewSessionState | null>(null);
  const [phase, setPhase] = useState<'starting' | 'ready' | 'error'>(
    'starting',
  );
  const [error, setError] = useState<PreviewError | null>(null);
  const [banner, setBanner] = useState<PreviewError | null>(null);
  const [refreshingToken, setRefreshingToken] = useState(false);
  const [address, setAddress] = useState(params.url ?? '');
  const [title, setTitle] = useState(params.title ?? '');
  const [canGoBack, setCanGoBack] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadUrl, setLoadUrl] = useState<string | null>(null);

  const applySession = useCallback(
    (next: PreviewSessionState) => {
      setSession(next);
      setPhase('ready');
      setError(null);
      setBanner(null);
      setLoadUrl(next.localUrl);
      setAddress(next.displayUrl);
      pendingAppliedRef.current = false;
      loadFailedRef.current = false;
      setTitle(prev => {
        if (params.title) return params.title;
        if (prev) return prev;
        return next.mode === 'webapp'
          ? tRef.current('browser.mode.webapp')
          : tRef.current('browser.mode.preview');
      });
    },
    [params.title],
  );

  useEffect(() => {
    let cancelled = false;
    const controller = new PreviewSessionController({
      client,
      bridge: browserNative,
      onSession: next => {
        if (cancelled) return;
        applySession(next);
      },
      onError: err => {
        if (cancelled) return;
        setError(err);
        setPhase('error');
      },
    });
    controllerRef.current = controller;

    const open = async () => {
      setPhase('starting');
      setError(null);
      setBanner(null);
      setRefreshingToken(false);
      pendingAppliedRef.current = false;
      loadFailedRef.current = false;
      try {
        if (params.mode === 'external' && params.url) {
          try {
            await Linking.openURL(params.url);
          } catch {
            if (!cancelled) setBanner(new PreviewError('external-open-failed'));
          }
          if (!cancelled) navigation.goBack();
          return;
        }
        if (!browserNative.available) {
          // iOS/无原生桥环境：不必先请求宿主（hostWeb/preview），直接给出明确降级提示。
          throw new PreviewError(
            'unsupported',
            browserBridgeSupport.reason ?? browserBridgeSupport.platform,
          );
        }
        let next: PreviewSessionState;
        if (params.mode === 'webapp') {
          next = await controller.openWebapp(pathFromUrl(params.url));
        } else if (params.url) {
          next = await controller.openAuto(params.url);
        } else {
          next = await controller.openWebapp();
        }
        if (cancelled) return;
        applySession(next);
      } catch (err) {
        if (cancelled) return;
        const previewError =
          err instanceof PreviewError
            ? err
            : new PreviewError(
                'unknown',
                err instanceof Error ? err.message : String(err),
              );
        if (previewError.code === 'cancelled') return;
        setError(previewError);
        setPhase('error');
      }
    };
    openRef.current = () => {
      void open();
    };
    void open();

    return () => {
      cancelled = true;
      openRef.current = () => {};
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
      void controller.dispose();
    };
    // 路由参数在进入页面时确定；仅随宿主 client 变化重新建立会话。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, params.mode, params.url]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canGoBack && webViewRef.current) {
        webViewRef.current.goBack();
        return true;
      }
      return false;
    });
    return () => subscription.remove();
  }, [canGoBack]);

  const openUrl = useCallback(
    async (url: string) => {
      const controller = controllerRef.current;
      if (!controller) return;
      if (!browserNative.available) {
        setError(
          new PreviewError(
            'unsupported',
            browserBridgeSupport.reason ?? browserBridgeSupport.platform,
          ),
        );
        setPhase('error');
        return;
      }
      setPhase('starting');
      setError(null);
      setBanner(null);
      pendingAppliedRef.current = false;
      loadFailedRef.current = false;
      try {
        const next = await controller.openAuto(url);
        applySession(next);
      } catch (err) {
        const previewError =
          err instanceof PreviewError
            ? err
            : new PreviewError(
                'unknown',
                err instanceof Error ? err.message : String(err),
              );
        if (previewError.code === 'cancelled') return;
        setError(previewError);
        setPhase('error');
      }
    },
    [applySession],
  );

  const openExternal = useCallback((url: string) => {
    void Linking.openURL(url).catch(() => {
      setBanner(new PreviewError('external-open-failed'));
    });
  }, []);

  const handleTargetUrl = useCallback(
    (url: string): boolean => {
      if (!session) return false;
      const action = classifyBrowserNavigation(url, {
        localPort: session.localPort,
        target: session.target,
      });
      if (action.action === 'allow') return true;
      if (action.action === 'block') return false;
      if (action.action === 'rewrite') {
        setLoadUrl(action.url);
        setAddress(displayAddressFor(action.url, session));
        return false;
      }
      if (action.action === 'open-preview') {
        void openUrl(action.url);
        return false;
      }
      openExternal(action.url);
      return false;
    },
    [openExternal, openUrl, session],
  );

  const handleShouldStart = useCallback(
    (request: ShouldStartLoadRequest): boolean => {
      if (!session) return false;
      if (!request.isTopFrame) {
        // 子帧只放行回环桥自身与内联协议，避免子帧直连手机自己的 localhost。
        const action = classifyBrowserNavigation(request.url, {
          localPort: session.localPort,
          target: session.target,
        });
        return action.action === 'allow';
      }
      return handleTargetUrl(request.url);
    },
    [handleTargetUrl, session],
  );

  const handleOpenWindow = useCallback(
    (event: WebViewOpenWindowEvent) => {
      const url = event.nativeEvent.targetUrl;
      if (url) void handleTargetUrl(url);
    },
    [handleTargetUrl],
  );

  const handleNavigationChange = useCallback(
    (nav: WebViewNavigation) => {
      setCanGoBack(Boolean(nav.canGoBack));
      if (nav.title) setTitle(nav.title);
      if (session) {
        setAddress(displayAddressFor(nav.url, session));
        if (
          session.mode === 'webapp' &&
          session.pendingPath &&
          !pendingAppliedRef.current
        ) {
          const isLocal = nav.url.startsWith(session.localOrigin);
          const isLogin = /\/connect(\?|$)/.test(nav.url);
          if (isLocal && !isLogin) {
            pendingAppliedRef.current = true;
            setLoadUrl(buildLocalUrl(session.localPort, session.pendingPath));
          }
        }
      }
    },
    [session],
  );

  const handleLoadStart = useCallback(() => {
    setLoading(true);
    loadFailedRef.current = false;
    setBanner(null);
  }, []);

  const handleLoadEnd = useCallback(() => {
    setLoading(false);
    // 只有成功加载才重置连续 token 刷新预算；401 错误页不重置，避免死循环。
    if (!loadFailedRef.current) {
      controllerRef.current?.resetRefreshBudget();
    }
  }, []);

  const handleWebViewError = useCallback((event: WebViewErrorEvent) => {
    loadFailedRef.current = true;
    const { code, description } = event.nativeEvent;
    setLoading(false);
    setError(
      new PreviewError('webview-error', description || `code ${code}`),
    );
    setPhase('error');
  }, []);

  const handleHttpError = useCallback(
    (event: WebViewHttpErrorEvent) => {
      loadFailedRef.current = true;
      const status = event.nativeEvent.statusCode;
      const description = event.nativeEvent.description;
      if (status === 401) {
        if (session?.mode === 'webapp') {
          const controller = controllerRef.current;
          setRefreshingToken(true);
          setBanner(null);
          if (controller) {
            void controller
              .refreshHostWeb()
              .catch(err => {
                setBanner(
                  err instanceof PreviewError
                    ? err
                    : new PreviewError('host-web-failed', String(err)),
                );
              })
              .finally(() => setRefreshingToken(false));
          } else {
            setRefreshingToken(false);
          }
          return;
        }
        setError(new PreviewError('unauthorized', description, { status }));
        setPhase('error');
        return;
      }
      setBanner(new PreviewError('http-status', description, { status }));
    },
    [session],
  );

  const handleSubResourceError = useCallback((event: WebViewErrorEvent) => {
    const description = event.nativeEvent.description;
    if (description) {
      loadFailedRef.current = true;
      setBanner(new PreviewError('subresource', description));
    }
  }, []);

  const reload = useCallback(() => {
    if (phase === 'error') {
      openRef.current();
      return;
    }
    setBanner(null);
    webViewRef.current?.reload();
  }, [phase]);

  const goBack = useCallback(() => {
    if (canGoBack && webViewRef.current) {
      webViewRef.current.goBack();
    } else {
      navigation.goBack();
    }
  }, [canGoBack, navigation]);

  const submitAddress = useCallback(() => {
    const raw = address.trim();
    if (!raw) return;
    const normalized = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw)
      ? raw
      : `http://${raw}`;
    const parsed = parsePreviewUrl(normalized);
    if (parsed && isAllowedPreviewHost(parsed.host)) {
      void openUrl(normalized);
      return;
    }
    if (/^https?:\/\//i.test(normalized)) {
      openExternal(normalized);
      return;
    }
    setBanner(new PreviewError('invalid-preview-url'));
  }, [address, openExternal, openUrl]);

  const headerTitle = title || t('browser.title');
  const bannerText = refreshingToken
    ? t('browser.tokenRefreshing')
    : banner
      ? browserErrorText(banner, t)
      : null;

  return (
    <View style={[styles.flex, { paddingTop: insets.top }]}>
      <View style={styles.toolbar}>
        <Pressable
          accessibilityRole="button"
          onPress={goBack}
          style={styles.toolButton}
          testID="browser-back"
        >
          <Text style={styles.toolText}>{t('browser.back')}</Text>
        </Pressable>
        <Text style={styles.title} numberOfLines={1}>
          {headerTitle}
        </Text>
        {loading ? (
          <ActivityIndicator color={colors.accent} size="small" />
        ) : null}
        <Pressable
          accessibilityRole="button"
          onPress={reload}
          style={styles.toolButton}
          testID="browser-refresh"
        >
          <Text style={styles.toolText}>{t('browser.refresh')}</Text>
        </Pressable>
      </View>

      <View style={styles.addressRow}>
        <TextInput
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          onChangeText={setAddress}
          onSubmitEditing={submitAddress}
          placeholder={t('browser.addressPlaceholder')}
          placeholderTextColor={colors.faint}
          returnKeyType="go"
          selectTextOnFocus
          style={styles.addressInput}
          testID="browser-address"
          value={address}
        />
        <Pressable
          accessibilityRole="button"
          onPress={submitAddress}
          style={styles.goButton}
          testID="browser-go"
        >
          <Text style={styles.goText}>{t('browser.go')}</Text>
        </Pressable>
      </View>

      {session ? (
        <View style={styles.metaRow}>
          <View style={styles.badge}>
            <Text style={styles.badgeText}>
              {session.mode === 'webapp'
                ? t('browser.mode.webapp')
                : t('browser.mode.preview')}
            </Text>
          </View>
          {session.https ? (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{t('browser.httpsBadge')}</Text>
            </View>
          ) : null}
        </View>
      ) : null}
      {session?.https ? (
        <Text style={styles.httpsNote}>{t('browser.https.note')}</Text>
      ) : null}

      {bannerText ? (
        <View
          style={refreshingToken ? styles.noticeBox : styles.bannerBox}
          testID="browser-banner"
        >
          <Text
            style={refreshingToken ? styles.noticeText : styles.bannerText}
          >
            {bannerText}
          </Text>
        </View>
      ) : null}

      {phase === 'error' && error ? (
        <ScrollView
          contentContainerStyle={styles.center}
          style={styles.flex}
        >
          <Text style={styles.errorTitle}>{t('browser.error.title')}</Text>
          <Text
            style={styles.errorMessage}
            selectable
            testID="browser-error-message"
          >
            {browserErrorText(error, t)}
          </Text>
          {error.status ? (
            <Text style={styles.errorMeta}>
              {t('browser.httpError', { status: error.status })}
            </Text>
          ) : null}
          <View style={styles.errorActions}>
            <ThemedButton
              label={t('browser.retry')}
              onPress={() => openRef.current()}
            />
            <ThemedButton
              label={t('browser.back')}
              onPress={() => navigation.goBack()}
              tone="ghost"
            />
          </View>
        </ScrollView>
      ) : phase === 'starting' || !session || !loadUrl ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.accent} size="large" />
          <Text style={styles.loadingText}>{t('browser.starting')}</Text>
        </View>
      ) : (
        <WebView<BrowserWebViewExtra>
          ref={webViewRef}
          originWhitelist={['*']}
          source={{ uri: loadUrl }}
          style={styles.webview}
          javaScriptEnabled
          domStorageEnabled
          thirdPartyCookiesEnabled
          allowFileAccess={false}
          setSupportMultipleWindows
          setBuiltInZoomControls={false}
          onShouldStartLoadWithRequest={handleShouldStart}
          onOpenWindow={handleOpenWindow}
          onNavigationStateChange={handleNavigationChange}
          onLoadStart={handleLoadStart}
          onLoadEnd={handleLoadEnd}
          onError={handleWebViewError}
          onHttpError={handleHttpError}
          onLoadSubResourceError={handleSubResourceError}
          testID="browser-webview"
        />
      )}
      <View style={{ height: insets.bottom }} />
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
    toolbar: {
      alignItems: 'center',
      borderBottomColor: colors.border,
      borderBottomWidth: StyleSheet.hairlineWidth,
      flexDirection: 'row',
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    toolButton: {
      backgroundColor: colors.surfaceAlt,
      borderColor: colors.border,
      borderRadius: radius.sm,
      borderWidth: 1,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    toolText: {
      color: colors.text,
      fontSize: 12,
      fontWeight: '600',
    },
    title: {
      color: colors.text,
      flex: 1,
      fontSize: 15,
      fontWeight: '700',
    },
    addressRow: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    addressInput: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: radius.sm,
      borderWidth: 1,
      color: colors.text,
      flex: 1,
      fontSize: 13,
      paddingHorizontal: 10,
      paddingVertical: 7,
    },
    goButton: {
      backgroundColor: colors.accentSoft,
      borderRadius: radius.sm,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    goText: {
      color: colors.accent,
      fontSize: 12,
      fontWeight: '700',
    },
    metaRow: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 6,
      paddingBottom: 6,
      paddingHorizontal: 12,
    },
    badge: {
      backgroundColor: colors.accentSoft,
      borderRadius: radius.pill,
      paddingHorizontal: 8,
      paddingVertical: 2,
    },
    badgeText: {
      color: colors.accent,
      fontSize: 11,
      fontWeight: '700',
    },
    httpsNote: {
      color: colors.muted,
      fontSize: 11,
      lineHeight: 16,
      paddingBottom: 6,
      paddingHorizontal: 12,
    },
    bannerBox: {
      backgroundColor: colors.dangerSoft,
      borderRadius: radius.sm,
      marginBottom: 8,
      marginHorizontal: 12,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    bannerText: {
      color: colors.danger,
      fontSize: 12,
      lineHeight: 17,
    },
    noticeBox: {
      backgroundColor: colors.accentSoft,
      borderRadius: radius.sm,
      marginBottom: 8,
      marginHorizontal: 12,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    noticeText: {
      color: colors.accent,
      fontSize: 12,
      lineHeight: 17,
    },
    center: {
      alignItems: 'center',
      flexGrow: 1,
      gap: 12,
      justifyContent: 'center',
      paddingHorizontal: 24,
      paddingVertical: 32,
    },
    loadingText: {
      color: colors.muted,
      fontSize: 13,
    },
    errorTitle: {
      color: colors.text,
      fontSize: 16,
      fontWeight: '700',
    },
    errorMessage: {
      color: colors.danger,
      fontSize: 13,
      lineHeight: 19,
      textAlign: 'center',
    },
    errorMeta: {
      color: colors.muted,
      fontSize: 12,
    },
    errorActions: {
      flexDirection: 'row',
      gap: 10,
      marginTop: 8,
    },
    webview: {
      backgroundColor: colors.bg,
      flex: 1,
    },
  });
};
