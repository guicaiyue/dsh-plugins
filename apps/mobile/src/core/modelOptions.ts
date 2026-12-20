/**
 * 模型附加选项行（速度、输出详略……）的解析与查询：不依赖 React Native，
 * 可在 Node/jest 中直接测试。
 *
 * 宿主 `safeModelOptions` 会先按同样口径清洗一遍；App 这层再做一次容错，
 * 旧宿主 / 插件改形状时宁可少一行也不把半截对象糊进选择器。
 */

import type {
  SessionModelsOptionChoice,
  SessionModelsOptionRow,
} from '../types/api';

/** 与宿主 `session-model-options.js` 的下发上限保持一致。 */
export const MAX_MODEL_OPTION_ROWS = 12;
export const MAX_MODEL_OPTION_CHOICES = 32;
export const MAX_MODEL_OPTION_ID = 256;
export const MAX_MODEL_OPTION_TITLE = 512;
export const MAX_MODEL_OPTION_VALUE = 256;
export const MAX_MODEL_OPTION_CHOICE_NAME = 512;
export const MAX_MODEL_OPTION_CHOICE_DESCRIPTION = 200;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function parseChoice(raw: unknown): SessionModelsOptionChoice | null {
  const record = asRecord(raw);
  if (!record) {
    return null;
  }
  if (typeof record.id !== 'string' || typeof record.name !== 'string') {
    return null;
  }
  return {
    id: record.id.slice(0, MAX_MODEL_OPTION_ID),
    name: record.name.slice(0, MAX_MODEL_OPTION_CHOICE_NAME),
    ...(typeof record.description === 'string'
      ? {
          description: record.description.slice(
            0,
            MAX_MODEL_OPTION_CHOICE_DESCRIPTION,
          ),
        }
      : {}),
  };
}

/**
 * 容错解析 `models.options`：非数组 → []；丢弃缺 id/title/value 或 choices
 * 非数组的行；choices 逐项要求 id/name 为字符串；截断超长字段；最多 12 行、
 * 每行 32 个 choices，保留宿主下发顺序。
 */
export function parseModelOptions(raw: unknown): SessionModelsOptionRow[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const rows: SessionModelsOptionRow[] = [];
  for (const item of raw) {
    if (rows.length >= MAX_MODEL_OPTION_ROWS) {
      break;
    }
    const record = asRecord(item);
    if (!record) {
      continue;
    }
    if (
      typeof record.id !== 'string' ||
      typeof record.title !== 'string' ||
      typeof record.value !== 'string' ||
      !Array.isArray(record.choices)
    ) {
      continue;
    }
    const choices: SessionModelsOptionChoice[] = [];
    for (const rawChoice of record.choices) {
      if (choices.length >= MAX_MODEL_OPTION_CHOICES) {
        break;
      }
      const choice = parseChoice(rawChoice);
      if (choice) {
        choices.push(choice);
      }
    }
    rows.push({
      id: record.id.slice(0, MAX_MODEL_OPTION_ID),
      title: record.title.slice(0, MAX_MODEL_OPTION_TITLE),
      value: record.value.slice(0, MAX_MODEL_OPTION_VALUE),
      choices,
    });
  }
  return rows;
}

export function findModelOption(
  options: SessionModelsOptionRow[] | undefined | null,
  optionId: string,
): SessionModelsOptionRow | null {
  if (!Array.isArray(options) || typeof optionId !== 'string') {
    return null;
  }
  return options.find(row => row && row.id === optionId) ?? null;
}

export function optionChoice(
  options: SessionModelsOptionRow[] | undefined | null,
  optionId: string,
  choiceId: string,
): SessionModelsOptionChoice | null {
  const row = findModelOption(options, optionId);
  if (!row || typeof choiceId !== 'string' || !Array.isArray(row.choices)) {
    return null;
  }
  return row.choices.find(choice => choice && choice.id === choiceId) ?? null;
}

/** 当前选中项的名称；找不到对应 choice 时回退原始 value。 */
export function optionSummary(row: SessionModelsOptionRow): string {
  const choices = Array.isArray(row.choices) ? row.choices : [];
  const match = choices.find(choice => choice && choice.id === row.value);
  return match ? match.name : row.value;
}
