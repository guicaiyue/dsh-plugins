/**
 * 门面自检：DSH 的 `credentials` 服务如果长出第 10 个抽象方法，门面转发就会有缺口。
 *
 * 两道检查：
 * 1. 运行时：`missingCredentialMethods()` 逐个确认当前后端真的实现了 9 个方法（缺一个就明确点名，
 *    而不是等到消费者调用时抛 `TypeError: not a function`）；
 * 2. 测试期：`abstractMethodsInDeclaration()` 读 **DSH 运行时自带**那份 `@deepseek-ai/dsh-credentials`
 *    的类型声明（`dsh-modules.ts` 的 `resolveDshCredentialsDeclaration()`，不用 node_modules 顶层 hoist
 *    的旧版），把「抽象方法清单」与 `CREDENTIAL_METHODS` 对比 —— DSH 升级后新增抽象方法时测试立刻变红，
 *    提醒来补门面（而不是在真实 DSH 里才发现某个方法转发不到）。
 */
import { CREDENTIAL_METHODS, type CredentialBackend } from './types.ts'

/** 当前后端没有实现（或实现得不是函数）的接口方法名。 */
export function missingCredentialMethods(backend: unknown): string[] {
  if (backend === null || typeof backend !== 'object') return [...CREDENTIAL_METHODS]
  return CREDENTIAL_METHODS.filter((name) => typeof (backend as unknown as Record<string, unknown>)[name] !== 'function')
}

/** 从 DSH 的类型声明文本里取 `abstract <name>(` 的方法名（保持出现顺序、去重）。 */
export function abstractMethodsInDeclaration(source: string): string[] {
  const names: string[] = []
  for (const match of source.matchAll(/^\s*abstract\s+([A-Za-z_$][\w$]*)\s*\(/gm)) {
    const name = match[1]
    if (name !== undefined && !names.includes(name)) names.push(name)
  }
  return names
}

/** 后端实际对外提供的方法名（沿原型链收函数，用来发现「本地后端比门面多实现了一个方法」）。 */
export function backendMethodNames(instance: unknown): string[] {
  const names = new Set<string>()
  let proto = instance === null || instance === undefined ? null : Object.getPrototypeOf(instance)
  while (proto !== null && proto !== Object.prototype) {
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === 'constructor') continue
      const descriptor = Object.getOwnPropertyDescriptor(proto, name)
      if (descriptor !== undefined && typeof descriptor.value === 'function') names.add(name)
    }
    proto = Object.getPrototypeOf(proto)
  }
  return [...names]
}

/** 门面已实现的接口方法（转发表就是这 9 个）。 */
export function implementedCredentialMethods(backend: CredentialBackend): string[] {
  return CREDENTIAL_METHODS.filter((name) => typeof (backend as unknown as Record<string, unknown>)[name] === 'function')
}
