import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useNavigation } from '@react-navigation/native';
import {
  errorCodes,
  isErrorWithCode,
  keepLocalCopy,
  pick,
} from '@react-native-documents/picker';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type DimensionValue,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Badge, GhostButton, PrimaryButton } from '../components/ui';
import { errorText } from '../core/errors';
import {
  fileExists,
  hashFileIncremental,
  openStreamFile,
  unlinkFile,
} from '../core/streamFile';
import type { RootStackParamList } from '../navigation/types';
import { useApp } from '../state/AppContext';
import {
  clearUploadResume,
  readUploadResume,
  writeUploadResume,
  type UploadResumeRecord as ResumeRecord,
} from '../storage/uploadResume';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import { defaultTranslate, useI18n, type TranslateFn } from '../i18n';
import { SharedQueueCard } from './components/upload/SharedQueueCard';
import {
  removeSharedEntriesByPath,
  removeSharedEntry,
  type SharedUploadEntry,
} from './components/upload/shareQueue';
import { useSharedQueue } from './components/upload/useSharedQueue';
import { createUploadBackground } from './components/upload/uploadBackground';
import {
  errorCode,
  normalizeDestPath,
  runStreamUpload,
} from './components/upload/uploadRunner';

interface PickedFile {
  name: string;
  mime: string;
  localUri: string;
  size: number;
  fileHash: string;
  source: 'picker' | 'shared';
  sharedId?: string;
}

interface UploadProgressState {
  uploadId: string;
  name: string;
  size: number;
  nextIndex: number;
  receivedBytes: number;
  totalChunks: number;
  chunkSize: number;
}

interface UploadResultState {
  name: string;
  path: string;
  bytes: number;
}

type BusyAction = 'pick' | 'resume' | 'abandon' | null;

/** 把上传错误码翻成用户能看懂的中文提示（宿主原话优先的兜底）。 */
function uploadErrorText(
  error: unknown,
  t: TranslateFn = defaultTranslate,
): string {
  const code = errorCode(error);
  switch (code) {
    case 'incomplete':
      return t('upload.error.incomplete');
    case 'window-exceeded':
      return t('upload.error.windowExceeded');
    case 'bad-offset':
      return t('upload.error.badOffset');
    case 'wire-mismatch':
      return t('upload.error.wireMismatch');
    case 'unknown-upload':
      return t('upload.error.unknownUpload');
    case 'out-of-order':
      return t('upload.error.outOfOrder');
    case 'empty-chunk':
      return t('upload.stream.emptyChunk');
    case 'no-ack':
      return t('screens.uploadscreen.12');
    case 'E_STREAM_NOT_FOUND':
      return t('upload.stream.notFound');
    case 'E_STREAM_EOF':
      return t('upload.stream.eof');
    case 'E_STREAM_BAD_RANGE':
    case 'E_STREAM_READ':
      return t('upload.stream.readFailed', { error: errorText(error) });
    default: {
      const text = errorText(error);
      return text || t('upload.error.failed');
    }
  }
}

function formatBytes(value: number | undefined): string {
  const bytes = Math.max(0, Number(value) || 0);
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}


function FieldRow({
  label,
  value,
  selectable,
}: {
  label: string;
  value: string;
  selectable?: boolean;
}) {
  const styles = useThemedStyles(createStyles);

  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue} selectable={selectable}>
        {value}
      </Text>
    </View>
  );
}

export function UploadScreen() {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const { client } = useApp();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const insets = useSafeAreaInsets();
  const sharedQueue = useSharedQueue();
  const background = useMemo(
    () => createUploadBackground({ t, platform: Platform.OS }),
    [t],
  );

  const [resume, setResume] = useState<ResumeRecord | null>(null);
  const [loadingResume, setLoadingResume] = useState(true);
  const [picked, setPicked] = useState<PickedFile | null>(null);
  const [destPath, setDestPath] = useState('');
  const [progress, setProgress] = useState<UploadProgressState | null>(null);
  const [result, setResult] = useState<UploadResultState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<BusyAction>(null);
  const [uploading, setUploading] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  const mountedRef = useRef(true);
  const lockRef = useRef(false);
  const cancellingRef = useRef(false);
  const runTokenRef = useRef(0);
  const activeUploadIdRef = useRef<string | null>(null);
  const selectSharedRef = useRef<(entry: SharedUploadEntry) => void>(
    () => undefined,
  );
  const autoPrefillRef = useRef<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    let alive = true;
    void (async () => {
      const record = await readUploadResume();
      if (alive && mountedRef.current) {
        setResume(record);
        if (record?.destPath) {
          setDestPath(record.destPath);
        }
        setLoadingResume(false);
      }
    })();
    return () => {
      alive = false;
      mountedRef.current = false;
    };
  }, []);

  const chooseFile = async () => {
    if (lockRef.current || cancellingRef.current) {
      return;
    }
    if (!client) {
      setError(t('screens.uploadscreen.1'));
      return;
    }
    lockRef.current = true;
    setBusy('pick');
    setError(null);
    setNotice(null);
    setResult(null);
    const previous = picked;
    try {
      const responses = await pick({ allowMultiSelection: false }).catch(
        (err: unknown) => {
          if (
            isErrorWithCode(err) &&
            err.code === errorCodes.OPERATION_CANCELED
          ) {
            return null;
          }
          throw err;
        },
      );
      if (!responses || !mountedRef.current) {
        return;
      }
      const item = responses[0];
      if (!item) {
        return;
      }
      const rawName = item.name ? item.name.trim() : '';
      const name = rawName || t('screens.uploadscreen.2');
      const copies = await keepLocalCopy({
        files: [{ uri: item.uri, fileName: name }],
        destination: 'cachesDirectory',
      });
      const copy = copies[0];
      if (!mountedRef.current) {
        if (copy && copy.status === 'success') {
          void unlinkFile(copy.localUri);
        }
        return;
      }
      if (!copy) {
        throw new Error(t('screens.uploadscreen.3'));
      }
      if (copy.status !== 'success') {
        throw new Error(t('screens.uploadscreen.4', { v0: copy.copyError || t('common.unknownError') }));
      }
      const localUri = copy.localUri;
      let hashResult: { hash: string; size: number };
      try {
        hashResult = await hashFileIncremental(localUri);
      } catch (err) {
        void unlinkFile(localUri);
        throw new Error(
          t('upload.stream.hashFailed', { error: errorText(err) }),
        );
      }
      if (!mountedRef.current) {
        void unlinkFile(localUri);
        return;
      }
      activeUploadIdRef.current = null;
      setPicked({
        name,
        mime: item.type || t('screens.deviceprofilescreen.9'),
        localUri,
        size: hashResult.size,
        fileHash: hashResult.hash,
        source: 'picker',
      });
      setProgress(null);
      if (
        previous &&
        previous.localUri !== localUri &&
        previous.source !== 'shared' &&
        (!resume || resume.localUri !== previous.localUri)
      ) {
        void unlinkFile(previous.localUri);
      }
    } catch (err) {
      if (
        isErrorWithCode(err) &&
        err.code === errorCodes.OPERATION_CANCELED
      ) {
        return;
      }
      if (mountedRef.current) {
        setError(errorText(err));
      }
    } finally {
      lockRef.current = false;
      if (mountedRef.current) {
        setBusy(null);
      }
    }
  };

  const continueFromResume = async (record: ResumeRecord) => {
    if (!client) {
      setError(t('screens.uploadscreen.1'));
      return;
    }
    if (lockRef.current || cancellingRef.current) {
      return;
    }
    lockRef.current = true;
    setBusy('resume');
    setError(null);
    setNotice(null);
    setResult(null);
    let file: PickedFile | null = null;
    try {
      const exists = await fileExists(record.localUri);
      if (!mountedRef.current) {
        return;
      }
      if (!exists) {
        setError(t('screens.uploadscreen.6'));
        return;
      }
      let hashResult: { hash: string; size: number };
      try {
        hashResult = await hashFileIncremental(record.localUri);
      } catch (err) {
        if (mountedRef.current) {
          setError(t('screens.uploadscreen.7', { v0: errorText(err) }));
        }
        return;
      }
      if (!mountedRef.current) {
        return;
      }
      if (
        (record.fileHash && record.fileHash !== hashResult.hash) ||
        record.size !== hashResult.size
      ) {
        setError(t('screens.uploadscreen.8'));
        return;
      }
      file = {
        name: record.name,
        mime: t('screens.deviceprofilescreen.9'),
        localUri: record.localUri,
        size: hashResult.size,
        fileHash: hashResult.hash,
        source: record.source === 'shared' ? 'shared' : 'picker',
        ...(record.sharedId ? { sharedId: record.sharedId } : {}),
      };
      const previous = picked;
      if (
        previous &&
        previous.localUri !== file.localUri &&
        previous.source !== 'shared' &&
        (!resume || resume.localUri !== previous.localUri)
      ) {
        void unlinkFile(previous.localUri);
      }
      setPicked(file);
      setProgress(null);
    } catch (err) {
      if (mountedRef.current) {
        setError(errorText(err));
      }
    } finally {
      lockRef.current = false;
      if (mountedRef.current) {
        setBusy(null);
      }
    }
    if (file && mountedRef.current) {
      await runUpload(file, record);
    }
  };

  const selectSharedEntry = async (entry: SharedUploadEntry) => {
    if (lockRef.current || cancellingRef.current || uploading) {
      return;
    }
    if (picked?.source === 'shared' && picked.sharedId === entry.id) {
      return;
    }
    if (!client) {
      setError(t('screens.uploadscreen.1'));
      return;
    }
    lockRef.current = true;
    setBusy('pick');
    setError(null);
    setNotice(null);
    setResult(null);
    const previous = picked;
    let tempCopyUri: string | null = null;
    try {
      let localUri = entry.localPath
        ? entry.localPath.startsWith('file://')
          ? entry.localPath
          : `file://${entry.localPath}`
        : '';
      let exists = localUri ? await fileExists(localUri) : false;
      if (!exists && entry.uri) {
        try {
          const copies = await keepLocalCopy({
            files: [{ uri: entry.uri, fileName: entry.name }],
            destination: 'cachesDirectory',
          });
          const copy = copies[0];
          if (copy && copy.status === 'success') {
            localUri = copy.localUri;
            tempCopyUri = localUri;
            exists = true;
          }
        } catch {
          exists = false;
        }
      }
      if (!mountedRef.current) {
        if (tempCopyUri) {
          void unlinkFile(tempCopyUri);
        }
        return;
      }
      if (!localUri || !exists) {
        throw new Error(t('upload.share.unsupported'));
      }
      let hashResult: { hash: string; size: number };
      try {
        hashResult = await hashFileIncremental(localUri);
      } catch (err) {
        if (tempCopyUri) {
          void unlinkFile(tempCopyUri);
        }
        throw new Error(
          t('upload.stream.hashFailed', { error: errorText(err) }),
        );
      }
      if (!mountedRef.current) {
        if (tempCopyUri) {
          void unlinkFile(tempCopyUri);
        }
        return;
      }
      activeUploadIdRef.current = null;
      setPicked({
        name: entry.name || t('screens.uploadscreen.2'),
        mime: entry.mimeType || t('screens.deviceprofilescreen.9'),
        localUri,
        size: hashResult.size,
        fileHash: hashResult.hash,
        source: 'shared',
        sharedId: entry.id,
      });
      setProgress(null);
      if (
        previous &&
        previous.localUri !== localUri &&
        previous.source !== 'shared'
      ) {
        void unlinkFile(previous.localUri);
      }
    } catch (err) {
      if (mountedRef.current) {
        setError(errorText(err));
      }
    } finally {
      lockRef.current = false;
      if (mountedRef.current) {
        setBusy(null);
      }
    }
  };

  selectSharedRef.current = entry => {
    void selectSharedEntry(entry);
  };

  useEffect(() => {
    if (
      !client ||
      loadingResume ||
      picked ||
      uploading ||
      result ||
      busy !== null ||
      lockRef.current
    ) {
      return;
    }
    const first = sharedQueue[0];
    if (!first || autoPrefillRef.current === first.id) {
      return;
    }
    autoPrefillRef.current = first.id;
    selectSharedRef.current(first);
  }, [client, sharedQueue, loadingResume, picked, uploading, result, busy]);

  const abandonResume = async () => {
    if (!resume || lockRef.current || cancellingRef.current) {
      return;
    }
    lockRef.current = true;
    setBusy('abandon');
    setError(null);
    setNotice(null);
    const record = resume;
    try {
      if (client) {
        try {
          await client.uploadAbort(record.uploadId);
        } catch {
          // 放弃续传以本地清理为主，宿主不可达不阻塞
        }
      }
      await clearUploadResume();
      const matchingPicked =
        picked &&
        (picked.localUri === record.localUri ||
          (Boolean(picked.fileHash) && picked.fileHash === record.fileHash));
      if (record.sharedId) {
        removeSharedEntry(record.sharedId);
      }
      if (matchingPicked && picked?.sharedId) {
        removeSharedEntry(picked.sharedId);
      }
      removeSharedEntriesByPath(record.localUri);
      if (matchingPicked && picked) {
        const uris = new Set<string>([record.localUri, picked.localUri]);
        for (const uri of uris) {
          void unlinkFile(uri);
        }
        removeSharedEntriesByPath(picked.localUri);
        setPicked(null);
      } else if (
        record.localUri &&
        (!picked || picked.localUri !== record.localUri)
      ) {
        void unlinkFile(record.localUri);
      }
      if (progress && progress.uploadId === record.uploadId) {
        setProgress(null);
      }
      if (activeUploadIdRef.current === record.uploadId) {
        activeUploadIdRef.current = null;
      }
      setResume(null);
      if (mountedRef.current) {
        setNotice(t('screens.uploadscreen.9'));
      }
    } finally {
      lockRef.current = false;
      if (mountedRef.current) {
        setBusy(null);
      }
    }
  };

  const cancelUpload = async () => {
    if (cancellingRef.current || busy !== null) {
      return;
    }
    cancellingRef.current = true;
    const uploadId =
      activeUploadIdRef.current ??
      progress?.uploadId ??
      resume?.uploadId ??
      null;
    const pickedUri = picked?.localUri ?? null;
    const resumeUri = resume?.localUri ?? null;
    const sharedIds = new Set<string>();
    if (picked?.sharedId) {
      sharedIds.add(picked.sharedId);
    }
    if (resume?.sharedId) {
      sharedIds.add(resume.sharedId);
    }
    // 让正在跑的上传循环失效
    runTokenRef.current += 1;
    lockRef.current = true;
    setCancelling(true);
    setError(null);
    setNotice(null);
    let abortError: string | null = null;
    try {
      if (client && uploadId) {
        try {
          await client.uploadAbort(uploadId);
        } catch (err) {
          abortError = errorText(err);
        }
      }
      await clearUploadResume();
      const uris = new Set<string>();
      if (pickedUri) {
        uris.add(pickedUri);
      }
      if (resumeUri) {
        uris.add(resumeUri);
      }
      for (const uri of uris) {
        await unlinkFile(uri);
      }
      for (const id of sharedIds) {
        removeSharedEntry(id);
      }
      if (pickedUri) {
        removeSharedEntriesByPath(pickedUri);
      }
      if (resumeUri) {
        removeSharedEntriesByPath(resumeUri);
      }
      void background.stop();
      // 再清一次，确保不会残留旧循环已排队的写入
      await clearUploadResume();
      activeUploadIdRef.current = null;
      if (mountedRef.current) {
        setResume(null);
        setProgress(null);
        setPicked(null);
        setResult(null);
        setUploading(false);
        setNotice(
          abortError
            ? t('screens.uploadscreen.10', { v0: abortError })
            : t('screens.uploadscreen.11'),
        );
      }
    } finally {
      lockRef.current = false;
      cancellingRef.current = false;
      if (mountedRef.current) {
        setCancelling(false);
        setUploading(false);
      }
    }
  };

  const runUpload = async (
    file: PickedFile,
    resumeFrom: ResumeRecord | null,
  ) => {
    if (!client) {
      setError(t('screens.uploadscreen.1'));
      return;
    }
    if (lockRef.current) {
      return;
    }
    const api = client;
    lockRef.current = true;
    const token = runTokenRef.current + 1;
    runTokenRef.current = token;
    setUploading(true);
    setError(null);
    setNotice(null);
    setResult(null);

    const alive = () => mountedRef.current && runTokenRef.current === token;

    if (
      resumeFrom &&
      resumeFrom.localUri &&
      resumeFrom.localUri !== file.localUri
    ) {
      // 新选的文件副本已缓存到本地，旧缓存副本可以清掉
      void unlinkFile(resumeFrom.localUri);
    }

    try {
      const outcome = await runStreamUpload({
        client: api,
        file: {
          name: file.name,
          size: file.size,
          localUri: file.localUri,
          fileHash: file.fileHash,
          source: file.source,
          ...(file.sharedId ? { sharedId: file.sharedId } : {}),
        },
        destPath,
        resumeFrom,
        openStream: (localUri, sizeHint) =>
          openStreamFile(localUri, sizeHint),
        writeResume: writeUploadResume,
        clearResume: clearUploadResume,
        background,
        isActive: alive,
        onUploadId: id => {
          activeUploadIdRef.current = id;
        },
        onResumeCleared: () => {
          if (mountedRef.current) {
            setResume(null);
            setProgress(null);
          }
        },
        onProgress: (snapshot, record) => {
          if (mountedRef.current) {
            setResume(record);
            setProgress(snapshot);
          }
        },
        errorMessage: err => uploadErrorText(err, t),
      });
      if (outcome.status === 'done') {
        activeUploadIdRef.current = null;
        if (file.localUri) {
          await unlinkFile(file.localUri);
        }
        if (file.sharedId) {
          removeSharedEntry(file.sharedId);
        } else {
          removeSharedEntriesByPath(file.localUri);
        }
        if (alive()) {
          setResume(null);
          setProgress(null);
          setResult(outcome.result);
        }
      }
    } catch (err) {
      if (alive()) {
        setError(uploadErrorText(err, t));
      }
    } finally {
      if (runTokenRef.current === token) {
        lockRef.current = false;
        if (mountedRef.current) {
          setUploading(false);
        }
      }
    }
  };

  const currentDestPath = normalizeDestPath(destPath);
  const matchingResume =
    picked &&
    resume &&
    resume.fileHash &&
    resume.fileHash === picked.fileHash &&
    normalizeDestPath(resume.destPath) === currentDestPath
      ? resume
      : null;

  const startFromPicked = () => {
    if (!picked) {
      return;
    }
    if (!client) {
      setError(t('screens.uploadscreen.1'));
      return;
    }
    const match =
      resume &&
      resume.fileHash &&
      resume.fileHash === picked.fileHash &&
      normalizeDestPath(resume.destPath) === currentDestPath
        ? resume
        : null;
    void runUpload(picked, match);
  };

  const locked = uploading || cancelling || busy !== null;
  const percent = progress
    ? progress.size <= 0
      ? 100
      : Math.min(
          100,
          Math.floor((progress.receivedBytes / progress.size) * 100),
        )
    : 0;

  return (
    <View style={[styles.flex, { paddingTop: insets.top + 6 }]}>
      <View style={styles.header}>
        <GhostButton label={t('screens.agentpresetsscreen.11')} onPress={() => navigation.goBack()} />
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>{t('screens.uploadscreen.2')}</Text>
          <Text style={styles.headerSub}>{t('screens.uploadscreen.13')}</Text>
        </View>
        <Badge
          label={
            uploading
              ? t('screens.uploadscreen.14')
              : result
                ? t('screens.uploadscreen.15')
                : picked
                  ? t('screens.uploadscreen.16')
                  : t('screens.uploadscreen.17')
          }
          tone={
            uploading
              ? 'accent'
              : result
                ? 'success'
                : picked
                  ? 'success'
                  : 'neutral'
          }
        />
      </View>

      {!client ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>
            {t('screens.uploadscreen.18')} </Text>
        </View>
      ) : null}
      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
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
          { paddingBottom: insets.bottom + 28 },
        ]}
      >
        {sharedQueue.length > 0 ? (
          <SharedQueueCard
            entries={sharedQueue}
            selectedId={
              picked?.source === 'shared' ? picked.sharedId ?? null : null
            }
            onSelect={entry => {
              autoPrefillRef.current = entry.id;
              selectSharedRef.current(entry);
            }}
            disabled={locked}
          />
        ) : null}

        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t('screens.uploadscreen.19')}</Text>
          <Text style={styles.cardHint}>
            {t('screens.uploadscreen.20')}
          </Text>
          <Text style={styles.cardHint}>
            {t('screens.uploadscreen.21')} </Text>
          <Text style={styles.cardHint}>{t('upload.stream.hint')}</Text>
          {Platform.OS === 'ios' ? (
            <Text style={styles.cardHint}>
              {t('upload.background.iosHint')}
            </Text>
          ) : null}
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t('screens.uploadscreen.22')}</Text>
          <Text style={styles.cardHint}>
            {t('screens.uploadscreen.23')} </Text>
          <TextInput
            style={styles.input}
            value={destPath}
            onChangeText={setDestPath}
            placeholder={t('screens.uploadscreen.24')}
            placeholderTextColor={colors.faint}
            editable={!locked}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Text style={styles.mutedText}>
            {currentDestPath
              ? t('screens.uploadscreen.25', { v0: currentDestPath })
              : t('screens.uploadscreen.26')}
          </Text>
        </View>

        {loadingResume ? (
          <View style={styles.loadingRow}>
            <ActivityIndicator color={colors.accent} size="small" />
            <Text style={styles.loadingText}>{t('screens.uploadscreen.27')}</Text>
          </View>
        ) : null}

        {resume && !uploading && !result && !progress ? (
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <Text style={styles.cardTitle}>{t('screens.uploadscreen.28')}</Text>
              <Badge label={t('screens.uploadscreen.29')} tone="accent" />
            </View>
            <Text style={styles.lineText}>
              {t('screens.uploadscreen.30', { v0: resume.name, v1: resume.receivedBytes, v2: resume.size })}
            </Text>
            <Text style={styles.mutedText}>
              {t('screens.uploadscreen.31', { v0: resume.nextIndex, v1: formatBytes(
                resume.chunkSize,
              ), v2: resume.destPath || t('upload.defaultInbox') })}
            </Text>
            <PrimaryButton
              label={busy === 'resume' ? t('screens.schedulesscreen.46') : t('screens.uploadscreen.32')}
              onPress={() => void continueFromResume(resume)}
              busy={busy === 'resume'}
              disabled={locked || !client}
            />
            <GhostButton
              label={busy === 'abandon' ? t('screens.uploadscreen.33') : t('screens.uploadscreen.34')}
              onPress={() => void abandonResume()}
              disabled={locked}
              tone="danger"
            />
          </View>
        ) : null}

        {!result ? (
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <Text style={styles.cardTitle}>{t('screens.uploadscreen.35')}</Text>
              <Badge
                label={picked ? t('screens.uploadscreen.36') : t('screens.uploadscreen.37')}
                tone={picked ? 'success' : 'neutral'}
              />
            </View>
            <Text style={styles.mutedText}>
              {picked
                ? t('screens.uploadscreen.38')
                : t('screens.uploadscreen.39')}
            </Text>
            <GhostButton
              label={busy === 'pick' ? t('screens.schedulesscreen.46') : t('screens.uploadscreen.35')}
              onPress={() => void chooseFile()}
              disabled={locked || !client}
            />
            {picked ? (
              <View style={styles.fileBox}>
                <Text style={styles.fileName} numberOfLines={2}>
                  {picked.name}
                </Text>
                <FieldRow label={t('screens.uploadscreen.40')} value={formatBytes(picked.size)} />
                <FieldRow label={t('screens.filesscreen.32')} value={picked.mime || t('screens.deviceprofilescreen.9')} />
                <FieldRow
                  label={t('screens.uploadscreen.41')}
                  value={
                    picked.source === 'shared'
                      ? t('upload.share.source')
                      : t('screens.uploadscreen.42')
                  }
                />
                {picked.source === 'shared' ? (
                  <Text style={styles.mutedText}>
                    {t('upload.share.prefill', { name: picked.name })}
                  </Text>
                ) : null}
              </View>
            ) : null}
            {picked ? (
              <PrimaryButton
                label={
                  uploading
                    ? t('screens.uploadscreen.43')
                    : matchingResume
                      ? t('screens.uploadscreen.44')
                      : t('screens.uploadscreen.45')
                }
                onPress={startFromPicked}
                busy={uploading}
                disabled={locked || !client}
              />
            ) : null}
          </View>
        ) : null}

        {progress && !result ? (
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <Text style={styles.cardTitle}>{t('screens.uploadscreen.46')}</Text>
              <Badge
                label={uploading ? t('screens.uploadscreen.14') : error ? t('screens.uploadscreen.47') : t('screens.uploadscreen.48')}
                tone={uploading ? 'accent' : error ? 'danger' : 'warning'}
              />
            </View>
            <Text style={styles.fileName} numberOfLines={2}>
              {progress.name}
            </Text>
            <View style={styles.progressTrack}>
              <View
                style={[
                  styles.progressFill,
                  !uploading && error ? styles.progressFillError : null,
                  { width: `${percent}%` as DimensionValue },
                ]}
              />
            </View>
            <Text style={styles.progressText}>
              {t('screens.uploadscreen.49', { v0: progress.receivedBytes, v1: progress.size, v2: percent })}
            </Text>
            <Text style={styles.progressText}>
              {progress.totalChunks > 0
                ? t('screens.uploadscreen.50', { v0: Math.min(
                    progress.nextIndex + 1,
                    progress.totalChunks,
                  ), v1: progress.totalChunks, v2: formatBytes(
                    progress.chunkSize,
                  ) })
                : t('screens.uploadscreen.51')}
            </Text>
            {uploading ? (
              <Text style={styles.mutedText}>
                {Platform.OS === 'android'
                  ? t('upload.background.keepAliveHint')
                  : t('upload.background.iosHint')}
              </Text>
            ) : null}
            <GhostButton
              label={cancelling ? t('screens.jobsscreen.19') : t('screens.uploadscreen.52')}
              onPress={() => void cancelUpload()}
              disabled={cancelling || busy !== null}
              tone="danger"
            />
          </View>
        ) : null}

        {result ? (
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <Text style={styles.cardTitle}>{t('screens.uploadscreen.53')}</Text>
              <Badge label={t('screens.uploadscreen.54')} tone="success" />
            </View>
            <Text style={styles.resultTitle}>
              {t('screens.uploadscreen.55', { v0: result.name })}
            </Text>
            <FieldRow label={t('screens.uploadscreen.56')} value={result.path} selectable />
            <FieldRow label={t('screens.uploadscreen.40')} value={formatBytes(result.bytes)} />
            <PrimaryButton
              label={t('screens.uploadscreen.57')}
              onPress={() => {
                setResult(null);
                setPicked(null);
                setProgress(null);
                setError(null);
                setNotice(null);
              }}
              disabled={locked}
            />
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
    fontSize: 16,
    fontWeight: '600',
  },
  headerSub: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 2,
  },
  errorBox: {
    alignItems: 'center',
    backgroundColor: colors.dangerSoft,
    borderColor: colors.danger,
    borderRadius: radius.md,
    borderWidth: 1,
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
    borderRadius: radius.md,
    flexDirection: 'row',
    gap: 10,
    marginHorizontal: 12,
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  noticeText: {
    color: colors.accent,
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
    gap: 10,
    padding: 12,
  },
  loadingRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 4,
  },
  loadingText: {
    color: colors.muted,
    fontSize: 12,
  },
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.lg,
    borderWidth: 1,
    gap: 8,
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
    fontSize: 15,
    fontWeight: '600',
  },
  cardHint: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
  },
  input: {
    backgroundColor: colors.bg,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    color: colors.text,
    fontSize: 13,
    marginTop: 8,
    minHeight: 42,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  mutedText: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
  },
  lineText: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 19,
  },
  fileBox: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.sm,
    gap: 6,
    padding: 10,
  },
  fileName: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 20,
  },
  row: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: 10,
  },
  rowLabel: {
    color: colors.muted,
    fontSize: 12,
    paddingTop: 1,
    width: 64,
  },
  rowValue: {
    color: colors.text,
    flex: 1,
    fontSize: 12,
    lineHeight: 18,
  },
  progressTrack: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.pill,
    height: 8,
    overflow: 'hidden',
  },
  progressFill: {
    backgroundColor: colors.accent,
    borderRadius: radius.pill,
    height: 8,
  },
  progressFillError: {
    backgroundColor: colors.warning,
  },
  progressText: {
    color: colors.text,
    fontSize: 12,
    lineHeight: 18,
  },
  resultTitle: {
    color: colors.success,
    fontSize: 14,
    fontWeight: '700',
    lineHeight: 20,
  },
});
};
