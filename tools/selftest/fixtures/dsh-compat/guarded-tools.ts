// 守卫样例（tools.definitions）：先 feature-detect tools.getAll 再调用。
declare const tools: { getAll?: (scope: string) => unknown; definitions?: () => unknown }

export function guardedDefinitions(): unknown {
  if (typeof tools.getAll === 'function') {
    return tools.definitions()
  }
  return undefined
}
