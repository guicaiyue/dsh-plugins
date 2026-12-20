/**
 * 聊天提示词模板的本地持久化（AsyncStorage）。
 *
 * 数据形状：{ version: 1, templates: PromptTemplate[] }。
 * 纯函数负责解析/序列化/增删与 30 条上限淘汰，便于单测；
 * Async 封装只做 AsyncStorage 读写：读失败按「无模板」兜底，写失败向上抛，
 * 由 ChatScreen 侧 catch 后提示「模板保存失败：…」。
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

export const PROMPT_TEMPLATES_KEY = 'dsh.mobile.prompt-templates.v1';
export const MAX_PROMPT_TEMPLATES = 30;
export const MAX_TEMPLATE_TITLE = 40;
export const MAX_TEMPLATE_TEXT = 4000;

export interface PromptTemplate {
  id: string;
  title: string;
  text: string;
  createdAt: number;
  updatedAt: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteOrZero(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/**
 * 裁剪到最多 MAX_PROMPT_TEMPLATES 条。
 * 列表约定为「新模板在前」，按 createdAt 升序淘汰最旧者；
 * createdAt 相同时列表靠后的视为更旧（先写入的在后），保留幸存者原有顺序。
 */
function trimToLimit(list: PromptTemplate[]): PromptTemplate[] {
  if (list.length <= MAX_PROMPT_TEMPLATES) {
    return list;
  }
  const dropCount = list.length - MAX_PROMPT_TEMPLATES;
  const ranked = list
    .map((template, index) => ({
      index,
      createdAt: template.createdAt,
    }))
    .sort((a, b) => a.createdAt - b.createdAt || b.index - a.index);
  const dropped = new Set(ranked.slice(0, dropCount).map(item => item.index));
  return list.filter((_, index) => !dropped.has(index));
}

/**
 * 解析存储中的原始 JSON。
 * 容错：null / 非 JSON / 非对象 / 数组或 templates 字段非数组都返回空数组；
 * 坏条目（非对象、id 非字符串或为空、title/text 非字符串或 trim 后为空）丢弃；
 * title 截断到 40，text 截断到 4000，createdAt/updatedAt 非有限数字按 0；
 * 重复 id 保留先出现的一条；最多保留前 30 条。
 */
export function parseTemplates(raw: string | null): PromptTemplate[] {
  if (typeof raw !== 'string' || raw.length === 0) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  let items: unknown[] | null = null;
  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (isRecord(parsed) && Array.isArray(parsed.templates)) {
    items = parsed.templates;
  }
  if (!items) {
    return [];
  }
  const result: PromptTemplate[] = [];
  const seen = new Set<string>();
  for (const value of items) {
    if (result.length >= MAX_PROMPT_TEMPLATES) {
      break;
    }
    if (!isRecord(value)) {
      continue;
    }
    const id = typeof value.id === 'string' ? value.id.trim() : '';
    if (!id || seen.has(id)) {
      continue;
    }
    const title =
      typeof value.title === 'string'
        ? value.title.trim().slice(0, MAX_TEMPLATE_TITLE)
        : '';
    const text =
      typeof value.text === 'string'
        ? value.text.trim().slice(0, MAX_TEMPLATE_TEXT)
        : '';
    if (!title || !text) {
      continue;
    }
    seen.add(id);
    result.push({
      id,
      title,
      text,
      createdAt: finiteOrZero(value.createdAt),
      updatedAt: finiteOrZero(value.updatedAt),
    });
  }
  return result;
}

/** 序列化为存储字符串（固定 version: 1）。 */
export function serializeTemplates(list: PromptTemplate[]): string {
  return JSON.stringify({ version: 1, templates: list });
}

/** 由 id/title/text 构造模板；任一项 trim 后为空返回 null。 */
export function makeTemplate(
  id: string,
  title: string,
  text: string,
  now: number = Date.now(),
): PromptTemplate | null {
  const cleanId = typeof id === 'string' ? id.trim() : '';
  const cleanTitle =
    typeof title === 'string'
      ? title.trim().slice(0, MAX_TEMPLATE_TITLE)
      : '';
  const cleanText =
    typeof text === 'string'
      ? text.trim().slice(0, MAX_TEMPLATE_TEXT)
      : '';
  if (!cleanId || !cleanTitle || !cleanText) {
    return null;
  }
  const timestamp =
    typeof now === 'number' && Number.isFinite(now) ? now : Date.now();
  return {
    id: cleanId,
    title: cleanTitle,
    text: cleanText,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

/**
 * 新增模板：新模板放在最前；同 id 的旧条目被替换；无效 input 返回原列表的浅拷贝。
 * 超过 30 条时淘汰最旧（createdAt 最小）者。不修改入参。
 */
export function addTemplate(
  list: PromptTemplate[],
  input: { id: string; title: string; text: string },
  now: number = Date.now(),
): PromptTemplate[] {
  const template = makeTemplate(input.id, input.title, input.text, now);
  if (!template) {
    return [...list];
  }
  const rest = list.filter(item => item.id !== template.id);
  return trimToLimit([template, ...rest]);
}

/** 移除指定 id 的模板，不修改入参。 */
export function removeTemplate(
  list: PromptTemplate[],
  id: string,
): PromptTemplate[] {
  return list.filter(item => item.id !== id);
}

/** 按 id 查找模板；未命中返回 null。 */
export function findTemplate(
  list: PromptTemplate[],
  id: string,
): PromptTemplate | null {
  return list.find(item => item.id === id) ?? null;
}

/** 由正文生成默认标题：首个非空行 trim 后前 40 字；空正文返回空串。 */
export function templateTitleFromText(text: string): string {
  if (typeof text !== 'string') {
    return '';
  }
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.length > 0) {
      return trimmed.slice(0, MAX_TEMPLATE_TITLE);
    }
  }
  return '';
}

/**
 * 读取模板列表。读取/解析失败返回 []，不向上抛。
 */
export async function readPromptTemplates(): Promise<PromptTemplate[]> {
  try {
    const raw = await AsyncStorage.getItem(PROMPT_TEMPLATES_KEY);
    return parseTemplates(raw);
  } catch {
    return [];
  }
}

/**
 * 写入模板列表。空列表删除整个 key；写失败向上抛，由调用方提示。
 */
export async function writePromptTemplates(
  list: PromptTemplate[],
): Promise<void> {
  if (list.length === 0) {
    await AsyncStorage.removeItem(PROMPT_TEMPLATES_KEY);
    return;
  }
  await AsyncStorage.setItem(PROMPT_TEMPLATES_KEY, serializeTemplates(list));
}
