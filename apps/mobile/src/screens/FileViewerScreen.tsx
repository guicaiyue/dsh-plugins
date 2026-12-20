import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  ToastAndroid,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GhostButton } from '../components/ui';
import {
  classifyDownloadError,
  createCancelToken,
  createViewerRangeReader,
  downloadFileToTemp,
  type CancelToken,
  type DownloadProgress,
} from '../core/fileDownload';
import {
  openLocalFileWithSystem,
  readLocalTextFile,
  saveLocalFileToDownloads,
} from '../core/fileSave';
import { shareLocalFile } from '../core/fileShare';
import { errorText } from '../core/errors';
import { useI18n } from '../i18n';
import type { RootStackParamList } from '../navigation/types';
import { useApp } from '../state/AppContext';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import {
  baseName,
  detectMediaKind,
  formatBytes,
  MAX_PREVIEW_CHARS,
  mimeForSave,
  openErrorMessage,
} from './components/fileHelpers';
import {
  downloadErrorMessage,
  shareErrorMessage,
} from './components/fileViewer/fileActionErrors';
import {
  delimiterForName,
  MAX_TABLE_ROWS,
  MAX_TABLE_TEXT_CHARS,
} from './components/fileViewer/fileViewerModel';
import { DelimitedPreview } from './components/fileViewer/DelimitedPreview';
import { DownloadProgressBar } from './components/fileViewer/DownloadProgressBar';
import { MediaPlayer } from './components/fileViewer/MediaPlayer';
import { PdfViewer } from './components/fileViewer/PdfViewer';

interface ReadyFile {
  path: string;
  uri: string;
  name: string;
  mimeType: string;
  contentType: string;
  bytes?: number;
}

interface TextPreview {
  text: string;
  truncated: boolean;
}

type ViewerPhase = 'downloading' | 'ready' | 'error' | 'cancelled';

function decodePart(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function localPathFromUri(uri: string): string | null {
  if (uri.startsWith('file://')) {
    return decodePart(uri.slice('file://'.length));
  }
  if (uri.startsWith('/')) {
    return uri;
  }
  return null;
}

function baseNameFromUri(uri: string): string {
  const clean = uri.split('?')[0].split('#')[0];
  const parts = clean.split('/').filter(Boolean);
  return parts.length > 0 ? decodePart(parts[parts.length - 1]) : '';
}

export function FileViewerScreen() {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { client } = useApp();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'FileViewer'>>();
  const insets = useSafeAreaInsets();
  const params = route.params ?? {};

  const filePath = params.path?.trim() ?? '';
  const uriParam = params.uri?.trim() ?? '';
  const initialName =
    params.name?.trim() ||
    (filePath ? baseName(filePath) : uriParam ? baseNameFromUri(uriParam) : '') ||
    t('files.viewer.title');
  const initialMime = params.mimeType?.trim() || mimeForSave(initialName, undefined);

  const directFile = useMemo<ReadyFile | null>(() => {
    if (filePath || !uriParam) {
      return null;
    }
    const localPath = localPathFromUri(uriParam);
    const uri = localPath
      ? uriParam.startsWith('file://')
        ? uriParam
        : `file://${localPath}`
      : uriParam;
    return {
      path: localPath ?? '',
      uri,
      name: initialName,
      mimeType: initialMime,
      contentType: initialMime,
    };
  }, [filePath, uriParam, initialName, initialMime]);

  const [phase, setPhase] = useState<ViewerPhase>(
    filePath ? (client ? 'downloading' : 'error') : 'ready',
  );
  const [downloaded, setDownloaded] = useState<ReadyFile | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(
    filePath && !client ? t('files.viewer.noClient') : null,
  );
  const [progress, setProgress] = useState<DownloadProgress>({
    bytes: 0,
    total: undefined,
    chunkBytes: 0,
    chunkIndex: 0,
    fraction: undefined,
  });
  const [immersive, setImmersive] = useState(false);
  const [textPreview, setTextPreview] = useState<TextPreview | null>(null);
  const [textLoading, setTextLoading] = useState(false);
  const [textError, setTextError] = useState<string | null>(null);
  const [imageFailed, setImageFailed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [opening, setOpening] = useState(false);

  const tokenRef = useRef<CancelToken | null>(null);
  const runSeq = useRef(0);
  const mountedRef = useRef(true);
  const savingRef = useRef(false);
  const sharingRef = useRef(false);
  const openingRef = useRef(false);
  const tRef = useRef(t);
  tRef.current = t;

  const ready = filePath ? downloaded : directFile;
  const isReady = filePath ? phase === 'ready' && downloaded !== null : directFile !== null;
  const currentName = ready?.name ?? initialName;
  const currentMime = ready?.mimeType ?? ready?.contentType ?? initialMime;
  const kind = detectMediaKind(currentName, ready?.contentType ?? currentMime);
  const localPath = ready?.path ?? '';

  const startDownload = useCallback(async () => {
    if (!filePath) {
      return;
    }
    if (!client) {
      setPhase('error');
      setDownloadError(tRef.current('files.viewer.noClient'));
      return;
    }
    tokenRef.current?.cancel();
    const token = createCancelToken();
    tokenRef.current = token;
    const seq = runSeq.current + 1;
    runSeq.current = seq;
    setPhase('downloading');
    setDownloadError(null);
    setDownloaded(null);
    setTextPreview(null);
    setTextError(null);
    setImageFailed(false);
    setNotice(null);
    setActionError(null);
    setProgress({
      bytes: 0,
      total: undefined,
      chunkBytes: 0,
      chunkIndex: 0,
      fraction: undefined,
    });
    try {
      const file = await downloadFileToTemp({
        client,
        path: filePath,
        sessionId: params.sessionId,
        fileName: initialName,
        mimeType: initialMime,
        token,
        readRange: createViewerRangeReader(client, {
          sessionId: params.sessionId,
          path: filePath,
        }),
        onProgress: next => {
          if (mountedRef.current && runSeq.current === seq) {
            setProgress(next);
          }
        },
      });
      if (!mountedRef.current || runSeq.current !== seq) {
        return;
      }
      setDownloaded({
        path: file.path,
        uri: file.uri,
        name: file.fileName,
        mimeType: file.mimeType,
        contentType: file.contentType,
        bytes: file.bytes,
      });
      setPhase('ready');
    } catch (error) {
      if (!mountedRef.current || runSeq.current !== seq) {
        return;
      }
      if (classifyDownloadError(error) === 'cancelled') {
        setPhase('cancelled');
        setDownloadError(tRef.current('files.download.cancelled'));
      } else {
        setPhase('error');
        setDownloadError(downloadErrorMessage(error, tRef.current));
      }
    } finally {
      if (tokenRef.current === token) {
        tokenRef.current = null;
      }
    }
  }, [client, filePath, initialMime, initialName, params.sessionId]);

  useEffect(() => {
    mountedRef.current = true;
    if (!filePath) {
      return undefined;
    }
    if (!client) {
      setPhase('error');
      setDownloadError(tRef.current('files.viewer.noClient'));
      return undefined;
    }
    void startDownload();
    return () => {
      mountedRef.current = false;
      runSeq.current += 1;
      tokenRef.current?.cancel();
    };
  }, [client, filePath, startDownload]);

  useEffect(() => {
    if (!isReady || !localPath) {
      return undefined;
    }
    if (kind !== 'spreadsheet' && kind !== 'text') {
      return undefined;
    }
    let alive = true;
    setTextPreview(null);
    setTextError(null);
    setTextLoading(true);
    const limit = kind === 'spreadsheet' ? MAX_TABLE_TEXT_CHARS : MAX_PREVIEW_CHARS;
    readLocalTextFile(localPath, limit)
      .then(result => {
        if (!alive) {
          return;
        }
        setTextPreview(result);
        setTextLoading(false);
      })
      .catch(error => {
        if (!alive) {
          return;
        }
        setTextError(errorText(error));
        setTextLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [isReady, localPath, kind]);

  useEffect(() => {
    setImageFailed(false);
  }, [localPath]);

  const handleBack = useCallback(() => {
    tokenRef.current?.cancel();
    navigation.goBack();
  }, [navigation]);

  const doSave = useCallback(async () => {
    if (!ready || !ready.path || savingRef.current) {
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setNotice(null);
    setActionError(null);
    try {
      const saved = await saveLocalFileToDownloads(
        ready.path,
        ready.name,
        ready.mimeType || ready.contentType,
        {
          notify: {
            title: t('files.download.notifyTitle'),
            body: t('files.download.notifyBody', { name: ready.name }),
          },
        },
      );
      if (Platform.OS === 'android') {
        ToastAndroid.show(
          t('files.download.savedDownloads', { name: saved.name }),
          ToastAndroid.SHORT,
        );
      }
      setNotice(
        saved.location === 'downloads'
          ? t('files.download.savedDownloads', { name: saved.name })
          : t('files.download.savedDocuments', { name: saved.name }),
      );
    } catch (error) {
      const category = classifyDownloadError(error);
      setActionError(
        category === 'unknown' || category === 'server'
          ? t('files.viewer.saveFailed', { error: errorText(error) })
          : downloadErrorMessage(error, t),
      );
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [ready, t]);

  const doShare = useCallback(async () => {
    if (!ready || sharingRef.current) {
      return;
    }
    sharingRef.current = true;
    setSharing(true);
    setNotice(null);
    setActionError(null);
    try {
      await shareLocalFile({
        ...(ready.path ? { path: ready.path } : { uri: ready.uri }),
        mimeType: ready.mimeType || ready.contentType,
        title: ready.name,
      });
      setNotice(t('files.share.opened'));
    } catch (error) {
      setActionError(shareErrorMessage(error, t));
    } finally {
      sharingRef.current = false;
      setSharing(false);
    }
  }, [ready, t]);

  const doOpenExternal = useCallback(async () => {
    if (!ready || openingRef.current) {
      return;
    }
    openingRef.current = true;
    setOpening(true);
    setNotice(null);
    setActionError(null);
    try {
      if (ready.path) {
        await openLocalFileWithSystem(
          ready.path,
          ready.mimeType || ready.contentType,
          ready.name,
        );
      } else if (/^https?:\/\//i.test(ready.uri)) {
        await Linking.openURL(ready.uri);
      } else {
        throw new Error('no local path');
      }
    } catch (error) {
      setActionError(openErrorMessage(error, t));
    } finally {
      openingRef.current = false;
      setOpening(false);
    }
  }, [ready, t]);

  const isDownloading = filePath ? phase === 'downloading' : false;
  const failed = filePath && (phase === 'error' || phase === 'cancelled');
  const showActions = isReady && Boolean(ready) && !isDownloading && !failed;
  const busy = saving || sharing || opening;

  const renderBody = () => {
    if (!ready) {
      return null;
    }
    if (kind === 'pdf') {
      return <PdfViewer uri={ready.uri} />;
    }
    if (kind === 'audio' || kind === 'video') {
      return <MediaPlayer uri={ready.uri} kind={kind} title={ready.name} />;
    }
    if (kind === 'image') {
      if (imageFailed) {
        return (
          <View style={styles.center}>
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{t('files.viewer.imageError')}</Text>
            </View>
          </View>
        );
      }
      return (
        <Image
          source={{ uri: ready.uri }}
          style={styles.image}
          resizeMode="contain"
          onError={() => setImageFailed(true)}
          accessibilityLabel={ready.name}
        />
      );
    }
    if (kind === 'spreadsheet' || kind === 'text') {
      if (!ready.path) {
        return (
          <View style={styles.center}>
            <View style={styles.card}>
              <Text style={styles.hint}>{t('files.viewer.remoteUnsupported')}</Text>
            </View>
          </View>
        );
      }
      if (textError) {
        return (
          <View style={styles.center}>
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>
                {t('files.viewer.readError', { error: textError })}
              </Text>
            </View>
          </View>
        );
      }
      if (textLoading || !textPreview) {
        return (
          <View style={styles.center}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.centerHint}>{t('files.viewer.loading')}</Text>
          </View>
        );
      }
      return (
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.textContent}
          keyboardShouldPersistTaps="handled"
        >
          {kind === 'spreadsheet' ? (
            <DelimitedPreview
              text={textPreview.text}
              delimiter={delimiterForName(ready.name)}
            />
          ) : (
            <Text style={styles.previewText} selectable>
              {textPreview.text || t('files.viewer.empty')}
            </Text>
          )}
          {textPreview.truncated ? (
            <Text style={styles.truncated}>
              {kind === 'spreadsheet'
                ? t('files.viewer.csvTruncated', { rows: MAX_TABLE_ROWS })
                : t('files.viewer.textTruncated', { max: MAX_PREVIEW_CHARS })}
            </Text>
          ) : null}
        </ScrollView>
      );
    }
    if (kind === 'office') {
      return (
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.textContent}
        >
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t('files.viewer.officeTitle')}</Text>
            <Text style={styles.fileName} selectable numberOfLines={3}>
              {ready.name}
            </Text>
            <Text style={styles.meta} selectable>
              {ready.mimeType || ready.contentType}
            </Text>
            {typeof ready.bytes === 'number' ? (
              <Text style={styles.meta}>{formatBytes(ready.bytes)}</Text>
            ) : null}
            <Text style={styles.hint}>{t('files.viewer.officeHint')}</Text>
            <View style={styles.actionRow}>
              <GhostButton
                label={opening ? t('files.open.busy') : t('files.open.system')}
                onPress={() => {
                  void doOpenExternal();
                }}
                disabled={busy}
              />
              <GhostButton
                label={sharing ? t('files.share.busy') : t('files.share.file')}
                onPress={() => {
                  void doShare();
                }}
                disabled={busy}
              />
            </View>
          </View>
        </ScrollView>
      );
    }
    if (kind === 'archive' || kind === 'binary') {
      return (
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.textContent}
        >
          <View style={styles.card}>
            <Text style={styles.fileName} selectable numberOfLines={3}>
              {ready.name}
            </Text>
            <Text style={styles.meta} selectable>
              {ready.mimeType || ready.contentType}
              {typeof ready.bytes === 'number' ? ` · ${formatBytes(ready.bytes)}` : ''}
            </Text>
            <Text style={styles.hint}>
              {kind === 'archive'
                ? t('files.viewer.archiveHint')
                : t('files.viewer.binaryHint')}
            </Text>
          </View>
        </ScrollView>
      );
    }
    return (
      <View style={styles.center}>
        <Text style={styles.centerHint}>{t('files.viewer.unsupported')}</Text>
      </View>
    );
  };

  return (
    <View style={[styles.flex, { paddingTop: immersive ? 0 : insets.top + 6 }]}>
      {!immersive ? (
        <View style={styles.header}>
          <GhostButton label={t('common.back')} onPress={handleBack} />
          <View style={styles.headerCenter}>
            <Text style={styles.headerTitle} numberOfLines={1}>
              {t('files.viewer.title')}
            </Text>
            <Text style={styles.headerSub} numberOfLines={1}>
              {currentName}
            </Text>
          </View>
          <GhostButton
            label={t('files.viewer.fullscreen')}
            onPress={() => setImmersive(true)}
          />
        </View>
      ) : (
        <View style={[styles.immersiveBar, { paddingTop: insets.top + 6 }]}>
          <GhostButton label={t('common.back')} onPress={handleBack} />
          <GhostButton
            label={t('files.viewer.exitFullscreen')}
            onPress={() => setImmersive(false)}
          />
        </View>
      )}

      {notice && !immersive ? (
        <View style={styles.noticeBox}>
          <Text style={styles.noticeText}>{notice}</Text>
        </View>
      ) : null}
      {actionError && !immersive ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{actionError}</Text>
        </View>
      ) : null}

      {isDownloading ? (
        <View style={[styles.center, styles.downloadPanel]}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.centerHint}>{t('files.viewer.loading')}</Text>
          <View style={styles.progressWrap}>
            <DownloadProgressBar
              fileName={initialName}
              bytes={progress.bytes}
              total={progress.total}
              onCancel={() => tokenRef.current?.cancel()}
              testID="file-viewer-download"
            />
          </View>
        </View>
      ) : failed ? (
        <View style={styles.center}>
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>
              {downloadError || t('files.download.error.unknown')}
            </Text>
          </View>
          <View style={styles.actionRow}>
            <GhostButton
              label={t('common.retry')}
              onPress={() => {
                void startDownload();
              }}
            />
            <GhostButton label={t('common.back')} onPress={handleBack} />
          </View>
        </View>
      ) : !ready ? (
        <View style={styles.center}>
          <Text style={styles.centerHint}>{t('files.viewer.missingParams')}</Text>
        </View>
      ) : ready.bytes === 0 ? (
        <View style={styles.center}>
          <View style={styles.card}>
            <Text style={styles.centerHint}>{t('files.viewer.empty')}</Text>
          </View>
        </View>
      ) : (
        <View style={styles.body}>{renderBody()}</View>
      )}

      {showActions && !immersive ? (
        <View style={[styles.footer, { paddingBottom: insets.bottom + 10 }]}>
          <GhostButton
            label={sharing ? t('files.share.busy') : t('files.share.file')}
            onPress={() => {
              void doShare();
            }}
            disabled={busy}
          />
          <GhostButton
            label={saving ? t('files.viewer.saving') : t('files.viewer.save')}
            onPress={() => {
              void doSave();
            }}
            disabled={busy || !ready?.path}
          />
          <GhostButton
            label={opening ? t('files.open.busy') : t('files.open.system')}
            onPress={() => {
              void doOpenExternal();
            }}
            disabled={busy}
          />
        </View>
      ) : null}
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
    immersiveBar: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 10,
      justifyContent: 'space-between',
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
    body: {
      flex: 1,
    },
    center: {
      alignItems: 'center',
      gap: 10,
      padding: 16,
      paddingVertical: 36,
    },
    centerHint: {
      color: colors.muted,
      fontSize: 12,
      textAlign: 'center',
    },
    downloadPanel: {
      alignSelf: 'center',
      maxWidth: 520,
      width: '100%',
    },
    progressWrap: {
      width: '100%',
    },
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: radius.md,
      borderWidth: 1,
      gap: 8,
      padding: 14,
      width: '100%',
    },
    cardTitle: {
      color: colors.text,
      fontSize: 14,
      fontWeight: '700',
    },
    fileName: {
      color: colors.text,
      fontSize: 13,
      fontWeight: '600',
    },
    meta: {
      color: colors.muted,
      fontSize: 11,
    },
    hint: {
      color: colors.muted,
      fontSize: 12,
      lineHeight: 18,
    },
    textContent: {
      padding: 14,
    },
    previewText: {
      color: colors.text,
      fontFamily: 'monospace',
      fontSize: 12,
      lineHeight: 18,
    },
    truncated: {
      color: colors.faint,
      fontSize: 11,
      marginTop: 10,
    },
    image: {
      backgroundColor: colors.surfaceAlt,
      flex: 1,
      width: '100%',
    },
    noticeBox: {
      backgroundColor: theme.mode === 'dark' ? '#12302A' : '#E6F6EE',
      borderColor: colors.success,
      borderRadius: radius.sm,
      borderWidth: 1,
      marginHorizontal: 12,
      marginTop: 8,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    noticeText: {
      color: colors.success,
      fontSize: 12,
      lineHeight: 17,
    },
    errorBox: {
      alignItems: 'center',
      backgroundColor: colors.dangerSoft,
      borderRadius: radius.sm,
      gap: 10,
      marginHorizontal: 12,
      marginTop: 8,
      padding: 12,
    },
    errorText: {
      color: colors.danger,
      fontSize: 12,
      lineHeight: 17,
      textAlign: 'center',
    },
    actionRow: {
      alignItems: 'center',
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 10,
      justifyContent: 'center',
    },
    footer: {
      alignItems: 'center',
      borderTopColor: colors.border,
      borderTopWidth: StyleSheet.hairlineWidth,
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 10,
      justifyContent: 'center',
      paddingHorizontal: 12,
      paddingTop: 10,
    },
  });
};
