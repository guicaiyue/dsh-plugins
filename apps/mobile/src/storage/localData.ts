/**
 * 设置页「本地数据」概览与清理。
 *
 * 仅统计/清理保存在本机的草稿、提示词模板、书签、标签与上传续传记录；
 * outbox 只统计数量、不在清理范围内，凭据与宿主数据完全不触碰。
 * 读取尽量容错（读取失败按空数据参与汇总，不向上抛）；
 * 删除异常向上抛，由设置页显示错误并保留当前列表。
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  PROMPT_TEMPLATES_KEY,
  parseTemplates,
} from './promptTemplates';
import {
  SESSION_DRAFTS_KEY,
  parseDrafts,
} from './sessionDrafts';
import {
  BOOKMARKS_KEY,
  TAGS_KEY,
  parseBookmarks,
  parseTags,
} from './sessionPrefs';
import { UPLOAD_RESUME_KEY, parseUploadResume } from './uploadResume';

/**
 * 与 outboxStore 中的 STORAGE_KEY 保持一致；outboxStore 未导出该常量，
 * 这里独立声明，仅用于统计数量（本模块不会写入或删除 outbox）。
 */
export const OUTBOX_STORAGE_KEY = '@dsh/mobile/outbox/v1';

export interface LocalDataSummary {
  /** 有草稿的会话数 */
  drafts: number;
  /** 提示词模板数 */
  templates: number;
  /** 书签数 */
  bookmarks: number;
  /** 带标签的会话数 */
  taggedSessions: number;
  /** 标签总数（跨会话合计） */
  tags: number;
  /** 有效的上传续传记录数（0 或 1） */
  uploadResumes: number;
  /** 待发送消息数（只统计，不清理） */
  outbox: number;
}

export interface LocalDataRaw {
  drafts: string | null;
  templates: string | null;
  bookmarks: string | null;
  tags: string | null;
  uploadResumes: string | null;
  outbox: string | null;
}

function countOutbox(raw: string | null): number {
  if (typeof raw !== 'string' || raw.length === 0) {
    return 0;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.length : 0;
  } catch {
    return 0;
  }
}

/**
 * 由各 key 的原始字符串汇总本地数据数量。
 * 复用各模块的 parse 函数做容错：坏 JSON / 非法条目都不计数；
 * outbox 只认数组（坏 JSON / 非数组按 0）。
 */
export function summarizeLocalData(raw: LocalDataRaw): LocalDataSummary {
  const drafts = parseDrafts(raw.drafts);
  const templates = parseTemplates(raw.templates);
  const bookmarks = parseBookmarks(raw.bookmarks);
  const tags = parseTags(raw.tags);
  const tagLists = Object.values(tags);
  return {
    drafts: Object.keys(drafts).length,
    templates: templates.length,
    bookmarks: bookmarks.length,
    taggedSessions: tagLists.length,
    tags: tagLists.reduce((sum, list) => sum + list.length, 0),
    uploadResumes: parseUploadResume(raw.uploadResumes) ? 1 : 0,
    outbox: countOutbox(raw.outbox),
  };
}

async function readKey(key: string): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(key);
  } catch {
    return null;
  }
}

/** 读取六个 key 并汇总；单个 key 读取失败按空数据处理，整体不抛。 */
export async function readLocalDataSummary(): Promise<LocalDataSummary> {
  const [drafts, templates, bookmarks, tags, uploadResumes, outbox] =
    await Promise.all([
      readKey(SESSION_DRAFTS_KEY),
      readKey(PROMPT_TEMPLATES_KEY),
      readKey(BOOKMARKS_KEY),
      readKey(TAGS_KEY),
      readKey(UPLOAD_RESUME_KEY),
      readKey(OUTBOX_STORAGE_KEY),
    ]);
  return summarizeLocalData({
    drafts,
    templates,
    bookmarks,
    tags,
    uploadResumes,
    outbox,
  });
}

/** 清理会话草稿；删除异常向上抛。 */
export async function clearLocalDrafts(): Promise<void> {
  await AsyncStorage.removeItem(SESSION_DRAFTS_KEY);
}

/** 清理提示词模板；删除异常向上抛。 */
export async function clearLocalPromptTemplates(): Promise<void> {
  await AsyncStorage.removeItem(PROMPT_TEMPLATES_KEY);
}

/** 清理书签与标签；删除异常向上抛。 */
export async function clearLocalBookmarksAndTags(): Promise<void> {
  await Promise.all([
    AsyncStorage.removeItem(BOOKMARKS_KEY),
    AsyncStorage.removeItem(TAGS_KEY),
  ]);
}

/** 清理草稿、提示词模板、书签与标签、上传续传记录；不触碰 outbox 与凭据。 */
export async function clearAllLocalData(): Promise<void> {
  await Promise.all([
    clearLocalDrafts(),
    clearLocalPromptTemplates(),
    clearLocalBookmarksAndTags(),
    AsyncStorage.removeItem(UPLOAD_RESUME_KEY),
  ]);
}
