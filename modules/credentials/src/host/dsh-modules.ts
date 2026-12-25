/**
 * 从 DSH 自己的安装位置解析 `@deepseek-ai/*` 模块。
 *
 * 模块包本身不声明（也不该声明）这些 DSH 内建依赖：`dsh-harness` 装进 profile 后，这些包在
 * DSH 安装目录里，而不在插件包里。静态 `import '@deepseek-ai/dsh-credentials-local'` 既没法在
 * 本仓 typecheck/构建，运行时也未必能按插件的文件路径解析到，所以这里按需从宿主入口
 * （DSH 的 `lib/bin.js`）解析出真实文件 URL 再动态导入 —— 与 DSH 自己用的那一份是同一个模块
 * 实例（不会出现两份 cordis/schemastery）。
 *
 * ## 一、DSH 安装位置怎么找（`resolveDshInstall`）
 *
 * 四种来源都要认，且**都归一到同一个 `lib/bin.js`**（这就是「统一解析」的意思）：
 *   1. `DSH_BIN` / `K13_DSH_BIN`：显式指定，可以是
 *        · 直接就是 Node 入口 `lib/bin.js`（`.js`/`.mjs`/`.cjs`）；
 *        · npm 建的符号链接（`realpath` 后就是 `lib/bin.js`）；
 *        · npm 全局垫片 `<prefix>/bin/dsh`（不是符号链接）→ `<prefix>/lib/node_modules/@deepseek-ai/dsh/lib/bin.js`；
 *        · 包装脚本（本机 `~/.local/bin/dsh` 就是 `exec node …/lib/bin.js` 的壳）→ 从正文里取；
 *   2. PATH 上的 `dsh`（CI 里 `npm i -g` 之后就是它），同样按上面四种形态归一；
 *   3. 进程自身：`process.argv[1]`（真实 DSH 进程里就是自己的 `lib/bin.js`）。**内部兜底**，
 *      不对外当成「显式来源」；
 *   4. 解析不出来 → 返回 `{ error }`，由调用方**明确失败**（不猜路径、不静默换一份 DSH）。
 *
 * ## 二、为什么测试要能「钉住缺依赖」
 *
 * `resolveDshModuleUrl` 按根顺序试解析。测试机器/CI 上常常装着真 DSH（`DSH_BIN` 有值），此时
 * `@deepseek-ai/dsh-credentials-local` 是**真的能解析到**的：单测的假 `ctx` 没有 `isolate()`，
 * 一旦加载真模块就会撞 `deps.ctx.isolate is not a function`，而不是它想验的「缺依赖 → 明确失败」
 * 分支。所以 **`DSH_MODULE_ROOT` 是权威根**：设了它，就只认它那一份，不再往 argv[1]/PATH/hoist
 * 兜底。测试把一个空桩目录指进去，就得到确定性的「依赖缺失」场景，与宿主装了什么 DSH 无关。
 * 真实 DSH 进程里没有这个变量（DSH 自己不设），解析路径不变。
 */
import { accessSync, constants, existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** 解析出来的 DSH 安装：`bin` 是 `lib/bin.js`，`root` 是它的 `node_modules` 目录。 */
export interface DshInstall {
  /** `@deepseek-ai/dsh/lib/bin.js` 的真实路径。 */
  readonly bin: string
  /** DSH 包自己的目录（`…/@deepseek-ai/dsh`）。 */
  readonly packageDir: string
  /** DSH 安装的 `node_modules` 目录（`@deepseek-ai/*` 都在这里）。 */
  readonly root: string
  /** 哪个来源给出的（`DSH_BIN` / `K13_DSH_BIN` / `PATH` / `argv[1]`）。 */
  readonly source: string
}

/** `resolveDshInstall` 的结果：要么定位到安装，要么带一条可读的原因。 */
export interface DshProbe {
  readonly install?: DshInstall
  readonly error?: string
}

/** 动态导入的 DSH 模块导出面（具体形状由各包自己决定）。 */
export type DshModuleExports = Record<string, unknown>

const cache = new Map<string, Promise<DshModuleExports>>()

const JS_ENTRY = /\.(?:[cm]?)js$/i

/** 显式的「只认这个根」变量（权威根，见文件头第二节）。 */
export const MODULE_ROOT_ENV = 'DSH_MODULE_ROOT'

/** 显式指定 DSH 可执行文件的两个变量（`K13_DSH_BIN` 是页面测试沿用下来的别名）。 */
export const DSH_BIN_ENVS: readonly string[] = Object.freeze(['DSH_BIN', 'K13_DSH_BIN'])

/**
 * 把「`dsh` 可执行文件」解析成真正的 `@deepseek-ai/dsh/lib/bin.js`。
 *
 * 返回 `{ install }` 或 `{ error }`；解析不出来不猜路径，交给调用方明确失败。
 */
function resolveDshEntry(candidate: string, label: string): DshProbe {
  let real: string
  try {
    real = realpathSync(candidate)
  } catch (error) {
    const code = typeof error === 'object' && error !== null ? (error as { code?: string }).code : undefined
    return { error: `${label}=${candidate} 不存在（${code ?? String(error)}）` }
  }
  const bin = JS_ENTRY.test(real) ? real : fromNpmLayout(real) ?? fromWrapperScript(real)
  if (bin === undefined) {
    return { error: `${label}=${candidate}（realpath=${real}）不是 DSH 的 lib/bin.js，也找不到对应的安装目录` }
  }
  return { install: installOf(bin, label) }
}

/** npm 全局布局：`<prefix>/bin/dsh` → `<prefix>/lib/node_modules/@deepseek-ai/dsh/lib/bin.js`。 */
function fromNpmLayout(real: string): string | undefined {
  const candidate = path.resolve(
    path.dirname(real),
    '..',
    'lib',
    'node_modules',
    '@deepseek-ai',
    'dsh',
    'lib',
    'bin.js',
  )
  return existsSync(candidate) ? candidate : undefined
}

/** 包装脚本（`exec node …/lib/bin.js "$@"` 的壳）：从正文里取出 bin.js，不执行它。 */
function fromWrapperScript(real: string): string | undefined {
  try {
    const text = readFileSync(real, 'utf8')
    const match = /[^\s"'`]+[\\/]lib[\\/]bin\.js/.exec(text)
    if (match === null) return undefined
    const fromScript = path.resolve(match[0])
    return existsSync(fromScript) ? fromScript : undefined
  } catch {
    // 读不了 / 不是文本：继续报错，不猜。
    return undefined
  }
}

/** 由 `lib/bin.js` 推出 `packageDir` 与 `root`（两者都是纯路径运算，不 probe 文件）。 */
function installOf(bin: string, source: string): DshInstall {
  const packageDir = path.dirname(path.dirname(bin))
  return { bin, packageDir, root: path.dirname(packageDir), source }
}

/** PATH 上第一个可执行的 `dsh`（没有返回 null）。 */
export function dshOnPath(pathValue: string = process.env.PATH ?? ''): string | null {
  for (const dir of pathValue.split(path.delimiter)) {
    if (dir === '') continue
    const candidate = path.join(dir, 'dsh')
    try {
      accessSync(candidate, constants.X_OK)
      if (statSync(candidate).isFile()) return candidate
    } catch {
      // 不是可执行文件，换下一个目录。
    }
  }
  return null
}

/**
 * 统一解析 DSH 安装（四种来源，见文件头第一节）。
 *
 * 顺序：`DSH_BIN` → `K13_DSH_BIN` → PATH 上的 `dsh`。**不**看 `process.argv[1]`：那是「进程自己
 * 是谁」，只在 `resolveRoots()` 里当解析根兜底，不当成用户显式选择的安装。
 */
export function resolveDshInstall(env: Record<string, string | undefined> = process.env): DshProbe {
  const errors: string[] = []
  for (const name of DSH_BIN_ENVS) {
    const raw = env[name]
    if (typeof raw !== 'string' || raw.trim() === '') continue
    const probe = resolveDshEntry(path.resolve(raw.trim()), name)
    if (probe.install !== undefined) return probe
    errors.push(String(probe.error))
  }
  const found = dshOnPath(env.PATH ?? '')
  if (found !== null) {
    const probe = resolveDshEntry(found, 'PATH 上的 dsh')
    if (probe.install !== undefined) return probe
    errors.push(String(probe.error))
  } else {
    errors.push('PATH 上没有 dsh')
  }
  return { error: errors.join('；') }
}

/**
 * 解析根的顺序：**显式变量优先**，再是进程自身（`process.argv[1]`），最后是 node 自身。
 *
 * 为什么显式变量要排在 argv[1] 前面：测试/离线验证会显式指定 DSH 安装位置（`DSH_MODULE_ROOT` /
 * `DSH_ENTRY` / `DSH_BIN` / `K13_DSH_BIN`），而单测进程的 `argv[1]` 是测试运行器，
 * `createRequire(argv[1])` 会沿工作树往上找到 **node_modules 顶层 hoist** 的 `@deepseek-ai/*`
 * （版本由根的依赖闭包决定，不一定是 DSH 运行时用的那一份；M4 之前这里曾被 `dsh-mobile-plugin`
 * 带进来的旧线 `0.1.1-rc.2` 占着，而运行时是 `0.3.0-rc.1`）。
 * 真实 DSH 进程里这些变量都没设，`argv[1]` 就是 DSH 的 `lib/bin.js`，照样解析到 DSH 安装目录。
 *
 * `DSH_MODULE_ROOT` 设了就**只认它**（权威根）：这是「钉住缺依赖」的唯一开关，见文件头第二节。
 * `DSH_BIN` / `K13_DSH_BIN` / PATH 上的 `dsh` 先归一到 `lib/bin.js` 再加进根列表（直接给包装脚本
 * 或软链也能解析到同一个安装）。
 */
export function resolveRoots(env: Record<string, string | undefined> = process.env): string[] {
  const explicitRoot = env[MODULE_ROOT_ENV]
  if (typeof explicitRoot === 'string' && explicitRoot.trim() !== '') {
    const only = path.resolve(explicitRoot.trim())
    // 权威根可以是安装目录、`lib/bin.js`、包装脚本或垫片：先归一，归不上就原样用（可能只是想钉一个桩目录）。
    const probe = resolveDshEntry(only, MODULE_ROOT_ENV)
    return probe.install === undefined ? [only] : [probe.install.bin]
  }
  const roots: string[] = []
  const add = (value: string | undefined): void => {
    if (typeof value === 'string' && value.length > 0 && !roots.includes(value)) roots.push(value)
  }
  add(env.DSH_ENTRY)
  for (const name of DSH_BIN_ENVS) {
    const raw = env[name]
    if (typeof raw !== 'string' || raw.trim() === '') continue
    const probe = resolveDshEntry(path.resolve(raw.trim()), name)
    add(probe.install === undefined ? path.resolve(raw.trim()) : probe.install.bin)
  }
  const onPath = dshOnPath(env.PATH ?? '')
  if (onPath !== null) {
    const probe = resolveDshEntry(onPath, 'PATH 上的 dsh')
    add(probe.install === undefined ? onPath : probe.install.bin)
  }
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

/**
 * 动态导入一个 DSH 内建模块（带缓存，失败不缓存）。
 *
 * 解析不到时**点名报错**（模块名 + 试过的根），而不是把 ESM 的「Cannot find package」原样抛出：
 * 门面会把这条消息记进 `backendError`，调用方据此知道是「DSH 装在哪」的问题。
 */
export async function importDshModule(name: string): Promise<DshModuleExports> {
  const cached = cache.get(name)
  if (cached !== undefined) return cached
  const loading = (async (): Promise<DshModuleExports> => {
    const url = resolveDshModuleUrl(name)
    if (url !== undefined) return (await import(url)) as DshModuleExports
    try {
      // 直接给绝对路径 / `file:` / `data:` 的模块名（测试注入假模块）走这里。
      return (await import(name)) as DshModuleExports
    } catch (error) {
      const roots = resolveRoots()
      const reason = error instanceof Error ? error.message : String(error)
      throw new Error(
        `cannot resolve dsh module ${JSON.stringify(name)}（试过 ${roots.length} 个解析根：${roots.join(' | ')}）：${reason}`,
      )
    }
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
