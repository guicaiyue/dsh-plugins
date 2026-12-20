import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  ToastAndroid,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Badge, GhostButton } from '../components/ui';
import { b64Encode, utf8Decode } from '../core/bytes';
import { errorText } from '../core/errors';
import {
  archiveFileName,
  openLocalFileWithSystem,
  saveBytesToDownloads,
  saveLocalFileToDownloads,
} from '../core/fileSave';
import { shareLocalFile, shareText } from '../core/fileShare';
import { looksBinary } from '../core/preview';
import type { RootStackParamList } from '../navigation/types';
import { useApp } from '../state/AppContext';
import type {
  MessageItem,
  PresentedFile,
  SessionArtifactStat,
  SessionFileBytesBody,
} from '../types/api';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import { defaultTranslate, useI18n, type TranslateFn } from '../i18n';
import { DownloadProgressBar } from './components/fileViewer/DownloadProgressBar';
import {
  downloadErrorMessage,
  shareErrorMessage,
} from './components/fileViewer/fileActionErrors';
import { useStreamDownload } from './components/fileViewer/useStreamDownload';
import { detectMediaKind, openErrorMessage } from './components/fileHelpers';

/** 文件预览最长字符数：超过就截断，避免把整个大文件塞进 Text。 */
const MAX_PREVIEW_CHARS = 20000;

const TEXT_EXTENSIONS = new Set([
  'md',
  'markdown',
  'txt',
  'text',
  'log',
  'json',
  'jsonl',
  'csv',
  'tsv',
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'css',
  'scss',
  'less',
  'html',
  'htm',
  'xml',
  'svg',
  'yml',
  'yaml',
  'toml',
  'ini',
  'sh',
  'py',
  'go',
  'rs',
  'java',
  'kt',
  'swift',
  'c',
  'h',
  'cpp',
  'hpp',
]);

/** 这些扩展名按图片预览（svg 仍走文本预览）。 */
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp']);


const TEXT_CONTENT_TYPES = new Set([
  'application/json',
  'application/xml',
  'application/javascript',
  'application/x-javascript',
  'application/typescript',
  'application/x-yaml',
  'application/yaml',
  'application/toml',
  'application/x-sh',
  'application/sql',
  'image/svg+xml',
]);

const MIME_BY_EXTENSION: Record<string, string> = {
  txt: 'text/plain',
  text: 'text/plain',
  md: 'text/markdown',
  markdown: 'text/markdown',
  json: 'application/json',
  jsonl: 'application/json',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  html: 'text/html',
  htm: 'text/html',
  xml: 'application/xml',
  yml: 'application/x-yaml',
  yaml: 'application/yaml',
  js: 'application/javascript',
  mjs: 'application/javascript',
  cjs: 'application/javascript',
  ts: 'application/typescript',
  tsx: 'application/typescript',
  pdf: 'application/pdf',
  zip: 'application/zip',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
};

interface DecodedPreview {
  binary: boolean;
  text: string;
  truncated: boolean;
  image: boolean;
}

interface ArtifactFile extends PresentedFile {
  /** 该文件首次出现时所在的消息轮次；缺失表示未标注。 */
  turn?: number;
}

interface ArtifactGroup {
  key: string;
  label: string;
  files: ArtifactFile[];
}

interface FilePreviewState {
  path: string;
  loading: boolean;
  error: string | null;
  data: SessionFileBytesBody | null;
  decoded: DecodedPreview | null;
  /** 图片预览用的 data URI；非图片或空文件为 null。 */
  imageUri: string | null;
}

function baseName(filePath: string): string {
  const parts = filePath.split('/').filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : filePath;
}

function formatBytes(value: number | undefined): string {
  const bytes = Math.max(0, Number(value) || 0);
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** 保存时的 MIME：优先用服务端 contentType（去掉参数），否则按扩展名兜底。 */
function mimeForSave(
  filePath: string,
  contentType: string | undefined,
): string {
  const base = String(contentType ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (base) {
    return base;
  }
  const name = baseName(filePath).toLowerCase();
  const dot = name.lastIndexOf('.');
  const ext = dot >= 0 ? name.slice(dot + 1) : '';
  return MIME_BY_EXTENSION[ext] ?? 'application/octet-stream';
}

function formatTime(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) {
    return '';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const pad = (n: number) => (n < 10 ? `0${n}` : String(n));
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 结合 contentType 与扩展名判断是否按文本预览：明确的二进制类型优先排除。 */
function isTextPreview(filePath: string, contentType: string | undefined): boolean {
  const type = String(contentType ?? '')
    .toLowerCase()
    .split(';')[0]
    .trim();
  if (type) {
    if (type.startsWith('text/') || TEXT_CONTENT_TYPES.has(type)) {
      return true;
    }
    if (
      type.startsWith('image/') ||
      type.startsWith('audio/') ||
      type.startsWith('video/') ||
      type === 'application/pdf' ||
      type === 'application/zip' ||
      type === 'application/octet-stream'
    ) {
      return false;
    }
  }
  const name = baseName(filePath).toLowerCase();
  const dot = name.lastIndexOf('.');
  const ext = dot >= 0 ? name.slice(dot + 1) : '';
  return TEXT_EXTENSIONS.has(ext);
}

/** 图片预览判定：扩展名命中或 contentType 为 image/*；svg 仍按文本处理。 */
function isImagePreview(
  filePath: string,
  contentType: string | undefined,
): boolean {
  const type = String(contentType ?? '')
    .toLowerCase()
    .split(';')[0]
    .trim();
  if (type) {
    if (type === 'image/svg+xml') {
      return false;
    }
    if (type.startsWith('image/')) {
      return true;
    }
  }
  const name = baseName(filePath).toLowerCase();
  const dot = name.lastIndexOf('.');
  const ext = dot >= 0 ? name.slice(dot + 1) : '';
  if (ext === 'svg') {
    return false;
  }
  return IMAGE_EXTENSIONS.has(ext);
}

function decodeBytesPreview(
  bytes: Uint8Array,
  filePath: string,
  contentType: string | undefined,
): DecodedPreview {
  if (bytes.length === 0) {
    return { binary: false, text: '', truncated: false, image: false };
  }
  if (isImagePreview(filePath, contentType)) {
    return { binary: false, text: '', truncated: false, image: true };
  }
  if (!isTextPreview(filePath, contentType)) {
    return { binary: true, text: '', truncated: false, image: false };
  }
  let text: string;
  try {
    text = utf8Decode(bytes);
  } catch {
    return { binary: true, text: '', truncated: false, image: false };
  }
  if (looksBinary(bytes, text)) {
    return { binary: true, text: '', truncated: false, image: false };
  }
  const clean = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const truncated = clean.length > MAX_PREVIEW_CHARS;
  return {
    binary: false,
    text: truncated ? clean.slice(0, MAX_PREVIEW_CHARS) : clean,
    truncated,
    image: false,
  };
}

function collectPresented(items: MessageItem[]): ArtifactFile[] {
  const found = new Map<string, ArtifactFile>();
  for (const item of items) {
    const turn =
      typeof item.turn === 'number' && Number.isFinite(item.turn)
        ? item.turn
        : undefined;
    const rawList = Array.isArray(item.presentedFiles)
      ? item.presentedFiles
      : [];
    for (const raw of rawList) {
      if (!raw || typeof raw !== 'object') {
        continue;
      }
      const record = raw as Record<string, unknown>;
      if (typeof record.path !== 'string' || !record.path.trim()) {
        continue;
      }
      const filePath = record.path.trim();
      const description =
        typeof record.description === 'string' && record.description.trim()
          ? record.description.trim()
          : undefined;
      const existing = found.get(filePath);
      if (existing) {
        // 同一路径保留首次出现的轮次；仅在有新说明时更新说明。
        if (description) {
          found.set(filePath, { ...existing, description });
        }
        continue;
      }
      found.set(filePath, {
        path: filePath,
        ...(description ? { description } : {}),
        ...(turn !== undefined ? { turn } : {}),
      });
    }
  }
  return [...found.values()];
}

/** 按轮次升序分组；无 turn 的文件归入最后的「未标注轮次」。 */
function groupByTurn(
  files: ArtifactFile[],
  t: TranslateFn = defaultTranslate,
): ArtifactGroup[] {
  const byTurn = new Map<number, ArtifactFile[]>();
  const untagged: ArtifactFile[] = [];
  for (const file of files) {
    if (file.turn === undefined) {
      untagged.push(file);
      continue;
    }
    const list = byTurn.get(file.turn);
    if (list) {
      list.push(file);
    } else {
      byTurn.set(file.turn, [file]);
    }
  }
  const groups: ArtifactGroup[] = [...byTurn.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([turn, list]) => ({
      key: `turn-${turn}`,
      label: t('artifacts.turnGroup', { turn, count: list.length }),
      files: list,
    }));
  if (untagged.length > 0) {
    groups.push({
      key: 'untagged',
      label: t('artifacts.untaggedGroup', { count: untagged.length }),
      files: untagged,
    });
  }
  return groups;
}

/** 轮次目录名：有限数字 turn → round-<截断整数>；无 turn 返回 undefined（平铺）。 */
function roundDirFor(turn: number | undefined): string | undefined {
  if (typeof turn !== 'number' || !Number.isFinite(turn)) {
    return undefined;
  }
  return `round-${Math.trunc(turn)}`;
}

interface ArchiveLayout {
  /** 仅包含 selectedPaths 中带 turn 的 path → 包内目录名。 */
  folders: Record<string, string>;
  /** 目录摘要，例如「round-2 × 4 · 平铺 × 1」。 */
  summary: string;
}

/** 根据选中路径与其首次轮次生成 folders 映射与摘要。 */
function buildArchiveLayout(
  files: ArtifactFile[],
  paths: string[],
  t: TranslateFn = defaultTranslate,
): ArchiveLayout {
  const turnByPath = new Map<string, number | undefined>();
  for (const file of files) {
    turnByPath.set(file.path, file.turn);
  }
  const folders: Record<string, string> = {};
  const counts = new Map<string, number>();
  let flat = 0;
  for (const filePath of paths) {
    const dir = roundDirFor(turnByPath.get(filePath));
    if (!dir) {
      flat += 1;
      continue;
    }
    folders[filePath] = dir;
    counts.set(dir, (counts.get(dir) ?? 0) + 1);
  }
  const parts = [...counts.entries()]
    .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
    .map(([dir, count]) => `${dir} × ${count}`);
  if (flat > 0) {
    parts.push(t('artifacts.flatCount', { count: flat }));
  }
  return { folders, summary: parts.join(' · ') };
}

function statusLabel(
  status: string | undefined,
  t: TranslateFn = defaultTranslate,
): string {
  if (status === 'ok') {
    return t('artifacts.status.ok');
  }
  if (status === 'missing') {
    return t('artifacts.status.missing');
  }
  if (status === 'denied') {
    return t('artifacts.status.denied');
  }
  return t('artifacts.status.unknown');
}

function statusTone(
  status: string | undefined,
): 'success' | 'warning' | 'danger' | 'neutral' {
  if (status === 'ok') {
    return 'success';
  }
  if (status === 'missing') {
    return 'warning';
  }
  if (status === 'denied') {
    return 'danger';
  }
  return 'neutral';
}

export function ArtifactsScreen() {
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
  const route = useRoute<RouteProp<RootStackParamList, 'Artifacts'>>();
  const insets = useSafeAreaInsets();
  const { sessionId, title } = route.params;

  const [files, setFiles] = useState<ArtifactFile[]>([]);
  const [stats, setStats] = useState<Record<string, SessionArtifactStat>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [preview, setPreview] = useState<FilePreviewState | null>(null);
  const [imageFailed, setImageFailed] = useState(false);
  const [savingPath, setSavingPath] = useState<string | null>(null);
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [splitByTurn, setSplitByTurn] = useState(true);
  const [archiving, setArchiving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [sharingFile, setSharingFile] = useState(false);
  const previewSeq = useRef(0);
  const savingRef = useRef(false);
  const archivingRef = useRef(false);
  const openingRef = useRef(false);
  const sharingRef = useRef(false);
  const sharingFileRef = useRef(false);
  const mountedRef = useRef(true);

  const load = useCallback(async () => {
    if (!client) {
      return;
    }
    setLoading(true);
    setError(null);
    setNotice(null);
    setActionError(null);
    try {
      const body = await client.messages(sessionId, { limit: 200 });
      const presented = collectPresented(
        Array.isArray(body.items) ? body.items : [],
      );
      setFiles(presented);
      if (presented.length === 0) {
        setStats({});
        setSelectedPaths([]);
        return;
      }
      try {
        const statBody = await client.sessionArtifacts(
          sessionId,
          presented.map(file => file.path),
        );
        const next: Record<string, SessionArtifactStat> = {};
        for (const item of Array.isArray(statBody.items) ? statBody.items : []) {
          if (item && typeof item.path === 'string') {
            next[item.path] = item;
          }
        }
        setStats(next);
        setSelectedPaths(prev =>
          prev.filter(path => next[path]?.status === 'ok'),
        );
      } catch (statError) {
        setStats({});
        setSelectedPaths([]);
        setError(t('screens.artifactsscreen.1', { v0: errorText(statError) }));
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
      setLoadedOnce(true);
    }
  }, [client, sessionId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      previewSeq.current += 1;
    };
  }, []);

  const closePreview = useCallback(() => {
    previewSeq.current += 1;
    resetDownload();
    setImageFailed(false);
    setOpenError(null);
    setPreview(null);
  }, [resetDownload]);

  const loadPreview = useCallback(
    async (filePath: string) => {
      if (!client) {
        return;
      }
      const seq = previewSeq.current + 1;
      previewSeq.current = seq;
      resetDownload();
      setImageFailed(false);
      setOpenError(null);
      setPreview({
        path: filePath,
        loading: true,
        error: null,
        data: null,
        decoded: null,
        imageUri: null,
      });
      try {
        const data = await client.sessionFile(sessionId, filePath);
        if (previewSeq.current !== seq) {
          return;
        }
        const decoded = decodeBytesPreview(
          data.bytes,
          filePath,
          data.contentType,
        );
        const imageUri =
          decoded.image && data.bytes.length > 0
            ? `data:${mimeForSave(filePath, data.contentType)};base64,${b64Encode(
                data.bytes,
              )}`
            : null;
        setPreview({
          path: filePath,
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
          path: filePath,
          loading: false,
          error: errorText(err),
          data: null,
          decoded: null,
          imageUri: null,
        });
      }
    },
    [client, resetDownload, sessionId],
  );

  const saveSingle = useCallback(
    async (filePath: string) => {
      if (!client || savingRef.current || archivingRef.current) {
        return;
      }
      savingRef.current = true;
      setSavingPath(filePath);
      setNotice(null);
      setActionError(null);
      try {
        const name = baseName(filePath);
        const mime = mimeForSave(filePath, undefined);
        const outcome = await startDownload({
          source: 'session',
          sessionId,
          path: filePath,
          fileName: name,
          mimeType: mime,
          totalBytes: stats[filePath]?.size,
        });
        if (outcome.status !== 'success') {
          if (outcome.status === 'error') {
            setActionError(outcome.message);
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
        setNotice(
          saved.location === 'downloads'
            ? t('screens.artifactsscreen.2', { v0: saved.name })
            : t('screens.artifactsscreen.3', { v0: saved.name }),
        );
      } catch (err) {
        setActionError(downloadErrorMessage(err, t));
      } finally {
        savingRef.current = false;
        setSavingPath(null);
      }
    },
    [client, sessionId, startDownload, stats, t],
  );

  const openWithOtherApp = useCallback(async () => {
    if (!preview || !preview.data || openingRef.current) {
      return;
    }
    const { path, data } = preview;
    const seq = previewSeq.current;
    openingRef.current = true;
    setOpening(true);
    setOpenError(null);
    try {
      const name = baseName(path);
      const mime = mimeForSave(path, data.contentType);
      const outcome = await startDownload({
        source: 'session',
        sessionId,
        path,
        fileName: name,
        mimeType: mime,
        totalBytes: data.size ?? data.bytes.length,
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
      } else if (outcome.status === 'error') {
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

  /**
   * 分享当前已解码的预览文本（截断时只分享已解码的前 MAX_PREVIEW_CHARS 个字符）。
   * 复用预览内的 openError 提示区，失败时显示「分享失败：…」。
   */
  const sharePreviewText = useCallback(async () => {
    if (sharingRef.current) {
      return;
    }
    const text = preview?.decoded?.text ?? '';
    if (!preview || !text) {
      setOpenError(t('screens.artifactsscreen.6'));
      return;
    }
    sharingRef.current = true;
    setSharing(true);
    setOpenError(null);
    try {
      await shareText({ title: preview.path, text });
    } catch (err) {
      setOpenError(t('screens.artifactsscreen.7', { v0: errorText(err) }));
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
    const { path, data } = preview;
    sharingFileRef.current = true;
    setSharingFile(true);
    setOpenError(null);
    try {
      const name = baseName(path);
      const mime = mimeForSave(path, data?.contentType);
      const outcome = await startDownload({
        source: 'session',
        sessionId,
        path,
        fileName: name,
        mimeType: mime,
        totalBytes: data?.size ?? data?.bytes.length ?? stats[path]?.size,
      });
      if (previewSeq.current !== seq) {
        return;
      }
      if (outcome.status === 'success') {
        await shareLocalFile({
          path: outcome.file.path,
          mimeType: outcome.file.mimeType || mime,
          title: name,
        });
      } else if (outcome.status === 'error') {
        setOpenError(t('files.share.failed', { error: outcome.message }));
      }
    } catch (err) {
      if (previewSeq.current === seq) {
        setOpenError(shareErrorMessage(err, t));
      }
    } finally {
      sharingFileRef.current = false;
      if (mountedRef.current) {
        setSharingFile(false);
      }
    }
  }, [preview, sessionId, startDownload, stats, t]);

  const openArtifact = useCallback(
    (filePath: string) => {
      const name = baseName(filePath);
      const kind = detectMediaKind(name, undefined);
      if (
        kind === 'pdf' ||
        kind === 'audio' ||
        kind === 'video' ||
        kind === 'office' ||
        kind === 'spreadsheet'
      ) {
        navigation.navigate('FileViewer', {
          sessionId,
          path: filePath,
          name,
          mimeType: mimeForSave(filePath, undefined),
          title: name,
        });
        return;
      }
      void loadPreview(filePath);
    },
    [loadPreview, navigation, sessionId],
  );

  const toggleSelected = useCallback((filePath: string) => {
    if (archivingRef.current) {
      return;
    }
    setSelectedPaths(prev =>
      prev.includes(filePath)
        ? prev.filter(item => item !== filePath)
        : [...prev, filePath],
    );
  }, []);

  const archiveSelected = useCallback(async () => {
    if (!client || archivingRef.current || savingRef.current) {
      return;
    }
    const paths = selectedPaths.filter(
      path => stats[path]?.status === 'ok',
    );
    if (paths.length === 0) {
      return;
    }
    const folders = splitByTurn
      ? buildArchiveLayout(files, paths, t).folders
      : undefined;
    const hasFolders =
      folders !== undefined && Object.keys(folders).length > 0;
    archivingRef.current = true;
    setArchiving(true);
    setNotice(null);
    setActionError(null);
    try {
      const result = hasFolders
        ? await client.sessionArchive(sessionId, paths, folders)
        : await client.sessionArchive(sessionId, paths);
      const saved = await saveBytesToDownloads(
        archiveFileName(),
        result.bytes,
        'application/zip',
      );
      if (Platform.OS === 'android') {
        ToastAndroid.show(
          t('screens.artifactsscreen.2', { v0: saved.name }),
          ToastAndroid.SHORT,
        );
      }
      const size = result.size ?? result.bytes.length;
      setNotice(
        t('screens.artifactsscreen.8', { v0: paths.length, v1: hasFolders ? t('artifacts.save.inTurnFolders') : '', v2: saved.location === 'downloads' ? t('artifacts.save.toDownloads') : '', v3: saved.name, v4: formatBytes(size) }),
      );
      setSelectedPaths([]);
    } catch (err) {
      setActionError(t('screens.artifactsscreen.9', { v0: errorText(err) }));
    } finally {
      archivingRef.current = false;
      setArchiving(false);
    }
  }, [client, files, sessionId, selectedPaths, splitByTurn, stats, t]);

  const statList = Object.values(stats);
  const okCount = statList.filter(item => item.status === 'ok').length;
  const missingCount = statList.filter(item => item.status === 'missing').length;
  const deniedCount = statList.filter(item => item.status === 'denied').length;
  const totalBytes = statList.reduce(
    (sum, item) =>
      item.status === 'ok' ? sum + Math.max(0, Number(item.size) || 0) : sum,
    0,
  );
  const previewStat = preview ? stats[preview.path] : undefined;
  const previewSize =
    preview?.data?.size ?? preview?.data?.bytes.length ?? previewStat?.size;
  const previewType = preview?.data
    ? preview.data.contentType ||
      mimeForSave(preview.path, preview.data.contentType)
    : '';
  const groupedFiles = groupByTurn(files, t);
  const selectedOkPaths = selectedPaths.filter(
    path => stats[path]?.status === 'ok',
  );
  const selectedCount = selectedOkPaths.length;
  const archiveLayout = buildArchiveLayout(files, selectedOkPaths, t);

  return (
    <View style={[styles.flex, { paddingTop: insets.top + 6 }]}>
      <View style={styles.header}>
        <GhostButton label={t('screens.agentpresetsscreen.11')} onPress={() => navigation.goBack()} />
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>{t('screens.artifactsscreen.10')}</Text>
          <Text style={styles.headerSub} numberOfLines={1}>
            {title || sessionId}
          </Text>
        </View>
        <GhostButton
          label={loading ? t('screens.agentpresetsscreen.14') : t('screens.agentpresetsscreen.15')}
          onPress={() => void load()}
          disabled={loading}
        />
      </View>

      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
          <GhostButton label={t('components.localimage.5')} onPress={() => void load()} />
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

      {downloadState.active ? (
        <View style={styles.downloadBanner}>
          <DownloadProgressBar
            fileName={downloadState.fileName ?? ''}
            bytes={downloadState.bytes}
            total={downloadState.total}
            onCancel={cancelDownload}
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
        {loading && !loadedOnce ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.centerHint}>{t('screens.artifactsscreen.11')}</Text>
          </View>
        ) : null}

        {loadedOnce && files.length === 0 && !error ? (
          <View style={styles.card}>
            <Text style={styles.cardHint}>
              {t('screens.artifactsscreen.12')} </Text>
          </View>
        ) : null}

        {files.length > 0 ? (
          <>
            <View style={styles.card}>
              <Text style={styles.cardTitle}>{t('screens.artifactsscreen.13')}</Text>
              <View style={styles.statRow}>
                <Text style={styles.statLabel}>{t('screens.artifactsscreen.14')}</Text>
                <Text style={styles.statValue}>{files.length} {t('screens.artifactsscreen.15')}</Text>
              </View>
              {statList.length > 0 ? (
                <>
                  <View style={styles.statRow}>
                    <Text style={styles.statLabel}>{t('screens.artifactsscreen.16')}</Text>
                    <Text style={styles.statValue}>
                      {t('screens.artifactsscreen.17')} {okCount} {t('screens.artifactsscreen.18')} {missingCount} {t('screens.artifactsscreen.19')}{' '}
                      {deniedCount}
                    </Text>
                  </View>
                  <View style={styles.statRow}>
                    <Text style={styles.statLabel}>{t('screens.artifactsscreen.20')}</Text>
                    <Text style={styles.statValue}>
                      {formatBytes(totalBytes)}
                    </Text>
                  </View>
                </>
              ) : null}
            </View>

            <View style={styles.selectBar}>
              <Text style={styles.selectCount}>{t('screens.artifactsscreen.21')} {selectedCount} {t('screens.artifactsscreen.22')}</Text>
              <View style={styles.selectActions}>
                <GhostButton
                  label={t('screens.artifactsscreen.23')}
                  onPress={() => setSelectedPaths([])}
                  disabled={
                    selectedCount === 0 ||
                    archiving ||
                    savingPath !== null ||
                    downloadState.active
                  }
                  style={styles.selectAction}
                />
                <GhostButton
                  label={archiving ? t('screens.artifactsscreen.24') : t('screens.artifactsscreen.25')}
                  onPress={() => {
                    archiveSelected();
                  }}
                  disabled={
                    selectedCount === 0 ||
                    archiving ||
                    savingPath !== null ||
                    downloadState.active
                  }
                  style={styles.selectAction}
                />
              </View>
              <View style={styles.archiveOptions}>
                <View style={styles.archiveOptionRow}>
                  <Text style={styles.archiveOptionLabel}>
                    {t('screens.artifactsscreen.26')} </Text>
                  <Switch
                    value={splitByTurn}
                    onValueChange={setSplitByTurn}
                    disabled={
                      archiving || savingPath !== null || downloadState.active
                    }
                    accessibilityLabel={t('screens.artifactsscreen.26')}
                    trackColor={{ false: colors.border, true: colors.accent }}
                    thumbColor={colors.white}
                  />
                </View>
                <Text style={styles.archiveRuleText}>
                  {splitByTurn
                    ? t('screens.artifactsscreen.27')
                    : t('screens.artifactsscreen.28')}
                </Text>
                {splitByTurn && selectedCount > 0 ? (
                  <Text style={styles.archiveSummaryText}>
                    {t('screens.artifactsscreen.29')} {archiveLayout.summary ||
                      t('screens.artifactsscreen.30')}
                  </Text>
                ) : null}
                {splitByTurn && selectedCount === 0 ? (
                  <Text style={styles.archiveSummaryText}>
                    {t('screens.artifactsscreen.31')} </Text>
                ) : null}
              </View>
            </View>

            {groupedFiles.map(group => (
              <View key={group.key}>
                <Text style={styles.groupTitle}>{group.label}</Text>
                {group.files.map(file => {
                  const stat = stats[file.path];
                  const mtime = formatTime(stat?.mtime);
                  const isOk = stat?.status === 'ok';
                  const isSelected = isOk && selectedOkPaths.includes(file.path);
                  return (
                    <View key={file.path} style={styles.fileCard}>
                      <View style={styles.fileHeader}>
                        <View style={styles.fileMain}>
                          <Text style={styles.fileName} numberOfLines={1}>
                            {baseName(file.path)}
                          </Text>
                          <Text
                            style={styles.filePath}
                            selectable
                            numberOfLines={2}
                          >
                            {file.path}
                          </Text>
                        </View>
                        <Badge
                          label={statusLabel(stat?.status, t)}
                          tone={statusTone(stat?.status)}
                        />
                      </View>
                      {file.description ? (
                        <Text style={styles.fileDescription}>
                          {file.description}
                        </Text>
                      ) : null}
                      <Text style={styles.fileMeta}>
                        {stat?.status === 'ok'
                          ? t('screens.artifactsscreen.32', { v0: formatBytes(stat.size), v1: mtime ? t('artifacts.modifiedAt', { time: mtime }) : '' })
                          : stat?.status === 'missing'
                            ? t('screens.artifactsscreen.33')
                            : stat?.status === 'denied'
                              ? t('screens.artifactsscreen.34')
                              : t('screens.artifactsscreen.35')}
                      </Text>
                      {isOk ? (
                        <View style={styles.fileActions}>
                          <GhostButton
                            label={t('screens.artifactsscreen.36')}
                            onPress={() => {
                              openArtifact(file.path);
                            }}
                            style={styles.previewAction}
                          />
                          <GhostButton
                            label={
                              savingPath === file.path ? t('screens.artifactsscreen.37') : t('screens.artifactsscreen.38')
                            }
                            onPress={() => {
                              saveSingle(file.path);
                            }}
                            disabled={
                              savingPath !== null ||
                              archiving ||
                              downloadState.active
                            }
                            style={styles.previewAction}
                          />
                          <Pressable
                            accessibilityRole="checkbox"
                            accessibilityState={{
                              checked: isSelected,
                              disabled: archiving,
                            }}
                            onPress={() => toggleSelected(file.path)}
                            disabled={archiving}
                            testID={`artifact-select-${file.path}`}
                            style={({ pressed }) => [
                              styles.selectToggle,
                              isSelected ? styles.selectToggleOn : null,
                              pressed && !archiving ? styles.pressed : null,
                              archiving ? styles.pressed : null,
                            ]}
                          >
                            <View
                              style={[
                                styles.checkbox,
                                isSelected ? styles.checkboxOn : null,
                              ]}
                            >
                              {isSelected ? (
                                <Text style={styles.checkboxMark}>✓</Text>
                              ) : null}
                            </View>
                            <Text
                              style={[
                                styles.selectLabel,
                                isSelected ? styles.selectLabelOn : null,
                              ]}
                            >
                              {isSelected ? t('screens.artifactsscreen.21') : t('screens.artifactsscreen.39')}
                            </Text>
                          </Pressable>
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            ))}

            <Text style={styles.footnote}>
              {t('screens.artifactsscreen.40')} </Text>
          </>
        ) : null}
      </ScrollView>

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
                {preview?.path || ''}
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
          >
            {preview ? (
              <>
                <View style={styles.card}>
                  <Text style={styles.previewPath} selectable numberOfLines={3}>
                    {preview.path}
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
                        loadPreview(preview.path);
                      }}
                    />
                  </View>
                ) : null}

                {!preview.loading && !preview.error && preview.data ? (
                  preview.data.bytes.length === 0 ? (
                    <View style={styles.card}>
                      <Text style={styles.binaryHint}>{t('screens.artifactsscreen.45')}</Text>
                    </View>
                  ) : preview.decoded?.image ? (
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
                            {t('screens.artifactsscreen.47')} </Text>
                        </View>
                      ) : null}
                    </>
                  ) : preview.decoded?.binary ? (
                    <View style={styles.card}>
                      <Text style={styles.binaryHint}>
                        {t('screens.artifactsscreen.48')} </Text>
                      <Text style={styles.previewMeta}>
                        {t('screens.artifactsscreen.42')}{formatBytes(previewSize)}
                        {previewType ? t('screens.artifactsscreen.49', { v0: previewType }) : ''}
                      </Text>
                      <Text style={styles.previewMeta}>
                        {t('screens.artifactsscreen.50')} </Text>
                    </View>
                  ) : (
                    <>
                      {preview.decoded?.truncated ? (
                        <Text style={styles.truncatedHint}>
                          {t('screens.artifactsscreen.51')} {MAX_PREVIEW_CHARS} {t('screens.artifactsscreen.52')} </Text>
                      ) : null}
                      <Text style={styles.previewText} selectable>
                        {preview.decoded?.text || t('screens.artifactsscreen.45')}
                      </Text>
                    </>
                  )
                ) : null}

                {openError ? (
                  <View style={[styles.previewErrorBox, styles.openErrorBox]}>
                    <Text style={styles.errorText}>{openError}</Text>
                  </View>
                ) : null}
                {downloadState.active ? (
                  <View style={styles.openErrorBox}>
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
                    label={opening ? t('screens.artifactsscreen.53') : t('screens.artifactsscreen.54')}
                    onPress={() => {
                      openWithOtherApp();
                    }}
                    disabled={
                      !preview.data ||
                      opening ||
                      downloadState.active ||
                      savingPath !== null ||
                      sharing ||
                      sharingFile
                    }
                  />
                  <GhostButton
                    label={sharing ? t('screens.artifactsscreen.55') : t('screens.artifactsscreen.56')}
                    onPress={() => {
                      void sharePreviewText();
                    }}
                    disabled={
                      !preview.decoded?.text ||
                      sharing ||
                      sharingFile ||
                      downloadState.active ||
                      Boolean(preview.error)
                    }
                  />
                  <GhostButton
                    label={sharingFile ? t('files.share.busy') : t('files.share.file')}
                    onPress={() => {
                      void sharePreviewFile();
                    }}
                    disabled={
                      savingPath !== null ||
                      archiving ||
                      downloadState.active ||
                      opening ||
                      sharing ||
                      sharingFile
                    }
                  />
                  <GhostButton
                    label={
                      savingPath === preview.path ? t('screens.artifactsscreen.37') : t('screens.artifactsscreen.57')
                    }
                    onPress={() => {
                      saveSingle(preview.path);
                    }}
                    disabled={
                      savingPath !== null ||
                      archiving ||
                      downloadState.active ||
                      opening ||
                      sharing ||
                      sharingFile
                    }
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
  content: {
    padding: 12,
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
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.md,
    borderWidth: 1,
    marginBottom: 10,
    padding: 12,
  },
  cardTitle: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '700',
  },
  cardHint: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
  },
  statRow: {
    alignItems: 'center',
    borderTopColor: colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'space-between',
    marginTop: 8,
    paddingTop: 8,
  },
  statLabel: {
    color: colors.muted,
    fontSize: 12,
  },
  statValue: {
    color: colors.text,
    flexShrink: 1,
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'right',
  },
  groupTitle: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 6,
    marginTop: 4,
  },
  fileCard: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.md,
    borderWidth: 1,
    marginBottom: 8,
    padding: 12,
  },
  fileHeader: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: 8,
  },
  fileMain: {
    flex: 1,
  },
  fileName: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '700',
  },
  filePath: {
    color: colors.faint,
    fontFamily: 'monospace',
    fontSize: 10,
    lineHeight: 15,
    marginTop: 2,
  },
  fileDescription: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 6,
  },
  fileMeta: {
    color: colors.faint,
    fontSize: 11,
    marginTop: 6,
  },
  fileActions: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  previewAction: {
    minHeight: 30,
    paddingHorizontal: 10,
  },
  selectToggle: {
    alignItems: 'center',
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 6,
    minHeight: 30,
    paddingHorizontal: 10,
  },
  selectToggleOn: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  checkbox: {
    alignItems: 'center',
    borderColor: colors.muted,
    borderRadius: 3,
    borderWidth: 1,
    height: 14,
    justifyContent: 'center',
    width: 14,
  },
  checkboxOn: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  checkboxMark: {
    color: colors.white,
    fontSize: 10,
    fontWeight: '700',
    lineHeight: 12,
  },
  selectLabel: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '500',
  },
  selectLabelOn: {
    color: colors.accent,
  },
  selectBar: {
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'space-between',
    marginBottom: 8,
    padding: 10,
  },
  selectCount: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '600',
  },
  selectActions: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  selectAction: {
    minHeight: 30,
    paddingHorizontal: 10,
  },
  archiveOptions: {
    borderTopColor: colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 4,
    marginTop: 2,
    paddingTop: 8,
    width: '100%',
  },
  archiveOptionRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  archiveOptionLabel: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '600',
  },
  archiveRuleText: {
    color: colors.muted,
    fontSize: 10,
    lineHeight: 15,
  },
  archiveSummaryText: {
    color: colors.faint,
    fontSize: 10,
    lineHeight: 15,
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
  downloadBanner: {
    marginHorizontal: 12,
    marginTop: 8,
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
  pressed: {
    opacity: 0.72,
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
  openErrorBox: {
    marginTop: 10,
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
  footnote: {
    color: colors.faint,
    fontSize: 10,
    lineHeight: 15,
    marginTop: 4,
    textAlign: 'center',
  },
});
};
