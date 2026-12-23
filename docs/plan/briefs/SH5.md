# SH5 · 外壳 · 收尾

工作树 `~/work/worktrees/dsh-plugins/sh5`，分支 `wp/sh5`，基于 `refactor/harness`。先读 `M2-RULES.md`。要起 DSH 时端口 **13201**、隔离目录 `/home/xirizhi/work/tmp/2026-12-23/iso-sh5/home`，脚本开头无条件 export 并拒绝非隔离。

## 为什么干

外壳的界面已经搬进 `modules/shell` 与 `libs/ui`（SH1/SH1b/SH2/SH3/SH4）。SH5 把三个旧包删掉，并把所有还指向它们的门禁、基线、脚本、文档改到新家。做完之后「外壳」只剩新结构。

## 删什么

- `packages/dsh-cockpit/`、`packages/dsh-leftpanel/`、`packages/dsh-design-system/` 三个目录整个删掉（它们的测试随包删掉；其余五个旧包不动）。

## 要一起改的（按文件列；每条都实跑过再交）

1. **装配与页面测试（K13）**：`packages/dsh-harness/tests/pages/start-dsh.mjs` 现在装八个旧包 → 改成装 `dsh-harness` + 剩下五个旧包（horon、context-domains、plugin-updater、credentials-vaultwarden、archify）。驾驶舱、左侧面板、设计系统页现在由 `dsh-harness` 提供。**十个页面的 key / 顺序 / 标签不变**（`baseline.json` 与 `page-catalog.mjs` 同步：`design-system` 页的 `plugin`/`source` 从 `dsh-design-system` 改成 `dsh-harness`；其余页不变）。`pages.spec.mjs` 若因 `plugin` 字段或选择器需要小改，只允许改「宿主包装的插件名」这类结构性断言，key/顺序/标签/白名单内容不得变。**整跑 13 passed 以上**。
   注意：五个旧包里的页面是通过旧 `cockpit.page` 槽注册的，SH4 的双来源（注册表 + 槽）让它们出现在新驾驶舱里；若实际装完某个页面出不来，先查槽注册是否被接住，别改旧包。
2. **契约守卫（K10）**：`tools/contract-guard/identifiers.json` 里指向三个旧包的所有 `source.file:line` 改到新位置（至少：design-system 的 3 条 `cockpit.page.design-system` 相关、`storage.cockpit.active`、`sidebar.panel.cockpit`、leftpanel 的 4 条 immutable（route / data / 两个 storage 键）+ 2 条 mutable）。**值不变**，只改来源；`contract-guard:verify` 41 条 OK 保持。
3. **设计工具链**：`tools/design/tokens.mjs` 与 `cli.mjs` 的 `DESIGN_SYSTEM_DIR` 从 `packages/dsh-design-system` 改到 `libs/ui`（`tokens audit` 必须真的审计 `libs/ui/design/designs/*.json`——检查方实测改坏 `libs/ui` 的对比度后旧配置仍报 66/66 达标，这是本包要修的）。把旧包里仍在用的作者侧脚本/文件搬到 `libs/ui`（`scripts/{cli.mjs,kit-types.mjs,syntax-check.mjs,spec.mjs}`、`design/{tokens.css,tokens.dtcg.json,model.json,kit.d.ts,ui-spec.md}`、`spec/kit.css`；按需要挑，删掉不需要的），并更新 `tools/design/lib/contracts.mjs`（`EXCLUDED_PROJECTS`、`/packages/dsh-design-system/client//` 路径）、`tools/design/lib/model.mjs` 的默认目录、`tools/design/docs/{CI,RULES}.md`。设计三件（`lint:design`、`baseline --check`、`tokens audit`）与 `tools/design/test/*` 全过；`ui:verify`、`mod-shell:verify` 全过。
4. **基线脚本**：`tools/baseline/record.mjs` 的 `PACKAGES` 里 `dsh-cockpit`、`dsh-leftpanel`、`dsh-design-system` 三项删掉，只留五个旧包 + kernel + dsh-harness + ui + mod-shell（主会话会重录；你只改列表与 EXPECTED 里的对应数字，说明清楚）。`tools/agent`/`tools/generators`/`skills/harness/SKILL.md` 里提到这三个旧包或旧测试数的地方一并改（如 SKILL 的「八旧包 902」→ 现口径）。
5. **文档**：根 `AGENTS.md`、`README.md` 里描述「八个包」与三个旧包安装/发版/数据的段落改成「一个装配包 + 模块」的现状；`docs/` 下对本仓三个旧包的现役引用一并对齐（`docs/horon/**`、`docs/function-map/**`、`docs/plan/**` 里用户自己的方案页不要改）。检查方给的清单：`AGENTS.md`、`README.md`、`apps/mobile/runtime/README.md`、`docs/mobile/local-dsh-plan.md` 里提到已删清单/旧包的地方。
6. **旧测试断言旧包存在**：`modules/shell/test/shell.leftpanel.module.test.mjs`（与其它模块测试）里断言「旧包仍在」的条目改掉。
7. **反向验证**：删掉 `libs/ui/design/designs/stone.json` 一个对比度值并重生成 → `tokens audit` 必须红（现在本应能抓到）；还原绿。另：把 `baseline.json` 里某页 key 改名 → K13 页面测试红；还原绿。

## 地界

只许改：`packages/dsh-cockpit/**`、`packages/dsh-leftpanel/**`、`packages/dsh-design-system/**`（删除）、`modules/shell/**`、`libs/ui/**`、`packages/dsh-harness/tests/pages/**`、`tools/design/**`、`tools/contract-guard/identifiers.json`、`tools/baseline/record.mjs`（只改列表/数字，不重录）、`tools/agent/README.md`、`tools/generators/README.md`、`skills/harness/SKILL.md`、根 `AGENTS.md`、`README.md`、`apps/mobile/runtime/README.md`、`docs/mobile/local-dsh-plan.md`、`docs/plan/worklog/sh5/**`。其余只读（`pnpm-workspace.yaml`、`nx.json`、`libs/kernel/**` 等）。

## 验收

1. 三个旧包目录不存在；`ls packages/` 只剩五个旧包 + dsh-harness + mobile 相关。
2. `pnpm exec playwright test`（`cd packages/dsh-harness`）≥ 13 passed、exit 0，十个页面仍在（含设计系统页）。
3. `pnpm -s nx run contract-guard:verify` exit 0（41 条）；`node libs/dsh-api/scripts/inventory.mjs --write && --check` 通过。
4. 设计三件 exit 0；`ui:verify`、`mod-shell:verify`、`dsh-harness:verify`、`tools:test`、`tools/design/test` 全过；`pnpm exec eslint modules libs packages/dsh-harness` 0；`deps` 0 违规；`dsh-compat` 0。
5. 五个旧包 verify 仍过（83/360/34/110/217）；`pnpm agent:verify` exit 0（基线在等工作树重录，允许「基线可更新」或缺项由主会话处理，但要写明现状）。
6. 反向验证红→绿两段；端口 13201 释放。

最后一条消息按 `M2-RULES.md`「交付」那一节写；工作记录放 `docs/plan/worklog/sh5/`。
