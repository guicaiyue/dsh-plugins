# ME3 · 记忆 · 审核与解剖（驾驶舱页面）

工作树 `~/work/worktrees/dsh-plugins/me3`，分支 `wp/me3`，基于 `refactor/harness`（HEAD 已含 ME1 宿主、ME2 四页）。先读 `M2-RULES.md`。要起 DSH 时端口 **13220**、隔离目录 `/home/xirizhi/work/tmp/2026-12-23/iso-me3/home`，脚本开头无条件 export 并拒绝非隔离。

## 为什么干

用户已定（原话）：Horon 旧控制台的「审核」「解剖」两个视图**先搬进驾驶舱，再删旧页面**（删旧控制台是 ME4）。ME2 已把 Horon 四页搬进 `modules/memory`；ME3 把旧控制台 `web/review-view.js`（审核）与 `web/dissection-view.js`（解剖）这两个视图做成驾驶舱里的两个新模块页面。

## 现状（先读）

- 旧控制台在 `packages/dsh-horon/web/`：`index.html`、`app.js`（325 行：视图路由/弹窗）、`api.js`（44 行，调 `/dsh-horon/api/*`）、`review-view.js`（112 行）、`dissection-view.js`（222 行）、`graph-view.js`、`app.css`、`design-system.css`、`theme.js`。宿主 `index.js`（约 1012-1113 行）把 `/dsh-horon/api/*` 代理到 `console_api.py`（命令：`sessions` `graph` `search` `concept` `neighborhood` `reviews` `approve` `rollback` `audit`，stdout JSON `{status, body}`）。
- `modules/memory/`：ME1 宿主（已把 `web/`、`console_api.py`、`graph.py`、`horon-project/` 原样搬进模块）+ ME2 四页（`src/client/{ConsolePage,GraphPage,SettingsPage,MaintenancePage}`，`install.ts`、`styles.ts`、`kit/**`、`__dshMemoryKit`）。`module.json` 现四页：`dsh-horon` 20、`horon-graph` 22、`horon-settings` 25、`horon-maintenance` 30。
- 模块宿主已提供 `/dsh-horon` 前缀路由（含控制台页面与 console 代理）。先读 `modules/memory/src/host/**` 里控制台/`api/*` 路由怎么暴露，ME3 页面复用它们（或只补必要路由，命名沿用旧 `/dsh-horon/api/*`，别改冻结面）。
- K13 页面基线目前是 10 页（`packages/dsh-harness/tests/pages/baseline.json`），四页 horon 已在里面；**ME3 新增两页后基线要变（12 页）**——`baseline.json`/`page-catalog.mjs`/`start-dsh.mjs` 由**主会话**在你合并后更新，你在 RESULT 里写清：两页 key、label（zh/en）、order、根元素选择器、块文件名、需要的路由与数据（供主会话写 K13 断言）。

## 做什么

1. **两页**：在 `modules/memory/src/client/` 加两页（建议文件 `ReviewPage.tsx`、`DissectionPage.tsx`；共享的请求/dom/弹窗/样式放 `kit/**` 或各自目录）：
   - key `horon-review`，label 「审核」（en 自定），order **31**；
   - key `horon-dissection`，label 「解剖」（en 自定），order **32**。
   把旧 `review-view.js`（reviews/approve/rollback/audit）与 `dissection-view.js`（节点解剖：concept/neighborhood/search 等它实际用到的）的行为、交互、文案（zh/en）、类名逐条搬过来；样式走设计系统（设计门禁 0 违规）。
2. **数据通道**：页面经宿主现有路由（`connection.fetch` 或模块页约定）调 `/dsh-horon/api/*`；若旧视图用到的命令在模块宿主里还没暴露对应路由，补上（沿用旧路径与语义），并在 RESULT 列清。
3. **清单**：`module.json` 的 `pages` 加两条（key/label/order/export/component），`manifest:write` → `dsh-harness:build` 出现两个新块。删掉旧 `web/review-view.js` 等？**不要**——旧控制台与 `web/` 归 ME4 删，本轮只读。
4. **测试**：`modules/memory/test/` 新文件（node:vm 跑真实产物块，参考 `pages.test.mjs`）：两页挂载/加载/错误态、审核的 approve/rollback/audit 交互（mock fetch）、解剖的查询与展示交互、样式注入与卸载、块按需加载。`mod-memory:verify` 374→374+N，0 失败 0 跳过。
5. **隔离 DSH 实测**：只装 `dsh-harness`；核对驾驶舱标签出现「审核」「解剖」（在 Horon 维护 30 之后、技能 35 之前）、两页能开、发请求与降级态（没有本地 Horon 运行时 / 空库时的表现要与旧控制台一致）、控制台 0 error / 未捕获异常 0；端口清干净。
6. **反向验证**：改坏 key/order 或一个 api 路由 → 契约/页面测试或 manifest 检查红；还原绿。

## 地界

只许改：`modules/memory/**`、`packages/dsh-harness/{cordis.patch.yml,package.json,src/generated/modules.ts}`（生成物）、`libs/dsh-api/{api-inventory.json,dsh-api.md}`（生成物）、`libs/ui/**`（最小）、`docs/plan/worklog/me3/**`。`packages/dsh-horon/**` 只读；`packages/dsh-harness/tests/**`、`packages/dsh-harness/test/*`、`tools/**`、`libs/kernel/**`、`tools/harness-manifest/test/*` 只读（要动写 BLOCKED；K13 与基线由主会话合并后更新）。

## 验收

1. `pnpm -s nx run mod-memory:verify --skip-nx-cache` 退出码 0，测试数 > 374，0 失败 0 跳过。
2. `dsh-horon:verify` 仍 360/0/0；`dsh-harness:verify` 30 条 exit 0；其余包不降（baseline 10 包 1496，`mod-memory` 数字变大允许「基线可更新」）。
3. `manifest:check`、`dsh-harness:build`（两新块）、`inventory:check`、`eslint modules`、`deps`、设计三件、`contract-guard:verify` 全 exit 0。
4. `pnpm agent:verify` exit 0。
5. 隔离 DSH 实测、端口 13220 释放、反向验证红→绿两段、残留清干净。

最后一条消息按 `M2-RULES.md`「交付」那一节写；工作记录放 `docs/plan/worklog/me3/`。
