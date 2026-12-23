# SH2 · BLOCKED

没有阻塞验收的事项。下面是**越界改动**与**留给后续包的决定**，都如实记在这里。

## 1. 越界改动：`packages/dsh-harness/src/client/entry.tsx` + `tsdown.client.config.mjs` + 虚拟模块类型声明

- **事实**：一个包只有一个浏览器入口（M0 V1；`package.json` 的 `dsh.client` 只认一个
  `./client`），`type:app` 不许静态 import `type:module`（`tools/eslint.boundaries.config.mjs`
  的 `depConstraints`），而模块清单的 `pages` 每项都会拆成一个按需块
  （`tools/harness-manifest/test/bundle.test.mjs` 还按清单数入口里 `require.async` 的次数）。
  驾驶舱是**页面容器**（自己声明 `cockpit.page` 子插槽并登记侧栏入口），不是页——没有任何
  既有通道能把它装进浏览器。任务书要求界面搬进 `modules/shell/src/client/`、页面登记改成
  从模块清单来，同时验收 5 要求只装 `dsh-harness` 时驾驶舱能开。
- **做法（最小、单独提交 `d1ed6c0`）**：
  - `tsdown.client.config.mjs`：新增构建期虚拟模块 `virtual:harness-client-modules`，
    约定 `modules/<id>/src/client/install.ts` 导出 `install(ctx)`，把这些文件**静态**打进
    `dist/client.js`（不新增 `require.async`，不动 `bundle.test` 的期望）；
  - `src/client/virtual-harness-client-modules.d.ts`：类型声明；
  - `src/client/entry.tsx`：`apply` 里按生成的 `MODULES` 顺序调用各模块的 `install(ctx)`
    （+7 行），位置在页面登记之前（驾驶舱先声明 `cockpit.page`）。
- **给 SH4 的交接**：`entry.tsx` 收口时请保留这条约定（`moduleClients` + `install(ctx)`），
  或者按第 2 条把它升级成清单字段。SH3 的左侧面板也可以走同一个 `install(ctx)`。
- **没改**：`tools/harness-manifest/**`、`tools/contract-guard/**`、`libs/kernel/**`、
  `packages/dsh-harness/tests/pages/**`、`tools/baseline/**`、`tools/agent/**`、`tools/design/**`。

## 2. `module.json` 没有「模块的非页面浏览器贡献」字段（工具地界）

- 现在这条通道是**构建期约定**（`src/client/install.ts`），清单里没有声明它。
- 建议（主会话决定）：给 `tools/harness-manifest/module.schema.json` 的 `client` 加
  `entry`（或 `contributions`），由生成器写进 `src/generated/modules.ts`，入口按它加载；
  顺手把 `bundle.test` 的「每个块必须有页面标记」断言扩到这类贡献。

## 3. 越界改动：`libs/dsh-api/{api-inventory.json,dsh-api.md}` 重生成

- 驾驶舱在 `modules/shell/src/client/` 里用 `ctx.slots`（inject ×2、register ×2；搬的那一步
  还有 `subscribe` / `entriesOfSlot`，共 6 处），接口清单因此过期：不重生成
  `dsh-api:verify`（`dsh-harness:verify` 的依赖）必红。
- 两份都是 `node libs/dsh-api/scripts/inventory.mjs --write` 的生成物，没有手写内容；
  数值：搬的提交 `d1ed6c0` 里 slot 36→42（总 128），改的提交里 slot 40（总 126，
  因为新实现不再从插槽读条目）。

## 4. 页面标签不再随 locale 变（清单限制）

- 旧包每个插件用 `label: () => t('…')`，标签跟着语言变；新实现的标签 = 模块清单的
  `pages[].label`（单个字符串，zh）。
- 驾驶舱自己的界面文案仍走 `ctx.locale`（zh / en，`module.json` 的 `client.inject` 加了
  `locale`）；页面标签要中英切换需要清单支持（`label` 带多语言，或沿用 `libs/kernel` 的
  `KERNEL_MESSAGES` 里已有的 `page.<key>.title`）。属清单/tools 地界，本轮未做。
- K10 / K13 冻结的十个页面是中文标签，不受影响（`design-system` 仍是「设计系统」）。

## 5. 注册表读两次

- 入口（页面登记）与驾驶舱（标签栏）各自 `GET /api/harness/registry`（`no-store` 小 JSON）；
  读不到时两条 `console.warn`（入口一条、驾驶舱一条），驾驶舱另外显示可读的失败状态。
- 收口成一次读（入口把快照透给 `install(ctx)`）是 SH4 的活；现在这样两边对「哪些页面
  显示」用的是同一份清单 + 同一份 `activeModules`，不会分叉。

## 6. 「关掉 shell 行」时驾驶舱框架还在（设计决定）

- 驾驶舱界面静态打在入口 `dist/client.js` 里；关掉 `harness-shell` 行后它的**标签**消失
  （设计系统页），但驾驶舱框架仍在（显示 memory 页或空状态）。这与「驾驶舱是容器」一致。
- 若希望关掉 shell 行连驾驶舱一起消失：入口要按 `activeModules` 决定是否调用
  `install(ctx)`（注册表是异步的 → 侧栏入口会晚一点出现），留给 SH4 / 主会话定。
- 根行关掉时：模块仍算活跃、`rootActive:false`，驾驶舱**一页都不显示**（`store.detail =
  'root-row-inactive'`）；实际情况下根行承载浏览器模块，关掉后入口根本不加载。

## 7. 未触碰的冻结基线

- 旧包 `packages/dsh-cockpit/**` 没动，它自己的 15 条测试继续过（八包 902/0/0）。
- `packages/dsh-harness/test/kernel.test.mjs` 与 `tools/harness-manifest/test/bundle.test.mjs`
  **没有**因为本次改动变红（`dsh-harness:verify` 16/16），所以两处期望都没改。
- `tools/design` 的扫描面目前不覆盖 `modules/`（SH1 BLOCKED §6）；我手工用
  `node tools/design/cli.mjs lint --project modules/shell` 核过：12 个文件 0 违规。
