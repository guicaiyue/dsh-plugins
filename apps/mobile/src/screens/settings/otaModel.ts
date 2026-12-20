/**
 * App 更新（OTA）的纯逻辑：manifest 解析、版本单调校验、APK 校验判定与状态错误映射。
 *
 * manifest 形状（与 T3 native README 一致）：
 * `{ versionCode, versionName, apkUrl, sha256, size?, channel?, minVersionCode?, certSha256? }`
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

import type { TranslationKey, TranslationParams } from '../../i18n';
import type { ApkVerifyResult } from '../../native/types';

export const DEFAULT_UPDATE_MANIFEST_URL =
  'https://app.wnluo.com/app-release.json';
export const TARGET_PACKAGE_NAME = 'com.dsh.mobile';
export const OTA_MANIFEST_URL_KEY = 'dsh.mobile.otaManifestUrl.v1';

export async function loadUpdateManifestUrl(): Promise<string> {
  try {
    const raw = await AsyncStorage.getItem(OTA_MANIFEST_URL_KEY);
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    return /^https?:\/\/\S+$/i.test(trimmed)
      ? trimmed
      : DEFAULT_UPDATE_MANIFEST_URL;
  } catch {
    return DEFAULT_UPDATE_MANIFEST_URL;
  }
}

export async function saveUpdateManifestUrl(url: string): Promise<void> {
  const trimmed = url.trim();
  if (!/^https?:\/\/\S+$/i.test(trimmed)) {
    return;
  }
  await AsyncStorage.setItem(OTA_MANIFEST_URL_KEY, trimmed);
}

export interface UpdateManifest {
  versionCode: number;
  versionName: string;
  apkUrl: string;
  sha256: string;
  size?: number;
  channel?: string;
  minVersionCode?: number;
  certSha256?: string;
}

export function normalizeHash(value: unknown): string {
  return typeof value === 'string'
    ? value.replace(/[:\s]/g, '').toLowerCase()
    : '';
}

function isSha256(value: unknown): boolean {
  return /^[0-9a-f]{64}$/.test(normalizeHash(value));
}

function isHttpUrl(value: unknown): value is string {
  return (
    typeof value === 'string' && /^https?:\/\/\S+$/i.test(value.trim())
  );
}

export type ManifestParseResult =
  | { ok: true; manifest: UpdateManifest }
  | { ok: false; key: TranslationKey };

export function parseUpdateManifest(raw: unknown): ManifestParseResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, key: 'ota.error.invalidManifest' };
  }
  const record = raw as Record<string, unknown>;
  const versionCode = record.versionCode;
  if (
    typeof versionCode !== 'number' ||
    !Number.isFinite(versionCode) ||
    !Number.isInteger(versionCode) ||
    versionCode <= 0
  ) {
    return { ok: false, key: 'ota.error.invalidVersion' };
  }
  const versionName =
    typeof record.versionName === 'string' ? record.versionName.trim() : '';
  if (!versionName) {
    return { ok: false, key: 'ota.error.invalidVersion' };
  }
  if (!isHttpUrl(record.apkUrl)) {
    return { ok: false, key: 'ota.error.invalidUrl' };
  }
  if (!isSha256(record.sha256)) {
    return { ok: false, key: 'ota.error.invalidHash' };
  }
  const manifest: UpdateManifest = {
    versionCode,
    versionName,
    apkUrl: (record.apkUrl as string).trim(),
    sha256: normalizeHash(record.sha256),
  };
  if (record.size !== undefined) {
    if (
      typeof record.size !== 'number' ||
      !Number.isFinite(record.size) ||
      record.size < 0
    ) {
      return { ok: false, key: 'ota.error.invalidSize' };
    }
    manifest.size = record.size;
  }
  if (typeof record.channel === 'string' && record.channel.trim()) {
    manifest.channel = record.channel.trim();
  }
  if (record.minVersionCode !== undefined) {
    if (
      typeof record.minVersionCode !== 'number' ||
      !Number.isFinite(record.minVersionCode) ||
      !Number.isInteger(record.minVersionCode) ||
      record.minVersionCode < 0
    ) {
      return { ok: false, key: 'ota.error.invalidVersion' };
    }
    manifest.minVersionCode = record.minVersionCode;
  }
  if (record.certSha256 !== undefined) {
    if (!isSha256(record.certSha256)) {
      return { ok: false, key: 'ota.error.invalidCert' };
    }
    manifest.certSha256 = normalizeHash(record.certSha256);
  }
  return { ok: true, manifest };
}

export type UpdateEvaluation =
  | { kind: 'update' }
  | { kind: 'up-to-date' }
  | { kind: 'incompatible'; minVersionCode: number };

/** 版本单调：只有 versionCode 严格大于当前 build 才提示更新。 */
export function evaluateUpdateManifest(
  manifest: UpdateManifest,
  currentVersionCode: number,
): UpdateEvaluation {
  if (manifest.versionCode <= currentVersionCode) {
    return { kind: 'up-to-date' };
  }
  if (
    typeof manifest.minVersionCode === 'number' &&
    currentVersionCode < manifest.minVersionCode
  ) {
    return { kind: 'incompatible', minVersionCode: manifest.minVersionCode };
  }
  return { kind: 'update' };
}

export function parseVersionCode(value: string | number): number {
  const parsed = typeof value === 'number' ? value : parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

export function safeApkFileName(versionName: string): string {
  const safe = versionName.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+/, '');
  return `aihub-${safe || 'update'}.apk`;
}

export type ApkVerifyValidation =
  | { ok: true }
  | { ok: false; key: TranslationKey };

export function validateApkVerify(
  result: ApkVerifyResult,
  manifest: UpdateManifest,
): ApkVerifyValidation {
  if (!result || result.packageName !== TARGET_PACKAGE_NAME) {
    return { ok: false, key: 'ota.error.packageMismatch' };
  }
  if (
    typeof result.versionCode === 'number' &&
    result.versionCode !== manifest.versionCode
  ) {
    return { ok: false, key: 'ota.error.versionMismatch' };
  }
  if (
    typeof result.versionName === 'string' &&
    result.versionName &&
    result.versionName !== manifest.versionName
  ) {
    return { ok: false, key: 'ota.error.versionMismatch' };
  }
  const expectedHash = normalizeHash(manifest.sha256);
  if (result.hashMatches === false) {
    return { ok: false, key: 'ota.error.hashMismatch' };
  }
  if (
    result.hashMatches !== true &&
    normalizeHash(result.sha256) !== expectedHash
  ) {
    return { ok: false, key: 'ota.error.hashMismatch' };
  }
  const signers = Array.isArray(result.signerSha256)
    ? result.signerSha256.map(normalizeHash)
    : [];
  if (manifest.certSha256) {
    const expectedCert = normalizeHash(manifest.certSha256);
    if (result.certificateMatches === false) {
      return { ok: false, key: 'ota.error.certMismatch' };
    }
    if (
      result.certificateMatches !== true &&
      !signers.includes(expectedCert)
    ) {
      return { ok: false, key: 'ota.error.certMismatch' };
    }
  } else if (
    result.certificateMatches === false ||
    (result.certificateMatches !== true && signers.length === 0)
  ) {
    return { ok: false, key: 'ota.error.certMismatch' };
  }
  return { ok: true };
}

export function formatBytes(bytes: number | undefined | null): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    return '0 B';
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unit]}`;
}

export function progressPercent(
  bytes: number | undefined,
  total: number | undefined,
): number | null {
  if (
    typeof bytes !== 'number' ||
    typeof total !== 'number' ||
    !Number.isFinite(bytes) ||
    !Number.isFinite(total) ||
    total <= 0
  ) {
    return null;
  }
  return Math.max(0, Math.min(100, Math.round((bytes / total) * 100)));
}

export interface OtaErrorInfo {
  key: TranslationKey;
  params?: TranslationParams;
  cancelled?: boolean;
  offline?: boolean;
}

export function otaErrorInfo(error: unknown): OtaErrorInfo {
  const record = error as { code?: unknown; message?: unknown } | null;
  const code = record && typeof record.code === 'string' ? record.code : '';
  switch (code) {
    case 'E_UNSUPPORTED':
      return { key: 'ota.error.unsupported' };
    case 'E_UNKNOWN_SOURCES':
      return { key: 'ota.error.unknownSources' };
    case 'E_HASH_MISMATCH':
      return { key: 'ota.error.hashMismatch' };
    case 'E_CERT_MISMATCH':
      return { key: 'ota.error.certMismatch' };
    case 'E_PACKAGE_MISMATCH':
      return { key: 'ota.error.packageMismatch' };
    case 'E_INVALID_HASH':
      return { key: 'ota.error.invalidHash' };
    case 'E_INVALID_CERT':
      return { key: 'ota.error.invalidCert' };
    case 'E_CANCELLED':
      return { key: 'ota.download.cancelled', cancelled: true };
    case 'E_HTTP':
      return { key: 'ota.error.http' };
    case 'E_DOWNLOAD':
      return { key: 'ota.error.download' };
    default: {
      const message =
        record && typeof record.message === 'string'
          ? record.message
          : error instanceof Error
            ? error.message
            : '';
      if (
        /network request failed|fetch failed|failed to fetch|offline|timed? ?out|超时|网络/i.test(
          message,
        ) ||
        (error instanceof TypeError && /fetch|network/i.test(message))
      ) {
        return { key: 'ota.error.offline', offline: true };
      }
      if (/abort/i.test(message)) {
        return { key: 'ota.download.cancelled', cancelled: true };
      }
      return { key: 'ota.error.failed' };
    }
  }
}
