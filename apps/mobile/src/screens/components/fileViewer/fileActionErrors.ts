import type { TranslateFn, TranslationKey } from '../../../i18n';
import {
  classifyDownloadError,
  type DownloadErrorCategory,
} from '../../../core/fileDownload';
import { FileShareError } from '../../../core/fileShare';
import { openErrorMessage } from '../fileHelpers';

export { openErrorMessage };

const DOWNLOAD_ERROR_KEYS: Record<DownloadErrorCategory, TranslationKey> = {
  cancelled: 'files.download.error.cancelled',
  network: 'files.download.error.network',
  forbidden: 'files.download.error.forbidden',
  missing: 'files.download.error.missing',
  'too-large': 'files.download.error.tooLarge',
  range: 'files.download.error.range',
  storage: 'files.download.error.storage',
  unsupported: 'files.download.error.unsupported',
  server: 'files.download.error.server',
  unknown: 'files.download.error.unknown',
};

export function downloadErrorMessage(
  error: unknown,
  t: TranslateFn,
): string {
  const category = classifyDownloadError(error);
  const base = t(DOWNLOAD_ERROR_KEYS[category]);
  if (category === 'unknown' || category === 'server' || category === 'range') {
    const detail = error instanceof Error ? error.message : String(error ?? '');
    if (detail && detail !== base) {
      return `${base}: ${detail}`;
    }
  }
  return base;
}

export function shareErrorMessage(error: unknown, t: TranslateFn): string {
  if (error instanceof FileShareError) {
    if (error.category === 'unavailable') {
      return t('files.share.error.unavailable');
    }
    if (error.category === 'invalid') {
      return t('files.share.error.invalid');
    }
  }
  const detail = error instanceof Error ? error.message : String(error ?? '');
  const base = t('files.share.error.failed');
  return detail && detail !== base ? `${base}: ${detail}` : base;
}
