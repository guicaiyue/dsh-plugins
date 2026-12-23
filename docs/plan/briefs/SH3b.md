# SH3b · 外壳 · 左侧面板（浏览器侧）

工作树 `~/work/worktrees/dsh-plugins/sh3b`，分支 `wp/sh3b`，基于 `refactor/harness`（已含 SH3a 宿主侧）。先读 `M2-RULES.md` 与 `SH3.md` 顶部的拆包说明。要起 DSH 时端口 **13196**、隔离目录 `/home/xirizhi/work/tmp/2026-12-23/iso-sh3b/home`，脚本开头无条件 export 并拒绝非隔离。

## 已完成（SH3a，别重做）

- 宿主行 `harness-leftpanel`（`dsh-harness/leftpanel`）：`GET|POST /api/left-panel/state`（`required` 鉴权，`no-store`），文档 `{version, hidden[], collection:{enabled, selectedId}}`，落 `$DSH_HOME/left-panel.json`（0600 原子写）；POST 字段**缺省才不改**，给了就整份替换；坏 JSON/空/超 64KiB → 400 `unreadable-body`；非 GET/POST → 405；读写异常 → 200 `{"error":"state-failed","hidden":[]}`；并发写串行化。接口细节见 `docs/plan/worklog/sh3a/RESULT.md`。
- 浏览器骨架（WIP，未验收）：`modules/shell/src/client/leftpanel/{types,constants,messages,state,mirror,dom}.ts`（约 590 行），只是状态层与 DOM 助手，**没有真正的面板 UI**。
- 旧包 `packages/dsh-leftpanel/client/client.js`（1660 行）是要搬的对象；旧包**不删不改**，69 条测试要继续过。

## 做什么

1. **搬**：把旧面板的界面与交互搬进 `modules/shell/src/client/leftpanel/**` 并按职责拆文件（单个文件不超过 400 行）：面板列表渲染、隐藏（hidden）、排序/收纳、集合模式（card/pin、`selectedId`）、settings section（`left-panel`）、locale（命名空间 `leftPanel`）、slot（`sidebar.panellist`）。
2. **冻结的兼容面**：两个存储键 `dsh-leftpanel:hidden`（JSON 数组）、`dsh-leftpanel:collection`（JSON 对象）的名字与格式；`data-dsh-leftpanel-{hidden,collection,card,more-hidden,pinned,subcard}` 这些属性；DOM 结构与既有 CSS 类名；标签文案 key。改任何一条都算破坏。
3. **状态来源**：优先读宿主 `GET /api/left-panel/state`，写用 `POST`；浏览器存储键只作兼容（旧数据首次迁移到宿主文件，之后以文件为准）——迁移策略要写进 RESULT 并测（旧键有值、文件无值 → 迁移后文件有值且界面正确；两边都有 → 以文件为准并清键或保留旧值，二选一并写清）。
4. **修 bug①（集合模式关闭后没清理注入的 row/card/pin）**：关掉集合模式时把注入到面板/其它位置的节点全部移除；补一条回归测试。
5. **测试**：`modules/shell/test/` 新增 DOM 级测试（`node:vm` 或最小 DOM stub，参考 `modules/shell/test/shell.page.test.mjs` 的产物测试方式）：渲染面板、隐藏/排序后 `POST` 的 payload 正确、集合模式开/关的清理、迁移、两个存储键读旧值。`mod-shell:verify` 测试数要涨（现 32）。
6. **挂载**：在 `packages/dsh-harness/src/client/entry.tsx` 里**最小改动**加一行调用外壳模块暴露的 `mountLeftPanel`（SH4 之后要收口入口；你只加这一处，别重构入口）。挂载必须可清理（根行关掉再打开不重复注入、不 `SyntaxError`）。
7. **隔离 DSH 实测**（只装 `dsh-harness`）：面板出现、隐藏一条、刷新后仍隐藏（读文件）、排序生效、集合模式开关前后 DOM 干净、控制台 0 error；`$DSH_HOME/left-panel.json` 内容与界面一致。
8. **反向验证**：关掉集合模式不清理（改回 bug① 的写法）→ 你的回归测试必须红；还原绿。另把 `POST` 的 payload 字段改名 → 测试红。

## 地界

只许改：`modules/shell/src/client/**`、`modules/shell/test/**`、`packages/dsh-harness/src/client/entry.tsx`（只加挂载那一处）、`libs/ui/**`（最小）、`packages/dsh-harness/{cordis.patch.yml,package.json,src/generated/modules.ts}`（由 `manifest:write` 生成）、`docs/plan/worklog/sh3b/**`。`modules/shell/src/host/**`、`packages/dsh-leftpanel/**`、`tools/**`、`libs/kernel/**`、`libs/dsh-api/**` 只读（要动写 BLOCKED）。

## 验收

1. `pnpm -s nx run mod-shell:verify --skip-nx-cache` 退出码 0，测试数 > 32、0 失败 0 跳过。
2. `pnpm -s nx run dsh-harness:verify --skip-nx-cache` 退出码 0（16 条，别改那两个测试文件）；`manifest:check`、`build` 退出码 0；`pnpm exec eslint modules` 0。
3. 八包 verify 仍 902/0/0；`pnpm agent:verify` 退出码 0（基线 12 包 1067；`mod-shell` 变大 → 允许「基线可更新」）。
4. 隔离 DSH 实测清单与端口 13196 释放。
5. 反向验证红→绿两段。

最后一条消息按 `M2-RULES.md`「交付」那一节写；工作记录放 `docs/plan/worklog/sh3b/`。
