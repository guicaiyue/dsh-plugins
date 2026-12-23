/**
 * 接口清单（`api-inventory.json`）的机器可读形状。
 *
 * 清单由 `scripts/inventory.mjs` 从 `packages/`、`modules/`、`libs/` 的源码扫描
 * 生成，不要手改 JSON 或 `dsh-api.md`：改源码后跑
 * `node libs/dsh-api/scripts/inventory.mjs --write`，CI 用 `--check` 校验。
 */

/** 清单条目种类。 */
export type DshApiKind =
  /** `ctx.get('…')`：按名取一个 DSH 服务。 */
  | 'service'
  /** `ctx.inject(['…'])` 与插件 `inject: ['…']` / `export const inject = ['…']`：声明依赖的 DSH 服务。 */
  | 'inject'
  /** `ctx.on('…')`：监听的 DSH 事件。 */
  | 'event'
  /** `ctx.slots.inject|register|subscribe|entriesOfSlot('…')`：用到的插槽名。 */
  | 'slot'
  /** 注册进 `cockpit.page` 的页面 key。 */
  | 'page'

/** 一条接口使用：`kind` + `name` + 源码位置（`file:line`）。 */
export interface DshApiUse {
  kind: DshApiKind
  name: string
  /** 相对仓库根的 POSIX 路径。 */
  file: string
  /** 1 起的行号。 */
  line: number
  /**
   * 实参是同文件常量时的常量名（如 `SLOT` / `PAGE_SLOT` / `PANEL_ID`）。
   * 此时 `name` 是解析出来的字符串，`line` 那一行显示的是这个常量名而不是字面量。
   */
  via?: string
}

/** `api-inventory.json` 的完整形状。 */
export interface DshApiInventory {
  schemaVersion: 1
  generator: string
  /** 配置的扫描根（相对仓库根）。 */
  roots: string[]
  /** 不存在的扫描根（如 M1 时还没有 modules/）。 */
  skippedRoots: string[]
  /** 排除的路径与模式（相对仓库根或 glob 片段）。 */
  excluded: string[]
  /** 条目总数，等于 `entries.length`。 */
  total: number
  counts: Record<DshApiKind, number>
  entries: DshApiUse[]
}
