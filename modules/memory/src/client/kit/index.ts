/**
 * 记忆模块的浏览器侧「套件」：请求层、共享原子、文案函数与维护命令口径。
 *
 * 为什么走 `globalThis` 发布而不是让页面块 `import` 这里（与 context-domains 的 CT2 同因）：
 *   1. `packages/dsh-harness/test/entry.test.mjs`：浏览器入口（`dist/client.js`）的 `require`
 *      只许出现 `react`；入口静态 require 任何 `client.<名字>.js` 都会红；
 *   2. `tools/harness-manifest/test/bundle.test.mjs`：**每个**产物块都必须从宿主模块表取
 *      React，所以页面块共用一个纯函数模块会拆出一个不含 React 的块，那条断言同样红。
 * 于是：套件只放进口块（入口本来就要用），页面块在运行时从 `globalThis.__dshMemoryKit` 取
 * （入口 `install(ctx)` 里发布、卸载时摘掉）。每个页面块自带一份字面量读取（见各页顶部），
 * 不共用一个桥模块 —— 共用就会拆出不含 React 的公共块。
 *
 * 顺序保证：`dsh-harness` 的浏览器入口先按 `MODULES` 顺序调各模块 `install(ctx)`（这里发布
 * 套件），之后才登记页面；页面块只在页面真的被渲染时按需加载 —— 页面拿到套件时它一定已发布。
 */
import { api } from './api.ts'
import { consoleApi } from './console-api.ts'
import { commandPreview, commandSummary, maintenanceRun, tokensOf } from './commands.ts'
import { Field, LocalStatus, SelectField, TextArea, TextField } from './atoms.tsx'
import { MaintenanceResult } from './result.tsx'
import type { HoronKit, Translate } from './types.ts'

/** 套件挂在 `globalThis` 上的键（页面块的字面量桥与这里同值）。 */
export const KIT_GLOBAL = '__dshMemoryKit'

/** 建套件：把入口块里的那份实现 + 已绑定的翻译函数装在一起。 */
export function createKit(t: Translate): HoronKit {
  return {
    t,
    api,
    Field,
    TextField,
    TextArea,
    SelectField,
    LocalStatus,
    MaintenanceResult,
    maintenanceRun,
    tokensOf,
    commandPreview,
    commandSummary,
    consoleApi,
  }
}

/** 发布 / 摘除套件（传 `null` 摘除；入口 `ctx.effect` 的清理用）。 */
export function publishKit(next: HoronKit | null): void {
  const holder = globalThis as unknown as Record<string, unknown>
  if (next === null) delete holder[KIT_GLOBAL]
  else holder[KIT_GLOBAL] = next
}

/** 读入口发布的套件（入口测试 / 反向验证用）。 */
export function readKit(): HoronKit {
  const candidate = (globalThis as unknown as Record<string, unknown>)[KIT_GLOBAL]
  if (candidate === undefined || candidate === null) {
    throw new Error('[memory] 浏览器入口尚未发布套件（__dshMemoryKit）')
  }
  return candidate as HoronKit
}
