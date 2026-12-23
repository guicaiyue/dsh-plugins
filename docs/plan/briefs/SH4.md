# SH4 · 外壳 · 浏览器入口

工作树 `~/work/worktrees/dsh-plugins/sh4`，分支 `wp/sh4`，基于 `refactor/harness`。先读 `M2-RULES.md`。要起 DSH 时端口 **13195**、隔离目录 `/home/xirizhi/work/tmp/2026-12-23/iso-sh4/home`，脚本开头无条件 export 并拒绝非隔离。

## 为什么干

M0 V1 验证过：一个包只能有一个浏览器入口，其它页面必须按需加载，否则关掉模块后界面不会消失、首屏也会把全部页面代码拖下来。SH1–SH3 已经把设计系统、驾驶舱、左侧面板的代码搬进 `modules/shell`；SH4 把「唯一的浏览器入口」收口，并证明三件事：首屏只加载入口、页面按需加载、关掉模块行后它的标签消失。

## 现状（先读；SH1–SH3 已合入，2026-12-23 20:00）

- `packages/dsh-harness/src/client/entry.tsx`：唯一浏览器入口。SH2 加了一条最小通道：约定 `modules/<id>/src/client/install.ts` 导出 `install(ctx)`，`tsdown.client.config.mjs` 用虚拟模块 `virtual:harness-client-modules` 把它们静态收进入口，入口按 `MODULES` 顺序调用。**SH4 要把这条通道收口成可重入、可清理、单文件 ≤ 400 行的入口**。
- `modules/shell/src/client/`：SH2 的驾驶舱（10 文件，含 `install.ts`）、SH3 的左侧面板（14 文件，导出 `mountLeftpanel(ctx)` / `LEFTPANEL_CLIENT_ID='dsh-harness/leftpanel'` / `LEFTPANEL_CLIENT_INJECT=['slots','locale']`）、SH1 的设计系统页。
- 页面清单来自 `modules/*/module.json` 的 `pages` → 生成的 `MODULES`（`src/generated/modules.ts`）；注册表路由 `GET /api/harness/registry` 返回 `modules`/`activeModules`/根行状态。
- 基线：`pnpm agent:verify` 7/7、12 包 **1136**（八旧包 902 + kernel 104 + dsh-harness 16 + ui 13 + mod-shell 101）；`dsh-harness:verify` 16 条。
- 证据：SH2 的 `docs/plan/worklog/sh2/check-isolated.mjs`（30 PASS）与 SH3 的 `docs/plan/worklog/sh3/isolated-dsh.out`（16 PASS）可以直接当起点。

## 现状（先读）

- `packages/dsh-harness/src/client/entry.tsx`：K6 建的入口雏形（读 `MODULES`/`HOST_ROWS`、注册 `cockpit.page` 页面、错误/加载占位）。
- `modules/shell/`：SH1 的设计系统页 + SH2 的驾驶舱界面 + SH3 的左侧面板界面（三个包合入后才有全部三个，按你工作树的实际状态读）。`module.json` 的 `pages` 是页面清单真源。
- 装配链：`module.json` → `manifest:write` → `src/generated/modules.ts` → `dsh-harness:build` → `dist/client.js`（入口）+ `dist/client.<Page>.js`（每个页面一个懒加载块，React 外置）。
- `libs/kernel`：`getActiveModules`（`disabled`/`fiber.state`，根行关掉给 `rootActive:false`）、`createModulesRoute`（匿名 `/api/harness/modules`）。
- K13 页面基线（`packages/dsh-harness/tests/pages/baseline.json`）装的是八个旧包，**只许继续通过**；你的改动在 `dsh-harness` 里，不影响它们。

## 做什么

1. **入口收口**：`src/client/entry.tsx` 变成唯一的浏览器入口：只注册（`cockpit.page` 的页面登记、左侧面板挂载、设计系统样式注入），初始化放进工厂/`apply` 并可清理（M0 V1 的可重入要求：根行关掉再打开不能 `SyntaxError`、状态要能重建）；单个文件不超过 400 行，超出就拆到 `src/client/lib/`。
2. **按需加载**：每个页面必须落到自己的 `client.<Page>.js` 块（`require.async`），入口里不许出现任何页面代码或页面 DOM 标记；`dsh-harness:build` 的产物形状由 `tools/harness-manifest/test/bundle.test.mjs` 守（它是清单驱动的，别改它；真需要改期望写 BLOCKED）。
3. **模块关掉就消失**：从注册表（`MODULES` + 运行期 `loader.entries()` 的 `disabled`/`fiber.state`）决定标签与页面；关掉某个模块行后它的标签消失、块不被请求；根行关掉后全部界面消失、再打开能恢复。
4. **首屏只加载入口**：在隔离 DSH 里用 Playwright（仓库根装了 `playwright`）或 DSH 的浏览器端日志抓首屏网络请求：只应看到 `client.js`（入口），页面块只在点开对应标签时才请求；把请求清单贴进 RESULT。
5. **测试**：在 `packages/dsh-harness/test/` 增加入口相关测试（`node:vm` 跑产物块的方式可参考 `modules/shell/test/shell.page.test.mjs`）：首屏只引入口、页面块按需、关行后页面集合变化、可重入。`dsh-harness:verify` 的测试数要涨。
6. **反向验证**：把某个页面改成同步 import（在副本里）→ `bundle.test` 或你的新测试必须红；还原绿。另把某个模块行 `disabled: true`（用户层补丁）→ 标签消失、块不被请求。

## 地界

只许改：`packages/dsh-harness/src/client/**`、`packages/dsh-harness/test/**`（可加新测试文件，不改 `kernel.test.mjs` 与 `tools/harness-manifest/test/**`）、`modules/shell/**`（只在需要暴露给入口的接口上最小改）、`packages/dsh-harness/cordis.patch.yml`/`package.json`/`src/generated/modules.ts`（由 `manifest:write` 生成）、`libs/ui/**`（最小）、`docs/plan/worklog/sh4/**`。要动 `tools/**`、`libs/kernel/**`、`libs/dsh-api/**`、`packages/dsh-harness/tests/pages/**`、旧包 `packages/dsh-cockpit|dsh-leftpanel|dsh-design-system/**` 写 BLOCKED。

## 验收

1. `pnpm -s nx run dsh-harness:verify --skip-nx-cache` 退出码 0，测试数 > 16、0 失败 0 跳过。
2. `pnpm -s nx run dsh-harness:manifest:check`、`pnpm -s nx run dsh-harness:build` 退出码 0；`pnpm exec eslint packages/dsh-harness modules` 退出码 0。
3. 八包 verify 仍 902/0/0；`pnpm agent:verify` 退出码 0（基线 12 包 1050；`dsh-harness` 数字变大 → 允许「基线可更新」，主会话合并后重录）。
4. 隔离 DSH 实测：首屏请求清单（只入口）、点开页面才请求块、关掉模块行标签消失且块不请求、根行关掉再打开可重入、控制台 0 error；端口 13195 释放。
5. 反向验证红→绿两段。

最后一条消息按 `M2-RULES.md`「交付」那一节写；工作记录放 `docs/plan/worklog/sh4/`。
