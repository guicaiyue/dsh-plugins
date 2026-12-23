# SH2 · PROGRESS

工作树 `~/work/worktrees/dsh-plugins/sh2`，分支 `wp/sh2`。任务书 `docs/plan/briefs/SH2.md` + `M2-RULES.md`。
起 DSH 用端口 13193、隔离目录 `/home/xirizhi/work/tmp/2026-12-23/iso-sh2/home`。

## 步骤（按时间）

1. 读 `M2-RULES.md`、`SH2.md`（并读了 SH3/SH4 任务书、K6/K13/SH1 的工作记录与 BLOCKED，对齐装配链与地界）。
2. `git merge refactor/harness`：`e2dc11c` → `a0e1e2c`（只多了 SH2/SH3/SH4 三份任务书）。按主会话的要求先 merge 再开工。
3. `pnpm install --frozen-lockfile --offline` 成功。
4. 基线复核（旧基线上的假红确认不存在）：`dsh-harness:build` / `dsh-harness:verify` / `mod-shell:verify`（15 条）/
   `eslint packages/dsh-harness modules` 全绿。
5. 定架构（关键结论，写进 RESULT/BLOCKED）：
   - 一个包只有一个浏览器入口（`packages/dsh-harness/src/client/entry.tsx` → `dist/client.js`），
     `type:app` 不许静态 import `type:module`，清单 `pages` 只收「页面」（每页一个按需块，
     `bundle.test` 按清单数入口里 `require.async` 的次数）。驾驶舱是页面容器、不是页，
     所以补了一条**模块浏览器贡献**通道：约定 `modules/<id>/src/client/install.ts` 导出
     `install(ctx)`，由 `tsdown.client.config.mjs` 的虚拟模块 `virtual:harness-client-modules`
     静态打进唯一入口；入口按生成的 `MODULES` 顺序调用。
   - 页面清单改成从根行匿名注册表 `GET /api/harness/registry` 的 `modules`（= 生成的 `MODULES`）
     + `activeModules` + 根行活跃状态算，而不是运行时 `cockpit.page` 字符串插槽。
6. **搬**（提交 `d1ed6c0`）：旧包 `client.js` 的界面 / locale / 样式 / 侧栏入口 / `main` 面板
   搬进 `modules/shell/src/client/cockpit/cockpit.tsx`（仍走插槽），接上入口通道；
   旧包 `test/{console,pages}.test.mjs` 的 15 条行为搬到 `modules/shell/test/shell.cockpit.test.mjs`
   （跑真实构建产物 `dist/client.js`）→ `mod-shell:verify` 30 条全绿。
   唯一的行为改动：`pageLabel` 加 try/catch（K12a 复现的既有 bug）。
7. **改**（提交 `402d96f`）：按职责拆 10 个文件（最大 146 行），页面清单改为模块清单驱动的纯逻辑
   （`pages.ts`）+ 可订阅快照（`store.ts`：loading/ready/error）+ 注册表读取（`registry.ts`），
   用 `@dsh-harness/kernel/browser` 的 `MessageCatalog` / `createTranslator`；测试按注册表协议重写
   并加严到 18 条（含关行消失、根行关掉、注册表失败、可读占位、locale、卸载清理）。
8. 门禁：`mod-shell:verify` 33、`dsh-harness:verify` 16、`manifest:check` / `build` / `eslint` / `deps`
   退出 0、设计门禁 0 违规、`pnpm agent:verify` 7/7（12 包 1068，老八包 902 不变）。
9. 反向验证三组红→绿：改坏 `order`、改坏页面 `key`（不重生成）、去掉 `pages.ts` 的「只留活跃模块」过滤。
10. 隔离 DSH 实测（`docs/plan/worklog/sh2/check-isolated.mjs`，13193）：只装 `dsh-harness` 时驾驶舱标签
    来自模块清单（设计系统 + Memory）、点开都能渲染、关掉 shell 行后它的标签与按需块都消失、
    控制台 0 error；另跑了只装旧 `dsh-cockpit` 与两个同时装两段作对照 → 30 PASS / 0 FAIL，端口释放。
11. 工作记录与证据提交（`docs(SH2)`）。
