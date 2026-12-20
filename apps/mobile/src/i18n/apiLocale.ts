/**
 * 把当前界面语言同步给 API 客户端（Accept-Language 请求头）。
 *
 * T1 在 `src/api/client.ts` 中提供模块级 `setApiLocale(locale)`；本任务（T2a）
 * 不修改 client.ts，因此这里在运行时做存在性判断：
 * - 方法存在：调用它并返回 true；
 * - 方法尚不存在（T1 未合入）：安全跳过并返回 false，不影响界面语言切换。
 *
 * TODO(T2b/T1 接线完成后): 等 T1 导出 setApiLocale 后，可把类型收窄为直接调用。
 */

import * as apiClientModule from '../api/client';
import type { Locale } from '../storage/preferences';

export type SetApiLocaleFn = (locale: Locale) => void;

interface ApiLocaleModule {
  setApiLocale?: unknown;
}

/**
 * 调用 API 客户端 locale 方法（若存在）。
 * `moduleRef` 仅用于测试注入；生产调用使用真实 client 模块。
 */
export function applyApiLocale(
  locale: Locale,
  moduleRef: unknown = apiClientModule,
): boolean {
  if (!moduleRef || typeof moduleRef !== 'object') {
    return false;
  }
  const candidate = moduleRef as ApiLocaleModule;
  if (typeof candidate.setApiLocale !== 'function') {
    return false;
  }
  try {
    (candidate.setApiLocale as SetApiLocaleFn)(locale);
    return true;
  } catch {
    return false;
  }
}
