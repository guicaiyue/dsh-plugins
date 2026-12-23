# SH3 · 外壳 · 左侧面板

> **2026-12-23 19:05 拆包**：SH3 原任务上下文耗尽（`wp/sh3` 上留了 WIP 提交 `63946a1`）。拆成两包：
> **SH3a（宿主）**：`modules/shell/src/host/leftpanel*.ts` 的 `/api/left-panel/state` 路由、`$DSH_HOME/left-panel.json` 原子读写、数据兼容、并发写串行化（bug②）、宿主侧测试。
> **SH3b（浏览器）**：1660 行 `client/client.js` 拆成 `modules/shell/src/client/leftpanel/**`、收纳/隐藏/排序、两个存储键兼容、集合模式清理（bug①）、DOM 测试。
> 两份共用的数据形状与接口约定以 SH3a 的 RESULT 为准；SH3b 在 SH3a 合入后开工。

工作树 `~/work/worktrees/dsh-plugins/sh3`，分支 `wp/sh3`，基于 `refactor/harness`。先读 `M2-RULES.md`。要起 DSH 时端口 **13194**、隔离目录 `/home/xirizhi/work/tmp/2026-12-23/iso-sh3/home`，脚本开头无条件 export 并拒绝非隔离。

## 为什么干

左侧面板是外壳的另一半：收纳、隐藏、排序，数据落在 `$DSH_HOME/left-panel.json` 与两个浏览器存储键里。SH3 把它从旧包 `packages/dsh-leftpanel` 搬进 `modules/shell`（宿主与浏览器代码），并修掉 K12a 检查复现的两条既有 bug。

## 现状（先读）

- `packages/dsh-leftpanel/`：`client/client.js`（1660 行单文件）、`index.js`（262 行）、`locale/`、`assets/`、`mock/`、`test/`（69 条）、`project.json` 的 `verify`。旧包**本轮不删**（SH5 才删），它的测试继续要过。
- `modules/shell/`：Nx 项目 `mod-shell`；`module.json` 的 `hostRows` 可加一行（如 `subpath: leftpanel`、`id: harness-leftpanel`；行名统一 `dsh-harness/<subpath>`）；`src/host/index.ts`、`src/client/`、`test/`。
- `libs/kernel`：`atomic-json.ts`（原子写 0600、读错误区分）、`data-dir.ts`（`$DSH_HOME` 解析）、`http-auth.ts`（匿名白名单/鉴权闸）、`package-files.ts`、`locale.ts`（`createTranslator`）。
- 数据兼容（冻结）：`$DSH_HOME/left-panel.json` 的格式、两个浏览器存储键的名字与格式（到旧包源码里找确切键名并写进 RESULT）、`/dsh-leftpanel/` 路由前缀与匿名白名单、对外标识（`tools/contract-guard/identifiers.json` 里与 leftpanel 有关的条目）。
- 两条既有 bug（K12a 检查独立复现，**本轮必修**）：① 运行时关掉「集合模式」后没有清理注入的 row/card/pin；② 并发 POST `hidden` 与 `collection` 会丢更新。先到 `packages/dsh-leftpanel` 源码里定位，新实现里修掉并各补一条回归测试。
- K13 页面基线只装八个旧包（旧 leftpanel 不动），所以你的改动不影响它；但 K10 契约守卫与八包 verify 必须保持。

## 做什么（先搬、再改，两次提交）

1. **搬**：把左侧面板的宿主（`index.js` 里的路由、状态读写）搬进 `modules/shell/src/host/` 的 `leftpanel` 行，浏览器代码（1660 行单文件）搬进 `modules/shell/src/client/` 并**按职责拆成多个文件**（单个文件不超过 400 行：面板外壳、收纳/集合、隐藏、排序、状态存储、locale 等）。
2. **改**：改成 TypeScript + 用 `libs/kernel`（数据目录、原子 JSON 写、鉴权闸、文案）；修上面两条既有 bug；浏览器入口保持可重入（顶层只注册，初始化在工厂并清理）。
3. **测试**：`packages/dsh-leftpanel/test/*` 的 69 条先原样过（旧包不动），把行为在 `modules/shell/test/` 用新实现重测（断言强度只能升，含两条 bug 的回归测试）；`mod-shell:verify` 的测试数要涨。
4. **数据兼容实测**：拿一份旧格式的 `left-panel.json`（副本里造或从 `mock/` 找）与两个存储键的旧值，让新实现读出来状态一致；再改一次写回，旧读法仍能读。
5. **隔离 DSH 实测**：只装 `dsh-harness`（`pnpm -s nx run dsh-harness:build` 后 `plugin --profile web add packages/dsh-harness`），**不要同时装旧 `dsh-leftpanel`**（同名路由/存储键会冲突）。确认：左侧面板能收纳/隐藏/排序并持久化（重启 DSH 后状态还在）、`left-panel.json` 落在隔离 `$DSH_HOME`、控制台 0 error。
6. **反向验证**：改坏 `left-panel.json` 的读或写（例如丢掉 hidden 字段）→ 对应测试必须红；还原绿。

## 地界

只许改：`modules/shell/**`、`libs/ui/**`（只在确实需要共享样式时，最小改动）、`packages/dsh-harness/cordis.patch.yml`、`package.json`、`src/generated/modules.ts`（由 `manifest:write` 生成）、`docs/plan/worklog/sh3/**`。旧包 `packages/dsh-leftpanel/**` 只读、不删不改。要动 `tools/baseline/**`、`tools/agent/**`、`tools/design/**`、`libs/kernel/**`、`libs/dsh-api/**`、`packages/dsh-harness/tests/pages/**`、`tools/contract-guard/**` 写 BLOCKED。

## 验收

1. `pnpm -s nx run mod-shell:verify --skip-nx-cache` 退出码 0，测试数 > 15、0 失败 0 跳过。
2. 八包 verify 仍 902/0/0（旧包没被改坏）；`pnpm -s nx run dsh-harness:verify --skip-nx-cache` 退出码 0（16 条；若因模块行变化需要同步 `kernel.test`/`bundle.test` 的期望，写 BLOCKED 由主会话处理，**别改**）。
3. `pnpm -s nx run dsh-harness:manifest:check` 与 `pnpm -s nx run dsh-harness:build` 退出码 0；`pnpm exec eslint modules` 退出码 0；`pnpm -s nx run workspace-tools:deps` 0 违规。
4. `pnpm agent:verify` 退出码 0（基线 12 包 1050；`mod-shell` 数字变大 → 允许「基线可更新」，主会话合并后重录）。
5. 数据兼容实测、隔离 DSH 实测、端口 13194 释放。
6. 反向验证红→绿两段。

最后一条消息按 `M2-RULES.md`「交付」那一节写；工作记录放 `docs/plan/worklog/sh3/`。
