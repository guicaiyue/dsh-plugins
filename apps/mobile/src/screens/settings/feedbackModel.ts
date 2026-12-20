/**
 * 反馈页的数据模型与本地线程记录（AsyncStorage）。
 *
 * - 校验内容非空且 ≤4000 字（与宿主 CONTENT_MAX 一致）、可选 threadKey ≤200 字；
 * - 线程列表保存在 `dsh.mobile.feedback.v1`（仅 threadKey / 预览 / 最近使用时间），
 *   供反馈页与隐私页展示/清理，服务端历史仍由宿主按 threadKey 提供；
 * - 错误码到本地化文案 key 的映射（含限流 retryAfterMs）。
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

import type { TranslationKey, TranslationParams } from '../../i18n';
import type { ApiError } from '../../api/client';
import type { FeedbackSubmitBody, FeedbackSubmitInput } from '../../types/api';

export const FEEDBACK_THREADS_KEY = 'dsh.mobile.feedback.v1';
export const FEEDBACK_CONTENT_MAX = 4000;
export const FEEDBACK_THREAD_KEY_MAX = 200;
export const FEEDBACK_THREADS_MAX = 50;

export interface LocalFeedbackThread {
  threadKey: string;
  lastUsedAt: number;
  preview?: string;
}

function sortThreads(threads: LocalFeedbackThread[]): LocalFeedbackThread[] {
  return [...threads].sort((a, b) => b.lastUsedAt - a.lastUsedAt);
}

/** 容错解析本地线程记录：坏 JSON / 非法条目丢掉，按 threadKey 去重。 */
export function parseFeedbackThreads(raw: string | null): LocalFeedbackThread[] {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) {
    return [];
  }
  const out: LocalFeedbackThread[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== 'object') {
      continue;
    }
    const record = entry as Record<string, unknown>;
    const threadKey =
      typeof record.threadKey === 'string' ? record.threadKey.trim() : '';
    if (!threadKey) {
      continue;
    }
    const lastUsedAt =
      typeof record.lastUsedAt === 'number' &&
      Number.isFinite(record.lastUsedAt)
        ? record.lastUsedAt
        : 0;
    const existing = out.find(item => item.threadKey === threadKey);
    if (existing) {
      if (lastUsedAt > existing.lastUsedAt) {
        existing.lastUsedAt = lastUsedAt;
      }
      continue;
    }
    const item: LocalFeedbackThread = { threadKey, lastUsedAt };
    if (typeof record.preview === 'string' && record.preview) {
      item.preview = record.preview;
    }
    out.push(item);
  }
  return sortThreads(out).slice(0, FEEDBACK_THREADS_MAX);
}

export async function loadFeedbackThreads(): Promise<LocalFeedbackThread[]> {
  try {
    const raw = await AsyncStorage.getItem(FEEDBACK_THREADS_KEY);
    return parseFeedbackThreads(raw);
  } catch {
    return [];
  }
}

export async function saveFeedbackThreads(
  threads: LocalFeedbackThread[],
): Promise<void> {
  await AsyncStorage.setItem(
    FEEDBACK_THREADS_KEY,
    JSON.stringify(sortThreads(threads).slice(0, FEEDBACK_THREADS_MAX)),
  );
}

export function previewFeedbackContent(content: string): string {
  const text = content.trim().replace(/\s+/g, ' ');
  return text.length > 60 ? `${text.slice(0, 60)}…` : text;
}

/** 记住/更新一条线程记录（新的在前），返回更新后的完整列表。 */
export async function rememberFeedbackThread(
  threadKey: string,
  contentPreview?: string,
  now: number = Date.now(),
): Promise<LocalFeedbackThread[]> {
  const key = threadKey.trim();
  if (!key) {
    return loadFeedbackThreads();
  }
  const current = await loadFeedbackThreads();
  const next = current.filter(item => item.threadKey !== key);
  const item: LocalFeedbackThread = { threadKey: key, lastUsedAt: now };
  if (contentPreview) {
    item.preview = contentPreview;
  } else {
    const previous = current.find(entry => entry.threadKey === key);
    if (previous?.preview) {
      item.preview = previous.preview;
    }
  }
  next.unshift(item);
  await saveFeedbackThreads(next);
  return sortThreads(next).slice(0, FEEDBACK_THREADS_MAX);
}

export async function removeFeedbackThread(threadKey: string): Promise<void> {
  const current = await loadFeedbackThreads();
  await saveFeedbackThreads(current.filter(item => item.threadKey !== threadKey));
}

export async function clearFeedbackThreads(): Promise<void> {
  await AsyncStorage.removeItem(FEEDBACK_THREADS_KEY);
}

export type FeedbackValidation =
  | { ok: true; content: string; threadKey?: string }
  | { ok: false; key: TranslationKey };

export function validateFeedbackInput(
  content: string,
  threadKey?: string,
): FeedbackValidation {
  const trimmed = typeof content === 'string' ? content.trim() : '';
  if (!trimmed) {
    return { ok: false, key: 'feedback.error.empty' };
  }
  if (trimmed.length > FEEDBACK_CONTENT_MAX) {
    return { ok: false, key: 'feedback.error.tooLong' };
  }
  const key = typeof threadKey === 'string' ? threadKey.trim() : '';
  if (key.length > FEEDBACK_THREAD_KEY_MAX) {
    return { ok: false, key: 'feedback.error.threadKeyTooLong' };
  }
  return key ? { ok: true, content: trimmed, threadKey: key } : { ok: true, content: trimmed };
}

export function feedbackSubmitBody(
  validation: Extract<FeedbackValidation, { ok: true }>,
): FeedbackSubmitInput {
  return validation.threadKey
    ? { content: validation.content, threadKey: validation.threadKey }
    : { content: validation.content };
}

export interface FeedbackErrorInfo {
  key: TranslationKey;
  params?: TranslationParams;
}

function errorBodyField(error: unknown, key: string): unknown {
  if (!error || typeof error !== 'object') {
    return undefined;
  }
  const body = (error as { body?: unknown }).body;
  if (body && typeof body === 'object') {
    const inner = (body as { error?: unknown }).error;
    if (inner && typeof inner === 'object' && key in inner) {
      return (inner as Record<string, unknown>)[key];
    }
    if (key in body) {
      return (body as Record<string, unknown>)[key];
    }
  }
  return undefined;
}

export function feedbackErrorInfo(error: unknown): FeedbackErrorInfo {
  const apiError = error as Partial<ApiError> | null;
  const code = apiError && typeof apiError.code === 'string' ? apiError.code : '';
  const hasStatus =
    apiError !== null &&
    typeof apiError === 'object' &&
    typeof apiError.status === 'number';
  const status = hasStatus && typeof apiError?.status === 'number' ? apiError.status : -1;
  switch (code) {
    case 'feedback-rate-limited': {
      const retryAfterMs = errorBodyField(error, 'retryAfterMs');
      const seconds =
        typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs)
          ? Math.max(1, Math.ceil(retryAfterMs / 1000))
          : null;
      return seconds !== null
        ? { key: 'feedback.error.rateLimitedSeconds', params: { seconds } }
        : { key: 'feedback.error.rateLimited' };
    }
    case 'feedback-self-test':
      return { key: 'feedback.error.selfTest' };
    case 'feedback-status-only':
      return { key: 'feedback.error.statusOnly' };
    case 'feedback-too-long':
      return { key: 'feedback.error.tooLong' };
    case 'feedback-timeout':
      return { key: 'feedback.error.timeout' };
    case 'feedback-failed':
      return { key: 'feedback.error.failed' };
    case 'feedback-thread-not-found':
      return { key: 'feedback.error.threadNotFound' };
    case 'bad-request':
      return { key: 'feedback.error.badRequest' };
    case 'network':
      return { key: 'feedback.error.network' };
    default:
      if (hasStatus && status === 0) {
        return { key: 'feedback.error.network' };
      }
      return { key: 'feedback.error.failed' };
  }
}

export interface FeedbackSubmitClient {
  feedbackSubmit(input: FeedbackSubmitInput): Promise<FeedbackSubmitBody>;
}

export interface SubmitFeedbackResult {
  threadKey: string;
  message?: string;
  threads: LocalFeedbackThread[];
  storageError?: unknown;
}

export type SubmitFeedbackOutcome =
  | { ok: true; result: SubmitFeedbackResult }
  | { ok: false; info: FeedbackErrorInfo };

/**
 * 提交反馈并记住本地线程记录（供反馈页与测试复用）：
 * 提交成功后即使本地记录写入失败也返回成功（带 storageError），不掩盖已提交事实。
 */
export async function submitFeedbackWithLocalRecord(
  client: FeedbackSubmitClient,
  content: string,
  threadKey?: string,
  now: number = Date.now(),
): Promise<SubmitFeedbackOutcome> {
  const validation = validateFeedbackInput(content, threadKey);
  if (!validation.ok) {
    return { ok: false, info: { key: validation.key } };
  }
  let body: FeedbackSubmitBody;
  try {
    body = await client.feedbackSubmit(feedbackSubmitBody(validation));
  } catch (err) {
    return { ok: false, info: feedbackErrorInfo(err) };
  }
  let threads: LocalFeedbackThread[] = [];
  let storageError: unknown;
  try {
    threads = await rememberFeedbackThread(
      body.threadKey,
      previewFeedbackContent(validation.content),
      now,
    );
  } catch (err) {
    storageError = err;
    threads = await loadFeedbackThreads().catch(() => []);
  }
  const result: SubmitFeedbackResult = {
    threadKey: body.threadKey,
    threads,
  };
  if (body.message) {
    result.message = body.message;
  }
  if (storageError) {
    result.storageError = storageError;
  }
  return { ok: true, result };
}
