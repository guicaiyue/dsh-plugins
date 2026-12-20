/**
 * 错误显示的纯函数。
 * 不依赖 React Native，可在 Node/jest 中直接测试。
 */

/** 把任意抛出值转成可显示文本：Error 取 message，其余走 String(error)。 */
export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
