/**
 * 从 DSH 自己的安装位置解析 `@deepseek-ai/*` 模块。
 *
 * 模块包本身不声明（也不该声明）这些 DSH 内建依赖：`dsh-harness` 装进 profile 后，这些包在
 * DSH 安装目录里，而不在插件包里。静态 `import '@deepseek-ai/dsh-credentials-local'` 既没法在
 * 本仓 typecheck/构建，运行时也未必能按插件的文件路径解析到，所以这里按需从宿主入口
 * （`process.argv[1]`，即 DSH 的 `lib/bin.js`）解析出真实文件 URL 再动态导入 —— 与 DSH 自己
 * 用的那一份是同一个模块实例（不会出现两份 cordis/schemastery）。
 *
 * 解析顺序：
 *   1. 宿主入口（`process.argv[1]`）→ DSH 安装目录；
 *   2. `DSH_MODULE_ROOT`（集成测试/隔离验证用显式根）；
 *   3. 插件自身的模块作用域（如果这个包碰巧也装在插件旁边）。
 */
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const cache = new Map<string, Promise<any>>()

function resolveRoots(): string[] {
  const roots: string[] = []
  const add = (value: unknown): void => {
    if (typeof value === 'string' && value.length > 0 && !roots.includes(value)) roots.push(value)
  }
  add(process.argv[1])
  add(process.env.DSH_MODULE_ROOT)
  add(process.env.DSH_ENTRY)
  add(process.execPath)
  return roots
}

/** `@deepseek-ai/*` 模块的真实文件 URL；解析不到时返回 `undefined`。 */
export function resolveDshModuleUrl(name: string): string | undefined {
  for (const root of resolveRoots()) {
    try {
      return pathToFileURL(createRequire(root).resolve(name)).href
    } catch {
      // 换下一个根继续试；全部失败再返回 undefined。
    }
  }
  return undefined
}

/** 动态导入一个 DSH 内建模块（带缓存，失败不缓存）。 */
export async function importDshModule(name: string): Promise<any> {
  const cached = cache.get(name)
  if (cached !== undefined) return cached
  const loading = (async () => {
    const url = resolveDshModuleUrl(name)
    if (url !== undefined) return import(url)
    return import(name)
  })()
  cache.set(name, loading)
  try {
    return await loading
  } catch (error) {
    cache.delete(name)
    throw error
  }
}

/** 测试用：清掉模块缓存。 */
export function clearDshModuleCache(): void {
  cache.clear()
}
