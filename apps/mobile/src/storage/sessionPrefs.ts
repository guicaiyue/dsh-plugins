/**
 * 会话列表的书签与标签偏好本地持久化（AsyncStorage，仅本地、不涉及宿主）。
 *
 * 数据形状：
 * - 书签：sessionId 字符串数组，去重并保持顺序；
 * - 标签：{ version: 1, tags: Record<sessionId, string[]> }，
 *   每个会话最多 10 个标签，每个标签 trim 后最多 20 个字符。
 *
 * 纯函数负责解析/序列化/增删，便于单测且不修改入参；
 * Async 封装读失败按空数据兜底（不抛），写失败向上抛由界面提示。
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

export const BOOKMARKS_KEY = 'dsh.mobile.session-bookmarks.v1';
export const TAGS_KEY = 'dsh.mobile.session-tags.v1';

export const MAX_TAGS_PER_SESSION = 10;
export const MAX_TAG_LENGTH = 20;

export type TagMap = Record<string, string[]>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 按 Unicode 码点截断标签到最大长度。 */
function clampTag(value: string): string {
  const chars = Array.from(value);
  if (chars.length <= MAX_TAG_LENGTH) {
    return value;
  }
  return chars.slice(0, MAX_TAG_LENGTH).join('');
}

/** 清洗一组标签：去空白、去重、空串丢弃、截断超长、最多保留 10 个。 */
function sanitizeTagList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'string') {
      continue;
    }
    const trimmed = item.trim();
    if (!trimmed) {
      continue;
    }
    const tag = clampTag(trimmed);
    if (seen.has(tag)) {
      continue;
    }
    seen.add(tag);
    result.push(tag);
    if (result.length >= MAX_TAGS_PER_SESSION) {
      break;
    }
  }
  return result;
}

/** 规范化整张标签表（不修改入参），去掉空数组会话与非法键。 */
function normalizeTagMap(map: TagMap): TagMap {
  const result: TagMap = {};
  for (const [sessionId, tags] of Object.entries(map)) {
    if (!sessionId || sessionId === '__proto__') {
      continue;
    }
    const list = sanitizeTagList(tags);
    if (list.length === 0) {
      continue;
    }
    result[sessionId] = list;
  }
  return result;
}

/**
 * 解析书签原始 JSON。
 * 容错：null / 空串 / 非 JSON / 非数组返回空数组；非字符串条目、空串与
 * 纯空白条目丢弃；重复 sessionId 保留首次出现的位置，保持原有顺序。
 */
export function parseBookmarks(raw: string | null): string[] {
  if (typeof raw !== 'string' || raw.length === 0) {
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
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of parsed) {
    if (typeof item !== 'string' || item.trim().length === 0) {
      continue;
    }
    if (seen.has(item)) {
      continue;
    }
    seen.add(item);
    result.push(item);
  }
  return result;
}

/** 序列化书签数组。 */
export function serializeBookmarks(ids: string[]): string {
  return JSON.stringify(ids);
}

/**
 * 切换某个会话的书签状态：已存在则删除，不存在则追加到最后。
 * 不修改入参，返回新数组；空 sessionId 返回入参的浅拷贝。
 */
export function toggleBookmark(ids: string[], sessionId: string): string[] {
  if (!sessionId) {
    return [...ids];
  }
  if (ids.includes(sessionId)) {
    return ids.filter(id => id !== sessionId);
  }
  return [...ids, sessionId];
}

/**
 * 解析标签原始 JSON。
 * 容错：null / 空串 / 非 JSON / 非对象 / tags 非对象返回空表；
 * 非数组条目、数组内非字符串/空串条目丢弃；每会话标签 trim、去重、
 * 超长按 20 字符截断、最多 10 个；空数组会话不保留；不强制校验 version。
 */
export function parseTags(raw: string | null): TagMap {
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
  const tags = parsed.tags;
  if (!isRecord(tags)) {
    return {};
  }
  const result: TagMap = {};
  for (const [sessionId, value] of Object.entries(tags)) {
    if (!sessionId || sessionId === '__proto__') {
      continue;
    }
    const list = sanitizeTagList(value);
    if (list.length === 0) {
      continue;
    }
    result[sessionId] = list;
  }
  return result;
}

/** 序列化标签表（固定 version: 1）。 */
export function serializeTags(map: TagMap): string {
  return JSON.stringify({ version: 1, tags: map });
}

/**
 * 给会话添加标签：trim、按 20 字符截断、去重、最多 10 个。
 * 空 tag 或空 sessionId 不改变内容；不修改入参，返回新的标签表。
 */
export function addTag(map: TagMap, sessionId: string, rawTag: string): TagMap {
  const next = normalizeTagMap(map);
  if (!sessionId) {
    return next;
  }
  const trimmed = typeof rawTag === 'string' ? rawTag.trim() : '';
  if (!trimmed) {
    return next;
  }
  const tag = clampTag(trimmed);
  const current = next[sessionId] ?? [];
  if (current.includes(tag)) {
    return next;
  }
  if (current.length >= MAX_TAGS_PER_SESSION) {
    return next;
  }
  next[sessionId] = [...current, tag];
  return next;
}

/**
 * 移除会话的一个标签；移除后数组为空则删除该会话键。
 * 不修改入参，返回新的标签表。
 */
export function removeTag(map: TagMap, sessionId: string, tag: string): TagMap {
  const next = normalizeTagMap(map);
  const current = next[sessionId];
  if (!current) {
    return next;
  }
  const target = typeof tag === 'string' ? clampTag(tag.trim()) : '';
  if (!target) {
    return next;
  }
  const filtered = current.filter(item => item !== target);
  if (filtered.length === current.length) {
    return next;
  }
  if (filtered.length === 0) {
    delete next[sessionId];
  } else {
    next[sessionId] = filtered;
  }
  return next;
}

/** 整体替换某个会话的标签列表；空列表删除该会话键。不修改入参。 */
export function withTags(
  map: TagMap,
  sessionId: string,
  tags: string[],
): TagMap {
  const next = normalizeTagMap(map);
  if (!sessionId) {
    return next;
  }
  const list = sanitizeTagList(tags);
  if (list.length === 0) {
    delete next[sessionId];
  } else {
    next[sessionId] = list;
  }
  return next;
}

/** 汇总所有标签：去重后按 localeCompare 排序。 */
export function allTags(map: TagMap): string[] {
  const set = new Set<string>();
  for (const tags of Object.values(map)) {
    if (!Array.isArray(tags)) {
      continue;
    }
    for (const tag of tags) {
      if (typeof tag === 'string' && tag.length > 0) {
        set.add(tag);
      }
    }
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

/** 读取书签列表；读取/解析失败返回空数组，不向上抛。 */
export async function readBookmarks(): Promise<string[]> {
  try {
    return parseBookmarks(await AsyncStorage.getItem(BOOKMARKS_KEY));
  } catch {
    return [];
  }
}

/**
 * 写入书签列表（先规范化去重/去空）；空列表时移除整个 key。
 * 写入/删除异常向上抛出，由调用方提示。
 */
export async function writeBookmarks(ids: string[]): Promise<void> {
  const normalized = parseBookmarks(JSON.stringify(ids));
  if (normalized.length === 0) {
    await AsyncStorage.removeItem(BOOKMARKS_KEY);
    return;
  }
  await AsyncStorage.setItem(BOOKMARKS_KEY, serializeBookmarks(normalized));
}

/** 读取标签表；读取/解析失败返回空表，不向上抛。 */
export async function readTags(): Promise<TagMap> {
  try {
    return parseTags(await AsyncStorage.getItem(TAGS_KEY));
  } catch {
    return {};
  }
}

/**
 * 写入标签表（先规范化清洗）；空表时移除整个 key。
 * 写入/删除异常向上抛出，由调用方提示。
 */
export async function writeTags(map: TagMap): Promise<void> {
  const normalized = parseTags(serializeTags(map));
  if (Object.keys(normalized).length === 0) {
    await AsyncStorage.removeItem(TAGS_KEY);
    return;
  }
  await AsyncStorage.setItem(TAGS_KEY, serializeTags(normalized));
}
