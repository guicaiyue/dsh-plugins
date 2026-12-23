/**
 * `@dsh-harness/dsh-api` —— DSH 接口的类型入口（公共面）。
 *
 * 这里只做**类型**再导出，不含任何运行时代码：DSH 的服务、事件、插槽和类型
 * 都由宿主提供，本库只负责把「我们依赖的 DSH 接口」收成一份可被 `tsc` 检查的
 * 契约，并在 DSH 升级后第一时间让引用旧接口的代码编译失败。
 *
 * 入口划分：
 * - `.`（本文件）      公共面：宿主与浏览器都能用的类型（`Context`、清单类型）
 * - `./host`           宿主端：credentials / home-paths / tools / launch-environment
 * - `./browser`        浏览器端：插槽、文案、主题、store
 * - `./inventory`      接口清单的机器可读形状（对应 `api-inventory.json`）
 *
 * 接口清单见同目录 `api-inventory.json` 与 `dsh-api.md`，由
 * `scripts/inventory.mjs` 从现有源码生成；源码变了重跑即可。
 */

/** Cordis 上下文：DSH 的插件面（服务、事件、生命周期都挂在它上面）。 */
export type { Context, Service } from '@deepseek-ai/cordis'

/** 接口清单的形状（`api-inventory.json`）。 */
export type { DshApiInventory, DshApiKind, DshApiUse } from './inventory.js'
