import { useCallback, useEffect, useRef, useState } from 'react';

import type { MobileClient } from '../../../api/client';
import {
  classifyDownloadError,
  createCancelToken,
  downloadFileToTemp,
  type CancelToken,
  type DownloadedTempFile,
} from '../../../core/fileDownload';
import { useI18n } from '../../../i18n';
import { downloadErrorMessage } from './fileActionErrors';

export interface StreamDownloadRequest {
  source: 'file' | 'session';
  sessionId?: string;
  path: string;
  fileName: string;
  mimeType?: string;
  totalBytes?: number;
}

export interface StreamDownloadState {
  active: boolean;
  fileName: string | null;
  bytes: number;
  total?: number;
  fraction?: number;
  error: string | null;
  cancelled: boolean;
}

export type StreamDownloadOutcome =
  | { status: 'success'; file: DownloadedTempFile }
  | { status: 'cancelled' }
  | { status: 'error'; message: string };

const INITIAL_STATE: StreamDownloadState = {
  active: false,
  fileName: null,
  bytes: 0,
  total: undefined,
  fraction: undefined,
  error: null,
  cancelled: false,
};

export interface StreamDownloadController {
  state: StreamDownloadState;
  start: (request: StreamDownloadRequest) => Promise<StreamDownloadOutcome>;
  cancel: () => void;
  reset: () => void;
}

/** Files/Artifacts 共用的流式下载钩子：进度、取消、错误归类与卸载清理。 */
export function useStreamDownload(
  client: Pick<MobileClient, 'fileRead' | 'sessionFile'> | null,
): StreamDownloadController {
  const { t } = useI18n();
  const [state, setState] = useState<StreamDownloadState>(INITIAL_STATE);
  const tokenRef = useRef<CancelToken | null>(null);
  const seqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      seqRef.current += 1;
      tokenRef.current?.cancel();
    };
  }, []);

  const cancel = useCallback(() => {
    tokenRef.current?.cancel();
  }, []);

  const reset = useCallback(() => {
    seqRef.current += 1;
    tokenRef.current?.cancel();
    tokenRef.current = null;
    setState(INITIAL_STATE);
  }, []);

  const start = useCallback(
    async (request: StreamDownloadRequest): Promise<StreamDownloadOutcome> => {
      if (!client) {
        const message = t('files.download.error.noClient');
        setState({
          ...INITIAL_STATE,
          fileName: request.fileName,
          error: message,
        });
        return { status: 'error', message };
      }
      tokenRef.current?.cancel();
      const token = createCancelToken();
      tokenRef.current = token;
      const seq = seqRef.current + 1;
      seqRef.current = seq;
      const knownTotal =
        typeof request.totalBytes === 'number' &&
        Number.isFinite(request.totalBytes) &&
        request.totalBytes >= 0
          ? Math.floor(request.totalBytes)
          : undefined;
      setState({
        active: true,
        fileName: request.fileName,
        bytes: 0,
        total: knownTotal,
        fraction: knownTotal !== undefined && knownTotal > 0 ? 0 : undefined,
        error: null,
        cancelled: false,
      });
      try {
        const file = await downloadFileToTemp({
          client,
          source: request.source,
          sessionId: request.sessionId,
          path: request.path,
          fileName: request.fileName,
          mimeType: request.mimeType,
          totalBytes: knownTotal,
          token,
          onProgress: progress => {
            if (!mountedRef.current || seqRef.current !== seq) {
              return;
            }
            setState(prev => ({
              ...prev,
              active: true,
              bytes: progress.bytes,
              total: progress.total ?? prev.total,
              fraction: progress.fraction ?? prev.fraction,
            }));
          },
        });
        if (mountedRef.current && seqRef.current === seq) {
          setState({
            active: false,
            fileName: file.fileName,
            bytes: file.bytes,
            total: file.totalBytes ?? file.bytes,
            fraction: 1,
            error: null,
            cancelled: false,
          });
        }
        return { status: 'success', file };
      } catch (error) {
        const category = classifyDownloadError(error);
        const cancelled = category === 'cancelled';
        const message = cancelled
          ? t('files.download.cancelled')
          : downloadErrorMessage(error, t);
        if (mountedRef.current && seqRef.current === seq) {
          setState({
            active: false,
            fileName: request.fileName,
            bytes: 0,
            error: cancelled ? null : message,
            cancelled,
          });
        }
        return cancelled
          ? { status: 'cancelled' }
          : { status: 'error', message };
      } finally {
        if (tokenRef.current === token) {
          tokenRef.current = null;
        }
      }
    },
    [client, t],
  );

  return { state, start, cancel, reset };
}
