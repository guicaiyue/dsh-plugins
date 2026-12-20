/**
 * 聊天输入框的按会话草稿持久化（AsyncStorage）。
 *
 * 数据形状：{ version: 1, drafts: Record<sessionId, { text, updatedAt }> }。
 * 纯函数负责解析/序列化/增删与 50 个会话的上限淘汰，便于单测；
 * Async 封装只做 AsyncStorage 读写：读失败按「无草稿」兜底，写失败向上抛，
 * 由 ChatScreen 侧 catch 后忽略（草稿持久化不能打断聊天）。
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

export const SESSION_DRAFTS_KEY = 'dsh.mobile.session-drafts.v1';
export const MAX_SESSION_DRAFTS = 50;

export interface SessionDraft {
  text: string;
  updatedAt: number;
}

export type DraftMap = Record<string, SessionDraft>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 把草稿表裁剪到最多 MAX_SESSION_DRAFTS 个会话。
 * 按 updatedAt 升序丢弃最旧者；updatedAt 相同时按对象键的插入顺序稳定淘汰
 * （先插入的视为更旧），保留者维持原有键顺序。
 */
function trimToLimit(map: DraftMap): DraftMap {
  const entries = Object.entries(map);
  if (entries.length <= MAX_SESSION_DRAFTS) {
    return map;
  }
  const dropCount = entries.length - MAX_SESSION_DRAFTS;
  const ranked = entries
    .map(([sessionId, draft], index) => ({
      sessionId,
      updatedAt: draft.updatedAt,
      index,
    }))
    .sort((a, b) => a.updatedAt - b.updatedAt || a.index - b.index);
  const dropped = new Set(
    ranked.slice(0, dropCount).map(item => item.sessionId),
  );
  const next: DraftMap = {};
  for (const [sessionId, draft] of entries) {
    if (!dropped.has(sessionId)) {
      next[sessionId] = draft;
    }
  }
  return next;
}

/**
 * 解析存储中的原始 JSON。
 * 容错：null / 非 JSON / 非对象 / drafts 非对象都返回空表；
 * 坏条目（非对象、text 非字符串或为空串）逐条丢弃，version 不强制校验。
 * updatedAt 非法（非有限数字）时按 0 处理，保证结果可预测。
 */
export function parseDrafts(raw: string | null): DraftMap {
  if (typeof raw !== 'string' || raw.length === 0) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!isRecord(parsed)) {
    return {};
  }
  const drafts = parsed.drafts;
  if (!isRecord(drafts)) {
    return {};
  }
  const result: DraftMap = {};
  for (const [sessionId, value] of Object.entries(drafts)) {
    if (sessionId.length === 0 || sessionId === '__proto__') {
      continue;
    }
    if (!isRecord(value)) {
      continue;
    }
    const text = value.text;
    if (typeof text !== 'string' || text.length === 0) {
      continue;
    }
    const updatedAt =
      typeof value.updatedAt === 'number' && Number.isFinite(value.updatedAt)
        ? value.updatedAt
        : 0;
    result[sessionId] = { text, updatedAt };
  }
  return trimToLimit(result);
}

/** 序列化为存储字符串（固定 version: 1）。 */
export function serializeDrafts(map: DraftMap): string {
  return JSON.stringify({ version: 1, drafts: map });
}

/** 取某个会话的草稿；未命中或空串返回 null。 */
export function getDraft(map: DraftMap, sessionId: string): string | null {
  if (!Object.prototype.hasOwnProperty.call(map, sessionId)) {
    return null;
  }
  const entry = map[sessionId];
  if (!entry || typeof entry.text !== 'string' || entry.text.length === 0) {
    return null;
  }
  return entry.text;
}

/**
 * 写入/覆盖某个会话的草稿，随后按 updatedAt 升序淘汰到 <= 50 个。
 * text 为空串表示清空该会话草稿。不修改入参，返回新对象。
 */
export function withDraft(
  map: DraftMap,
  sessionId: string,
  text: string,
  now: number = Date.now(),
): DraftMap {
  if (text.length === 0) {
    return withoutDraft(map, sessionId);
  }
  const next: DraftMap = { ...map, [sessionId]: { text, updatedAt: now } };
  return trimToLimit(next);
}

/** 移除某个会话的草稿，不修改入参。 */
export function withoutDraft(map: DraftMap, sessionId: string): DraftMap {
  if (!Object.prototype.hasOwnProperty.call(map, sessionId)) {
    return { ...map };
  }
  const next = { ...map };
  delete next[sessionId];
  return next;
}

/**
 * 读取某个会话的草稿。读取/解析失败返回 null，不向上抛。
 */
export async function readSessionDraft(
  sessionId: string,
): Promise<string | null> {
  try {
    const raw = await AsyncStorage.getItem(SESSION_DRAFTS_KEY);
    return getDraft(parseDrafts(raw), sessionId);
  } catch {
    return null;
  }
}

/**
 * 写入某个会话的草稿（text 为空串即清空该会话）。
 * 写操作异常向上抛出，由调用方 catch；草稿表为空时删除整个 key。
 */
export async function writeSessionDraft(
  sessionId: string,
  text: string,
): Promise<void> {
  const raw = await AsyncStorage.getItem(SESSION_DRAFTS_KEY);
  const next = withDraft(parseDrafts(raw), sessionId, text);
  if (Object.keys(next).length === 0) {
    await AsyncStorage.removeItem(SESSION_DRAFTS_KEY);
    return;
  }
  await AsyncStorage.setItem(SESSION_DRAFTS_KEY, serializeDrafts(next));
}
