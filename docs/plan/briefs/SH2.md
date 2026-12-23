# SH2 · 外壳 · 驾驶舱

工作树 `~/work/worktrees/dsh-plugins/sh2`，分支 `wp/sh2`，基于 `refactor/harness`。先读 `M2-RULES.md`。要起 DSH 时端口 **13193**、隔离目录 `/home/xirizhi/work/tmp/2026-12-23/iso-sh2/home`，脚本开头无条件 export 并拒绝非隔离。

## 为什么干

驾驶舱（一个左侧入口 + 标签页，收集各插件的页面）是外壳的一半。SH2 把它的界面与登记机制从旧包 `packages/dsh-cockpit` 搬进 `modules/shell`，并把「页面靠字符串插槽 `cockpit.page` 注册」改成「页面来自模块清单（`module.json` 的 `pages` → 生成的 `src/generated/modules.ts`）的注册表」。

## 现状（先读）

- `packages/dsh-cockpit/`：`client.js`（270 行）、`index.js`（10 行）、`locale/`、`assets/`、`test/`（15 条，K12a 加的）、`project.json` 的 `verify`。旧包**本轮不删**（SH5 才删），它的测试继续要过。
- `modules/shell/`：Nx 项目 `mod-shell`（`type:module`），`module.json`（页面 key `design-system`、label 设计系统、order 由 SH1 定）、`src/host/index.ts`（匿名信息路由 + skill provider）、`src/client/DesignSystemPage.tsx`、`test/`（15 条）、`project.json` 的 `verify`。
- `libs/kernel`：`createModuleRegistry` / `getActiveModules`（读 `loader.entries()` 的 `disabled`/`fiber.state`）、`createModulesRoute`（匿名 `GET /api/harness/modules`）——注册表语义以它为准；**注意根行关掉时模块仍在 `modules` 里、只给 `rootActive:false`，消费方要看 `rootActive`**。
- 装配链：`module.json` → `manifest:write` 生成 `cordis.patch.yml`、`packages/dsh-harness/package.json` 的 exports/files、`src/generated/modules.ts`；`dsh-harness:build` 出 `lib/` 与 `dist/`（`client.js` + `client.<Page>.js` 懒加载块）。
- K10 契约：`tools/contract-guard/identifiers.json` 里的 10 条 `cockpit.page.*` key 与不可变标识不能变（`contract-guard:verify` 守）；K13 页面基线 `packages/dsh-harness/tests/pages/baseline.json`（10 页 key/顺序/标签）**只许继续通过**——它装的是八个旧包，所以旧包 `dsh-cockpit` 的对外行为不能改（你改的是新模块里的新实现）。
- 旧包驾驶舱有个既有 bug（K12a 检查独立复现）：`pageLabel` 没有 try/catch。新实现里要处理（标签取不到时用 key 兜底），并在 RESULT 里写清。

## 做什么（先搬、再改，两次提交）

1. **搬**：把驾驶舱的界面（标签栏、页面挂载、locale、样式/资产）搬进 `modules/shell/src/client/`（按需要拆文件，单个文件不超过 400 行），把宿主侧需要的部分（若有）搬进 `modules/shell/src/host/` 或新的一行（`module.json` 的 `hostRows` 可加一行，如 `subpath: cockpit`、`id: harness-cockpit`；行名统一 `dsh-harness/<subpath>`）。
2. **改**：页面登记改成从注册表来——页面列表来自生成的 `MODULES`（各模块 `module.json` 的 `pages`：`key`/`label`/`order`/`component`），而不是运行时字符串插槽；被关掉的模块（`disabled` 或 fiber 非 ACTIVE，或根行关掉）的页面不显示。**页面 key、顺序、标签文案对旧十个页面保持不变**（K10/K13 冻结）。
3. **测试**：`packages/dsh-cockpit/test/*` 的 15 条先原样过（旧包不动），再把对应行为在 `modules/shell/test/` 用新实现重测（断言强度只能升）；`mod-shell:verify` 的测试数要涨。
4. **隔离 DSH 实测**：只装 `dsh-harness`（`pnpm -s nx run dsh-harness:build` 后 `plugin --profile web add packages/dsh-harness`）与 `dsh-cockpit` 二选一，**不要同时装**（同一个 `design-system` 页面 key 会两处注册，冲突现象写进 BLOCKED 或 RESULT）。确认：驾驶舱标签栏出现来自模块清单的页面（shell 的设计系统页 + memory 页）、点开能渲染、关掉某个模块行后它的标签消失、控制台 0 error。
5. **反向验证**：改坏一个页面的 `order` 或 `key`（不重生成）→ `manifest:check` 与 `mod-shell:verify` 必须红；还原绿。

## 地界

只许改：`modules/shell/**`、`libs/ui/**`（只在确实需要共享样式时，最小改动）、`packages/dsh-harness/cordis.patch.yml`、`package.json`、`src/generated/modules.ts`（由 `manifest:write` 生成）、`docs/plan/worklog/sh2/**`。旧包 `packages/dsh-cockpit/**` 只读、不删不改。要动 `tools/baseline/**`、`tools/agent/**`、`tools/design/**`、`libs/kernel/**`、`libs/dsh-api/**`、`packages/dsh-harness/tests/pages/**`、`tools/contract-guard/**` 写 BLOCKED。

## 验收

1. `pnpm -s nx run mod-shell:verify --skip-nx-cache` 退出码 0，测试数 > 15、0 失败 0 跳过。
2. 八包 verify 仍 902/0/0（旧包没被改坏）；`pnpm -s nx run dsh-harness:verify --skip-nx-cache` 退出码 0（16 条；若因模块页面变化需要同步 `kernel.test`/`bundle.test` 的期望，先写 BLOCKED 由主会话处理，**别改**）。
3. `pnpm -s nx run dsh-harness:manifest:check` 与 `pnpm -s nx run dsh-harness:build` 退出码 0；`pnpm exec eslint modules` 退出码 0；`pnpm -s nx run workspace-tools:deps` 0 违规。
4. `pnpm agent:verify` 退出码 0（基线 12 包 1050；你的新测试会让 `mod-shell` 数字变大 → 允许「基线可更新」，主会话合并后重录）。
5. 隔离 DSH 实测结果（页面来自清单、关行后消失、0 console error）与端口 13193 释放。
6. 反向验证红→绿两段。

最后一条消息按 `M2-RULES.md`「交付」那一节写；工作记录放 `docs/plan/worklog/sh2/`。
