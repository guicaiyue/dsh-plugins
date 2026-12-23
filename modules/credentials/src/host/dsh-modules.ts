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
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const cache = new Map<string, Promise<any>>()

/**
 * 解析根的顺序：**显式环境变量优先**，再是 DSH 自己的入口（`process.argv[1]`），最后是 node 自身。
 *
 * 为什么显式变量要排在 argv[1] 前面：测试/离线验证会显式指定 DSH 安装位置（`DSH_MODULE_ROOT` /
 * `DSH_ENTRY` / `DSH_BIN`），而单测进程的 `argv[1]` 是测试运行器，`createRequire(argv[1])` 会沿
 * 工作树往上找到 **node_modules 顶层 hoist** 的 `@deepseek-ai/*`（本仓是 `dsh-mobile-plugin` 带进来的
 * `0.1.1-rc.2`），那不是 DSH 运行时用的那一份（`0.3.0-rc.1`）。真实 DSH 进程里这几个变量都没设，
 * `argv[1]` 就是 DSH 的 `lib/bin.js`，照样解析到 DSH 安装目录里的模块。
 */
function resolveRoots(): string[] {
  const roots: string[] = []
  const add = (value: unknown): void => {
    if (typeof value === 'string' && value.length > 0 && !roots.includes(value)) roots.push(value)
  }
  add(process.env.DSH_MODULE_ROOT)
  add(process.env.DSH_ENTRY)
  add(process.env.DSH_BIN)
  add(process.argv[1])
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

/**
 * DSH 运行时自带那份 `@deepseek-ai/dsh-credentials` 的类型声明文件（`lib/types/index.d.ts`）。
 *
 * 门面自检要核对「DSH 的 credentials 抽象类有几个方法」，必须读 **DSH 自己用的那一份**：
 * 从 DSH 安装位置解析（见 `resolveRoots`），解析不到返回 `undefined`，**不**回落到 node_modules
 * 顶层的 hoist（那是别的包带进来的旧版本，DSH 升级加了方法它不会红）。
 */
export function resolveDshCredentialsDeclaration(): string | undefined {
  const url = resolveDshModuleUrl('@deepseek-ai/dsh-credentials')
  if (url === undefined) return undefined
  const packageDir = path.dirname(path.dirname(fileURLToPath(url)))
  const candidate = path.join(packageDir, 'lib', 'types', 'index.d.ts')
  return existsSync(candidate) ? candidate : undefined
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
