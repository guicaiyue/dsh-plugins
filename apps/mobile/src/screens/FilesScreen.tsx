import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Clipboard,
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  ToastAndroid,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { launchImageLibrary } from 'react-native-image-picker';

import { ApiError } from '../api/client';
import { GhostButton, PrimaryButton } from '../components/ui';
import { b64Encode } from '../core/bytes';
import { openLocalFileWithSystem, saveLocalFileToDownloads } from '../core/fileSave';
import { shareLocalFile, shareText } from '../core/fileShare';
import {
  filterFileEntries,
  findTextMatches,
  sortFileEntries,
  splitHighlightedText,
  type FileKindFilter,
  type FileSortBy,
  type FileSortDirection,
} from '../core/fileView';
import { normalizePhotoPick, type PickedPhoto } from '../core/photoPick';
import type { RootStackParamList } from '../navigation/types';
import { useApp } from '../state/AppContext';
import type {
  FileListing,
  FileListingEntry,
  SessionFileBytesBody,
} from '../types/api';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import { FileCrumbBar } from './components/FileCrumbBar';
import { FileEntryRow } from './components/FileEntryRow';
import { DownloadProgressBar } from './components/fileViewer/DownloadProgressBar';
import {
  downloadErrorMessage,
  shareErrorMessage,
} from './components/fileViewer/fileActionErrors';
import { useStreamDownload } from './components/fileViewer/useStreamDownload';
import { useI18n } from '../i18n';
import {
  MAX_PREVIEW_CHARS,
  baseName,
  decodePreview,
  detectMediaKind,
  describeError,
  formatBytes,
  formatTime,
  joinName,
  loadFilesListing,
  mimeForSave,
  openErrorMessage,
  validateName,
  type DecodedPreview,
} from './components/fileHelpers';


const KIND_FILTER_OPTIONS: {
  value: FileKindFilter;
  labelKey: 'files.filter.all' | 'files.filter.dir' | 'files.filter.file';
}[] = [
  { value: 'all', labelKey: 'files.filter.all' },
  { value: 'dir', labelKey: 'files.filter.dir' },
  { value: 'file', labelKey: 'files.filter.file' },
];

const SORT_OPTIONS: {
  value: FileSortBy;
  labelKey: 'files.sort.name' | 'files.sort.size' | 'files.sort.modified';
}[] = [
  { value: 'name', labelKey: 'files.sort.name' },
  { value: 'size', labelKey: 'files.sort.size' },
  { value: 'modified', labelKey: 'files.sort.modified' },
];

const SORT_DIRECTION_OPTIONS: {
  value: FileSortDirection;
  labelKey: 'files.sortDir.asc' | 'files.sortDir.desc';
}[] = [
  { value: 'asc', labelKey: 'files.sortDir.asc' },
  { value: 'desc', labelKey: 'files.sortDir.desc' },
];

function opensInViewer(name: string): boolean {
  const kind = detectMediaKind(name, undefined);
  return kind === 'pdf' || kind === 'audio' || kind === 'video' || kind === 'office';
}

interface PreviewState {
  entry: FileListingEntry;
  loading: boolean;
  error: string | null;
  data: SessionFileBytesBody | null;
  decoded: DecodedPreview | null;
  /** 图片预览用的 data URI；非图片或空文件为 null。 */
  imageUri: string | null;
}

export function FilesScreen() {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const { client } = useApp();
  const {
    state: downloadState,
    start: startDownload,
    cancel: cancelDownload,
    reset: resetDownload,
  } = useStreamDownload(client);
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'Files'>>();
  const insets = useSafeAreaInsets();
  const sessionId = route.params.sessionId;
  const title = route.params.title;

  const [listing, setListing] = useState<FileListing | null>(null);
  const [currentPath, setCurrentPath] = useState<string | undefined>(
    route.params.path,
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [filterQuery, setFilterQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<FileKindFilter>('all');
  const [sortBy, setSortBy] = useState<FileSortBy>('name');
  const [sortDirection, setSortDirection] =
    useState<FileSortDirection>('asc');
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState('');
  const [createContent, setCreateContent] = useState('');
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [renameTarget, setRenameTarget] = useState<FileListingEntry | null>(
    null,
  );
  const [renameName, setRenameName] = useState('');
  const [renameOverwrite, setRenameOverwrite] = useState(false);
  const [renameConflict, setRenameConflict] = useState(false);
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);

  const [deletingPath, setDeletingPath] = useState<string | null>(null);

  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [imageFailed, setImageFailed] = useState(false);
  const [previewQuery, setPreviewQuery] = useState('');
  const [previewWrap, setPreviewWrap] = useState(true);
  const [saving, setSaving] = useState(false);
  const [opening, setOpening] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [sharingFile, setSharingFile] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const [photoPreview, setPhotoPreview] = useState<PickedPhoto | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [pickingPhoto, setPickingPhoto] = useState(false);

  const [projectRoot, setProjectRoot] = useState<string | null>(
    route.params.path ?? null,
  );
  const [writesPaused, setWritesPaused] = useState<boolean | null>(null);
  const [writesBusy, setWritesBusy] = useState(false);
  const [writesError, setWritesError] = useState<string | null>(null);

  const initialPathRef = useRef(route.params.path);
  const writesSeq = useRef(0);
  const mountedRef = useRef(true);
  const previewSeq = useRef(0);
  const savingRef = useRef(false);
  const openingRef = useRef(false);
  const sharingRef = useRef(false);
  const sharingFileRef = useRef(false);

  const load = useCallback(
    async (path?: string) => {
      if (!client) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const { body } = await loadFilesListing(client, { path, sessionId });
        if (body && body.listing) {
          setListing(body.listing);
          setCurrentPath(body.listing.path);
          setProjectRoot(prev => prev ?? body.listing.path);
        }
      } catch (err) {
        if (
          err &&
          typeof err === 'object' &&
          (err as { code?: unknown }).code === 'files-root-unavailable'
        ) {
          setError(t('files.root.unavailable'));
        } else {
          setError(describeError(err, t));
        }
      } finally {
        setLoading(false);
      }
    },
    [client, sessionId, t],
  );

  useEffect(() => {
    void load(initialPathRef.current);
  }, [load]);

  useEffect(() => {
    return () => {
      previewSeq.current += 1;
      writesSeq.current += 1;
      mountedRef.current = false;
    };
  }, []);

  const loadProjectWrites = useCallback(async () => {
    if (!client || !projectRoot) {
      return;
    }
    const seq = writesSeq.current + 1;
    writesSeq.current = seq;
    setWritesError(null);
    try {
      const body = await client.projectWrites(projectRoot);
      if (!mountedRef.current || writesSeq.current !== seq) {
        return;
      }
      setWritesPaused(Boolean(body.paused));
    } catch (err) {
      if (!mountedRef.current || writesSeq.current !== seq) {
        return;
      }
      setWritesPaused(null);
      setWritesError(t('screens.filesscreen.1', { v0: describeError(err, t) }));
    }
  }, [client, projectRoot, t]);

  useEffect(() => {
    void loadProjectWrites();
  }, [loadProjectWrites]);

  const toggleProjectWrites = useCallback(
    async (nextPaused: boolean) => {
      if (!client || !projectRoot || writesBusy) {
        return;
      }
      setWritesBusy(true);
      setWritesError(null);
      try {
        const body = await client.setProjectWrites(projectRoot, nextPaused);
        if (!mountedRef.current) {
          return;
        }
        setWritesPaused(Boolean(body.paused));
        setNotice(
          body.paused
            ? t('screens.filesscreen.2')
            : t('screens.filesscreen.3'),
        );
      } catch (err) {
        if (mountedRef.current) {
          setWritesError(t('screens.filesscreen.4', { v0: describeError(err, t) }));
        }
      } finally {
        if (mountedRef.current) {
          setWritesBusy(false);
        }
      }
    },
    [client, projectRoot, writesBusy, t],
  );

  const openPath = useCallback(
    (path: string) => {
      setCurrentPath(path);
      setListing(null);
      setActionError(null);
      setNotice(null);
      void load(path);
    },
    [load],
  );

  const closePreview = useCallback(() => {
    previewSeq.current += 1;
    resetDownload();
    setPreview(null);
    setPreviewQuery('');
    setImageFailed(false);
    setSaveNotice(null);
    setSaveError(null);
    setOpenError(null);
  }, [resetDownload]);

  const openPreview = useCallback(
    async (entry: FileListingEntry) => {
      if (!client) {
        return;
      }
      const seq = previewSeq.current + 1;
      previewSeq.current = seq;
      resetDownload();
      setPreviewQuery('');
      setImageFailed(false);
      setSaveNotice(null);
      setSaveError(null);
      setOpenError(null);
      setPreview({
        entry,
        loading: true,
        error: null,
        data: null,
        decoded: null,
        imageUri: null,
      });
      try {
        const data = await client.fileRead(entry.path, sessionId);
        if (previewSeq.current !== seq) {
          return;
        }
        const decoded = decodePreview(
          data.bytes,
          entry.name,
          data.contentType,
        );
        const imageUri =
          decoded.kind === 'image' && data.bytes.length > 0
            ? `data:${mimeForSave(
                entry.name,
                data.contentType,
              )};base64,${b64Encode(data.bytes)}`
            : null;
        setPreview({
          entry,
          loading: false,
          error: null,
          data,
          decoded,
          imageUri,
        });
      } catch (err) {
        if (previewSeq.current !== seq) {
          return;
        }
        setPreview({
          entry,
          loading: false,
          error: describeError(err, t),
          data: null,
          decoded: null,
          imageUri: null,
        });
      }
    },
    [client, resetDownload, sessionId, t],
  );

  const quotePreviewToChat = useCallback(() => {
    if (!preview) {
      return;
    }
    const path = preview.entry.path;
    closePreview();
    navigation.navigate('Chat', {
      sessionId: sessionId ?? '',
      title,
      draft: `@${path} `,
    });
  }, [closePreview, navigation, preview, sessionId, title]);

  const copyPreviewPath = useCallback(() => {
    if (!preview) {
      return;
    }
    Clipboard.setString(preview.entry.path);
    setSaveNotice(t('screens.filesscreen.5'));
  }, [preview, t]);

  /**
   * 分享当前已解码的预览文本（截断时只分享已解码的前 MAX_PREVIEW_CHARS 个字符）。
   * 复用预览内的 saveNotice/saveError 提示区，失败时显示「分享失败：…」。
   */
  const sharePreviewText = useCallback(async () => {
    if (sharingRef.current) {
      return;
    }
    const text =
      preview?.decoded?.kind === 'text' ? preview.decoded.text : '';
    if (!preview || !text) {
      setSaveError(t('screens.artifactsscreen.6'));
      return;
    }
    sharingRef.current = true;
    setSharing(true);
    setSaveNotice(null);
    setSaveError(null);
    try {
      await shareText({ title: preview.entry.path, text });
    } catch (err) {
      setSaveError(shareErrorMessage(err, t));
    } finally {
      sharingRef.current = false;
      setSharing(false);
    }
  }, [preview, t]);

  const sharePreviewFile = useCallback(async () => {
    if (!preview || sharingFileRef.current) {
      return;
    }
    const seq = previewSeq.current;
    sharingFileRef.current = true;
    setSharingFile(true);
    setSaveNotice(null);
    setSaveError(null);
    setOpenError(null);
    try {
      const name = baseName(preview.entry.path);
      const mime = mimeForSave(name, preview.data?.contentType);
      const outcome = await startDownload({
        source: 'file',
        sessionId,
        path: preview.entry.path,
        fileName: name,
        mimeType: mime,
        totalBytes:
          preview.data?.size ?? preview.data?.bytes.length ?? preview.entry.size,
      });
      if (previewSeq.current !== seq) {
        return;
      }
      if (outcome.status === 'success') {
        const effectiveMime = outcome.file.mimeType || mime;
        await shareLocalFile({
          path: outcome.file.path,
          mimeType: effectiveMime,
          title: name,
        });
        if (previewSeq.current === seq) {
          setSaveNotice(t('files.share.opened'));
        }
      } else if (outcome.status === 'cancelled') {
        setSaveNotice(t('files.download.cancelled'));
      } else {
        setSaveError(t('files.share.failed', { error: outcome.message }));
      }
    } catch (err) {
      if (previewSeq.current === seq) {
        setSaveError(shareErrorMessage(err, t));
      }
    } finally {
      sharingFileRef.current = false;
      if (mountedRef.current) {
        setSharingFile(false);
      }
    }
  }, [preview, sessionId, startDownload, t]);

  const savePreview = useCallback(async () => {
    if (!preview || !preview.data || savingRef.current) {
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setSaveNotice(null);
    setSaveError(null);
    try {
      const name = baseName(preview.entry.path);
      const mime = mimeForSave(name, preview.data.contentType);
      const outcome = await startDownload({
        source: 'file',
        sessionId,
        path: preview.entry.path,
        fileName: name,
        mimeType: mime,
        totalBytes:
          preview.data.size ?? preview.data.bytes.length ?? preview.entry.size,
      });
      if (outcome.status !== 'success') {
        if (outcome.status === 'cancelled') {
          setSaveNotice(t('files.download.cancelled'));
        } else {
          setSaveError(outcome.message);
        }
        return;
      }
      const saved = await saveLocalFileToDownloads(
        outcome.file.path,
        name,
        outcome.file.mimeType || mime,
        {
          notify: {
            title: t('files.download.notifyTitle'),
            body: t('files.download.notifyBody', { name }),
          },
        },
      );
      if (Platform.OS === 'android') {
        ToastAndroid.show(
          t('screens.artifactsscreen.2', { v0: saved.name }),
          ToastAndroid.SHORT,
        );
      }
      setSaveNotice(
        saved.location === 'downloads'
          ? t('screens.artifactsscreen.2', { v0: saved.name })
          : t('screens.artifactsscreen.3', { v0: saved.name }),
      );
    } catch (err) {
      setSaveError(downloadErrorMessage(err, t));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [preview, sessionId, startDownload, t]);

  const openPreviewWithOtherApp = useCallback(async () => {
    if (!preview || !preview.data || openingRef.current) {
      return;
    }
    const seq = previewSeq.current;
    openingRef.current = true;
    setOpening(true);
    setOpenError(null);
    try {
      const name = baseName(preview.entry.path);
      const mime = mimeForSave(name, preview.data.contentType);
      const outcome = await startDownload({
        source: 'file',
        sessionId,
        path: preview.entry.path,
        fileName: name,
        mimeType: mime,
        totalBytes:
          preview.data.size ?? preview.data.bytes.length ?? preview.entry.size,
      });
      if (previewSeq.current !== seq) {
        return;
      }
      if (outcome.status === 'success') {
        await openLocalFileWithSystem(
          outcome.file.path,
          outcome.file.mimeType || mime,
          name,
        );
      } else if (outcome.status === 'cancelled') {
        setSaveNotice(t('files.download.cancelled'));
      } else {
        setOpenError(outcome.message);
      }
    } catch (err) {
      if (previewSeq.current === seq) {
        setOpenError(openErrorMessage(err, t));
      }
    } finally {
      openingRef.current = false;
      setOpening(false);
    }
  }, [preview, sessionId, startDownload, t]);

  const openPreviewInViewer = useCallback(() => {
    if (!preview) {
      return;
    }
    const entry = preview.entry;
    const name = baseName(entry.path);
    const mime = mimeForSave(name, preview.data?.contentType);
    closePreview();
    navigation.navigate('FileViewer', {
      sessionId,
      path: entry.path,
      name,
      mimeType: mime,
      title: name,
    });
  }, [closePreview, navigation, preview, sessionId]);

  const closeCreate = useCallback(() => {
    if (createBusy) {
      return;
    }
    setCreateOpen(false);
    setCreateName('');
    setCreateContent('');
    setCreateError(null);
  }, [createBusy]);

  const submitCreate = useCallback(async () => {
    if (!client || !listing || createBusy) {
      return;
    }
    const name = createName.trim();
    const invalid = validateName(name, t);
    if (invalid) {
      setCreateError(invalid);
      return;
    }
    setCreateBusy(true);
    setCreateError(null);
    setActionError(null);
    setNotice(null);
    try {
      await client.fileCreate(
        joinName(listing.path, name),
        createContent,
        sessionId,
      );
      setCreateOpen(false);
      setCreateName('');
      setCreateContent('');
      setNotice(t('screens.filesscreen.6', { v0: name }));
      await load(listing.path);
    } catch (err) {
      setCreateError(describeError(err, t));
    } finally {
      setCreateBusy(false);
    }
  }, [client, createBusy, createContent, createName, listing, load, sessionId, t]);

  const closeRename = useCallback(() => {
    if (renameBusy) {
      return;
    }
    setRenameTarget(null);
    setRenameError(null);
    setRenameConflict(false);
    setRenameOverwrite(false);
  }, [renameBusy]);

  const startRename = useCallback((entry: FileListingEntry) => {
    setRenameTarget(entry);
    setRenameName(entry.name);
    setRenameOverwrite(false);
    setRenameConflict(false);
    setRenameError(null);
    setActionError(null);
    setNotice(null);
  }, []);

  const submitRename = useCallback(async () => {
    if (!client || !renameTarget || renameBusy) {
      return;
    }
    const name = renameName.trim();
    const invalid = validateName(name, t);
    if (invalid) {
      setRenameError(invalid);
      return;
    }
    setRenameBusy(true);
    setRenameError(null);
    try {
      const result = await client.fileRename(
        renameTarget.path,
        name,
        sessionId,
        renameOverwrite,
      );
      setRenameTarget(null);
      setRenameError(null);
      setRenameConflict(false);
      setRenameOverwrite(false);
      setNotice(result.renamed ? t('screens.filesscreen.7') : t('screens.filesscreen.8'));
      await load(listing?.path);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'file-exists') {
        setRenameConflict(true);
        setRenameError(t('screens.filesscreen.9'));
      } else {
        setRenameError(describeError(err, t));
      }
    } finally {
      setRenameBusy(false);
    }
  }, [
    client,
    listing?.path,
    load,
    renameBusy,
    renameName,
    renameOverwrite,
    renameTarget,
    sessionId,
    t,
  ]);

  const doDelete = useCallback(
    async (entry: FileListingEntry) => {
      if (!client || deletingPath) {
        return;
      }
      setDeletingPath(entry.path);
      setActionError(null);
      setNotice(null);
      try {
        await client.fileDelete(entry.path, sessionId);
        setNotice(t('screens.filesscreen.10', { v0: entry.name }));
        await load(listing?.path);
      } catch (err) {
        setActionError(t('screens.filesscreen.11', { v0: describeError(err, t) }));
      } finally {
        setDeletingPath(null);
      }
    },
    [client, deletingPath, listing?.path, load, sessionId, t],
  );

  const confirmDelete = useCallback(
    (entry: FileListingEntry) => {
      Alert.alert(t('screens.filesscreen.12'), t('screens.filesscreen.13', { v0: entry.name }), [
        { text: t('screens.agentpresetsscreen.8'), style: 'cancel' },
        {
          text: t('screens.agentpresetsscreen.9'),
          style: 'destructive',
          onPress: () => {
            void doDelete(entry);
          },
        },
      ]);
    },
    [doDelete, t],
  );

  const showFileActions = useCallback(
    (entry: FileListingEntry) => {
      Alert.alert(entry.name, entry.path, [
        { text: t('screens.filesscreen.14'), onPress: () => startRename(entry) },
        { text: t('screens.agentpresetsscreen.9'), style: 'destructive', onPress: () => confirmDelete(entry) },
        { text: t('screens.agentpresetsscreen.8'), style: 'cancel' },
      ]);
    },
    [confirmDelete, startRename, t],
  );

  const pickPhoto = async () => {
    if (pickingPhoto) {
      return;
    }
    setPickingPhoto(true);
    setPhotoError(null);
    try {
      const result = await launchImageLibrary({
        mediaType: 'photo',
        selectionLimit: 1,
        includeBase64: true,
        maxWidth: 1600,
        quality: 0.8,
      });
      const norm = normalizePhotoPick(result);
      if (norm.ok) {
        setPhotoPreview(norm.photo);
      } else if (!norm.cancelled) {
        setPhotoError(norm.message);
      }
    } catch (err) {
      setPhotoError(
        t('screens.filesscreen.15', { v0: err instanceof Error ? err.message : String(err) }),
      );
    } finally {
      setPickingPhoto(false);
    }
  };

  const closePhotoPreview = () => {
    setPhotoPreview(null);
    setPhotoError(null);
  };

  const crumbs = listing?.crumbs ?? [];
  const allEntries = listing?.entries ?? [];
  const baseEntries = allEntries.filter(
    entry => showHidden || !entry.hidden,
  );
  const entries = sortFileEntries(
    filterFileEntries(allEntries, {
      query: filterQuery,
      kind: kindFilter,
      showHidden,
    }),
    sortBy,
    sortDirection,
  );
  const hiddenCount = allEntries.filter(entry => entry.hidden).length;
  const hasActiveFilter =
    filterQuery.trim().length > 0 || kindFilter !== 'all';
  const canGoUp = crumbs.length > 1;
  const subtitle =
    title || listing?.path || currentPath || sessionId || t('screens.filesscreen.16');
  const previewSize =
    preview?.data?.size ?? preview?.data?.bytes.length ?? preview?.entry.size;
  const previewType = preview?.data
    ? preview.data.contentType ||
      mimeForSave(preview.entry.name, preview.data.contentType)
    : '';
  const previewText =
    preview?.decoded?.kind === 'text' ? preview.decoded.text : '';
  const previewQueryActive = previewQuery.trim().length > 0;
  const previewMatches =
    previewText && previewQueryActive
      ? findTextMatches(previewText, previewQuery)
      : { count: 0, positions: [] };
  const previewSegments =
    preview?.decoded?.kind === 'text'
      ? splitHighlightedText(previewText, previewQuery)
      : [];
  const previewTextBody = (
    <Text
      style={[
        styles.previewText,
        previewWrap ? null : styles.previewTextNoWrap,
      ]}
      selectable
    >
      {previewSegments.map((segment, index) => (
        <Text
          key={`${index}-${segment.match ? 'm' : 'n'}`}
          style={segment.match ? styles.previewMatch : undefined}
        >
          {segment.text}
        </Text>
      ))}
    </Text>
  );
  const photoMeta = photoPreview
    ? [
        photoPreview.mediaType,
        photoPreview.width !== undefined && photoPreview.height !== undefined
          ? `${photoPreview.width}x${photoPreview.height}`
          : null,
        formatBytes(photoPreview.size),
      ]
        .filter(Boolean)
        .join(' · ')
    : '';

  return (
    <View style={[styles.flex, { paddingTop: insets.top + 6 }]}>
      <View style={styles.header}>
        <GhostButton label={t('screens.agentpresetsscreen.11')} onPress={() => navigation.goBack()} />
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>{t('screens.filesscreen.17')}</Text>
          <Text style={styles.headerSub} numberOfLines={1}>
            {subtitle}
          </Text>
        </View>
        <GhostButton
          label={loading ? t('screens.agentpresetsscreen.14') : t('screens.agentpresetsscreen.15')}
          onPress={() => {
            void load(currentPath);
          }}
          disabled={loading}
        />
      </View>

      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
          <GhostButton
            label={t('components.localimage.5')}
            onPress={() => {
              void load(currentPath);
            }}
          />
        </View>
      ) : null}

      {actionError ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{actionError}</Text>
          <GhostButton
            label={t('components.attachmentimage.4')}
            onPress={() => setActionError(null)}
            style={styles.noticeDismiss}
          />
        </View>
      ) : null}

      {notice ? (
        <View style={styles.noticeBox}>
          <Text style={styles.noticeText}>{notice}</Text>
          <GhostButton
            label={t('screens.agentpresetsscreen.20')}
            onPress={() => setNotice(null)}
            style={styles.noticeDismiss}
          />
        </View>
      ) : null}

      <ScrollView
        style={styles.flex}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: insets.bottom + 24 },
        ]}
      >
        {listing ? (
          <>
            {crumbs.length > 0 ? (
              <FileCrumbBar crumbs={crumbs} onOpen={openPath} />
            ) : null}

            <Text style={styles.currentPath} numberOfLines={2} selectable>
              {listing.path}
            </Text>

            <View style={styles.toolbar}>
              <View style={styles.toolbarRow}>
                <GhostButton
                  label={t('screens.filesscreen.18')}
                  onPress={() => {
                    const parent = crumbs[crumbs.length - 2];
                    if (parent) {
                      openPath(parent.path);
                    }
                  }}
                  disabled={!canGoUp || loading}
                  style={styles.toolButton}
                />
                <GhostButton
                  label={t('screens.filesscreen.19')}
                  onPress={() => {
                    setCreateName('');
                    setCreateContent('');
                    setCreateError(null);
                    setCreateOpen(true);
                  }}
                  disabled={!listing || loading}
                  style={styles.toolButton}
                />
                <GhostButton
                  label={pickingPhoto ? t('screens.filesscreen.20') : t('screens.filesscreen.21')}
                  onPress={() => {
                    void pickPhoto();
                  }}
                  disabled={pickingPhoto}
                  style={styles.toolButton}
                />
              </View>
              <View style={styles.hiddenRow}>
                <Text style={styles.hiddenLabel}>{t('screens.filesscreen.22')}</Text>
                <Switch
                  value={showHidden}
                  onValueChange={setShowHidden}
                  accessibilityLabel={t('screens.filesscreen.22')}
                  trackColor={{ false: colors.border, true: colors.accent }}
                  thumbColor={colors.white}
                />
              </View>
              <View style={styles.writesRow}>
                <View style={styles.writesInfo}>
                  <Text style={styles.hiddenLabel}>{t('screens.filesscreen.23')}</Text>
                  <Text style={styles.writesHint} numberOfLines={1}>
                    {writesPaused === true
                      ? t('screens.filesscreen.24')
                      : writesPaused === false
                        ? t('screens.filesscreen.25')
                        : writesError
                          ? t('screens.filesscreen.26')
                          : t('screens.filesscreen.27')}
                    {projectRoot ? ` · ${projectRoot}` : ''}
                  </Text>
                </View>
                <Switch
                  value={writesPaused === true}
                  onValueChange={value => {
                    void toggleProjectWrites(value);
                  }}
                  disabled={
                    !projectRoot ||
                    writesBusy ||
                    writesPaused === null ||
                    Boolean(writesError)
                  }
                  accessibilityLabel={t('screens.filesscreen.23')}
                  trackColor={{ false: colors.border, true: colors.accent }}
                  thumbColor={colors.white}
                />
              </View>
              {writesError ? (
                <View style={styles.writesErrorRow}>
                  <Text style={styles.writesError}>{writesError}</Text>
                  <Pressable
                    onPress={() => {
                      void loadProjectWrites();
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={t('screens.filesscreen.28')}
                  >
                    <Text style={styles.writesRetry}>{t('components.localimage.5')}</Text>
                  </Pressable>
                </View>
              ) : null}
              <View style={styles.filterRow}>
                <TextInput
                  style={[styles.input, styles.filterInput]}
                  value={filterQuery}
                  onChangeText={setFilterQuery}
                  placeholder={t('screens.filesscreen.29')}
                  placeholderTextColor={colors.faint}
                  autoCapitalize="none"
                  autoCorrect={false}
                  accessibilityLabel={t('screens.filesscreen.30')}
                />
                {filterQuery.length > 0 ? (
                  <GhostButton
                    label={t('screens.filesscreen.31')}
                    onPress={() => setFilterQuery('')}
                    style={styles.toolButton}
                  />
                ) : null}
              </View>
              <View style={styles.segmentRow}>
                <Text style={styles.segmentLabel}>{t('screens.filesscreen.32')}</Text>
                {KIND_FILTER_OPTIONS.map(option => (
                  <Pressable
                    key={option.value}
                    style={[
                      styles.chip,
                      kindFilter === option.value
                        ? styles.chipActive
                        : null,
                    ]}
                    onPress={() => setKindFilter(option.value)}
                    accessibilityRole="button"
                    accessibilityState={{
                      selected: kindFilter === option.value,
                    }}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        kindFilter === option.value
                          ? styles.chipTextActive
                          : null,
                      ]}
                    >
                      {t(option.labelKey)}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <View style={styles.segmentRow}>
                <Text style={styles.segmentLabel}>{t('screens.filesscreen.33')}</Text>
                {SORT_OPTIONS.map(option => (
                  <Pressable
                    key={option.value}
                    style={[
                      styles.chip,
                      sortBy === option.value ? styles.chipActive : null,
                    ]}
                    onPress={() => setSortBy(option.value)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: sortBy === option.value }}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        sortBy === option.value
                          ? styles.chipTextActive
                          : null,
                      ]}
                    >
                      {t(option.labelKey)}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <View style={styles.segmentRow}>
                <Text style={styles.segmentLabel}>{t('screens.filesscreen.34')}</Text>
                {SORT_DIRECTION_OPTIONS.map(option => (
                  <Pressable
                    key={option.value}
                    style={[
                      styles.chip,
                      sortDirection === option.value
                        ? styles.chipActive
                        : null,
                    ]}
                    onPress={() => setSortDirection(option.value)}
                    accessibilityRole="button"
                    accessibilityState={{
                      selected: sortDirection === option.value,
                    }}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        sortDirection === option.value
                          ? styles.chipTextActive
                          : null,
                      ]}
                    >
                      {t(option.labelKey)}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>

            <View style={styles.statsRow}>
              <Text style={styles.statsText}>
                {t('screens.filesscreen.35')} {entries.length} {t('screens.filesscreen.36')} {allEntries.length} {t('screens.artifactsscreen.22')} </Text>
              {hiddenCount > 0 ? (
                <Text style={styles.statsText}>{t('screens.filesscreen.37')} {hiddenCount} {t('screens.artifactsscreen.22')}</Text>
              ) : null}
            </View>

            {entries.length === 0 ? (
              hasActiveFilter ? (
                <View style={styles.empty}>
                  <Text style={styles.emptyTitle}>{t('screens.filesscreen.38')}</Text>
                  <GhostButton
                    label={t('screens.filesscreen.39')}
                    onPress={() => {
                      setFilterQuery('');
                      setKindFilter('all');
                    }}
                    style={styles.emptyAction}
                  />
                </View>
              ) : (
                <View style={styles.empty}>
                  <Text style={styles.emptyTitle}>{t('screens.filesscreen.40')}</Text>
                  {!showHidden && hiddenCount > 0 ? (
                    <Text style={styles.emptyHint}>
                      {t('screens.filesscreen.41')} {hiddenCount} {t('screens.filesscreen.42')} </Text>
                  ) : null}
                </View>
              )
            ) : (
              entries.map(entry => {
                const isFolder = entry.kind === 'folder';
                const modified = formatTime(entry.modified);
                const meta = isFolder
                  ? t('screens.filesscreen.43')
                  : [formatBytes(entry.size), modified]
                      .filter(part => Boolean(part))
                      .join(' · ');
                return (
                  <FileEntryRow
                    key={entry.path}
                    entry={entry}
                    meta={meta}
                    deleting={deletingPath === entry.path}
                    actionsDisabled={deletingPath !== null}
                    onPress={() => {
                      if (isFolder) {
                        openPath(entry.path);
                      } else if (opensInViewer(entry.name)) {
                        const mime = mimeForSave(entry.name, undefined);
                        navigation.navigate('FileViewer', {
                          sessionId,
                          path: entry.path,
                          name: entry.name,
                          mimeType: mime,
                          title: entry.name,
                        });
                      } else {
                        void openPreview(entry);
                      }
                    }}
                    onAction={() => showFileActions(entry)}
                  />
                );
              })
            )}

            {listing.truncated ? (
              <Text style={styles.truncated}>
                {t('screens.filesscreen.44')} {baseEntries.length} {t('screens.artifactsscreen.22')} </Text>
            ) : null}
          </>
        ) : loading ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.centerHint}>{t('screens.filesscreen.45')}</Text>
          </View>
        ) : null}
      </ScrollView>

      <Modal
        visible={createOpen}
        transparent
        animationType="fade"
        onRequestClose={closeCreate}
      >
        <View style={styles.backdrop}>
          <ScrollView
            contentContainerStyle={styles.backdropContent}
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.dialog}>
              <Text style={styles.dialogTitle}>{t('screens.filesscreen.19')}</Text>
              {listing ? (
                <Text style={styles.dialogHint} selectable numberOfLines={2}>
                  {t('screens.filesscreen.46')}{listing.path}
                </Text>
              ) : null}
              <TextInput
                style={styles.input}
                value={createName}
                onChangeText={value => {
                  setCreateName(value);
                  setCreateError(null);
                }}
                placeholder={t('screens.filesscreen.47')}
                placeholderTextColor={colors.faint}
                autoFocus
                editable={!createBusy}
                autoCapitalize="none"
                autoCorrect={false}
                onSubmitEditing={() => {
                  void submitCreate();
                }}
              />
              <TextInput
                style={[styles.input, styles.textArea]}
                value={createContent}
                onChangeText={setCreateContent}
                placeholder={t('screens.filesscreen.48')}
                placeholderTextColor={colors.faint}
                multiline
                textAlignVertical="top"
                editable={!createBusy}
                autoCapitalize="none"
                autoCorrect={false}
              />
              {createError ? (
                <Text style={styles.inlineError}>{createError}</Text>
              ) : null}
              <View style={styles.dialogActions}>
                <GhostButton
                  label={t('screens.agentpresetsscreen.8')}
                  onPress={closeCreate}
                  disabled={createBusy}
                />
                <PrimaryButton
                  label={createBusy ? t('screens.filesscreen.49') : t('screens.filesscreen.50')}
                  busy={createBusy}
                  onPress={() => {
                    void submitCreate();
                  }}
                  style={styles.dialogPrimary}
                />
              </View>
            </View>
          </ScrollView>
        </View>
      </Modal>

      <Modal
        visible={renameTarget !== null}
        transparent
        animationType="fade"
        onRequestClose={closeRename}
      >
        <View style={styles.backdrop}>
          <ScrollView
            contentContainerStyle={styles.backdropContent}
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.dialog}>
              <Text style={styles.dialogTitle}>{t('screens.filesscreen.51')}</Text>
              {renameTarget ? (
                <Text style={styles.dialogHint} selectable numberOfLines={3}>
                  {t('screens.filesscreen.52')}{renameTarget.path}
                </Text>
              ) : null}
              <TextInput
                style={styles.input}
                value={renameName}
                onChangeText={value => {
                  setRenameName(value);
                  setRenameError(null);
                }}
                placeholder={t('screens.filesscreen.53')}
                placeholderTextColor={colors.faint}
                autoFocus
                editable={!renameBusy}
                autoCapitalize="none"
                autoCorrect={false}
                onSubmitEditing={() => {
                  void submitRename();
                }}
              />
              <View style={styles.overwriteRow}>
                <Text style={styles.overwriteLabel}>{t('screens.filesscreen.54')}</Text>
                <Switch
                  value={renameOverwrite}
                  onValueChange={setRenameOverwrite}
                  disabled={renameBusy}
                  accessibilityLabel={t('screens.filesscreen.54')}
                  trackColor={{ false: colors.border, true: colors.accent }}
                  thumbColor={colors.white}
                />
              </View>
              {renameConflict ? (
                <Text style={styles.dialogHint}>
                  {renameOverwrite
                    ? t('screens.filesscreen.55')
                    : t('screens.filesscreen.56')}
                </Text>
              ) : null}
              {renameError ? (
                <Text style={styles.inlineError}>{renameError}</Text>
              ) : null}
              <View style={styles.dialogActions}>
                <GhostButton
                  label={t('screens.agentpresetsscreen.8')}
                  onPress={closeRename}
                  disabled={renameBusy}
                />
                <PrimaryButton
                  label={renameBusy ? t('components.actioncardview.1') : t('screens.artifactsscreen.38')}
                  busy={renameBusy}
                  onPress={() => {
                    void submitRename();
                  }}
                  style={styles.dialogPrimary}
                />
              </View>
            </View>
          </ScrollView>
        </View>
      </Modal>

      <Modal
        visible={photoPreview !== null || photoError !== null}
        animationType="fade"
        onRequestClose={closePhotoPreview}
      >
        <View style={[styles.flex, { paddingTop: insets.top + 6 }]}>
          <View style={styles.header}>
            <View style={styles.headerSpacer} />
            <View style={styles.headerCenter}>
              <Text style={styles.headerTitle} numberOfLines={1}>
                {t('screens.filesscreen.21')} </Text>
              <Text style={styles.headerSub} numberOfLines={1}>
                {t('screens.filesscreen.57')} </Text>
            </View>
            <View style={styles.headerSpacer} />
          </View>

          <ScrollView
            style={styles.flex}
            contentContainerStyle={[
              styles.photoContent,
              { paddingBottom: insets.bottom + 24 },
            ]}
          >
            {photoError && !photoPreview ? (
              <View style={styles.previewErrorBox}>
                <Text style={styles.errorText}>{photoError}</Text>
              </View>
            ) : null}
            {photoPreview ? (
              <View style={styles.photoCard}>
                <Text
                  style={styles.photoName}
                  selectable
                  numberOfLines={2}
                >
                  {photoPreview.name}
                </Text>
                <Text style={styles.photoMeta} selectable numberOfLines={2}>
                  {photoMeta}
                </Text>
                <Image
                  source={{
                    uri: `data:${photoPreview.mediaType};base64,${photoPreview.data}`,
                  }}
                  resizeMode="contain"
                  style={styles.photoImage}
                />
              </View>
            ) : null}
            {photoError && photoPreview ? (
              <Text style={styles.inlineError}>{photoError}</Text>
            ) : null}
          </ScrollView>

          <View
            style={[
              styles.photoFooter,
              { paddingBottom: insets.bottom + 12 },
            ]}
          >
            <GhostButton
              label={t('components.attachmentimage.4')}
              onPress={closePhotoPreview}
              style={styles.photoCloseButton}
            />
          </View>
        </View>
      </Modal>

      <Modal
        visible={preview !== null}
        animationType="slide"
        onRequestClose={closePreview}
      >
        <View style={[styles.flex, { paddingTop: insets.top + 6 }]}>
          <View style={styles.header}>
            <GhostButton label={t('components.attachmentimage.4')} onPress={closePreview} />
            <View style={styles.headerCenter}>
              <Text style={styles.headerTitle} numberOfLines={1}>
                {t('screens.artifactsscreen.41')} </Text>
              <Text style={styles.headerSub} numberOfLines={1}>
                {preview?.entry.path || ''}
              </Text>
            </View>
            <View style={styles.headerSpacer} />
          </View>

          <ScrollView
            style={styles.flex}
            contentContainerStyle={[
              styles.previewContent,
              { paddingBottom: insets.bottom + 24 },
            ]}
            keyboardShouldPersistTaps="handled"
          >
            {preview ? (
              <>
                <View style={styles.card}>
                  <Text style={styles.previewPath} selectable numberOfLines={3}>
                    {preview.entry.path}
                  </Text>
                  {previewSize !== undefined ? (
                    <Text style={styles.previewMeta}>
                      {t('screens.artifactsscreen.42')}{formatBytes(previewSize)}
                    </Text>
                  ) : null}
                  {previewType ? (
                    <Text style={styles.previewMeta} selectable>
                      {t('screens.artifactsscreen.43')}{previewType}
                    </Text>
                  ) : null}
                </View>

                {preview.loading ? (
                  <View style={styles.center}>
                    <ActivityIndicator color={colors.accent} />
                    <Text style={styles.centerHint}>{t('screens.artifactsscreen.44')}</Text>
                  </View>
                ) : null}

                {preview.error ? (
                  <View style={styles.previewErrorBox}>
                    <Text style={styles.errorText}>{preview.error}</Text>
                    <GhostButton
                      label={t('components.localimage.5')}
                      onPress={() => {
                        void openPreview(preview.entry);
                      }}
                    />
                  </View>
                ) : null}

                {!preview.loading && !preview.error && preview.data ? (
                  preview.decoded?.kind === 'empty' ||
                  preview.data.bytes.length === 0 ? (
                    <View style={styles.card}>
                      <Text style={styles.binaryHint}>{t('screens.artifactsscreen.45')}</Text>
                    </View>
                  ) : preview.decoded?.kind === 'image' ? (
                    <>
                      {preview.imageUri && !imageFailed ? (
                        <View style={styles.card}>
                          <Image
                            source={{ uri: preview.imageUri }}
                            style={styles.previewImage}
                            resizeMode="contain"
                            onError={() => setImageFailed(true)}
                            accessibilityLabel={t('screens.artifactsscreen.46')}
                          />
                        </View>
                      ) : null}
                      {imageFailed ? (
                        <View style={styles.previewErrorBox}>
                          <Text style={styles.errorText}>
                            {t('screens.filesscreen.58')} </Text>
                        </View>
                      ) : null}
                    </>
                  ) : preview.decoded?.kind === 'binary' ? (
                    <View style={styles.card}>
                      <Text style={styles.binaryHint}>
                        {t('screens.filesscreen.59')} </Text>
                      <Text style={styles.previewMeta}>
                        {t('screens.artifactsscreen.42')}{formatBytes(previewSize)}
                        {previewType ? t('screens.artifactsscreen.49', { v0: previewType }) : ''}
                      </Text>
                      <Text style={styles.previewMeta}>
                        {t('screens.filesscreen.60')} </Text>
                    </View>
                  ) : (
                    <>
                      <View style={styles.previewFindRow}>
                        <TextInput
                          style={[styles.input, styles.previewFindInput]}
                          value={previewQuery}
                          onChangeText={setPreviewQuery}
                          placeholder={t('screens.filesscreen.61')}
                          placeholderTextColor={colors.faint}
                          autoCapitalize="none"
                          autoCorrect={false}
                          editable={Boolean(preview.decoded?.text)}
                          accessibilityLabel={t('screens.filesscreen.62')}
                        />
                        {previewQuery.length > 0 ? (
                          <GhostButton
                            label={t('screens.filesscreen.31')}
                            onPress={() => setPreviewQuery('')}
                            style={styles.previewSmallButton}
                          />
                        ) : null}
                      </View>
                      <Text style={styles.previewFindInfo}>
                        {previewQueryActive
                          ? previewMatches.count > 0
                            ? t('screens.filesscreen.63', { v0: previewMatches.count })
                            : t('screens.filesscreen.64')
                          : t('screens.filesscreen.65')}
                      </Text>
                      <View style={styles.segmentRow}>
                        <Pressable
                          style={[
                            styles.chip,
                            previewWrap ? styles.chipActive : null,
                          ]}
                          onPress={() => setPreviewWrap(true)}
                          accessibilityRole="button"
                          accessibilityState={{ selected: previewWrap }}
                        >
                          <Text
                            style={[
                              styles.chipText,
                              previewWrap
                                ? styles.chipTextActive
                                : null,
                            ]}
                          >
                            {t('screens.filesscreen.66')} </Text>
                        </Pressable>
                        <Pressable
                          style={[
                            styles.chip,
                            !previewWrap ? styles.chipActive : null,
                          ]}
                          onPress={() => setPreviewWrap(false)}
                          accessibilityRole="button"
                          accessibilityState={{ selected: !previewWrap }}
                        >
                          <Text
                            style={[
                              styles.chipText,
                              !previewWrap
                                ? styles.chipTextActive
                                : null,
                            ]}
                          >
                            {t('screens.filesscreen.67')} </Text>
                        </Pressable>
                      </View>
                      {preview.decoded?.truncated ? (
                        <Text style={styles.truncatedHint}>
                          {t('screens.artifactsscreen.51')} {MAX_PREVIEW_CHARS} {t('screens.artifactsscreen.52')} </Text>
                      ) : null}
                      {previewWrap ? (
                        previewTextBody
                      ) : (
                        <ScrollView
                          horizontal
                          showsHorizontalScrollIndicator
                          style={styles.previewTextBox}
                          keyboardShouldPersistTaps="handled"
                        >
                          {previewTextBody}
                        </ScrollView>
                      )}
                    </>
                  )
                ) : null}

                {saveNotice ? (
                  <View style={[styles.previewNoticeBox, styles.previewNoteGap]}>
                    <Text style={styles.noticeText}>{saveNotice}</Text>
                  </View>
                ) : null}
                {saveError ? (
                  <View style={[styles.previewErrorBox, styles.previewNoteGap]}>
                    <Text style={styles.errorText}>{saveError}</Text>
                  </View>
                ) : null}
                {openError ? (
                  <View style={[styles.previewErrorBox, styles.previewNoteGap]}>
                    <Text style={styles.errorText}>{openError}</Text>
                  </View>
                ) : null}
                {downloadState.active ? (
                  <View style={styles.previewNoteGap}>
                    <DownloadProgressBar
                      fileName={downloadState.fileName ?? ''}
                      bytes={downloadState.bytes}
                      total={downloadState.total}
                      onCancel={cancelDownload}
                    />
                  </View>
                ) : null}

                <View style={styles.previewFooter}>
                  <GhostButton
                    label={t('screens.filesscreen.68')}
                    onPress={quotePreviewToChat}
                    disabled={!preview}
                  />
                  <GhostButton
                    label={t('screens.filesscreen.69')}
                    onPress={copyPreviewPath}
                    disabled={!preview}
                  />
                  <GhostButton
                    label={sharing ? t('screens.artifactsscreen.55') : t('screens.artifactsscreen.56')}
                    onPress={() => {
                      void sharePreviewText();
                    }}
                    disabled={
                      !preview ||
                      preview.decoded?.kind !== 'text' ||
                      !previewText ||
                      sharing ||
                      sharingFile
                    }
                  />
                  <GhostButton
                    label={sharingFile ? t('files.share.busy') : t('files.share.file')}
                    onPress={() => {
                      void sharePreviewFile();
                    }}
                    disabled={
                      !preview.data ||
                      downloadState.active ||
                      saving ||
                      opening ||
                      sharing ||
                      sharingFile
                    }
                  />
                  <GhostButton
                    label={saving ? t('screens.artifactsscreen.37') : t('screens.artifactsscreen.57')}
                    onPress={() => {
                      void savePreview();
                    }}
                    disabled={
                      !preview.data ||
                      saving ||
                      downloadState.active ||
                      opening ||
                      sharing ||
                      sharingFile
                    }
                  />
                  <GhostButton
                    label={opening ? t('screens.artifactsscreen.53') : t('screens.artifactsscreen.54')}
                    onPress={() => {
                      void openPreviewWithOtherApp();
                    }}
                    disabled={
                      !preview.data ||
                      opening ||
                      downloadState.active ||
                      saving ||
                      sharing ||
                      sharingFile
                    }
                  />
                  <GhostButton
                    label={t('files.viewer.open')}
                    onPress={openPreviewInViewer}
                    disabled={!preview || downloadState.active || saving || opening}
                  />
                  <GhostButton label={t('components.attachmentimage.4')} onPress={closePreview} />
                </View>
              </>
            ) : null}
          </ScrollView>
        </View>
      </Modal>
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
  headerSpacer: {
    width: 60,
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
    backgroundColor: theme.mode === 'dark' ? '#12302A' : '#E6F6EE',
    borderColor: colors.success,
    borderRadius: radius.sm,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 10,
    marginHorizontal: 12,
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  noticeText: {
    color: colors.success,
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
  },
  noticeDismiss: {
    minHeight: 30,
    paddingHorizontal: 10,
  },
  content: {
    padding: 12,
  },
  currentPath: {
    color: colors.muted,
    fontFamily: 'monospace',
    fontSize: 11,
    lineHeight: 16,
    marginBottom: 8,
  },
  toolbar: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.md,
    borderWidth: 1,
    gap: 8,
    marginBottom: 10,
    padding: 10,
  },
  toolbarRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  filterRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  filterInput: {
    flex: 1,
    fontSize: 13,
    marginTop: 0,
    paddingVertical: 7,
  },
  segmentRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  segmentLabel: {
    color: colors.muted,
    fontSize: 11,
    marginRight: 2,
  },
  chip: {
    borderColor: colors.border,
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  chipActive: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  chipText: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '600',
  },
  chipTextActive: {
    color: colors.accent,
  },
  statsRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  statsText: {
    color: colors.muted,
    fontSize: 11,
  },
  toolButton: {
    minHeight: 32,
    paddingHorizontal: 10,
  },
  hiddenRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  hiddenLabel: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '600',
  },
  writesRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'space-between',
    marginTop: 4,
  },
  writesInfo: {
    flex: 1,
    gap: 2,
  },
  writesHint: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 15,
  },
  writesErrorRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'space-between',
    marginTop: 2,
  },
  writesError: {
    color: colors.danger,
    flex: 1,
    fontSize: 11,
    lineHeight: 15,
  },
  writesRetry: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '600',
  },
  empty: {
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingVertical: 40,
  },
  emptyTitle: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '600',
  },
  emptyHint: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 6,
    textAlign: 'center',
  },
  emptyAction: {
    marginTop: 12,
    minHeight: 32,
    paddingHorizontal: 12,
  },
  truncated: {
    color: colors.faint,
    fontSize: 11,
    paddingVertical: 8,
    textAlign: 'center',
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
  backdrop: {
    backgroundColor: 'rgba(0,0,0,0.6)',
    flex: 1,
  },
  backdropContent: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 24,
  },
  dialog: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: 18,
  },
  dialogTitle: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '700',
  },
  dialogHint: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 8,
  },
  input: {
    backgroundColor: colors.bg,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    color: colors.text,
    fontSize: 14,
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  textArea: {
    minHeight: 110,
  },
  overwriteRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 12,
  },
  overwriteLabel: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '500',
  },
  inlineError: {
    color: colors.danger,
    fontSize: 12,
    lineHeight: 17,
    marginTop: 10,
  },
  dialogActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'flex-end',
    marginTop: 16,
  },
  dialogPrimary: {
    minHeight: 36,
    paddingHorizontal: 18,
  },
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.md,
    borderWidth: 1,
    marginBottom: 10,
    padding: 12,
  },
  previewContent: {
    padding: 12,
  },
  previewPath: {
    color: colors.text,
    fontFamily: 'monospace',
    fontSize: 11,
    lineHeight: 16,
  },
  previewMeta: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 17,
    marginTop: 4,
  },
  previewErrorBox: {
    alignItems: 'center',
    backgroundColor: colors.dangerSoft,
    borderRadius: radius.sm,
    flexDirection: 'row',
    gap: 10,
    padding: 10,
  },
  previewNoticeBox: {
    backgroundColor: theme.mode === 'dark' ? '#12302A' : '#E6F6EE',
    borderColor: colors.success,
    borderRadius: radius.sm,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  previewNoteGap: {
    marginTop: 10,
  },
  previewFindRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  previewFindInput: {
    flex: 1,
    fontSize: 13,
    marginTop: 0,
    paddingVertical: 7,
  },
  previewSmallButton: {
    minHeight: 32,
    paddingHorizontal: 10,
  },
  previewFindInfo: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 16,
    marginBottom: 8,
    marginTop: 6,
  },
  previewTextBox: {
    borderRadius: radius.sm,
  },
  previewTextNoWrap: {
    flexShrink: 0,
  },
  previewMatch: {
    backgroundColor: colors.warning,
    color: theme.mode === 'dark' ? '#1A1205' : colors.white,
    fontWeight: '600',
  },
  binaryHint: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
  },
  truncatedHint: {
    backgroundColor: colors.accentSoft,
    borderRadius: radius.sm,
    color: colors.text,
    fontSize: 11,
    lineHeight: 16,
    marginBottom: 8,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  previewText: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.sm,
    color: colors.text,
    fontFamily: 'monospace',
    fontSize: 11,
    lineHeight: 16,
    padding: 10,
  },
  previewImage: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.sm,
    height: 280,
    width: '100%',
  },
  previewFooter: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    justifyContent: 'center',
    marginTop: 14,
  },
  photoContent: {
    padding: 12,
  },
  photoCard: {
    backgroundColor: colors.surfaceAlt,
    borderColor: colors.border,
    borderRadius: radius.md,
    borderWidth: 1,
    padding: 12,
  },
  photoName: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '700',
    lineHeight: 20,
  },
  photoMeta: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 4,
  },
  photoImage: {
    backgroundColor: colors.bg,
    borderRadius: radius.sm,
    height: 360,
    marginTop: 10,
    width: '100%',
  },
  photoFooter: {
    alignItems: 'center',
    borderTopColor: colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  photoCloseButton: {
    minHeight: 40,
    paddingHorizontal: 24,
  },
});
};
