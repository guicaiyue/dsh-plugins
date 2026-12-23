# SH1 · 外壳 · 设计系统

工作树 `~/work/worktrees/dsh-plugins/sh1`，分支 `wp/sh1`，基于 `refactor/harness`。先读 `M2-RULES.md`。要起 DSH 时端口 **13191**、隔离目录 `/home/xirizhi/work/tmp/2026-12-23/iso-sh1/home`。

## 为什么干

外壳模块是界面三件（设计系统、驾驶舱、左侧面板）的新家。SH1 先把设计系统搬进 `libs/ui`，让三个模块以后共用一套令牌与组件样式。

## 做什么

1. **搬**：把 `packages/dsh-design-system` 的设计数据（三套设计 stone/mist/paper）、令牌、`.ds-*` 组件样式、构建/校验脚本里可共用的部分搬进 `libs/ui/`（新 Nx 项目 `ui`，tag `type:shared`，TypeScript，按需拆分；**不要搬 DSH 相关运行时**，那是 SH2/SH3 的事）。原有设计检查（`pnpm run lint:design`、`tools/design/cli.mjs baseline --check`、`tools/design/tokens.mjs audit`）必须继续通过且**不放松**。
2. **模块骨架**：建 `modules/shell/`（`module.json` 清单、宿主行、`client/` 页面入口、测试）。陈列页（驾驶舱「设计系统」页）与 `dsh-design` skill 搬进外壳模块；页面 key `design-system` 与标签不变。
3. **搬测试**：`packages/dsh-design-system/test/*` 跟着搬（先原样过，再按新结构改写），断言强度只能升。
4. **清单与装配**：模块 `module.json` 交给 K6 的清单生成器；`pnpm -s nx run dsh-harness:build` 与 `--check` 通过。
5. **反向验证**：改坏一个设计令牌或页面登记，对应检查/测试必须红；还原绿。

## 地界

只许改：`libs/ui/**`、`modules/shell/**`、`packages/dsh-design-system/**`（只读它、搬走它的源码后保留旧包直到 SH5 才删——**本轮不要删旧包**）、`tools/design/**`、`packages/dsh-harness/tests/pages/baseline.json`（只在确认页面没变时不用改）、`docs/plan/worklog/sh1/**`。要动根配置/锁文件写 BLOCKED。

## 验收

1. 设计门禁：`pnpm -s run lint:design`、`node tools/design/cli.mjs baseline --check`、`node tools/design/tokens.mjs audit` 退出码 0。
2. `pnpm -s nx run ui:verify`（或你起的等价目标）退出码 0，测试数 > 0、0 失败 0 跳过。
3. `pnpm -s nx run shell:verify` 退出码 0。
4. 八包 verify 仍 902/0/0（**旧包还在，测试不许少**）；`pnpm agent:verify` 退出码 0。
5. `pnpm -s nx run dsh-harness:build` 与清单 `--check` 退出码 0。
6. 反向验证红→绿两段。
7. 结束前杀掉 DSH 进程，`ss -ltnp | grep 13191` 为空。
